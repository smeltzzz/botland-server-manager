const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const RELEASE_API = 'https://api.github.com/repos/smeltzzz/botland-server-manager/releases/latest';
const RELEASE_REPOSITORY = 'smeltzzz/botland-server-manager';
const CDN_HOST = 'release-assets.githubusercontent.com';
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_INSTALLER_BYTES = 256 * 1024 * 1024;
const IDLE_TIMEOUT_MS = 30_000;
const TOTAL_TIMEOUT_MS = 15 * 60_000;
const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const DIGEST = /^sha256:([a-f0-9]{64})$/u;

function offline() { return new Error('Could not reach GitHub for the botLANd update. Check your connection and try again.'); }
function timedOut() { return new Error('The botLANd update timed out. Check your connection and try again.'); }
function invalidRelease(message = 'GitHub did not provide a valid botLANd release.') { return new Error(message); }

function versionParts(value) {
  if (typeof value !== 'string') return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/u.exec(value);
  if (!match) return null;
  const numbers = match.slice(1, 4).map(Number);
  if (!numbers.every(Number.isSafeInteger)) return null;
  return { numbers, prerelease: match[4] || '' };
}

function comparePrerelease(left, right) {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  const a = left.split('.');
  const b = right.split('.');
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    if (a[index] === undefined) return -1;
    if (b[index] === undefined) return 1;
    if (a[index] === b[index]) continue;
    const an = /^\d+$/u.test(a[index]);
    const bn = /^\d+$/u.test(b[index]);
    if (an && bn) return Number(a[index]) < Number(b[index]) ? -1 : 1;
    if (an !== bn) return an ? -1 : 1;
    return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  if (!a || !b) throw new Error('Invalid botLANd version.');
  for (let index = 0; index < 3; index++) {
    if (a.numbers[index] !== b.numbers[index]) return a.numbers[index] < b.numbers[index] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

function releaseVersion(tag) {
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(tag)) throw invalidRelease();
  return tag.slice(1);
}

// electron-builder has emitted both space-separated and dot-separated artifact
// names. Normalize only for identity comparison; the download URL still has to
// exactly match the API's asset URL.
function normalizedAssetName(value) {
  return value.toLowerCase().replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function selectInstaller(release) {
  if (!release || typeof release.tag_name !== 'string' || !Array.isArray(release.assets)) throw invalidRelease();
  const version = releaseVersion(release.tag_name);
  const expectedName = normalizedAssetName(`botLANd Server Manager Setup ${version}.exe`);
  const candidates = release.assets.filter(asset => asset && typeof asset.name === 'string' &&
    normalizedAssetName(asset.name) === expectedName);
  if (candidates.length !== 1) throw invalidRelease('The release does not contain exactly one recognized botLANd installer.');
  const asset = candidates[0];
  if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > MAX_INSTALLER_BYTES) {
    throw invalidRelease('The release installer has an invalid size.');
  }
  const digest = typeof asset.digest === 'string' ? DIGEST.exec(asset.digest) : null;
  if (!digest) throw invalidRelease('The release installer does not include a verified SHA-256 digest.');
  if (typeof asset.browser_download_url !== 'string') throw invalidRelease('The release installer has no download address.');
  const url = `https://github.com/${RELEASE_REPOSITORY}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`;
  if (asset.browser_download_url !== url) throw invalidRelease('The release installer address is not approved.');
  return { name: asset.name, url, size: asset.size, sha256: digest[1], tag: release.tag_name, version };
}

function validatedDownloadAsset(asset) {
  if (!asset || typeof asset !== 'object') throw invalidRelease();
  const checked = selectInstaller({ tag_name: asset.tag, assets: [{
    name: asset.name, size: asset.size,
    digest: typeof asset.sha256 === 'string' ? `sha256:${asset.sha256}` : null,
    browser_download_url: asset.url,
  }] });
  if (checked.url !== asset.url || checked.size !== asset.size || checked.sha256 !== asset.sha256) {
    throw invalidRelease('The botLANd installer metadata changed during download.');
  }
  return checked;
}

async function boundedText(response, maxBytes) {
  const declared = response.headers.get('content-length');
  if (declared !== null) {
    if (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || !Number.isSafeInteger(Number(declared)) || Number(declared) > maxBytes) {
      throw new Error('GitHub release metadata is too large.');
    }
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error('GitHub release metadata is too large.');
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (!(part.value instanceof Uint8Array)) throw new Error('Unreadable GitHub release metadata.');
      size += part.value.length;
      if (size > maxBytes) throw new Error('GitHub release metadata is too large.');
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    try { reader.releaseLock(); } catch { /* A cancelled response may retain the lock. */ }
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

async function fetchLatestRelease(fetcher) {
  if (typeof fetcher !== 'function') throw new TypeError('App update fetch must be a function.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetcher(RELEASE_API, { method: 'GET', redirect: 'manual', signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'botLANd-app-update', 'X-GitHub-Api-Version': '2022-11-28' } });
    } catch { throw controller.signal.aborted ? timedOut() : offline(); }
    if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      throw new Error('GitHub rate limit reached; try the app update check again later.');
    }
    if (response.status !== 200) throw offline();
    const text = await boundedText(response, MAX_METADATA_BYTES);
    let release;
    try { release = JSON.parse(text); } catch { throw invalidRelease(); }
    if (!release || typeof release !== 'object' || Array.isArray(release) || !Array.isArray(release.assets) || release.assets.length > 100) throw invalidRelease();
    releaseVersion(release.tag_name);
    return release;
  } finally { clearTimeout(timer); controller.abort(); }
}

function redirectUrl(location, current) {
  if (typeof location !== 'string' || !location || location.includes('\\')) throw new Error('Invalid botLANd update redirect.');
  let next;
  try { next = new URL(location, current); } catch { throw new Error('Invalid botLANd update redirect.'); }
  if (next.protocol !== 'https:' || next.port || next.username || next.password || next.hash) throw new Error('Invalid botLANd update redirect.');
  const currentUrl = new URL(current);
  if (currentUrl.hostname === CDN_HOST) throw new Error('The signed update address redirected again.');
  if (next.hostname === CDN_HOST) {
    if (!next.search || next.pathname === '/') throw new Error('Invalid signed update address.');
  } else if (next.hostname === 'github.com') {
    if (next.search || !next.pathname.startsWith(`/${RELEASE_REPOSITORY}/releases/download/`)) throw new Error('Invalid botLANd update redirect.');
  } else throw new Error('Invalid botLANd update redirect.');
  return next.href;
}

async function writeAll(handle, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset);
    if (!bytesWritten) throw new Error('Could not write the botLANd update installer.');
    offset += bytesWritten;
  }
}

