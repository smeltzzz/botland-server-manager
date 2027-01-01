const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

const packageVersion = require('../package.json').version;
const electronDir = path.join(__dirname, '..', 'electron');
const gameIds = new Set(['cod4', 'waw', 'mw2', 'bo1', 'mw3', 'bo2']);
const backupMethods = ['listConfigBackups', 'previewConfigRestore', 'restoreConfigBackup', 'pruneConfigBackups'];

// Run both entry points with only in-memory dependencies. In particular, never
// load the real manager, profiles, networking, Electron, or private launchers.
async function ipcFixture(options = {}) {
  const [mainSource, preloadSource] = await Promise.all([
    fs.readFile(path.join(electronDir, 'main.cjs'), 'utf8'),
    fs.readFile(path.join(electronDir, 'preload.cjs'), 'utf8'),
  ]);
  let handler;
  const appHandlers = {};
  let window;
  let api;
  let windowLoaded;
  const loaded = new Promise(resolve => { windowLoaded = resolve; });
  const startupErrors = [];
  const recoveryDialogs = [];
  const migrationCalls = [];
  const startupCalls = [];
  const writes = [];
  const discoveries = [];
  const calls = [];
  const invocations = [];
  let quits = 0;
  let addresses = ['192.168.10.5'];
  let appUpdateOptions;
  const appUpdate = {
    status: { status: 'current', currentVersion: packageVersion, latestVersion: packageVersion, updateAvailable: false,
      error: null, releaseUrl: null, progress: null },
    pending: null,
    async check() { calls.push(['checkAppUpdate']); return appUpdate.status; },
    async prepare() { calls.push(['prepareAppUpdate']); return appUpdate.status; },
    pendingFile() { return appUpdate.pending; },
    async launch() { calls.push(['launchAppUpdate']); appUpdate.pending = null; return { ...appUpdate.status, status: 'launched' }; },
    async discardPending() { calls.push(['discardAppUpdate']); appUpdate.pending = null; },
  };
  Object.assign(appUpdate, options.appUpdate || {});

  const profileFor = id => {
    if (!gameIds.has(id)) throw new Error('Invalid game id.');
    return { id };
  };
  const manager = {
    instances: new Map(),
    async initialize() {
      startupCalls.push('initialize');
      if (options.initializeError) throw options.initializeError;
      return options.recoveredSettings || null;
    },
    async rescanInstallations() {
      startupCalls.push('rescanInstallations');
      if (options.rescanError) throw options.rescanError;
    },
    async checkBotUpdates() {},
    setAutoRestart(id, enabled) {
      calls.push(['setAutoRestart', id, enabled]);
      profileFor(id);
      if (typeof enabled !== 'boolean') throw new Error('Invalid restart setting.');
      return Promise.resolve('restart-saved');
    },
    rescanOrphans() {
      calls.push(['rescanOrphans']);
      return Promise.resolve('orphans-scanned');
    },
    async snapshot() { return manager.diagnosticSnapshot; },
    diagnosticSnapshot: { games: [] },
  };
  for (const method of ['start', 'stop', 'saveKey', 'removeKey', 'resetKeyStore', 'commitSettings',
    'firewallApply', 'firewallRemove', 'botAction', 'chooseFolder', 'setUpdateChecks', 'updatePlutonium', 'updateEngine']) {
    manager[method] = (...args) => { calls.push([method, ...args]); return Promise.resolve(true); };
  }
  for (const method of backupMethods) {
    manager[method] = (...args) => {
      calls.push([method, ...args]);
      const [id, target, mode, extra, token] = args;
      profileFor(id);
      if (target !== 'base' || mode !== 'dom') throw new Error('Invalid config target or mode.');
      if (method === 'previewConfigRestore' || method === 'restoreConfigBackup') {
        if (!/^[a-f0-9]{64}$/.test(extra)) throw new Error('Invalid backup id.');
      }
      if (method === 'restoreConfigBackup' && !/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid preview token.');
      if (method === 'pruneConfigBackups' && (!Array.isArray(extra) || !extra.every(id => /^[a-f0-9]{64}$/.test(id)))) {
        throw new Error('Invalid backup ids.');
      }
      return Promise.resolve({ method, args });
    };
  }

  class FakeWindow {
    constructor() {
      window = this;
      this.webContents = {
        mainFrame: {}, send() {}, setWindowOpenHandler() {}, on() {},
      };
    }
    once() {}
    on() {}
    loadURL() { windowLoaded(); return Promise.resolve(); }
    isDestroyed() { return false; }
  }
  const appData = path.join(__dirname, 'unused-app-data');
  const electron = {
    app: {
      isPackaged: false,
      getVersion: () => packageVersion,
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on(name, callback) { appHandlers[name] = callback; },
      getPath: name => name === 'appData' ? appData : path.join(appData, 'botLANd'),
      quit() {
        if (!options.expectStartupError && !options.allowQuit) throw new Error('Unexpected quit.');
        if (options.allowQuit) {
          const event = { prevented: false, preventDefault() { this.prevented = true; } };
          appHandlers['before-quit']?.(event);
          if (!event.prevented) {
            appHandlers['will-quit']?.();
            quits++;
            windowLoaded();
          }
          return;
        }
        quits++; windowLoaded();
      },
    },
    BrowserWindow: FakeWindow,
    clipboard: { writeText(text) { writes.push(text); } },
    dialog: {
      showErrorBox(title, message) { startupErrors.push([title, message]); },
      showMessageBox(_window, details) { recoveryDialogs.push(details); return Promise.resolve({ response: 0 }); },
    },
    ipcMain: { handle(channel, callback) { assert.equal(channel, 'manager:action'); handler = callback; } },
    safeStorage: {},
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    shell: {
      openExternal(url) { calls.push(['openExternal', url]); return Promise.resolve(); },
      openPath(file) { calls.push(['openPath', file]); return Promise.resolve(''); },
    },
    contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'manager'); api = value; } },
    ipcRenderer: {
      invoke(channel, action, payload) {
        invocations.push([channel, action, payload === undefined ? undefined : JSON.parse(JSON.stringify(payload))]);
        return handler(validEvent(), action, payload);
      },
    },
  };
  const mocks = {
    electron,
    'node:path': path,
    'node:fs/promises': {
      async mkdir(directory, settings) {
        migrationCalls.push(['mkdir', directory, settings]);
        if (options.migrationMkdirError) throw options.migrationMkdirError;
      },
      async copyFile(from, to, flag) {
        migrationCalls.push(['copyFile', from, to, flag]);
        if (options.migrationCopyError) throw options.migrationCopyError;
        // Simulate an absent legacy settings file without touching the disk.
        throw Object.assign(new Error('No legacy settings.'), { code: 'ENOENT' });
      },
    },
    'node:fs': { constants: { COPYFILE_EXCL: 1 } },
    './manager.cjs': { ServerManager: class { constructor() { return manager; } } },
    './key-store.cjs': { KeyStore: class {} },
    './botwarfare-source.cjs': { BotWarfareSource: class {} },
    './botwarfare-install.cjs': { BotWarfareInstaller: class {} },
    './session-logs.cjs': { SessionLogs: class {} },
    './plutonium-update.cjs': { PlutoniumUpdater: class {} },
    './engine-update.cjs': { EngineUpdater: class {} },
    './connect-address.cjs': {
      discoverConnectAddresses(port) {
        discoveries.push(port);
        return { candidates: addresses.map(address => ({ connectAddress: `${address}:${port}` })) };
      },
    },
    './diagnostics.cjs': require('../electron/diagnostics.cjs'),
    './artwork-cache.cjs': { ArtworkCache: class { async read() { throw new Error('Artwork cache is not used by the IPC fixture.'); } } },
    './image-dimensions.cjs': require('../electron/image-dimensions.cjs'),
    './app-update.cjs': { AppUpdater: class {
      constructor(options) { appUpdateOptions = options; }
      status() { return appUpdate.status; }
      check() { return appUpdate.check(); }
      prepare() { return appUpdate.prepare(); }
      pendingFile() { return appUpdate.pendingFile(); }
      launch() { return appUpdate.launch(); }
      discardPending() { return appUpdate.discardPending(); }
    } },
    './artwork-protocol.cjs': { artScheme: 'botland-art', createArtworkHandler: () => () => new Response('', { status: 404 }) },
    './renderer-protocol.cjs': require('../electron/renderer-protocol.cjs'),
    './ipc-validate.cjs': require('../electron/ipc-validate.cjs'),
    './window-state.cjs': require('../electron/window-state.cjs'),
    './settings-migration.cjs': { async migrateSettings(oldRoot, newRoot) {
      migrationCalls.push(['mkdir', newRoot, { recursive: true }]);
      if (options.migrationMkdirError) throw options.migrationMkdirError;
      for (const name of ['settings.json', 'keys.json', 'botwarfare-sources.json']) {
        migrationCalls.push(['copyFile', path.join(oldRoot, name), path.join(newRoot, name), 1]);
        if (options.migrationCopyError && !['ENOENT', 'EEXIST'].includes(options.migrationCopyError.code)) throw options.migrationCopyError;
      }
    } },
    './profiles.cjs': { profileFor },
    './schema.cjs': { sourceRepos: {} },
  };
  const sandbox = { module: { exports: {} }, __dirname: electronDir, process: { platform: 'win32', arch: 'x64', env: { LOCALAPPDATA: 'unused' } }, setImmediate, require(request) {
    if (!Object.hasOwn(mocks, request)) throw new Error(`Unexpected module import: ${request}`);
    return mocks[request];
  } };
  vm.runInNewContext(mainSource, sandbox, { filename: 'electron/main.cjs' });
  await loaded;
  await new Promise(resolve => setImmediate(resolve)); // Allow post-load recovery notice to be scheduled.
  if (!options.expectStartupError) assert.deepEqual(startupErrors, []);
  assert.equal(typeof handler, 'function');
  vm.runInNewContext(preloadSource, sandbox, { filename: 'electron/preload.cjs' });
  assert.ok(api);
  function validEvent() { return { sender: window.webContents, senderFrame: window.webContents.mainFrame }; }
  return { api, handler, validEvent, window, manager, writes, discoveries, calls, invocations, appUpdate, appUpdateOptions, appHandlers,
    startupErrors, recoveryDialogs, migrationCalls, startupCalls, get quits() { return quits; },
    setAddresses(next) { addresses = next; } };
}

