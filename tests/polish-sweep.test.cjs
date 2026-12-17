const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const Module = require('node:module');

const { detectSteamGames } = require('../electron/detection.cjs');
const { findArtwork, steamAppIds } = require('../electron/artwork.cjs');
const { scanMaps } = require('../electron/maps.cjs');
const { profileFor } = require('../electron/profiles.cjs');
const { redactLog } = require('../electron/session-logs.cjs');
const { queryLocalServer, parseInfoResponse, stripColorCodes } = require('../electron/server-query.cjs');
const { validatePayload } = require('../electron/ipc-validate.cjs');
const { readWindowState, writeWindowState } = require('../electron/window-state.cjs');
const { saveConfig } = require('../electron/config.cjs');

// Load ServerManager with an interceptable child_process double so we can test
// batched firewall queries and Cod4R stdin commands offline.
const originalLoad = Module._load;
let execImpl = (_file, _args, _options, callback) => callback(null, '[]', '');
let spawnImpl = () => { throw new Error('Unexpected spawn'); };
Module._load = function (request, parent, isMain) {
  if (request === 'node:child_process' && parent?.filename === require.resolve('../electron/manager.cjs')) {
    return { spawn: (...args) => spawnImpl(...args), execFile: (...args) => execImpl(...args) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { ServerManager } = require('../electron/manager.cjs');
Module._load = originalLoad;

async function temporary(t) {
  const root = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'botland-polish-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('Steam detection and artwork resolve Multiplayer-only AppIDs for MW2, BO1, and BO2', async t => {
  const root = await temporary(t);
  const steam = path.join(root, 'Steam');
  const steamapps = path.join(steam, 'steamapps');
  const cache = path.join(steam, 'appcache', 'librarycache');
  await fs.mkdir(steamapps, { recursive: true });

  const mpCases = [
    { id: 'mw2', mpAppId: '10190', folder: 'MW2 MP', exe: 'iw4mp.exe' },
    { id: 'bo1', mpAppId: '42710', folder: 'BO1 MP', exe: 'BlackOpsMP.exe' },
    { id: 'bo2', mpAppId: '202990', folder: 'BO2 MP', exe: 't6mp.exe' },
  ];
  for (const item of mpCases) {
    assert.ok(steamAppIds[item.id].includes(item.mpAppId));
    const installDir = path.join(steamapps, 'common', item.folder);
    await fs.mkdir(installDir, { recursive: true });
    await fs.writeFile(path.join(installDir, item.exe), '');
    await fs.writeFile(path.join(steamapps, `appmanifest_${item.mpAppId}.acf`),
      `"AppState"\n{\n  "appid" "${item.mpAppId}"\n  "installdir" "${item.folder}"\n}\n`);
    await fs.mkdir(path.join(cache, item.mpAppId), { recursive: true });
    await fs.writeFile(path.join(cache, item.mpAppId, 'library_hero.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]));
    await fs.writeFile(path.join(cache, item.mpAppId, 'logo.png'), tinyPng);
  }
  const found = await detectSteamGames({
    regQuery: async () => `HKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    ${steam}\r\n`,
    bootstrapperPath: path.join(root, 'absent.exe'),
  });
  for (const item of mpCases) {
    assert.equal(found.games[item.id].installed, true, `${item.id} should be detected via MP AppID ${item.mpAppId}`);
    assert.equal(found.games[item.id].gamePath, path.join(steamapps, 'common', item.folder));
    const hero = await findArtwork(item.id, 'hero', undefined, [cache]);
    assert.ok(hero?.file.includes(item.mpAppId), `${item.id} hero art should resolve from MP AppID ${item.mpAppId}`);
    const logo = await findArtwork(item.id, 'logo', undefined, [cache]);
    assert.ok(logo?.file.includes(item.mpAppId), `${item.id} logo art should resolve from MP AppID ${item.mpAppId}`);
  }
});

test('non-English Steam zone subfolders are discovered for CoD4, MW2, and MW3 maps', async t => {
  const root = await temporary(t);
  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = path.join(root, 'local');
  t.after(() => { if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = previousLocalAppData; });
  const put = async file => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, ''); };

  const cod4 = path.join(root, 'cod4');
  await put(path.join(cod4, 'zone', 'french', 'mp_crash.ff'));
  await put(path.join(cod4, 'zone', 'french', 'mp_crash_load.ff'));
  assert.deepEqual(await scanMaps(profileFor('cod4'), cod4), ['mp_crash']);

  const mw2 = path.join(root, 'mw2');
  await put(path.join(mw2, 'zone', 'german', 'mp_rust.ff'));
  await put(path.join(mw2, 'zone', 'german', 'mp_rust_load.ff'));
  await put(path.join(mw2, 'zone', 'iw4x', 'x86', 'spanish', 'mp_terminal.ff'));
  await put(path.join(mw2, 'zone', 'iw4x', 'x86', 'spanish', 'mp_terminal_load.ff'));
  assert.deepEqual(await scanMaps(profileFor('mw2'), mw2), ['mp_rust', 'mp_terminal']);

  const mw3 = path.join(root, 'mw3');
  await put(path.join(mw3, 'zone', 'polish', 'mp_dome.ff'));
  await put(path.join(mw3, 'zone', 'polish', 'mp_dome_load.ff'));
  assert.deepEqual(await scanMaps(profileFor('mw3'), mw3), ['mp_dome']);
});

test('missing or damaged MW3/BO2 mode files can still list, preview, restore, and prune backups', async t => {
  const root = await temporary(t);
  const gameDir = path.join(root, 'bo2');
  const modeFile = path.join(gameDir, 'main', 'gamesettings', 'dom.cfg');
  await fs.mkdir(path.dirname(modeFile), { recursive: true });
  await fs.writeFile(path.join(gameDir, 't6mp.exe'), '');
  await fs.writeFile(modeFile, 'set_gametype dom\ngts timelimit 10\n');

  const manager = new ServerManager(path.join(root, 'settings.json'), () => {});
  manager.data.games.bo2 = { gamePath: gameDir };
  // Create a real config.cjs backup by performing one edit.
  await saveConfig(modeFile, { timelimit: '15' }, { id: 'bo2', target: 'mode', mode: 'dom', root: gameDir });

  // Delete the live mode file: recovery flow must still list and restore it.
  await fs.unlink(modeFile);
  const backupsMissing = await manager.listConfigBackups('bo2', 'mode', 'dom');
  assert.equal(backupsMissing.length, 1);
  const previewMissing = await manager.previewConfigRestore('bo2', 'mode', 'dom', backupsMissing[0].id);
  assert.equal(previewMissing.summary.missing, true);
  await manager.restoreConfigBackup('bo2', 'mode', 'dom', backupsMissing[0].id, previewMissing.token);
  assert.match(await fs.readFile(modeFile, 'utf8'), /gts timelimit 10/);

  // Damage the live mode file so modeOptions() excludes it: backup listing & restore must still work.
  await fs.writeFile(modeFile, 'gts timelimit "unterminated\n');
  const backupsDamaged = await manager.listConfigBackups('bo2', 'mode', 'dom');
  assert.equal(backupsDamaged.length, 1);
  const previewDamaged = await manager.previewConfigRestore('bo2', 'mode', 'dom', backupsDamaged[0].id);
  assert.equal(previewDamaged.summary.changed, true);
  await manager.restoreConfigBackup('bo2', 'mode', 'dom', backupsDamaged[0].id, previewDamaged.token);
  assert.match(await fs.readFile(modeFile, 'utf8'), /gts timelimit 10/);
});

test('running server keeps its launchPath and pathSource even if Steam detection changes', async t => {
  const root = await temporary(t);
  const steamDir = path.join(root, 'cod4-original');
  const movedDir = path.join(root, 'cod4-moved');
  for (const dir of [steamDir, movedDir]) {
    await fs.mkdir(path.join(dir, 'main'), { recursive: true });
    await fs.mkdir(path.join(dir, 'mods', 'mp_bots'), { recursive: true });
    await fs.mkdir(path.join(dir, 'zone', 'english'), { recursive: true });
    await fs.writeFile(path.join(dir, 'iw3mp.exe'), '');
    await fs.writeFile(path.join(dir, 'Cod4R-DedRun.exe'), '');
    await fs.writeFile(path.join(dir, 'main', 'botserver.cfg'), 'set sv_hostname "Test"\n');
    await fs.writeFile(path.join(dir, 'mods', 'mp_bots', 'z_svr_bots.iwd'), '');
    await fs.writeFile(path.join(dir, 'zone', 'english', 'mp_crash.ff'), '');
    await fs.writeFile(path.join(dir, 'zone', 'english', 'mp_crash_load.ff'), '');
  }

  let child;
  spawnImpl = () => {
    child = Object.assign(new EventEmitter(), {
      pid: 9876, exitCode: null, signalCode: null,
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  execImpl = (_file, _args, _opts, callback) => callback(null, '', '');
  t.after(() => { spawnImpl = () => { throw new Error('Unexpected spawn'); }; execImpl = (_f, _a, _o, cb) => cb(null, '[]', ''); });

  const manager = new ServerManager(path.join(root, 'settings.json'), () => {});
  manager.detected = { steamPath: root, libraries: [root], games: { cod4: { gamePath: steamDir, installed: true } } };
  await manager.start('cod4');
  assert.equal(await manager.gamePath('cod4'), steamDir);
  assert.equal(manager.instances.get('cod4').launchPath, steamDir);
  assert.equal(manager.instances.get('cod4').pathSource, 'steam');

  // Simulate Steam detection changing while the server remains running.
  manager.detected = { steamPath: root, libraries: [root], games: { cod4: { gamePath: movedDir, installed: true } } };
  assert.equal(await manager.gamePath('cod4'), steamDir);
  assert.equal((await manager.check('cod4')).pathSource, 'steam');

  // Verify Cod4R interactive console command while running.
  let received = '';
  child.stdin.on('data', chunk => { received += chunk.toString('utf8'); });
  assert.equal(await manager.sendConsoleCommand('cod4', 'status'), true);
  assert.equal(received, 'status\n');
  await assert.rejects(manager.sendConsoleCommand('cod4', 'status\nquit'), /printable single-line/);
  await assert.rejects(manager.sendConsoleCommand('mw2', 'status'), /only supported for CoD4/);

  // Cleanly close the fake child so no listeners remain.
  child.exitCode = 0;
  child.emit('close', 0, null);
});

test('redactLog preserves plain English messages while still redacting bare credential commands', () => {
  assert.equal(redactLog('Plutonium server key is not available.'), 'Plutonium server key is not available.');
  assert.equal(redactLog('The saved key file (keys.json) is damaged.'), 'The saved key file (keys.json) is damaged.');
  assert.equal(redactLog('Authentication failed on master server.'), 'Authentication failed on master server.');
  assert.equal(redactLog('key secret-value-123'), 'key [REDACTED]');
  assert.equal(redactLog('console: rcon_password mypass; sv_hostname Hi'), 'console: rcon_password [REDACTED]; sv_hostname Hi');
  assert.equal(redactLog(';sv_adminguid 0123456789abcdef'), ';sv_adminguid [REDACTED]');
  assert.equal(redactLog('+key my-key-token'), '+key [REDACTED]');
});

test('local UDP getinfo query parses live server info, strips CoD colors, and verifies challenge', async t => {
  assert.equal(stripColorCodes('^2bot^7LAN^1d ^3Server'), 'botLANd Server');
  assert.equal(parseInfoResponse(Buffer.from('invalid'), 'abc'), null);

  const server = dgram.createSocket('udp4');
  await new Promise(resolve => server.bind(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;

  server.on('message', (msg, rinfo) => {
    const text = msg.subarray(4).toString('ascii');
    const challenge = text.split(' ')[1] || '';
    const reply = Buffer.concat([
      Buffer.from([0xff, 0xff, 0xff, 0xff]),
      Buffer.from(`infoResponse\n\\challenge\\${challenge}\\hostname\\^2botLANd ^7Server\\mapname\\mp_crash\\gametype\\dom\\clients\\14\\sv_maxclients\\18`, 'latin1'),
    ]);
    server.send(reply, rinfo.port, rinfo.address);
  });

  const info = await queryLocalServer(port, { timeoutMs: 1000 });
  assert.ok(info);
  assert.equal(info.hostname, 'botLANd Server');
  assert.equal(info.mapname, 'mp_crash');
  assert.equal(info.gametype, 'dom');
  assert.equal(info.clients, 14);
  assert.equal(info.maxClients, 18);
});

test('batched firewallStatusAll evaluates all six games in one PowerShell call', async t => {
  const root = await temporary(t);
  let calls = 0;
  execImpl = (_file, _args, _opts, callback) => {
    calls++;
    const payload = [
      {
        displayName: 'botLANd CoD4 UDP', group: 'botLANd.ServerManager',
        description: 'Managed by botLANd Server Manager (UDP)', source: 'Local',
        enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Any',
        protocol: 'UDP', localPort: ['28962'], remotePort: ['Any'],
        localAddress: ['Any'], remoteAddress: ['LocalSubnet'], program: 'Any', service: 'Any',
      },
      {
        displayName: 'botLANd BO1 UDP', group: 'botLANd.ServerManager',
        description: 'Managed by botLANd Server Manager (UDP)', source: 'Local',
        enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Any',
        protocol: 'UDP', localPort: ['28961'], remotePort: ['Any'],
        localAddress: ['Any'], remoteAddress: ['Any'], program: 'Any', service: 'Any',
      },
    ];
    callback(null, JSON.stringify(payload), '');
  };
  t.after(() => { execImpl = (_f, _a, _o, cb) => cb(null, '[]', ''); });

  const manager = new ServerManager(path.join(root, 'settings.json'), () => {});
  const all = await manager.firewallStatusAll();
  assert.equal(calls, 1);
  assert.equal(all.cod4.state, 'lan');
  assert.equal(all.cod4.managed, true);
  assert.equal(all.bo1.state, 'any');
  assert.equal(all.bo1.managed, true);
  assert.equal(all.mw2.state, 'missing');
});

test('window-state persists zoomFactor clamped within safe bounds, and settings persist desktop preferences', async t => {
  const root = await temporary(t);
  const stateFile = path.join(root, 'window-state.json');
  const display = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
  assert.equal(writeWindowState(stateFile, { x: 100, y: 100, width: 1200, height: 800, maximized: false, zoomFactor: 1.25 }), true);
  assert.equal(readWindowState(stateFile, display).zoomFactor, 1.25);
  assert.equal(writeWindowState(stateFile, { x: 100, y: 100, width: 1200, height: 800, maximized: false, zoomFactor: 99 }), true);
  assert.equal(readWindowState(stateFile, display).zoomFactor, 3);

  const settings = path.join(root, 'settings.json');
  const manager = new ServerManager(settings, () => {}, { detectInstallations: async () => ({ steamPath: '', libraries: [], games: {} }) });
  let broadcasts = 0;
  manager.broadcastState = async () => { broadcasts++; };
  await manager.rescanInstallations({ broadcast: false });
  assert.equal(broadcasts, 0, 'pre-window startup rescan should not waste a broadcast');
  await manager.setMinimizeToTray(true);
  await manager.setCrashNotifications(true);
  const reloaded = new ServerManager(settings, () => {});
  await reloaded.initialize();
  const snap = await reloaded.snapshot();
  assert.equal(snap.minimizeToTray, true);
  assert.equal(snap.crashNotifications, true);
});

test('IPC payload validator exhaustively rejects unknown actions and validates new desktop actions', () => {
  assert.throws(() => validatePayload('notARealAction', {}), /Unknown action/);
  assert.doesNotThrow(() => validatePayload('firewallStatusAll', {}));
  assert.doesNotThrow(() => validatePayload('openReleases', {}));
  assert.doesNotThrow(() => validatePayload('queryServer', { id: 'cod4' }));
  assert.doesNotThrow(() => validatePayload('revealDocument', { id: 'cod4', target: 'base' }));
  assert.doesNotThrow(() => validatePayload('sendConsoleCommand', { id: 'cod4', command: 'status' }));
  assert.doesNotThrow(() => validatePayload('setMinimizeToTray', { enabled: true }));
  assert.doesNotThrow(() => validatePayload('setCrashNotifications', { enabled: false }));
  assert.throws(() => validatePayload('sendConsoleCommand', { id: 'cod4', command: 'x'.repeat(300) }), /Invalid console command/);
  assert.throws(() => validatePayload('setMinimizeToTray', { enabled: 'yes' }), /Invalid tray setting/);
});