async function downloadInstaller(asset, { fetcher, directory, onProgress = () => {},
  idleTimeoutMs = IDLE_TIMEOUT_MS, totalTimeoutMs = TOTAL_TIMEOUT_MS } = {}) {
  asset = validatedDownloadAsset(asset);
  if (typeof fetcher !== 'function') throw new TypeError('App update fetch must be a function.');
  if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1 || !Number.isSafeInteger(totalTimeoutMs) || totalTimeoutMs < idleTimeoutMs) {
    throw new RangeError('Invalid app update timeout.');
  }
  const controller = new AbortController();
  let idle;
  let overall;
  let reader;
  let handle;
  let expired = false;
  let finished = false;
  let succeeded = false;
  let file = null;
  let rejectTimeout;
  const timeout = new Promise((_, reject) => { rejectTimeout = reject; });
  const expire = () => {
    if (finished || expired) return;
    expired = true;
    controller.abort();
    try { if (reader) Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* The timeout still wins. */ }
    rejectTimeout(timedOut());
  };
  const touch = () => { clearTimeout(idle); idle = setTimeout(expire, idleTimeoutMs); };
  touch();
  overall = setTimeout(expire, totalTimeoutMs);

  const work = (async () => {
    let target = asset.url;
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      touch();
      let response;
      try {
        response = await fetcher(target, { method: 'GET', redirect: 'manual', signal: controller.signal,
          headers: { Accept: 'application/octet-stream', 'User-Agent': 'botLANd-app-update' } });
      } catch { throw expired ? timedOut() : offline(); }
      if (expired) throw timedOut();
      if (REDIRECTS.has(response.status)) {
        if (hops === MAX_REDIRECTS) throw new Error('Too many botLANd update redirects.');
        const next = redirectUrl(response.headers.get('location'), target);
        try { if (response.body) await response.body.cancel(); } catch { /* The redirect is already unsafe to reuse. */ }
        target = next;
        continue;
      }
      if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
        throw new Error('GitHub rate limit reached; try the app update download again later.');
      }
      if (response.status !== 200 || !response.body || typeof response.body.getReader !== 'function') throw offline();
      const declared = response.headers.get('content-length');
      if (declared !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || Number(declared) !== asset.size)) {
        throw new Error('The downloaded botLANd installer has an unexpected size.');
      }
      reader = response.body.getReader();
      file = path.join(directory, 'botland-setup.exe');
      handle = await fs.open(file, 'wx', 0o600);
      if (expired) throw timedOut();
      const hash = createHash('sha256');
      let size = 0;
      try {
        while (true) {
          let part;
          try { part = await reader.read(); } catch { throw expired ? timedOut() : offline(); }
          if (expired) throw timedOut();
          if (part.done) break;
          if (!(part.value instanceof Uint8Array)) throw new Error('Unreadable botLANd update download.');
          touch();
          const chunk = Buffer.from(part.value);
          size += chunk.length;
          if (size > asset.size) throw new Error('The downloaded botLANd installer exceeds its declared size.');
          await writeAll(handle, chunk);
          hash.update(chunk);
          try { onProgress({ received: size, total: asset.size }); } catch { /* Progress is advisory only. */ }
        }
        if (size !== asset.size) throw new Error('The downloaded botLANd installer is incomplete.');
        if (hash.digest('hex') !== asset.sha256) throw new Error('The downloaded botLANd installer did not match its verified SHA-256 digest. Nothing was installed.');
        await handle.sync();
        if (expired) throw timedOut();
        await handle.close();
        handle = null;
        succeeded = true;
        return { file, size, sha256: asset.sha256 };
      } finally {
        if (handle) await handle.close().catch(() => {});
        handle = null;
        if (reader) {
          const current = reader;
          reader = undefined;
          try { current.releaseLock(); } catch { /* A cancelled read may retain the lock. */ }
        }
      }
    }
    throw new Error('Too many botLANd update redirects.');
  })();

  try {
    const result = await Promise.race([work, timeout]);
    finished = true;
    return result;
  } catch (error) {
    finished = true;
    throw error;
  } finally {
    finished = true;
    clearTimeout(idle);
    clearTimeout(overall);
    controller.abort();
    if (handle) await handle.close().catch(() => {});
    if (reader) {
      try { await reader.cancel(); } catch { /* Already closed. */ }
      try { reader.releaseLock(); } catch { /* Already released. */ }
    }
    if (!succeeded && file) await fs.rm(file, { force: true }).catch(() => {});
  }
}