test('Phase 4 bridge methods have matching ManagerApi declarations', async () => {
  const types = await fs.readFile(path.join(__dirname, '..', 'src', 'types.ts'), 'utf8');
  for (const signature of [
    'copyDiagnostics\\(\\): Promise<boolean>',
    'copyConnectAddress\\(id: GameId, address: string\\): Promise<boolean>',
    'setAutoRestart\\(id: GameId, enabled: boolean\\): Promise<void>',
    'rescanOrphans\\(\\): Promise<void>',
    'checkAppUpdate\\(\\): Promise<AppUpdateStatus>',
    'installAppUpdate\\(confirmed: boolean\\): Promise<AppUpdateStatus>',
    'updateEngine\\(id: \'cod4\' \\| \'mw2\'\\): Promise<boolean>',
    'listConfigBackups\\(id: GameId, target: ConfigTarget, mode: string\\): Promise<ConfigBackup\\[\\]>',
    'previewConfigRestore\\(id: GameId, target: ConfigTarget, mode: string, backupId: string\\): Promise<ConfigRestorePreview>',
    'restoreConfigBackup\\(id: GameId, target: ConfigTarget, mode: string, backupId: string, token: string\\): Promise<\\{ backupId: string \\}>',
    'pruneConfigBackups\\(id: GameId, target: ConfigTarget, mode: string, ids: string\\[\\]\\): Promise<\\{ removed: number \\}>',
  ]) assert.match(types, new RegExp(`^  ${signature};$`, 'm'));
});

