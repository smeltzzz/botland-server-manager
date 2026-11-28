const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Run the real i18n module so these assertions cover the shipped messages, not
// a copy of them. CSS has no Node runtime; nothing else is stubbed.
function rendererModule(relative, dependencies = {}) {
  const filename = path.join(__dirname, '..', relative);
  const javascript = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} };
  const evaluate = vm.runInThisContext(`(function(module, exports, require) {\n${javascript}\n})`, { filename: relative });
  evaluate(loaded, loaded.exports, id => {
    if (Object.hasOwn(dependencies, id)) return dependencies[id];
    if (id.endsWith('.css')) return {};
    return require(id.startsWith('.') ? path.resolve(path.dirname(filename), id) : id);
  });
  return loaded.exports;
}

const i18n = rendererModule('src/i18n/index.ts');
const en = require('../src/i18n/en.json');

test('setup, console and confirmation controls have real translation keys', () => {
  for (const key of ['Rescan', 'Change', 'STARTING', 'STOPPING', 'RESTARTING', 'OFFLINE',
    'Confirm action', 'Continue', 'Cancel', 'Discard', 'Stop server', 'Remove rule', 'Remove key']) {
    assert.equal(typeof en[key], 'string', `en.json is missing ${JSON.stringify(key)}; run npm run i18n:extract`);
  }
});

test('pseudo-localisation covers the controls that used to bypass t()', () => {
  const previous = i18n.getLocale();
  try {
    i18n.setLocale('pseudo');
    for (const key of ['Rescan', 'Change', 'STARTING', 'OFFLINE']) {
      const value = i18n.translate(key);
      assert.notEqual(value, key, `${key} must be translated, not passed through`);
      assert.ok(value.startsWith('⟦') && value.endsWith('⟧'), `${key} must be pseudo-localised: ${value}`);
    }
  } finally { i18n.setLocale(previous); }
});

test('the disappeared-map warning keeps singular and plural messages from drifting apart', () => {
  assert.equal(typeof en['{count} selected map disappeared after the rescan. Clear or reselect maps before saving.'], 'string');
  assert.equal(typeof en['{count} selected maps disappeared after the rescan. Clear or reselect maps before saving.'], 'string');
  const previous = i18n.getLocale();
  try {
    i18n.setLocale('en');
    assert.match(i18n.tp('{count} selected map disappeared after the rescan. Clear or reselect maps before saving.', '{count} selected maps disappeared after the rescan. Clear or reselect maps before saving.', 1, { count: 1 }), /^1 selected map /);
    assert.match(i18n.tp('{count} selected map disappeared after the rescan. Clear or reselect maps before saving.', '{count} selected maps disappeared after the rescan. Clear or reselect maps before saving.', 2, { count: 2 }), /^2 selected maps /);
  } finally { i18n.setLocale(previous); }
});
