const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const packageJson = require('../package.json');

test('format and format:check use the same explicit, non-destructive scope', () => {
  const scope = '.prettierrc.json eslint.config.mjs .github';
  assert.equal(packageJson.scripts.format, `prettier --write ${scope}`);
  assert.equal(packageJson.scripts['format:check'], `prettier --check ${scope}`);
  assert.ok(!packageJson.scripts.format.endsWith('--write'), 'a bare prettier --write command is not usable');
});

test('tagged packaging verifies the real unpacked Electron fuses before publication', () => {
  assert.equal(packageJson.scripts['verify:packaged'], 'node scripts/verify-packaged-fuses.cjs');
  assert.ok(packageJson.devDependencies['@electron/fuses'], 'the verifier dependency must be direct, not transitive');
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(workflow, /npm run dist:win[\s\S]*?npm run verify:packaged[\s\S]*?Check exact release EXEs/u);
});
