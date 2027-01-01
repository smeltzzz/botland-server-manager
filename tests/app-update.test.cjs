const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const { AppUpdater, RELEASE_API, compareVersions, selectInstaller, downloadInstaller } = require('../electron/app-update.cjs');

const installerName = 'botLANd.Server.Manager.Setup.1.2.44.exe';
const installerUrl = `https://github.com/smeltzzz/botland-server-manager/releases/download/v1.2.44/${installerName}`;
const bytes = Buffer.from('synthetic botLANd installer');
const sha256 = createHash('sha256').update(bytes).digest('hex');

function release(overrides = {}) {
  return {
    tag_name: 'v1.2.44',
    assets: [
      { name: 'botLANd.Server.Manager.1.2.44.exe', size: 12, digest: `sha256:${'0'.repeat(64)}`, browser_download_url: 'https://github.com/smeltzzz/botland-server-manager/releases/download/v1.2.44/botLANd.Server.Manager.1.2.44.exe' },
      { name: installerName, size: bytes.length, digest: `sha256:${sha256}`, browser_download_url: installerUrl },
    ],
    ...overrides,
  };
}
function json(value, status = 200) { return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }); }
function binary(value, status = 200, headers = {}) { return new Response(value, { status, headers }); }
async function temp(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'botland-app-update-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}
test('version ordering and installer selection accept only the official NSIS asset', () => {
  assert.equal(compareVersions('1.2.44', '1.2.43'), 1);
  assert.equal(compareVersions('1.2.43', '1.2.43'), 0);
  assert.equal(compareVersions('1.2.43', '1.2.44'), -1);
  assert.equal(compareVersions('1.2.43', '1.2.43-beta.1'), 1);
  const selected = selectInstaller(release());
  assert.equal(selected.name, installerName);
  assert.equal(selected.sha256, sha256);
  const spaced = release({ assets: [{ ...release().assets[1], name: 'botLANd Server Manager Setup 1.2.44.exe', browser_download_url: `https://github.com/smeltzzz/botland-server-manager/releases/download/v1.2.44/${encodeURIComponent('botLANd Server Manager Setup 1.2.44.exe')}` }] });
  assert.equal(selectInstaller(spaced).name, 'botLANd Server Manager Setup 1.2.44.exe');
  assert.throws(() => selectInstaller(release({ assets: [release().assets[0]] })), /exactly one recognized botLANd installer/u);
  assert.throws(() => selectInstaller(release({ assets: [{ ...release().assets[1], digest: null }] })), /SHA-256 digest/u);
  assert.throws(() => selectInstaller(release({ assets: [{ ...release().assets[1], browser_download_url: 'https://evil.example/setup.exe' }] })), /not approved/u);
});

test('an unavailable or current release never creates a download', async t => {
  const root = await temp(t);
  let calls = 0;
  const unavailable = new AppUpdater({ currentVersion: '1.2.43', platform: 'linux', packaged: false, tempRoot: root, fetch: async () => { calls++; throw new Error('must not fetch'); } });
  assert.equal((await unavailable.check()).status, 'unavailable');
  assert.equal(calls, 0);
  const current = new AppUpdater({ currentVersion: '1.2.44', platform: 'win32', packaged: true, tempRoot: root,
    fetch: async url => { assert.equal(url, RELEASE_API); return json(release({ tag_name: 'v1.2.44', assets: [] })); } });
  const status = await current.check();
  assert.equal(status.status, 'current');
  assert.equal(status.updateAvailable, false);
  assert.equal((await current.prepare()).status, 'current');
  assert.equal(current.pendingFile(), null);
});

test('a newer release downloads and verifies only the installer before detached launch', async t => {
  const root = await temp(t);
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    if (url === RELEASE_API) return json(release());
    if (url === installerUrl) return binary(bytes);
    throw new Error(`Unexpected URL: ${url}`);
  };
  const launches = [];
  const updater = new AppUpdater({ currentVersion: '1.2.43', platform: 'win32', packaged: true, tempRoot: root, fetch: fetcher,
    spawnProcess: (file, args, options) => {
      launches.push({ file, args, options });
      const child = new EventEmitter();
      child.unref = () => {};
      child.kill = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    } });
  assert.equal((await updater.check()).status, 'available');
  const ready = await updater.prepare();
  assert.equal(ready.status, 'ready');
  const file = updater.pendingFile();
  assert.ok(file);
  assert.deepEqual(await fs.readFile(file), bytes);
  // Windows does not preserve POSIX permission bits on the downloaded file.
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await updater.launch()).status, 'launched');
  assert.equal(launches.length, 1);
  assert.equal(launches[0].file, file);
  assert.deepEqual(launches[0].args, []);
  assert.equal(launches[0].options.detached, true);
  assert.equal(launches[0].options.shell, false);
  assert.equal(requests.filter(request => request.url.includes('.Setup.')).length, 1);
  assert.equal(requests.some(request => request.url.includes('Manager.1.2.44.exe')), false, 'the portable asset is never downloaded');
});