test('copyConnectAddress uses the running instance active port and an exact current candidate', async () => {
  const { api, manager, writes, discoveries, setAddresses, invocations } = await ipcFixture();
  const address = '192.168.10.5:28962';
  manager.instances.set('cod4', { status: 'running', activePort: 28962 });
  assert.equal(await api.copyConnectAddress('cod4', address), true);
  assert.deepEqual(writes, [address]);
  assert.deepEqual(discoveries, [28962]);
  assert.deepEqual(invocations.at(-1), ['manager:action', 'copyConnectAddress', { id: 'cod4', address }]);

  // A previously listed address, a different port, or a differently spelled
  // candidate must not be copied, even while that server remains running.
  setAddresses(['192.168.10.6']);
  for (const stale of [address, '192.168.10.6:28963', '192.168.10.6:28962 ', '192.168.10.6:28962\n']) {
    await assert.rejects(api.copyConnectAddress('cod4', stale), /no longer available/);
  }
  manager.instances.get('cod4').activePort = 30000;
  await assert.rejects(api.copyConnectAddress('cod4', '192.168.10.6:28962'), /no longer available/);
  assert.deepEqual(writes, [address]);
  assert.equal(await api.copyConnectAddress('cod4', '192.168.10.6:30000'), true);
  assert.deepEqual(writes, [address, '192.168.10.6:30000']);
  assert.equal(discoveries.at(-1), 30000);
});

