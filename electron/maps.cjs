const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseEntries, withoutBlockComments, decode } = require('./config.cjs');
const { assertSafeDescendant, readFileBounded } = require('./path-safety.cjs');

const safeName = /^[a-z0-9_]+$/i;
async function exists(file) { try { await fs.access(file); return true; } catch { return false; } }
async function filesUnder(root, recursive = false, depth = 0) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  const result = [];
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isFile() && /^(?:mp_|co_|oilrig).*\.ff$/i.test(entry.name)) result.push({ root, name: entry.name.slice(0, -3).toLowerCase() });
    if (recursive && depth < 5 && entry.isDirectory() && !entry.isSymbolicLink()) result.push(...await filesUnder(full, true, depth + 1));
  }
  return result;
}
async function customMaps(root) {
  let dirs;
  try { dirs = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  const names = [];
  for (const dir of dirs) if ((dir.isDirectory() || dir.isSymbolicLink()) && safeName.test(dir.name) && await exists(path.join(root, dir.name, `${dir.name}.ff`))) names.push(dir.name.toLowerCase());
  return names;
}
function storage(code) { return path.join(process.env.LOCALAPPDATA || '', 'Plutonium', 'storage', code); }
// Immediate non-symlink subfolders of a game's `zone/` directory cover every
// Steam language install (english, french, german, spanish, polish, russian,
// dlc, etc.) without descending into unrelated trees.
async function zoneSubdirs(root, exclude = new Set()) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && !exclude.has(entry.name.toLowerCase()))
    .map(entry => path.join(root, entry.name));
}
async function scanMaps(profile, gamePath) {
  const g = (...parts) => path.join(gamePath, ...parts);
  const s = (code, ...parts) => path.join(storage(code), ...parts);
  let names = [];
  if (profile.id === 'cod4' || profile.id === 'waw') {
    const roots = profile.id === 'cod4' ? [g('zone'), ...await zoneSubdirs(g('zone'))] : [g('zone'), s('t4', 'zone')];
    const zone = (await Promise.all(roots.map(r => filesUnder(r, profile.id === 'waw')))).flat();
    const files = new Set(zone.map(f => f.name));
    names = zone.filter(f => f.name.startsWith('mp_') && !f.name.endsWith('_load') && files.has(`${f.name}_load`)).map(f => f.name);
    const userRoots = profile.id === 'cod4' ? [g('usermaps')] : [g('usermaps'), s('t4', 'usermaps')];
    names.push(...(await Promise.all(userRoots.map(customMaps))).flat());
  } else if (profile.id === 'mw2') {
    const baseZone = await zoneSubdirs(g('zone'), new Set(['iw4x', 'patch']));
    const iw4xZone = await zoneSubdirs(g('zone', 'iw4x', 'x86'), new Set(['patch']));
    const roots = [...new Set([g('zone', 'english'), g('zone', 'dlc'), ...baseZone, ...iw4xZone])];
    const files = (await Promise.all([...roots, g('zone', 'iw4x', 'x86', 'patch')].map(r => filesUnder(r)))).flat();
    const base = new Set(files.filter(f => !f.root.endsWith('patch')).map(f => f.name));
    names = files.filter(f => f.name.endsWith('_load')).map(f => f.name.slice(0, -5)).filter(n => /^(mp_|co_|oilrig$)/.test(n) && base.has(n));
    names.push(...await customMaps(g('usermaps')));
  } else if (profile.id === 'bo1' || profile.id === 'bo2') {
    const code = profile.id === 'bo1' ? 't5' : 't6';
    const zone = (await Promise.all([g('zone'), s(code, 'zone')].map(r => filesUnder(r, true)))).flat();
    names = zone.map(f => f.name).filter(n => n.startsWith('mp_') && !/_(load|patch)$/.test(n) && n !== 'mp_frontend');
  } else if (profile.id === 'mw3') {
    const zoneDirs = await zoneSubdirs(g('zone'));
    const roots = [...new Set([g('zone', 'english'), g('zone', 'dlc'), ...zoneDirs, s('iw5', 'zone')])];
    const zone = (await Promise.all(roots.map(r => filesUnder(r)))).flat();
    const byRoot = new Set(zone.map(f => `${f.root}:${f.name}`));
    names = zone.filter(f => f.name.startsWith('mp_') && f.name.endsWith('_load') && byRoot.has(`${f.root}:${f.name.slice(0, -5)}`)).map(f => f.name.slice(0, -5));
  }
  return [...new Set(names.filter(n => safeName.test(n)))].sort((a, b) => a.localeCompare(b));
}
// A declaration must occupy its own command line (an optional trailing ; is
// harmless). Do not accept a prefix such as dom-other, or guess which of two
// commands on one line wins. Separate complete lines retain the engine's last-
// declaration-wins behavior. Comments and quoted text are not commands.
function bo2Gametype(text) {
  let gametype = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:\/\/|#|;)/.test(line)) continue;
    let quoted = false;
    let command = '';
    const commands = [];
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') quoted = !quoted;
      if (!quoted && char === '/' && line[i + 1] === '/') break;
      if (!quoted && char === ';') { commands.push(command.trim()); command = ''; }
      else command += char;
    }
    commands.push(command.trim());
    const active = commands.filter(Boolean);
    if (!active.some(item => /^set_gametype\b/i.test(item))) continue;
    if (active.length !== 1) return null;
    const match = active[0].match(/^set_gametype\s+(?:"([a-z0-9_]+)"|([a-z0-9_]+))\s*$/i);
    if (!match) return null;
    gametype = (match[1] || match[2]).toLowerCase();
  }
  return gametype;
}
// Mode rulesets are read-only for botLANd and can be large: a stock IW5 install
// ships roughly 2 MB of .dsr files. The preflight runs on every snapshot, so
// verification is cached by path + size + timestamps + file identity and re-read after replacement.
// A read failure is never cached, and a cache hit still requires a fresh stat.
const modeCache = new Map();
const MODE_CACHE_LIMIT = 256;
function rememberMode(file, entry) {
  modeCache.delete(file);
  modeCache.set(file, entry);
  while (modeCache.size > MODE_CACHE_LIMIT) modeCache.delete(modeCache.keys().next().value);
}
async function verifiedModeFile(file, profile, name, extension, io, root) {
  let stat;
  try { stat = await io.stat(file); } catch { return null; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > 8 * 1024 * 1024) return null;
  const cached = modeCache.get(file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs
    && cached.dev === stat.dev && cached.ino === stat.ino) return cached.verdict;
  let text;
  // A locked or vanished file is retried on the next call instead of remembered.
  try {
    text = decode(await io.readFile(file)).text;
    if (root) await assertSafeDescendant(root, file, { rejectHardLinks: true });
  } catch { return null; }
  let verdict = null;
  try {
    // Use the editor's decoder and mode dialect, for both DSR and T6 rules.
    // A directory or malformed file is not an installed mode.
    const body = withoutBlockComments(text);
    parseEntries(body, profile.id === 'mw3' ? 'gameOpt' : 'gts');
    // T6's folder also contains Zombies settings. Only complete multiplayer
    // declarations selecting the file's own gametype belong in a rotation.
    if (profile.id !== 'bo2' || bo2Gametype(body) === name.slice(0, -extension.length).toLowerCase()) verdict = name;
  } catch { /* Malformed content stays excluded until the file changes. */ }
  rememberMode(file, { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, dev: stat.dev, ino: stat.ino, verdict });
  return verdict;
}
async function modeOptions(profile, gamePath, deps = {}) {
  if (profile.modeType === 'gametype') {
    return profile.id === 'cod4' || profile.id === 'mw2'
      ? [{ value: 'dom', label: 'Domination' }, { value: 'war', label: 'Team Deathmatch' }, { value: 'dm', label: 'Free for All' }, { value: 'sd', label: 'Search & Destroy' }]
      : [{ value: 'dom', label: 'Domination' }, { value: 'tdm', label: 'Team Deathmatch' }, { value: 'dm', label: 'Free for All' }, { value: 'sd', label: 'Search & Destroy' }];
  }
  const folder = profile.id === 'mw3' ? path.join(gamePath, 'admin') : path.join(gamePath, 'main', 'gamesettings');
  const extension = profile.id === 'mw3' ? '.dsr' : '.cfg';
  let safeFolder;
  let root;
  try {
    const safe = await assertSafeDescendant(gamePath, path.join(folder, '.botland-mode-safety-check'), { allowMissingLeaf: true });
    safeFolder = path.dirname(safe.target);
    root = safe.root;
  } catch { return []; }
  let entries = [];
  try { entries = await fs.readdir(safeFolder); } catch { /* Folder not installed. */ }
  const candidates = entries.filter(n => n.toLowerCase().endsWith(extension) && safeName.test(n.slice(0, -extension.length)));
  const io = { stat: deps.stat || fs.lstat, readFile: deps.readFile || (file => readFileBounded(file)) };
  const verified = await Promise.all(candidates.map(name => verifiedModeFile(path.join(safeFolder, name), profile, name, extension, io, root)));
  return verified.filter(Boolean).map(n => ({ value: n.slice(0, -extension.length), label: n.slice(0, -extension.length).replace(/_default$/i, '').toUpperCase() }));
}
function shuffle(names) {
  const copy = [...names];
  for (let i = copy.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
}
/** @param {import('./profiles.cjs').GameProfile} profile @param {string[]} maps @param {string} mode @param {boolean} randomize @returns {string} */
function rotationText(profile, maps, mode, randomize) {
  if (!maps.length || maps.some(m => !safeName.test(m))) throw new Error('Choose at least one valid map.');
  if (!safeName.test(mode)) throw new Error('Invalid game mode.');
  if (profile.id === 'bo2' && maps.length < 2) throw new Error('Black Ops II needs at least two maps.');
  const ordered = randomize ? shuffle(maps) : maps;
  let rotation;
  if (profile.id === 'mw3') rotation = `dsr ${mode} ${ordered.map(m => `map ${m}`).join(' ')}`;
  else if (profile.id === 'bo2') rotation = `execgts ${mode}.cfg ${ordered.map(m => `map ${m}`).join(' ')}`;
  else if (profile.id === 'mw2') rotation = ordered.map(m => `map ${m}`).join(' ');
  else rotation = ordered.map(m => `gametype ${mode} map ${m}`).join(' ');
  const variable = profile.id === 'cod4' || profile.id === 'waw' ? 'sv_mapRotation' : 'sv_maprotation';
  const command = profile.id === 'bo2' ? `${variable} "${rotation}"` : `set ${variable} "${rotation}"`;
  return `// Generated by botLANd Server Manager; changes here will be replaced on next start.\r\n${command}\r\n${['cod4', 'waw', 'mw2'].includes(profile.id) ? `set ${variable}Current ""\r\n` : ''}`;
}
async function writeRotation(file, contents, root) {
  let resolvedRoot;
  if (root) {
    const safe = await assertSafeDescendant(root, file, { allowMissingLeaf: true, rejectHardLinks: true });
    file = safe.target;
    resolvedRoot = safe.root;
  }
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomUUID()}.tmp`);
  try {
    // Flush before the rename so a crash cannot publish an empty rotation.
    const handle = await fs.open(temp, 'w');
    try { await handle.writeFile(contents, 'ascii'); await handle.sync(); }
    finally { await handle.close(); }
    // Antivirus and the search indexer briefly lock game files on Windows.
    for (let attempt = 0; ; attempt++) {
      try {
        if (resolvedRoot) await assertSafeDescendant(resolvedRoot, file, { allowMissingLeaf: true, rejectHardLinks: true });
        await fs.rename(temp, file);
        return;
      }
      catch (error) {
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  } catch (error) {
    if (['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) {
      throw new Error(`Could not write ${path.basename(file)}. The game folder is read-only or the file is in use. Close the game or another tool, then start again.`);
    }
    throw error;
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}
module.exports = { scanMaps, modeOptions, rotationText, writeRotation, shuffle };
