const fs = require('node:fs/promises');
const path = require('node:path');
const { profileFor } = require('./profiles.cjs');
const { readFileBounded } = require('./path-safety.cjs');
const { assertBoundedArtwork } = require('./image-dimensions.cjs');

const MAX_ARTWORK_BYTES = 6_000_000;

// Images are loaded from the user's own Steam cache, never shipped with the app.
// Primary AppIDs are kept for compatibility; steamAppIds includes both
// Multiplayer and Singleplayer Steam AppIDs because Call of Duty splits them.
const appIds = { cod4: '7940', waw: '10090', mw2: '10180', bo1: '42700', mw3: '42690', bo2: '202970' };
const steamAppIds = {
  cod4: ['7940'],
  waw: ['10090'],
  mw2: ['10190', '10180'],
  bo1: ['42710', '42700'],
  mw3: ['42690', '42680', '42750'],
  bo2: ['202990', '202970'],
};
// Server cards and the game page header are both wide banners, so the "cover"
// uses Steam's wide hero art (falling back to the store header) rather than the
// tall 600x900 box art, which crops badly in a short, wide card. The logo is a
// transparent PNG laid over either image.
const fileNames = {
  hero: ['library_hero.jpg', 'header.jpg'],
  cover: ['library_hero.jpg', 'header.jpg', 'library_600x900.jpg'],
  logo: ['logo.png'],
};
function cacheRoots(extraRoots = []) {
  return [...new Set([
    ...extraRoots.filter(root => typeof root === 'string' && root),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Steam', 'appcache', 'librarycache'),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Steam', 'appcache', 'librarycache'),
    'C:\\Program Files (x86)\\Steam\\appcache\\librarycache',
  ].filter(Boolean))];
}
/** @param {Buffer} buffer @returns {'image/jpeg'|'image/png'|'image/webp'|null} */
function mimeFor(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
// Validate an image without encoding it. The renderer is served the bytes over
// the artwork protocol, so nothing here needs a base64 copy in memory.
async function imageMeta(file) {
  try {
    // Keep aliases/casing of one source from becoming separate cache identities.
    file = await fs.realpath(file);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_ARTWORK_BYTES || stat.size < 12) return null;
    const handle = await fs.open(file, 'r');
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.size !== stat.size || opened.mtimeMs !== stat.mtimeMs || opened.ctimeMs !== stat.ctimeMs) return null;
      const head = Buffer.alloc(12);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      const mime = mimeFor(head.subarray(0, bytesRead));
      return mime ? { file, mime, size: opened.size, mtimeMs: opened.mtimeMs, ctimeMs: opened.ctimeMs } : null;
    } finally { await handle.close(); }
  } catch { return null; }
}
// Explicitly selected images get an early, bounded dimension check so the user
// gets a useful picker error instead of a broken artwork URL later. Steam cache
// discovery remains lightweight; the production artwork cache validates again
// immediately before serving or decoding the actual bytes.
async function validateArtwork(file) {
  try {
    const bytes = await readFileBounded(file, MAX_ARTWORK_BYTES);
    const mime = mimeFor(bytes);
    if (!mime) return null;
    const { width, height } = assertBoundedArtwork(bytes, mime);
    return { mime, width, height };
  } catch { return null; }
}
async function findArtwork(id, kind, override, extraRoots = []) {
  profileFor(id);
  if (!Object.hasOwn(fileNames, kind)) throw new Error('Unknown artwork type.');
  if (typeof override === 'string') {
    const image = await imageMeta(override);
    if (image) return image;
  }
  // The Steam install found by detection comes first; within one cache, the
  // best-suited image name wins over its fallbacks. Check the primary artwork
  // AppID first (Steam store assets usually live under the base/SP AppID), then
  // fall back to alternate MP/dedicated AppIDs for multiplayer-only installs.
  const candidateIds = [...new Set([appIds[id], ...(steamAppIds[id] || [])])];
  for (const root of cacheRoots(extraRoots)) {
    for (const appId of candidateIds) {
      const folder = path.join(root, appId);
      for (const name of fileNames[kind]) {
        const image = await imageMeta(path.join(folder, name));
        if (image) return image;
        // Newer Steam clients keep each image in a hashed subfolder of the app folder.
        let entries = [];
        try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { /* No cache for this app. */ }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const nested = await imageMeta(path.join(folder, entry.name, name));
          if (nested) return nested;
        }
      }
    }
  }
  return null;
}
module.exports = { findArtwork, imageMeta, validateArtwork, mimeFor, cacheRoots, appIds, steamAppIds, fileNames, MAX_ARTWORK_BYTES };
