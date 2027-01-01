const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pruneRelease } = require('../scripts/prune-release.cjs');
const workflow = path.join(__dirname, '..', '.github', 'workflows', 'ci.yml');
const pkg = require('../package.json');

async function withRelease(run) {
  const root = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(root, { recursive: true });
  const release = await fs.mkdtemp(path.join(root, 'botland-release-test-'));
  try { await run(release); } finally { await fs.rm(release, { recursive: true, force: true }); }
}
const keep = ['botLANd Server Manager Setup 0.2.1.exe'];

test('prunes old and stale portable files after a complete installer build', async () => withRelease(async dir => {
  const old = ['BotLANd Server Manager Setup 0.2.0.exe', 'BotLANd Server Manager Setup 0.2.0.exe.blockmap',
    'BotLANd Server Manager 0.1.0.exe', 'botLANd Server Manager 0.2.1.exe', 'botLANd Server Manager 0.2.1.exe.blockmap'];
  const other = ['botLANd Server Manager Setup 0.2.1.exe.blockmap', 'unrelated.exe', 'builder-debug.yml'];
  for (const name of [...keep, ...old, ...other]) await fs.writeFile(path.join(dir, name), name);
  // A checksum file from a previous build must not outlive the EXEs it names.
  await fs.writeFile(path.join(dir, 'SHA256SUMS.txt'), 'stale checksums');
  await fs.mkdir(path.join(dir, 'win-unpacked'));
  await fs.writeFile(path.join(dir, 'win-unpacked', 'custom.txt'), 'leave intact');
  assert.deepEqual((await pruneRelease(dir, '0.2.1', 'botLANd Server Manager')).sort(), old.sort());
  assert.deepEqual((await fs.readdir(dir)).sort(), [...keep, ...other, 'win-unpacked'].sort());
  assert.equal(await fs.readFile(path.join(dir, 'win-unpacked', 'custom.txt'), 'utf8'), 'leave intact');
}));

test('does not delete old releases if the current installer is missing', async () => withRelease(async dir => {
  const old = 'BotLANd Server Manager 0.2.0.exe';
  await fs.writeFile(path.join(dir, old), 'previous working version');
  await assert.rejects(pruneRelease(dir, '0.2.1', 'botLANd Server Manager'), /ENOENT|Missing completed release/);
  assert.equal(await fs.readFile(path.join(dir, old), 'utf8'), 'previous working version');
}));

test('recognizes GitHub dot-separated installer names and removes a same-version portable asset', async () => withRelease(async dir => {
  const installer = 'botLANd.Server.Manager.Setup.0.2.1.exe';
  const portable = 'botLANd.Server.Manager.0.2.1.exe';
  const old = 'botLANd.Server.Manager.Setup.0.2.0.exe';
  for (const name of [installer, portable, old]) await fs.writeFile(path.join(dir, name), name);
  assert.deepEqual((await pruneRelease(dir, '0.2.1', 'botLANd Server Manager')).sort(), [portable, old].sort());
  assert.deepEqual(await fs.readdir(dir), [installer]);
}));

test('refuses an ambiguous pair of current installers without deleting either', async () => withRelease(async dir => {
  const names = ['botLANd Server Manager Setup 0.2.1.exe', 'botLANd.Server.Manager.Setup.0.2.1.exe'];
  for (const name of names) await fs.writeFile(path.join(dir, name), name);
  await assert.rejects(pruneRelease(dir, '0.2.1', 'botLANd Server Manager'), /ambiguous/iu);
  assert.deepEqual((await fs.readdir(dir)).sort(), names.sort());
}));

test('rejects unexpected release identities without deleting files', async () => withRelease(async dir => {
  for (const name of keep) await fs.writeFile(path.join(dir, name), 'build');
  await assert.rejects(pruneRelease(dir, '../outside', 'botLANd Server Manager'));
  await assert.rejects(pruneRelease(dir, '0.2.1', 'Other App'));
  assert.deepEqual((await fs.readdir(dir)).sort(), [...keep].sort());
}));

test('Windows packaging is NSIS-only and the release workflow normalizes and verifies assets', async () => {
  assert.deepEqual(pkg.build.win.target, ['nsis']);
  assert.match(pkg.scripts['dist:win'], /--win nsis --publish never/u);
  assert.doesNotMatch(pkg.scripts['dist:win'], /portable/iu);
  const source = await fs.readFile(workflow, 'utf8');
  assert.match(source, /Normalize release asset names for GitHub/u);
  assert.match(source, /releases\/assets\/\$\(\$parts\[0\]\)/u);
  assert.match(source, /remainingExes\.Count -ne 1/u);
});

test('tagged builds publish only the installer and checksums with write access isolated to publication', async () => {
  const source = await fs.readFile(workflow, 'utf8');
  const buildStart = source.indexOf('  windows-release:');
  const publishStart = source.indexOf('  publish-release:');
  assert.notEqual(buildStart, -1);
  assert.notEqual(publishStart, -1);
  const buildJob = source.slice(buildStart, publishStart);
  const publishJob = source.slice(publishStart);
  assert.match(buildJob, /if: startsWith\(github\.ref, 'refs\/tags\/v'\)/u);
  assert.match(buildJob, /contents: read\r?\n\s+id-token: write\r?\n\s+attestations: write/u);
  assert.doesNotMatch(buildJob, /contents: write/u);
  assert.match(buildJob, /persist-credentials: false/u);
  assert.match(buildJob, /name: botland-windows-\$\{\{ github\.ref_name \}\}/u);
  assert.match(buildJob, /release\/SHA256SUMS\.txt/u);
  assert.doesNotMatch(buildJob, /portable/iu);
  assert.match(buildJob, /\$found\.Count -ne 1/u);
  assert.match(publishJob, /\$assets\.Count -ne 2/u);
  assert.match(publishJob, /needs: windows-release/u);
  assert.match(publishJob, /permissions:\r?\n\s+contents: write\r?\n/u);
  assert.match(publishJob, /actions\/download-artifact@v7/u);
  assert.doesNotMatch(publishJob, /npm ci|npm run dist:win/u);
  assert.match(publishJob, /GH_TOKEN: \$\{\{ github\.token \}\}/u);
  assert.match(publishJob, /\$repo = \$env:GITHUB_REPOSITORY/u, 'the publisher has no checkout, so every gh command must get an explicit repository');
  assert.match(publishJob, /gh release view \$tag --repo \$repo/u);
  assert.match(publishJob, /gh release create \$tag @assets --verify-tag[^\n]*--latest --repo \$repo/u);
  assert.match(publishJob, /gh release upload \$tag @assets --clobber --repo \$repo/u, 'reruns refresh the same versioned assets');
  assert.match(publishJob, /if \(\$draft -eq 'true'\)[\s\S]*?gh release edit \$tag --draft=false --repo \$repo/u, 'reruns publish an existing draft after uploading the assets');
  assert.match(publishJob, /Could not inspect the existing GitHub Release/u, 'inspection errors must not be treated as an absent release');
});
