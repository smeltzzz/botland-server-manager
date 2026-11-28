const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { COD4_BOT_NAMES } = require('../electron/botwarfare-recipes.cjs');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('CoD4 bot names follow the CoD4x hosting rule: [BOT] prefix within the 15-character scoreboard limit', () => {
  assert.ok(COD4_BOT_NAMES.length >= 18, 'enough unique names for a full lobby');
  assert.equal(new Set(COD4_BOT_NAMES).size, COD4_BOT_NAMES.length);
  for (const name of COD4_BOT_NAMES) {
    assert.match(name, /^\[BOT\][A-Za-z]{1,10}$/u);
  }
});

test('the installer accepts the managed CoD4 botnames.txt and nothing else new under scriptdata', () => {
  const source = read('electron/botwarfare-install.cjs');
  assert.match(source, /name === 'scriptdata\/botnames\.txt'/u);
});

test('Electron 45 sandboxed preload: no Node shims that were removed (Buffer, setImmediate, events/timers/url)', () => {
  const preload = read('electron/preload.cjs').replace(/\/\/.*$/gmu, '');
  assert.doesNotMatch(preload, /\bBuffer\b|\bsetImmediate\b|\bclearImmediate\b/u);
  assert.doesNotMatch(preload, /require\(\s*['"](?:events|timers|url)['"]\s*\)/u);
});

test('Electron 46 readiness: synchronous safeStorage APIs are never called', () => {
  for (const file of fs.readdirSync(path.join(root, 'electron')).filter(name => name.endsWith('.cjs'))) {
    const source = read(path.join('electron', file));
    assert.doesNotMatch(source, /safeStorage\.(?:encryptString|decryptString|isEncryptionAvailable)\(/u, file);
  }
});

test('permission handlers deny everything, including Electron 45 display-capture', () => {
  const main = read('electron/main.cjs');
  assert.match(main, /setPermissionRequestHandler\(\(_contents, _permission, callback\) => callback\(false\)\)/u);
  assert.match(main, /setPermissionCheckHandler\(\(\) => false\)/u);
});

test('styles honour increased contrast and keep focus clear of the sticky top bar', () => {
  const css = read('src/styles.css');
  assert.match(css, /@media \(prefers-contrast: more\)/u);
  assert.match(css, /@media \(prefers-contrast: more\)[\s\S]*?\.panel,[^{}]*\{border-color:#8f8c82\}/u);
  assert.match(css, /html\{scroll-padding-top:\d+px/u);
});