test('copyConnectAddress rejects non-running, invalid ids and invalid address types without writing', async () => {
  const { api, manager, writes, discoveries } = await ipcFixture();
  const address = '192.168.10.5:28962';
  for (const status of ['starting', 'stopping', 'restarting', 'stopped']) {
    manager.instances.set('cod4', { status, activePort: 28962 });
    await assert.rejects(api.copyConnectAddress('cod4', address), /Start this server/);
  }
  manager.instances.delete('cod4');
  await assert.rejects(api.copyConnectAddress('cod4', address), /Start this server/);
  manager.instances.set('cod4', { status: 'running', activePort: 28962 });
  for (const id of ['missing', '../cod4', '', null]) {
    await assert.rejects(api.copyConnectAddress(id, address), /Invalid game id/);
  }
  for (const invalid of [undefined, null, 28962, { connectAddress: address }, ['192.168.10.5']]) {
    await assert.rejects(api.copyConnectAddress('cod4', invalid), /Invalid connect address/);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(discoveries, []);
});

test('copyDiagnostics copies a bounded allowlist from main, never renderer text or sensitive snapshot fields', async () => {
  const { api, manager, writes, invocations, handler, validEvent, window } = await ipcFixture();
  const secret = 'SYNTHETIC_PRIVATE_SENTINEL';
  manager.diagnosticSnapshot = {
    root: `C:\\Private\\${secret}`,
    games: [
      { id: 'cod4', installed: true, status: 'running', blockers: [`${secret} blocker`], warnings: [],
        logs: [{ message: secret }], config: { rcon_password: secret }, gamePath: secret,
        keyStatus: secret, connect: { candidates: [{ address: secret }] }, pid: 1234, activePort: 28962 },
      { id: 'bo2', installed: true, status: secret, blockers: [], warnings: [secret] },
      { id: secret, installed: true, status: 'running' },
    ],
    updates: { cod4: { status: secret } },
  };
  assert.equal(await api.copyDiagnostics(), true);
  assert.deepEqual(invocations.at(-1), ['manager:action', 'copyDiagnostics', undefined]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].includes(`App version: ${packageVersion}`), true);
  assert.match(writes[0], /CoD4: installed=yes; status=running; blockers=1; warnings=0/);
  assert.match(writes[0], /BO2: installed=yes; status=unknown; blockers=0; warnings=1/);
  assert.doesNotMatch(writes[0], /SYNTHETIC_PRIVATE_SENTINEL|Private|28962|1234|rcon_password/);
  assert.ok(writes[0].length < 1000);
  assert.equal(await handler(validEvent(), 'copyDiagnostics', { text: secret }), true);
  assert.equal(writes[1], writes[0]);
  await assert.rejects(handler({ sender: {}, senderFrame: window.webContents.mainFrame }, 'copyDiagnostics', {}), /Invalid window/);
  await assert.rejects(handler({ sender: window.webContents, senderFrame: {} }, 'copyDiagnostics', {}), /Invalid window/);
  assert.equal(writes.length, 2);
});

test('diagnostics format is fixed-size for missing or malformed snapshots', () => {
  const { formatDiagnostics } = require('../electron/diagnostics.cjs');
  const empty = formatDiagnostics(null, packageVersion, 'win32', 'x64');
  assert.match(empty, /WaW: installed=no; status=unknown; blockers=0; warnings=0/);
  const many = formatDiagnostics({ games: [{ id: 'mw2', installed: 'true', status: 'running', blockers: Array(10000).fill('private'), warnings: 'private' }] }, packageVersion, 'win32', 'x64');
  assert.match(many, /MW2: installed=no; status=running; blockers=999; warnings=0/);
  assert.doesNotMatch(many, /private/);
  assert.ok(many.length < 1000);
});

