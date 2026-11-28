const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { modeOptions } = require('../electron/maps.cjs');
const { profiles } = require('../electron/profiles.cjs');

async function temporaryDirectory(prefix, run) {
  const root = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, prefix));
  try { await run(dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}

// Count content reads so a cache hit is observable without timing assertions.
function countingIo() {
  const io = {
    reads: [],
    errors: new Map(),
    stat: (...args) => fs.stat(...args),
    readFile: async (file, ...rest) => {
      io.reads.push(path.basename(file));
      const failure = io.errors.get(path.basename(file));
      if (failure) throw failure;
      return fs.readFile(file, ...rest);
    },
  };
  return io;
}

test('a repeated mode scan reuses verified rulesets instead of re-reading them', async () => {
  await temporaryDirectory('botland-mode-cache-', async dir => {
    const admin = path.join(dir, 'admin');
    await fs.mkdir(admin, { recursive: true });
    for (const name of ['DOM_default.dsr', 'TDM_default.dsr', 'SAB_default.dsr']) {
      await fs.writeFile(path.join(admin, name), `gameOpt commonOption.timeLimit "0.0000"\n// ${name}\n`);
    }
    const io = countingIo();
    const first = await modeOptions(profiles.mw3, dir, io);
    assert.deepEqual(first.map(mode => mode.value), ['DOM_default', 'SAB_default', 'TDM_default']);
    assert.equal(io.reads.length, 3, 'the first scan reads every candidate');

    io.reads.length = 0;
    const second = await modeOptions(profiles.mw3, dir, io);
    assert.deepEqual(second, first);
    assert.equal(io.reads.length, 0, 'a snapshot must not re-parse unchanged rulesets');

    // A third scan with the real filesystem still agrees with the cached scan.
    assert.deepEqual(await modeOptions(profiles.mw3, dir), first);
  });
});

test('an edited ruleset is re-verified and can leave the mode list', async () => {
  await temporaryDirectory('botland-mode-edit-', async dir => {
    const admin = path.join(dir, 'admin');
    await fs.mkdir(admin, { recursive: true });
    const file = path.join(admin, 'DOM_default.dsr');
    await fs.writeFile(file, 'gameOpt commonOption.timeLimit "0.0000"\n');
    assert.deepEqual(await modeOptions(profiles.mw3, dir), [{ value: 'DOM_default', label: 'DOM' }]);

    // Same path, new bytes and a later mtime: verification must run again.
    await fs.writeFile(file, 'gameOpt commonOption.timeLimit "0.0000\n');
    const later = new Date(Date.now() + 5000);
    await fs.utimes(file, later, later);
    assert.deepEqual(await modeOptions(profiles.mw3, dir), []);

    // Fixing it again restores the mode without restarting botLANd.
    await fs.writeFile(file, 'gameOpt commonOption.timeLimit "0.0000"\n');
    const fixed = new Date(Date.now() + 10000);
    await fs.utimes(file, fixed, fixed);
    assert.deepEqual(await modeOptions(profiles.mw3, dir), [{ value: 'DOM_default', label: 'DOM' }]);
  });
});

test('same-size edits with a restored mtime invalidate cached mode verification', async () => {
  await temporaryDirectory('botland-mode-same-stat-', async dir => {
    const folder = path.join(dir, 'main', 'gamesettings');
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, 'dom.cfg');
    await fs.writeFile(file, 'set_gametype dom\n');
    const original = await fs.stat(file);
    assert.deepEqual(await modeOptions(profiles.bo2, dir), [{ value: 'dom', label: 'DOM' }]);

    const replacement = path.join(folder, 'replacement.cfg');
    await fs.writeFile(replacement, 'set_gametype tdm\n');
    await fs.utimes(replacement, original.atime, original.mtime);
    await fs.unlink(file);
    await fs.rename(replacement, file);
    assert.deepEqual(await modeOptions(profiles.bo2, dir), [], 'the old DOM verdict must not hide a same-size TDM edit');
  });
});

test('a transient read failure is not remembered as an uninstalled mode', async () => {
  await temporaryDirectory('botland-mode-transient-', async dir => {
    const folder = path.join(dir, 'main', 'gamesettings');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'dom.cfg'), 'set_gametype dom\n');
    const io = countingIo();
    const failure = new Error('EBUSY: resource busy or locked');
    failure.code = 'EBUSY';
    io.errors.set('dom.cfg', failure);
    assert.deepEqual(await modeOptions(profiles.bo2, dir, io), [], 'a locked file is not an installed mode');

    // Unlocking the file without touching its timestamp must not stay excluded.
    io.errors.delete('dom.cfg');
    assert.deepEqual(await modeOptions(profiles.bo2, dir, io), [{ value: 'dom', label: 'DOM' }]);
  });
});

test('a deleted ruleset disappears even when its bytes were cached', async () => {
  await temporaryDirectory('botland-mode-delete-', async dir => {
    const admin = path.join(dir, 'admin');
    await fs.mkdir(admin, { recursive: true });
    await fs.writeFile(path.join(admin, 'DOM_default.dsr'), 'gameOpt commonOption.timeLimit "0.0000"\n');
    await fs.writeFile(path.join(admin, 'TDM_default.dsr'), 'gameOpt commonOption.timeLimit "0.0000"\n');
    assert.equal((await modeOptions(profiles.mw3, dir)).length, 2);
    await fs.rm(path.join(admin, 'DOM_default.dsr'));
    assert.deepEqual((await modeOptions(profiles.mw3, dir)).map(mode => mode.value), ['TDM_default']);
  });
});

test('BO2 gametype validation and directory entries are not cached as modes', async () => {
  await temporaryDirectory('botland-mode-bo2-', async dir => {
    const folder = path.join(dir, 'main', 'gamesettings');
    await fs.mkdir(path.join(folder, 'dom.cfg'), { recursive: true });
    await fs.writeFile(path.join(folder, 'dom.cfg.bak'), 'set_gametype dom\n');
    await fs.writeFile(path.join(folder, 'ctf.cfg'), '// set_gametype ctf\nset_gametype dom\n');
    await fs.writeFile(path.join(folder, 'sd.cfg'), 'set_gametype sd\n');
    const io = countingIo();
    assert.deepEqual(await modeOptions(profiles.bo2, dir, io), [{ value: 'sd', label: 'SD' }]);
    assert.deepEqual(io.reads.sort(), ['ctf.cfg', 'sd.cfg'], 'a directory and an unrelated extension are not read');
    io.reads.length = 0;
    assert.deepEqual(await modeOptions(profiles.bo2, dir, io), [{ value: 'sd', label: 'SD' }]);
    assert.deepEqual(io.reads, [], 'a wrong-gametype verdict is cached until the file changes');
  });
});
