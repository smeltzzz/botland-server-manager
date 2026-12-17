const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const gameIds = new Set(['waw', 'bo1', 'mw3', 'bo2']);
const maxFileBytes = 64 * 1024;
const maxCipherBytes = 16 * 1024;
const invalidStore = 'Stored server keys are unavailable.';

// Failure reasons are safe to publish: 'damaged' (keys.json is unreadable or
// malformed), 'unreadable' (an entry cannot be decrypted, e.g. it was written
// under another Windows profile) and 'encryption-unavailable'.
function storeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function validId(id) {
  if (typeof id !== 'string' || !gameIds.has(id)) throw new Error('Invalid Plutonium game ID.');
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeCipher(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxCipherBytes * 4 / 3 + 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw storeError(invalidStore, 'damaged');
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > maxCipherBytes || bytes.toString('base64') !== value) throw storeError(invalidStore, 'damaged');
  return bytes;
}

async function decryptKey(safeStorage, stored) {
  const bytes = decodeCipher(stored);
  try {
    const result = await safeStorage.decryptStringAsync(bytes);
    const key = result?.result;
    const shouldReEncrypt = result?.shouldReEncrypt === true;
    if (typeof key !== 'string' || !key) throw new Error(invalidStore);
    return { value: key, shouldReEncrypt };
  } catch {
    // Well-formed ciphertext that this Windows profile cannot decrypt.
    throw storeError(invalidStore, 'unreadable');
  } finally {
    bytes.fill(0);
  }
}

// Instantiate in Electron's main process with a file path under
// app.getPath('userData') and Electron's safeStorage. Never pass get() results
// through IPC or state snapshots.
class KeyStore {
  constructor(filePath, safeStorage) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('A private absolute key-store path is required.');
    const asyncProvider = !!safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function' &&
      typeof safeStorage.encryptStringAsync === 'function' && typeof safeStorage.decryptStringAsync === 'function';
    // Electron 47 removes the synchronous safeStorage API; only the async API is
    // used. Without it the store fails closed (encryption unavailable).
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.asyncProvider = asyncProvider;
    this.queue = Promise.resolve();
    // Cache verified presence by exact file digest so snapshots do not run
    // four DPAPI decryptions on every poll, while even a same-millisecond
    // 1-bit tamper invalidates immediately. Never stores plaintext keys.
    this.presenceCache = { digest: null, present: new Set() };
  }

  // Fail closed rather than using safeStorage's unencrypted fallback (including
  // on Windows when no user encryption provider is available).
  async requireEncryption() {
    let available = false;
    if (this.asyncProvider) {
      try {
        available = (await this.safeStorage.isAsyncEncryptionAvailable()) === true;
      } catch { /* unavailable */ }
    }
    if (!available) throw storeError('Secure key storage is unavailable.', 'encryption-unavailable');
  }

  run(work) {
    const pending = this.queue.then(work);
    this.queue = pending.then(() => {}, () => {});
    return pending;
  }

  async readWithDigest() {
    let body;
    try {
      const info = await fs.lstat(this.filePath);
      if (!info.isFile() || info.size > maxFileBytes) throw new Error(invalidStore);
      body = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { keys: {}, digest: 'missing' };
      throw storeError(invalidStore, 'damaged');
    }
    try {
      if (Buffer.byteLength(body, 'utf8') > maxFileBytes) throw new Error(invalidStore);
      const document = JSON.parse(body);
      if (!plainObject(document) || document.version !== 1 || !plainObject(document.keys) ||
          Object.keys(document).some(key => !['version', 'keys'].includes(key))) throw new Error(invalidStore);
      for (const [id, value] of Object.entries(document.keys)) {
        validId(id);
        decodeCipher(value);
      }
      const digest = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
      return { keys: document.keys, digest };
    } catch {
      // Neither malformed file content nor decryptor exceptions should reach UI/logs.
      throw storeError(invalidStore, 'damaged');
    }
  }

  async read() {
    return (await this.readWithDigest()).keys;
  }

  invalidatePresenceCache() {
    this.presenceCache = { digest: null, present: new Set() };
  }

  // Recovery for a keys.json that can never be read again: keep the bad file
  // beside the store under a new name (never deleted) so fresh keys can be saved.
  // Returns the new file name, or null when the file is readable and was left alone.
  async resetDamaged() {
    return this.run(async () => {
      try {
        await this.read();
        return null;
      } catch (error) {
        if (error.code !== 'damaged') throw error;
      }
      const name = `${path.basename(this.filePath)}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await fs.rename(this.filePath, path.join(path.dirname(this.filePath), name));
      this.invalidatePresenceCache();
      return name;
    });
  }

  async write(keys) {
    const body = JSON.stringify({ version: 1, keys });
    if (Buffer.byteLength(body, 'utf8') > maxFileBytes) throw new Error(invalidStore);
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temp = `${this.filePath}.${crypto.randomUUID()}.tmp`;
    let handle;
    try {
      handle = await fs.open(temp, 'wx', 0o600);
      await handle.writeFile(body, 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await fs.rename(temp, this.filePath);
      this.invalidatePresenceCache();
    } finally {
      if (handle) await handle.close().catch(() => {});
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  }

  async save(id, key) {
    validId(id);
    if (typeof key !== 'string' || !key || key.length > 4096 || /[\x00-\x1f\x7f]/.test(key) || !key.trim()) {
      throw new Error('Invalid server key.');
    }
    return this.run(async () => {
      await this.requireEncryption();
      const keys = await this.read();
      let cipher;
      try {
        cipher = await this.safeStorage.encryptStringAsync(key);
        // A misconfigured/mock provider must not accidentally persist the input.
        if (!Buffer.isBuffer(cipher) || !cipher.length || cipher.length > maxCipherBytes || cipher.toString('utf8') === key) {
          throw new Error('Invalid ciphertext.');
        }
        keys[id] = cipher.toString('base64');
      } catch {
        throw new Error('Could not encrypt server key.');
      }
      await this.write(keys);
    });
  }

  async has(id) {
    validId(id);
    return this.run(async () => {
      await this.requireEncryption();
      const { keys, digest } = await this.readWithDigest();
      if (this.presenceCache.digest !== digest) {
        this.presenceCache = { digest, present: new Set() };
      }
      const stored = keys[id];
      if (stored === undefined) return false;
      if (this.presenceCache.present.has(id)) return true;
      await decryptKey(this.safeStorage, stored);
      this.presenceCache.present.add(id);
      return true;
    });
  }

  // Backend only: callers must never return this value through preload/IPC.
  async get(id) {
    validId(id);
    return this.run(async () => {
      await this.requireEncryption();
      const stored = (await this.read())[id];
      if (stored === undefined) return null;
      const { value, shouldReEncrypt } = await decryptKey(this.safeStorage, stored);
      if (shouldReEncrypt) {
        // The OS asked for fresh wrapping (key rotation). Re-wrap this key so it
        // stays readable later; a failure here must not lose the usable value.
        try {
          const keys = await this.read();
          const cipher = await this.safeStorage.encryptStringAsync(value);
          if (Buffer.isBuffer(cipher) && cipher.length && cipher.length <= maxCipherBytes) {
            keys[id] = cipher.toString('base64');
            await this.write(keys);
          }
        } catch { /* Keep serving the decrypted key. */ }
      }
      return value;
    });
  }

  async remove(id) {
    validId(id);
    return this.run(async () => {
      await this.requireEncryption();
      const keys = await this.read();
      if (!Object.hasOwn(keys, id)) return false;
      delete keys[id];
      await this.write(keys);
      return true;
    });
  }
}

module.exports = { KeyStore };