test('an approved GitHub CDN redirect is downloaded once and a pending recheck is stable', async t => {
  const root = await temp(t);
  const cdnUrl = 'https://release-assets.githubusercontent.com/github-production-release-asset/test?signature=synthetic';
  const requests = [];
  const updater = new AppUpdater({ currentVersion: '1.2.43', platform: 'win32', packaged: true, tempRoot: root,
    fetch: async url => {
      requests.push(url);
      if (url === RELEASE_API) return json(release());
      if (url === installerUrl) return binary(null, 302, { location: cdnUrl });
      if (url === cdnUrl) return binary(bytes);
      throw new Error(`Unexpected URL: ${url}`);
    } });
  assert.equal((await updater.check()).status, 'available');
  assert.deepEqual(requests, [RELEASE_API], 'checking metadata must not download an EXE');
  assert.equal((await updater.prepare()).status, 'ready');
  const pending = updater.pendingFile();
  assert.equal((await updater.check()).status, 'ready');
  assert.equal(updater.pendingFile(), pending);
  assert.deepEqual(requests, [RELEASE_API, installerUrl, cdnUrl]);
  await updater.discardPending();
  assert.equal(updater.pendingFile(), null);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('botland-app-update-')), false);
});

test('the downloader rejects an unapproved asset before fetching and cleans up a timeout', async t => {
  const root = await temp(t);
  let fetched = false;
  const selected = selectInstaller(release());
  await assert.rejects(downloadInstaller({ ...selected, url: 'https://evil.example/setup.exe' }, {
    directory: root, fetcher: async () => { fetched = true; throw new Error('must not fetch'); },
  }), /not approved/u);
  assert.equal(fetched, false);

  await assert.rejects(downloadInstaller(selected, {
    directory: root,
    idleTimeoutMs: 20,
    totalTimeoutMs: 100,
    fetcher: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  }), /timed out/u);
  assert.deepEqual(await fs.readdir(root), []);
});

test('a digest mismatch or unapproved redirect cleans up and never launches', async t => {
  const root = await temp(t);
  const badRelease = release({ assets: [{ ...release().assets[1], digest: `sha256:${'0'.repeat(64)}` }] });
  const badHash = new AppUpdater({ currentVersion: '1.2.43', platform: 'win32', packaged: true, tempRoot: root,
    fetch: async url => url === RELEASE_API ? json(badRelease) : binary(bytes) });
  await badHash.check();
  await assert.rejects(badHash.prepare(), /SHA-256 digest/u);
  assert.equal(badHash.pendingFile(), null);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('botland-app-update-')), false);

  const redirected = new AppUpdater({ currentVersion: '1.2.43', platform: 'win32', packaged: true, tempRoot: root,
    fetch: async url => {
      if (url === RELEASE_API) return json(release());
      if (url === installerUrl) return binary(null, 302, { location: 'https://evil.example/setup.exe' });
      throw new Error('an unapproved redirect target was requested');
    } });
  await redirected.check();
  await assert.rejects(redirected.prepare(), /redirect/u);
  assert.equal(redirected.pendingFile(), null);
});
