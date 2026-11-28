const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { DEFAULT_SIZE, MIN_SIZE, placeWindow, readWindowState, writeWindowState, trackWindowState } = require('../electron/window-state.cjs');

const display = (x, y, width, height) => ({ workArea: { x, y, width, height } });
const primary = display(0, 0, 1920, 1040);
const secondary = display(1920, 0, 1280, 1024);

async function temporary(prefix, run) {
  const root = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, prefix));
  try { await run(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('a saved window rectangle is reused when its display is still connected', () => {
  const placed = placeWindow({ x: 120, y: 80, width: 1100, height: 700, maximized: false }, [primary, secondary]);
  assert.deepEqual(placed, { x: 120, y: 80, width: 1100, height: 700, maximized: false });
  assert.deepEqual(placeWindow({ x: 2000, y: 40, width: 1100, height: 700, maximized: true }, [primary, secondary]),
    { x: 2000, y: 40, width: 1100, height: 700, maximized: true });
});

test('a window saved on a disconnected monitor reopens on the current display', () => {
  assert.deepEqual(placeWindow({ x: 5000, y: 5000, width: 1200, height: 800 }, [primary]), { ...DEFAULT_SIZE, maximized: false });
  assert.deepEqual(placeWindow({ x: -4000, y: 0, width: 1200, height: 800 }, [primary]), { ...DEFAULT_SIZE, maximized: false });
  // No displays at all is treated the same way.
  assert.deepEqual(placeWindow({ x: 20, y: 20, width: 1200, height: 800 }, []), { ...DEFAULT_SIZE, maximized: false });
});

test('an off-screen or oversized saved window is clamped into the work area', () => {
  const placed = placeWindow({ x: 1800, y: -30, width: 4000, height: 4000 }, [primary]);
  assert.deepEqual(placed, { x: 0, y: 0, width: 1920, height: 1040, maximized: false });
  const hanging = placeWindow({ x: 1800, y: 900, width: 1200, height: 800 }, [primary]);
  assert.equal(hanging.width, 1200);
  assert.equal(hanging.height, 800);
  assert.equal(hanging.x, 1920 - 1200, 'the right edge must stay on screen');
  assert.equal(hanging.y, 1040 - 800, 'the bottom edge must stay on screen');
  assert.ok(hanging.x >= 0 && hanging.y >= 0);
});

test('an absurd, malformed or missing saved state falls back to the default size', () => {
  for (const stored of [null, undefined, {}, [], 'x', 42, { x: 1, y: 1 }, { x: 1, y: 1, width: 0, height: 0 },
    { x: 1, y: 1, width: MIN_SIZE.width - 1, height: 700 }, { x: NaN, y: 1, width: 900, height: 700 }]) {
    assert.deepEqual(placeWindow(stored, [primary]), { ...DEFAULT_SIZE, maximized: false }, JSON.stringify(stored));
  }
});

test('reading a missing, corrupt or oversized state file never throws', async () => {
  await temporary('botland-window-state-', async dir => {
    const file = path.join(dir, 'window-state.json');
    assert.deepEqual(readWindowState(file, [primary]), { ...DEFAULT_SIZE, maximized: false });
    await fs.writeFile(file, '{"x": 100,');
    assert.deepEqual(readWindowState(file, [primary]), { ...DEFAULT_SIZE, maximized: false });
    await fs.writeFile(file, 'x'.repeat(5000));
    assert.deepEqual(readWindowState(file, [primary]), { ...DEFAULT_SIZE, maximized: false });
    await fs.writeFile(file, JSON.stringify({ x: 40, y: 50, width: 1000, height: 700, maximized: true }));
    assert.deepEqual(readWindowState(file, [primary]), { x: 40, y: 50, width: 1000, height: 700, maximized: true });
  });
});

test('writing is atomic and round-trips the normal bounds and maximized flag', async () => {
  await temporary('botland-window-write-', async dir => {
    const file = path.join(dir, 'window-state.json');
    assert.equal(writeWindowState(file, { x: 12, y: 24, width: 1000, height: 700, maximized: true }), true);
    assert.deepEqual(readWindowState(file, [primary]), { x: 12, y: 24, width: 1000, height: 700, maximized: true });
    assert.deepEqual(await fs.readdir(dir), ['window-state.json'], 'no temporary file may be left behind');
    // Invalid bounds are refused instead of persisting nonsense.
    assert.equal(writeWindowState(file, { x: 0, y: 0, width: 0, height: 0 }), false);
    assert.equal(readWindowState(file, [primary]).width, 1000);
  });
});

test('tracking writes debounced normal bounds and flushes on close', async () => {
  await temporary('botland-window-track-', async dir => {
    const file = path.join(dir, 'window-state.json');
    const window = new EventEmitter();
    let bounds = { x: 10, y: 20, width: 1100, height: 720 };
    let maximized = false;
    Object.assign(window, {
      isDestroyed: () => false,
      isMaximized: () => maximized,
      getNormalBounds: () => ({ ...bounds }),
      getBounds: () => ({ ...bounds }),
    });
    const tracker = trackWindowState(window, file, { delay: 10 });
    bounds = { x: 30, y: 40, width: 1200, height: 760 };
    window.emit('resize');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(readWindowState(file, [primary]), { x: 30, y: 40, width: 1200, height: 760, maximized: false });

    // Maximizing stores the normal bounds plus the flag.
    maximized = true;
    window.emit('resize');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(readWindowState(file, [primary]).maximized, true);
    assert.equal(readWindowState(file, [primary]).width, 1200, 'the maximized size is never stored');

    // A pending change is flushed before the window closes.
    bounds = { x: 50, y: 60, width: 1300, height: 800 };
    window.emit('move');
    window.emit('close');
    assert.deepEqual(readWindowState(file, [primary]), { x: 50, y: 60, width: 1300, height: 800, maximized: true });
    tracker.dispose();
  });
});
