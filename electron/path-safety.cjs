const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_CONFIG_BYTES = 8 * 1024 * 1024;

function isWithin(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * Require a target to remain beneath a selected root without following links in
 * any child component. The selected root itself may be a junction: Steam games
 * are commonly moved and re-exposed through one.
 */
async function assertSafeDescendant(root, target, { allowMissingLeaf = false, rejectHardLinks = false } = {}) {
  if (typeof root !== 'string' || typeof target !== 'string' || !isWithin(root, target)) {
    throw new Error('The requested file is not inside the selected game folder.');
  }
  const realRoot = await fs.realpath(root);
  const rootStat = await fs.stat(realRoot);
  if (!rootStat.isDirectory()) throw new Error('The selected game folder is not a directory.');
  const relative = path.relative(path.resolve(root), path.resolve(target));
  const segments = relative.split(path.sep).filter(Boolean);
  let current = realRoot;
  for (let index = 0; index < segments.length; index++) {
    current = path.join(current, segments[index]);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (allowMissingLeaf && error.code === 'ENOENT') {
        return { root: realRoot, target: path.join(realRoot, ...segments), missing: true };
      }
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error('The game path contains a symbolic link or junction. Replace it with a regular file or folder before continuing.');
    if (index < segments.length - 1) {
      if (!stat.isDirectory()) throw new Error('A parent of the requested file is not a directory.');
    } else if (!stat.isFile() || (rejectHardLinks && stat.nlink > 1)) {
      throw new Error('The requested config must be a regular, unlinked file.');
    }
    // lstat alone does not identify every Windows reparse point. Resolve each
    // existing component and require the resolved location to match its path.
    const resolved = await fs.realpath(current);
    const expected = path.resolve(current);
    if ((process.platform === 'win32' ? resolved.toLowerCase() : resolved) !== (process.platform === 'win32' ? expected.toLowerCase() : expected)) {
      throw new Error('The game path contains a symbolic link or junction. Replace it with a regular file or folder before continuing.');
    }
  }
  return { root: realRoot, target: current, missing: false };
}

async function ensureSafeDirectory(root, directory) {
  const resolvedRoot = await fs.realpath(root);
  const relative = path.relative(path.resolve(root), path.resolve(directory));
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('The requested directory is outside the selected game folder.');
  let current = resolvedRoot;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try { await fs.mkdir(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('The game path contains a symbolic link or junction. Replace it with a regular folder before continuing.');
    const resolved = await fs.realpath(current);
    const expected = path.resolve(current);
    if ((process.platform === 'win32' ? resolved.toLowerCase() : resolved) !== (process.platform === 'win32' ? expected.toLowerCase() : expected)) {
      throw new Error('The game path contains a symbolic link or junction. Replace it with a regular folder before continuing.');
    }
  }
  return current;
}

async function readFileBounded(file, maxBytes = MAX_CONFIG_BYTES) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('The requested file is not a regular file.');
    if (stat.size > maxBytes) throw new Error(`Config file exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MiB safety limit.`);
    const chunks = [];
    let total = 0;
    while (total <= maxBytes) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, maxBytes + 1 - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > maxBytes) throw new Error(`Config file exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MiB safety limit.`);
      chunks.push(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks, total);
  } finally { await handle.close(); }
}

module.exports = { MAX_CONFIG_BYTES, assertSafeDescendant, ensureSafeDirectory, readFileBounded };
