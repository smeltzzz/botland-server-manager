const fs = require('node:fs/promises');
const path = require('node:path');

// Limit cleanup to known botLANd Windows release files in the output directory.
// Never recurse or delete game files, user settings, or unrelated build output.
const names = ['BotLANd Server Manager', 'botLANd Server Manager'];
// electron-builder writes space-separated names locally; GitHub release assets
// have also been observed with dots. Accept both without matching unrelated EXEs.
const artifact = /^(BotLANd[ .]Server[ .]Manager)[ .](?:(Setup)[ .])?(\d+[ .]\d+[ .]\d+(?:-[\w.-]+)?)\.exe(\.blockmap)?$/iu;

function productKey(value) { return value.toLowerCase().replace(/[ .]/g, ''); }
function versionKey(value) { return value.replace(/^(\d+)[ .](\d+)[ .](\d+)/, '$1.$2.$3'); }

async function pruneRelease(releaseDir, version, productName) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) || !names.includes(productName)) {
    throw new Error('Unexpected package name or version; release cleanup cancelled.');
  }
  const entries = await fs.readdir(releaseDir, { withFileTypes: true });
  const parsed = entries.filter(entry => entry.isFile()).map(entry => ({ entry, match: artifact.exec(entry.name) }));
  const sameProduct = match => match && productKey(match[1]) === productKey(productName);
  const current = parsed.filter(({ entry, match }) => sameProduct(match) && Boolean(match[2]) &&
    versionKey(match[3]) === version && !match[4]);
  // A failed, ambiguous, or partial package build must not remove the previous
  // working release. Both local and GitHub asset spellings are recognized.
  if (current.length === 0) throw new Error(`Missing completed release installer for ${version}.`);
  if (current.length > 1) throw new Error(`Ambiguous completed release installers for ${version}; nothing was removed.`);
  const currentPath = path.join(releaseDir, current[0].entry.name);
  const stat = await fs.stat(currentPath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`Missing completed release: ${current[0].entry.name}`);

  const removed = [];
  for (const { entry, match } of parsed) {
    if (!sameProduct(match)) continue;
    // Keep the selected installer and its blockmap. Portable EXEs, including
    // one left by an older build of this same version, are stale and removed.
    const currentInstaller = Boolean(match[2]) && versionKey(match[3]) === version;
    if (entry.name === current[0].entry.name) continue;
    // Only the selected NSIS installer's blockmap is retained. A portable EXE
    // with the same version must not leave its stale blockmap behind.
    if (match[4] && currentInstaller) continue;
    await fs.unlink(path.join(releaseDir, entry.name));
    removed.push(entry.name);
  }
  // A checksum file from an earlier build names EXEs that no longer exist. CI
  // writes a fresh one for tag releases; a stale local copy would only mislead.
  const checksums = path.join(releaseDir, 'SHA256SUMS.txt');
  if (await fs.stat(checksums).then(entry => entry.isFile(), () => false)) await fs.unlink(checksums);
  return removed;
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const pkg = require(path.join(root, 'package.json'));
  pruneRelease(path.join(root, 'release'), pkg.version, pkg.build.productName)
    .then(removed => console.log(removed.length ? `Removed old botLANd release files:\n${removed.map(name => `  ${name}`).join('\n')}` : 'No old botLANd release files to remove.'))
    .catch(error => { console.error(`Release cleanup cancelled: ${error.message}`); process.exitCode = 1; });
}

module.exports = { pruneRelease };