function launchInstaller(file, spawnProcess) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess(file, [], { cwd: path.dirname(file), detached: true, stdio: 'ignore', shell: false, windowsHide: false });
    } catch { reject(new Error('The botLANd installer could not be started.')); return; }
    // Detach immediately: Electron may exit before the asynchronous spawn
    // event, and the verified installer must still be allowed to continue.
    try { child.unref(); } catch { /* Best effort on partial process doubles. */ }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* The process may already have exited. */ }
      reject(new Error('The botLANd installer did not start in time.'));
    }, 10_000);
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.unref(); } catch { /* Detached process cleanup is best effort. */ }
      resolve();
    });
    child.once('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('The botLANd installer could not be started.'));
    });
    child.once('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('The botLANd installer exited before it could start.'));
    });
  });
}

class AppUpdater {
  constructor({ currentVersion, platform = process.platform, packaged = false, tempRoot = os.tmpdir(),
    fetch: fetcher = globalThis.fetch, spawnProcess = spawn } = {}) {
    this.currentVersion = currentVersion;
    this.platform = platform;
    this.packaged = packaged;
    this.tempRoot = tempRoot;
    this.fetcher = fetcher;
    this.spawnProcess = spawnProcess;
    this.release = null;
    this.pending = null;
    this.operation = null;
    this.state = { status: 'idle', currentVersion, latestVersion: null, updateAvailable: false, error: null, releaseUrl: null, progress: null };
  }

