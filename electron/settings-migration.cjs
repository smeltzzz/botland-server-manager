const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { constants } = require('node:fs');

async function migrateOne(source, target, io = fs) {
  let sourceStat;
  try { sourceStat = await io.lstat(source); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) throw new Error('Legacy settings must be a regular file before migration.');
  try {
    const existing = await io.lstat(target);
    if (!existing.isFile() || existing.isSymbolicLink()) throw new Error('Current settings destination must be a regular file.');
    return;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }

  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomUUID()}.migrate`);
  try {
    await io.copyFile(source, temporary, constants.COPYFILE_EXCL);
    const handle = await io.open(temporary, 'r+');
    try {
      const copied = await handle.stat();
      if (!copied.isFile() || copied.size !== sourceStat.size) throw new Error('Legacy settings changed during migration.');
      await handle.sync();
    } finally { await handle.close(); }
    const currentSource = await io.lstat(source);
    if (!currentSource.isFile() || currentSource.isSymbolicLink() || currentSource.size !== sourceStat.size || currentSource.mtimeMs !== sourceStat.mtimeMs
      || currentSource.ctimeMs !== sourceStat.ctimeMs || currentSource.dev !== sourceStat.dev || currentSource.ino !== sourceStat.ino) {
      throw new Error('Legacy settings changed during migration.');
    }
    // Hard-link publication is atomic and exclusive on the same volume: a crash
    // cannot leave a partially copied final file, and concurrent launches cannot
    // overwrite a destination another process already created.
    try { await io.link(temporary, target); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { await io.rm(temporary, { force: true }).catch(() => {}); }
}

async function migrateSettings(oldRoot, newRoot, io = fs) {
  const oldPath = path.resolve(oldRoot);
  const newPath = path.resolve(newRoot);
  if (process.platform === 'win32' ? oldPath.toLowerCase() === newPath.toLowerCase() : oldPath === newPath) return;
  await io.mkdir(newRoot, { recursive: true });
  for (const name of ['settings.json', 'keys.json', 'botwarfare-sources.json']) {
    await migrateOne(path.join(oldRoot, name), path.join(newRoot, name), io);
  }
}

module.exports = { migrateSettings, migrateOne };
