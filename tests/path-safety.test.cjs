const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { ServerManager } = require('../electron/manager.cjs');
const { previewConfig, readDocument, saveConfig } = require('../electron/config.cjs');
const { writeRotation } = require('../electron/maps.cjs');
const { createStarterConfig } = require('../electron/starter-config.cjs');
const { assertSafeDescendant } = require('../electron/path-safety.cjs');

async function fixture(run) {
  const temporaryRoot = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(temporaryRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(temporaryRoot, 'botland-path-safety-'));
  try { await run(root); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}
async function junction(target, link, t) {
  try { await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); return true; }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.skip('Directory junctions are unavailable on this host.'); return false; }
    throw error;
  }
}

test('config reads, previews, and saves reject a linked parent without touching its target', async t => {
  await fixture(async root => {
    const game = path.join(root, 'game');
    const outside = path.join(root, 'outside');
    await fs.mkdir(game);
    await fs.mkdir(outside);
    const config = path.join(outside, 'server.cfg');
    const original = 'set sv_maxclients "18"\n';
    await fs.writeFile(config, original);
    if (!await junction(outside, path.join(game, 'main'), t)) return;
    const linked = path.join(game, 'main', 'server.cfg');
    await assert.rejects(assertSafeDescendant(game, linked, { rejectHardLinks: true }), /link|junction/u);
    await assert.rejects(readDocument(linked, { id: 'cod4', root: game }), /link|junction/u);
    await assert.rejects(previewConfig(linked, { sv_maxclients: '20' }, { id: 'cod4', root: game }), /link|junction/u);
    await assert.rejects(saveConfig(linked, { sv_maxclients: '20' }, { id: 'cod4', root: game }), /link|junction/u);
    assert.equal(await fs.readFile(config, 'utf8'), original);
    assert.deepEqual((await fs.readdir(outside)).filter(name => name.includes('.tmp') || name.includes('.bak-')), []);
  });
});

test('starter config creation rejects a child junction before creating or publishing files outside the install', async t => {
  await fixture(async root => {
    const game = path.join(root, 'game');
    const outside = path.join(root, 'outside');
    await fs.mkdir(game);
    await fs.mkdir(outside);
    if (!await junction(outside, path.join(game, 'main'), t)) return;
    await assert.rejects(createStarterConfig('cod4', game), /link|junction/u);
    assert.deepEqual(await fs.readdir(outside), []);
    assert.deepEqual((await fs.readdir(game)).sort(), ['main']);
  });
});

test('a selected game folder may itself be a junction, but a child junction blocks config editing', async t => {
  await fixture(async root => {
    const realGame = path.join(root, 'real-game');
    const gameLink = path.join(root, 'game-link');
    const outside = path.join(root, 'outside');
    await fs.mkdir(path.join(realGame, 'main'), { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'botserver.cfg'), 'set sv_maxclients "18"\n');
    if (!await junction(realGame, gameLink, t)) return;
    const manager = new ServerManager(path.join(root, 'settings.json'), () => {});
    manager.data.games.cod4 = { gamePath: gameLink };
    assert.equal((await manager.configTarget('cod4')).file, path.join(realGame, 'main', 'botserver.cfg'));
    await fs.rm(path.join(realGame, 'main'), { recursive: true });
    if (!await junction(outside, path.join(realGame, 'main'), t)) return;
    await assert.rejects(manager.document('cod4'), /link|junction/u);
    const readiness = await manager.check('cod4');
    assert.equal(readiness.setup.config, false, 'an unsafe config path must not appear complete in the setup checklist');
    assert.equal(await fs.readFile(path.join(outside, 'botserver.cfg'), 'utf8'), 'set sv_maxclients "18"\n');
  });
});

test('rotation writes reject a linked game subdirectory and still support a junctioned game root', async t => {
  await fixture(async root => {
    const game = path.join(root, 'game');
    const outside = path.join(root, 'outside');
    await fs.mkdir(game);
    await fs.mkdir(outside);
    const target = path.join(outside, 'server_live.cfg');
    await fs.writeFile(target, 'keep me\n');
    if (!await junction(outside, path.join(game, 'main'), t)) return;
    await assert.rejects(writeRotation(path.join(game, 'main', 'server_live.cfg'), 'replacement\n', game), /link|junction/u);
    assert.equal(await fs.readFile(target, 'utf8'), 'keep me\n');

    const realGame = path.join(root, 'real-game');
    const linkedGame = path.join(root, 'linked-game');
    await fs.mkdir(path.join(realGame, 'main'), { recursive: true });
    if (!await junction(realGame, linkedGame, t)) return;
    await writeRotation(path.join(linkedGame, 'main', 'server_live.cfg'), 'safe rotation\n', linkedGame);
    assert.equal(await fs.readFile(path.join(realGame, 'main', 'server_live.cfg'), 'utf8'), 'safe rotation\n');
  });
});

test('server readiness reports oversized configs as a blocker instead of reading them fully', async () => {
  await fixture(async root => {
    const game = path.join(root, 'game');
    await fs.mkdir(path.join(game, 'main'), { recursive: true });
    await fs.writeFile(path.join(game, 'main', 'botserver.cfg'), Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));
    const manager = new ServerManager(path.join(root, 'settings.json'), () => {});
    manager.data.games.cod4 = { gamePath: game };
    const result = await manager.check('cod4');
    assert.ok(result.blockers.some(blocker => /8 MiB safety limit/u.test(blocker)));
  });
});

test('large config files are rejected before preview or save can allocate an unbounded read', async () => {
  await fixture(async root => {
    const file = path.join(root, 'server.cfg');
    const bytes = Buffer.alloc(8 * 1024 * 1024 + 1, 0x20);
    await fs.writeFile(file, bytes);
    await assert.rejects(readDocument(file, { id: 'cod4' }), /8 MiB safety limit/u);
    await assert.rejects(previewConfig(file, { sv_maxclients: '20' }, { id: 'cod4' }), /8 MiB safety limit/u);
    await assert.rejects(saveConfig(file, { sv_maxclients: '20' }, { id: 'cod4' }), /8 MiB safety limit/u);
    assert.equal((await fs.stat(file)).size, bytes.length);
    assert.deepEqual((await fs.readdir(root)).filter(name => name.includes('.tmp') || name.includes('.bak-')), []);
  });
});