test('backup bridge forwards exact arguments and the validated manager owns backup errors', async () => {
  const { api, calls, invocations } = await ipcFixture();
  const backupId = 'a'.repeat(64);
  const token = 'b'.repeat(64);
  const cases = [
    ['listConfigBackups', ['cod4', 'base', 'dom']],
    ['previewConfigRestore', ['cod4', 'base', 'dom', backupId]],
    ['restoreConfigBackup', ['cod4', 'base', 'dom', backupId, token]],
    ['pruneConfigBackups', ['cod4', 'base', 'dom', [backupId]]],
  ];
  for (const [method, args] of cases) {
    const result = await api[method](...args);
    assert.deepEqual(calls.at(-1), [method, ...args]);
    assert.deepEqual(result, { method, args });
    assert.deepEqual(invocations.at(-1), ['manager:action', method,
      { id: args[0], target: args[1], mode: args[2], ...(
        method === 'pruneConfigBackups' ? { ids: args[3] } :
          method === 'listConfigBackups' ? {} : { backupId: args[3], ...(method === 'restoreConfigBackup' ? { token: args[4] } : {}) }) }]);
  }
  for (const [method, args, message] of [
    ['listConfigBackups', ['unknown', 'base', 'dom'], /Invalid game id/],
    ['listConfigBackups', ['cod4', '../outside', 'dom'], /Invalid config target/],
    ['previewConfigRestore', ['cod4', 'base', 'dom', '../outside'], /Invalid backup id/],
    ['restoreConfigBackup', ['cod4', 'base', 'dom', backupId, 'stale'], /Invalid preview token/],
    ['pruneConfigBackups', ['cod4', 'base', 'dom', ['../outside']], /Invalid backup ids/],
  ]) {
    const before = calls.length;
    await assert.rejects(api[method](...args), message);
    // Shape errors are rejected in main before any manager call; semantic
    // errors are delegated to the manager.
    if (calls.length !== before) assert.deepEqual(calls.at(-1), [method, ...args], `${method} must delegate validation to the manager`);
  }
});

test('setAutoRestart and rescanOrphans route through preload to manager', async () => {
  const { api, calls, invocations } = await ipcFixture();
  assert.equal(await api.setAutoRestart('bo2', true), 'restart-saved');
  assert.deepEqual(calls.at(-1), ['setAutoRestart', 'bo2', true]);
  assert.deepEqual(invocations.at(-1), ['manager:action', 'setAutoRestart', { id: 'bo2', enabled: true }]);
  assert.equal(await api.setAutoRestart('bo2', false), 'restart-saved');
  assert.deepEqual(calls.at(-1), ['setAutoRestart', 'bo2', false]);
  assert.equal(await api.rescanOrphans(), 'orphans-scanned');
  assert.deepEqual(calls.at(-1), ['rescanOrphans']);
  assert.deepEqual(invocations.at(-1), ['manager:action', 'rescanOrphans', undefined]);
  await assert.rejects(api.setAutoRestart('unknown', true), /Invalid game id/);
  await assert.rejects(api.setAutoRestart('bo2', 'yes'), /Invalid restart setting/);
});