  status() {
    return { ...this.state, progress: this.state.progress ? { ...this.state.progress } : null };
  }

  pendingFile() { return this.pending?.file || null; }

  check() {
    if (this.operation) return this.operation;
    // A verified download belongs to the release that produced it. Do not
    // replace it with different metadata behind the user's back.
    if (this.pending) return Promise.resolve(this.status());
    this.operation = this.#check().finally(() => { this.operation = null; });
    return this.operation;
  }

  async #check() {
    if (!this.packaged || this.platform !== 'win32') {
      this.release = null;
      this.state = { ...this.state, status: 'unavailable', updateAvailable: false, error: 'In-app updates require the installed Windows app.', progress: null };
      return this.status();
    }
    this.state = { ...this.state, status: 'checking', error: null, progress: null };
    try {
      const release = await fetchLatestRelease(this.fetcher);
      const version = releaseVersion(release.tag_name);
      if (compareVersions(version, this.currentVersion) <= 0) {
        this.release = null;
        this.state = { ...this.state, status: 'current', latestVersion: version, updateAvailable: false, error: null,
          releaseUrl: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(release.tag_name)}`, progress: null };
        return this.status();
      }
      const installer = selectInstaller(release);
      this.release = { tag: release.tag_name, version, installer };
      this.state = { ...this.state, status: 'available', latestVersion: version, updateAvailable: true, error: null,
        releaseUrl: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(release.tag_name)}`, progress: null };
    } catch (error) {
      this.release = null;
      this.state = { ...this.state, status: 'error', updateAvailable: false, error: error.message || 'Could not check for botLANd updates.', progress: null };
    }
    return this.status();
  }

  async prepare() {
    if (this.operation) throw new Error('Wait for the current botLANd update operation to finish.');
    if (this.pending) return this.status();
    if (!this.release) {
      await this.check();
      if (!this.release) return this.status();
    }
    this.operation = this.#download().finally(() => { this.operation = null; });
    return this.operation;
  }

  async #download() {
    if (!this.release) throw new Error('No botLANd update is ready to download.');
    this.state = { ...this.state, status: 'downloading', error: null, progress: { received: 0, total: this.release.installer.size } };
    let directory;
    try {
      directory = await fs.mkdtemp(path.join(this.tempRoot, 'botland-app-update-'));
      const downloaded = await downloadInstaller(this.release.installer, { fetcher: this.fetcher, directory,
        onProgress: progress => { this.state = { ...this.state, progress }; } });
      this.pending = { ...downloaded, directory, version: this.release.version };
      this.state = { ...this.state, status: 'ready', error: null, progress: null };
      return this.status();
    } catch (error) {
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
      this.state = { ...this.state, status: 'error', error: error.message || 'Could not download the botLANd update.', progress: null };
      throw error;
    }
  }

  async launch() {
    if (!this.pending) throw new Error('No verified botLANd update is ready to install.');
    await launchInstaller(this.pending.file, this.spawnProcess);
    this.pending = null;
    this.state = { ...this.state, status: 'launched', error: null, progress: null };
    return this.status();
  }

  async discardPending() {
    const pending = this.pending;
    this.pending = null;
    this.release = null;
    this.state = { ...this.state, status: 'idle', updateAvailable: false, error: null, progress: null };
    if (pending) await fs.rm(pending.directory, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { AppUpdater, compareVersions, releaseVersion, selectInstaller, downloadInstaller, launchInstaller,
  RELEASE_API, MAX_INSTALLER_BYTES };
