const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

async function logStore(getLogs) {
  const source = await fs.readFile(path.join(__dirname, '..', 'src', 'logStore.ts'), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  const context = {
    module: loaded, exports: loaded.exports,
    window: { manager: { getLogs } },
    require: id => id === 'react' ? { useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot() } : require(id),
  };
  vm.runInNewContext(javascript, context, { filename: 'src/logStore.ts' });
  return loaded.exports;
}

const entry = index => ({
  at: `2026-11-28T00:00:${String(index).padStart(2, '0')}.000Z`,
  level: 'info', source: 'stdout', message: `line ${index}`,
});

test('a delayed log snapshot retains live lines emitted after the main process captured its history', async () => {
  let resolveHistory;
  const store = await logStore(() => new Promise(resolve => { resolveHistory = resolve; }));
  const limit = store.LOG_LIMIT;
  const loading = store.loadGameLogs('cod4');
  store.appendLogs({ cod4: [entry(limit)] });
  resolveHistory(Array.from({ length: limit }, (_, index) => entry(index)));
  await loading;
  const lines = store.useGameLogs('cod4');
  assert.equal(lines.length, limit);
  assert.equal(lines.at(-1).message, `line ${limit}`);
  assert.equal(lines.some(item => item.message === 'line 0'), false);
});

test('a delayed log snapshot de-duplicates live lines already included in its history', async () => {
  let resolveHistory;
  const store = await logStore(() => new Promise(resolve => { resolveHistory = resolve; }));
  const limit = store.LOG_LIMIT;
  const loading = store.loadGameLogs('cod4');
  store.appendLogs({ cod4: [entry(limit), entry(limit + 1)] });
  resolveHistory(Array.from({ length: limit + 1 }, (_, index) => entry(index)));
  await loading;
  const lines = store.useGameLogs('cod4');
  assert.equal(lines.length, limit);
  assert.equal(lines.at(-1).message, `line ${limit + 1}`);
  assert.equal(lines.filter(item => item.message === `line ${limit}`).length, 1);
});