test('Phase 4 actions refuse forged sender/frame and malformed requests before any side effect', async () => {
  const { handler, validEvent, manager, calls, writes, discoveries, window } = await ipcFixture();
  manager.instances.set('cod4', { status: 'running', activePort: 28962 });
  const requests = [
    ['copyConnectAddress', { id: 'cod4', address: '192.168.10.5:28962' }],
    ['setAutoRestart', { id: 'cod4', enabled: true }],
    ['rescanOrphans', {}],
    ['listConfigBackups', { id: 'cod4', target: 'base', mode: 'dom' }],
    ['previewConfigRestore', { id: 'cod4', target: 'base', mode: 'dom', backupId: 'a'.repeat(64) }],
    ['restoreConfigBackup', { id: 'cod4', target: 'base', mode: 'dom', backupId: 'a'.repeat(64), token: 'b'.repeat(64) }],
    ['pruneConfigBackups', { id: 'cod4', target: 'base', mode: 'dom', ids: [] }],
  ];
  for (const [action, payload] of requests) {
    await assert.rejects(handler({ sender: {}, senderFrame: window.webContents.mainFrame }, action, payload), /Invalid window/);
    await assert.rejects(handler({ sender: window.webContents, senderFrame: {} }, action, payload), /Invalid window/);
  }
  for (const payload of [null, [], 'invalid']) {
    await assert.rejects(handler(validEvent(), 'copyConnectAddress', payload), /Invalid request/);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(discoveries, []);
});

test('sensitive IPC actions reject forged sender and subframe before calling manager, shell, or clipboard', async () => {
  const { handler, validEvent, window, calls, writes } = await ipcFixture();
  // Establish that these stand-ins record authorized side effects.
  assert.equal(await handler(validEvent(), 'saveKey', { id: 'cod4', key: 'synthetic-key' }), true);
  assert.deepEqual(calls, [['saveKey', 'cod4', 'synthetic-key']]);
  calls.length = 0;
  const requests = [
    ['start', { id: 'cod4' }],
    ['stop', { id: 'cod4' }],
    ['saveKey', { id: 'cod4', key: 'synthetic-key' }],
    ['removeKey', { id: 'cod4' }],
    ['resetKeyStore', {}],
    ['commitSettings', { id: 'cod4', target: 'base', mode: 'dom', values: {}, token: 'a'.repeat(64) }],
    ['firewallApply', { id: 'bo1' }],
    ['firewallRemove', { id: 'bo1' }],
    ['botAction', { id: 'cod4', operation: 'install' }],
    ['chooseFolder', { id: 'cod4' }],
    ['setUpdateChecks', { enabled: false }],
    ['updatePlutonium', {}],
    ['updateEngine', { id: 'cod4' }],
    ['openDocs', { id: 'cod4' }],
    ['openKeyPage', {}],
    ['copyDiagnostics', {}],
  ];
  for (const [action, payload] of requests) {
    for (const event of [
      { sender: {}, senderFrame: window.webContents.mainFrame },
      { sender: window.webContents, senderFrame: {} },
      { sender: window.webContents },
    ]) {
      await assert.rejects(handler(event, action, payload), /Invalid window/, `${action} accepted a forged sender/frame`);
    }
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(writes, []);
});

test('malformed IPC envelopes and action names are rejected before any sensitive side effects', async () => {
  const { handler, validEvent, calls, writes, discoveries } = await ipcFixture();
  for (const action of ['saveKey', 'start', 'firewallApply', 'copyDiagnostics', 'copyConnectAddress', 'openKeyPage']) {
    for (const payload of [null, [], 'text', 42, false]) {
      await assert.rejects(handler(validEvent(), action, payload), /Invalid request/, `${action} accepted ${String(payload)}`);
    }
  }
  for (const action of [null, 42, [], {}, 'unknown-action']) {
    await assert.rejects(handler(validEvent(), action, { id: 'cod4' }), /Invalid request|Unknown action/);
  }
  await assert.rejects(handler(validEvent(), 'setUnsavedChanges', { dirty: 'true' }), /Invalid unsaved-changes state/);
  await assert.rejects(handler(validEvent(), 'copyConnectAddress', { id: 'cod4', address: { toString: () => '192.168.10.5:28962' } }), /Invalid connect address/);
  assert.deepEqual(calls, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(discoveries, []);
});

test('engine updates route only CoD4 and MW2 through the guarded bridge', async () => {
  const { api, handler, validEvent, calls } = await ipcFixture();
  assert.equal(typeof api.updateEngine, 'function');
  await api.updateEngine('cod4');
  await api.updateEngine('mw2');
  assert.deepEqual(calls, [['updateEngine', 'cod4'], ['updateEngine', 'mw2']]);
  for (const id of ['waw', 'bo1', 'bo2', null, 'unknown']) {
    await assert.rejects(handler(validEvent(), 'updateEngine', { id }), /Unsupported engine update/);
  }
  assert.equal(calls.length, 2);
});

test('startup migrates settings in memory, tolerating missing or already-migrated legacy files', async () => {
  for (const code of ['ENOENT', 'EEXIST']) {
    const fixture = await ipcFixture({ migrationCopyError: Object.assign(new Error('synthetic migration conflict'), { code }) });
    assert.deepEqual(fixture.startupCalls, ['initialize', 'rescanInstallations']);
    assert.equal(fixture.migrationCalls.length, 4);
    assert.equal(fixture.migrationCalls[0][0], 'mkdir');
    for (const call of fixture.migrationCalls.slice(1)) {
      assert.equal(call[0], 'copyFile');
      assert.equal(call[3], 1); // COPYFILE_EXCL must not overwrite existing files.
    }
    assert.deepEqual(fixture.startupErrors, []);
    assert.equal(fixture.quits, 0);
  }
});

test('recovered corrupt settings show a warning after successful bootstrap without quitting', async () => {
  const recovered = path.join(__dirname, 'synthetic-settings-backup.json');
  const fixture = await ipcFixture({ recoveredSettings: recovered });
  assert.deepEqual(fixture.startupCalls, ['initialize', 'rescanInstallations']);
  assert.equal(fixture.recoveryDialogs.length, 1);
  assert.match(fixture.recoveryDialogs[0].message, /started with defaults/);
  assert.ok(fixture.recoveryDialogs[0].detail.includes(recovered));
  assert.deepEqual(fixture.startupErrors, []);
  assert.equal(fixture.quits, 0);
});

test('migration and bootstrap failures report the error and quit without opening a window', async () => {
  for (const [options, expectedCalls, expectedMigration] of [
    [{ migrationMkdirError: new Error('synthetic mkdir failure') }, [], ['mkdir']],
    [{ migrationCopyError: Object.assign(new Error('synthetic copy failure'), { code: 'EACCES' }) }, [], ['mkdir', 'copyFile']],
    [{ initializeError: new Error('synthetic initialize failure') }, ['initialize'], ['mkdir', 'copyFile', 'copyFile', 'copyFile']],
    [{ rescanError: new Error('synthetic scan failure') }, ['initialize', 'rescanInstallations'], ['mkdir', 'copyFile', 'copyFile', 'copyFile']],
  ]) {
    const fixture = await ipcFixture({ ...options, expectStartupError: true });
    assert.equal(fixture.window, undefined);
    assert.equal(fixture.quits, 1);
    assert.deepEqual(fixture.startupCalls, expectedCalls);
    assert.deepEqual(fixture.migrationCalls.map(call => call[0]), expectedMigration);
    assert.equal(fixture.startupErrors.length, 1);
    assert.deepEqual(fixture.startupErrors[0], ['botLANd could not start', Object.values(options)[0].message]);
    assert.deepEqual(fixture.recoveryDialogs, []);
    await assert.rejects(fixture.handler({ sender: {}, senderFrame: {} }, 'saveKey', { id: 'cod4', key: 'synthetic-key' }),
      /Server manager is not ready|Invalid window/);
    assert.deepEqual(fixture.calls, []);
  }
});

test('app update installation requires explicit confirmation and a clean manager before downloading', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { api, manager, appUpdate, calls } = fixture;
  manager.hasModWork = () => false;
  manager.hasRunning = () => false;
  manager.stopAll = async () => {};
  manager.waitForSessionCleanup = async () => {};
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  appUpdate.pending = '/synthetic/verified-setup.exe';

  await assert.rejects(api.installAppUpdate(false), /Explicit confirmation/u);
  await assert.rejects(api.installAppUpdate(), /Explicit confirmation/u);
  assert.equal(calls.some(call => call[0] === 'prepareAppUpdate'), false);

  await api.setUnsavedChanges(true);
  await assert.rejects(api.installAppUpdate(true), /unsaved configuration/u);
  assert.equal(calls.some(call => call[0] === 'prepareAppUpdate'), false);
  await api.setUnsavedChanges(false);

  manager.hasModWork = () => true;
  await assert.rejects(api.installAppUpdate(true), /current Bot Warfare, engine, or Plutonium update/u);
  assert.equal(calls.some(call => call[0] === 'prepareAppUpdate'), false);
});

test('confirmed app update uses the existing stop/cleanup quit guards and never launches after a failed stop', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { api, manager, appUpdate, calls } = fixture;
  let running = true;
  manager.hasModWork = () => false;
  manager.hasRunning = () => running;
  manager.stopAll = async () => { calls.push(['stopAllForAppUpdate']); };
  manager.waitForSessionCleanup = async () => {};
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  appUpdate.pending = '/synthetic/verified-setup.exe';

  await api.installAppUpdate(true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.some(call => call[0] === 'launchAppUpdate'), false);
  assert.equal(fixture.quits, 0);
  assert.equal(calls.some(call => call[0] === 'discardAppUpdate'), true);
  assert.match(fixture.startupErrors.at(-1)?.[1] || '', /managed server could not be stopped/u);

  // A later clean shutdown can use the same verified pending installer only if
  // the failed attempt did not discard it; the safety path above discards it.
  assert.equal(appUpdate.pending, null);
  running = false;
});

test('a quit cancelled by late work discards the pending installer without launching it', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { api, manager, appUpdate, calls } = fixture;
  let runningChecks = 0;
  manager.hasModWork = () => false;
  manager.hasRunning = () => ++runningChecks > 1;
  manager.stopAll = async () => {};
  manager.waitForSessionCleanup = async () => {};
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  appUpdate.pending = '/synthetic/verified-setup.exe';

  await api.installAppUpdate(true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.quits, 0);
  assert.equal(calls.some(call => call[0] === 'launchAppUpdate'), false);
  assert.equal(calls.some(call => call[0] === 'discardAppUpdate'), true);
  assert.equal(appUpdate.pending, null);
  // The failed handoff releases the IPC guard so the user can retry or keep working.
  await api.checkAppUpdate();
});

