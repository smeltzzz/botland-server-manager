const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { migrateSettings } = require('../electron/settings-migration.cjs');

async function fixture(run) {
  const temporaryRoot = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(temporaryRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(temporaryRoot, 'botland-migration-'));
  try { await run(root); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('settings migration atomically preserves exact legacy files and never overwrites a destination', async () => {
  await fixture(async root => {
    const oldRoot = path.join(root, 'legacy');
    const newRoot = path.join(root, 'current');
    await fs.mkdir(oldRoot);
    const names = ['settings.json', 'keys.json', 'botwarfare-sources.json'];
    for (const name of names) await fs.writeFile(path.join(oldRoot, name), Buffer.from(`legacy:${name}`));
    await fs.mkdir(newRoot, { recursive: true });
    await fs.writeFile(path.join(newRoot, 'settings.json'), 'already-current');

    await migrateSettings(oldRoot, newRoot);

    assert.equal(await fs.readFile(path.join(newRoot, 'settings.json'), 'utf8'), 'already-current');
    for (const name of ['keys.json', 'botwarfare-sources.json']) {
      assert.deepEqual(await fs.readFile(path.join(newRoot, name)), Buffer.from(`legacy:${name}`));
      assert.deepEqual(await fs.readFile(path.join(oldRoot, name)), Buffer.from(`legacy:${name}`));
    }
    assert.deepEqual((await fs.readdir(newRoot)).filter(name => name.endsWith('.migrate')), []);
  });
});

test('an interrupted legacy copy leaves no partial destination and succeeds on retry', async () => {
  await fixture(async root => {
    const oldRoot = path.join(root, 'legacy');
    const newRoot = path.join(root, 'current');
    await fs.mkdir(oldRoot);
    const original = Buffer.alloc(160_000, 0x5a);
    await fs.writeFile(path.join(oldRoot, 'keys.json'), original);
    let fail = true;
    const io = Object.create(fs);
    io.copyFile = async (source, target, flags) => {
      if (fail) {
        fail = false;
        await fs.writeFile(target, original.subarray(0, 1024), { flag: 'wx' });
        throw Object.assign(new Error('synthetic interrupted copy'), { code: 'EIO' });
      }
      return fs.copyFile(source, target, flags);
    };

    await assert.rejects(migrateSettings(oldRoot, newRoot, io), /interrupted copy/);
    await assert.rejects(fs.stat(path.join(newRoot, 'keys.json')), { code: 'ENOENT' });
    assert.deepEqual(await fs.readdir(newRoot), []);
    assert.deepEqual(await fs.readFile(path.join(oldRoot, 'keys.json')), original);

    await migrateSettings(oldRoot, newRoot);
    assert.deepEqual(await fs.readFile(path.join(newRoot, 'keys.json')), original);
    assert.deepEqual(await fs.readFile(path.join(oldRoot, 'keys.json')), original);
  });
});