test('unsaved edits made during an app update download abort the handoff', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { api, manager, appUpdate, calls } = fixture;
  let finishDownload;
  manager.hasModWork = () => false;
  manager.hasRunning = () => false;
  manager.stopAll = async () => { calls.push(['stopAllForAppUpdate']); };
  manager.waitForSessionCleanup = async () => {};
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  appUpdate.prepare = () => new Promise(resolve => {
    finishDownload = () => {
      appUpdate.pending = '/synthetic/verified-setup.exe';
      appUpdate.status = { ...appUpdate.status, status: 'ready' };
      resolve(appUpdate.status);
    };
  });

  const installing = api.installAppUpdate(true);
  await Promise.resolve();
  await api.setUnsavedChanges(true);
  finishDownload();
  await installing;
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.some(call => call[0] === 'stopAllForAppUpdate'), false);
  assert.equal(calls.some(call => call[0] === 'launchAppUpdate'), false);
  assert.equal(fixture.quits, 0);
  assert.equal(appUpdate.pending, null);
  assert.match(fixture.startupErrors.at(-1)?.[0] || '', /Unsaved changes/u);
});

test('an ordinary quit failure does not discard an available app update', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { manager, appUpdate, appHandlers, calls } = fixture;
  manager.hasModWork = () => false;
  manager.hasRunning = () => false;
  manager.stopAll = async () => { throw new Error('Synthetic ordinary quit failure.'); };
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  const quit = { prevented: false, preventDefault() { this.prevented = true; } };
  appHandlers['before-quit'](quit);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(quit.prevented, true);
  assert.equal(calls.some(call => call[0] === 'discardAppUpdate'), false);
  assert.equal(appUpdate.status.status, 'available');
  assert.match(fixture.startupErrors.at(-1)?.[0] || '', /Could not close/u);
});

test('confirmed app update launches only after server and session cleanup', async () => {
  const fixture = await ipcFixture({ allowQuit: true });
  const { api, manager, appUpdate, calls } = fixture;
  const order = [];
  manager.hasModWork = () => false;
  manager.hasRunning = () => false;
  manager.stopAll = async () => { order.push('stop'); };
  manager.waitForSessionCleanup = async () => { order.push('cleanup'); };
  manager.cancelShutdown = () => {};
  appUpdate.status = { status: 'available', currentVersion: packageVersion, latestVersion: '9.9.9', updateAvailable: true,
    error: null, releaseUrl: null, progress: null };
  appUpdate.pending = '/synthetic/verified-setup.exe';
  appUpdate.launch = async () => { order.push('launch'); calls.push(['launchAppUpdate']); appUpdate.pending = null; return { ...appUpdate.status, status: 'launched' }; };

  await api.installAppUpdate(true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['stop', 'cleanup', 'launch']);
  assert.equal(fixture.quits, 1);
  assert.equal(calls.some(call => call[0] === 'prepareAppUpdate'), true);
});
