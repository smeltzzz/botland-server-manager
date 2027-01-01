const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { dimensionsFor, assertBoundedArtwork } = require('../electron/image-dimensions.cjs');
const { imageMeta, validateArtwork } = require('../electron/artwork.cjs');
const { ArtworkCache } = require('../electron/artwork-cache.cjs');

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function png(width, height) {
  const bytes = Buffer.from(tinyPng);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
function jpeg(width, height) {
  // SOF0 with one component; dimensions are height then width on the wire.
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8,
    (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff,
    1, 1, 0x11, 0]);
}
function u32le(value) { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; }
function u24le(value) { return Buffer.from([value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]); }
function webp(width, height) {
  const data = Buffer.concat([Buffer.alloc(4), u24le(width - 1), u24le(height - 1)]);
  const chunk = Buffer.concat([Buffer.from('VP8X'), u32le(data.length), data]);
  return Buffer.concat([Buffer.from('RIFF'), u32le(chunk.length + 4), Buffer.from('WEBP'), chunk]);
}

test('JPEG, PNG and WebP headers yield dimensions before decoding', () => {
  assert.deepEqual(dimensionsFor(png(1, 1)), { width: 1, height: 1 });
  assert.deepEqual(dimensionsFor(jpeg(640, 480)), { width: 640, height: 480 });
  assert.deepEqual(dimensionsFor(webp(640, 480)), { width: 640, height: 480 });
  assert.equal(dimensionsFor(Buffer.from('not an image')), null);
  assert.equal(dimensionsFor(jpeg(640, 480).subarray(0, 8)), null);
});

test('excessive edge and decoded pixel counts are rejected before nativeImage', () => {
  assert.deepEqual(assertBoundedArtwork(png(4000, 4000), 'image/png'), { width: 4000, height: 4000 });
  assert.throws(() => assertBoundedArtwork(png(20_000, 1), 'image/png'), /dimensions.*safety limit/u);
  assert.throws(() => assertBoundedArtwork(png(5000, 5000), 'image/png'), /dimensions.*safety limit/u);
  assert.throws(() => assertBoundedArtwork(jpeg(20_000, 1), 'image/jpeg'), /dimensions.*safety limit/u);
});

test('explicit artwork validation and the production cache reject unbounded images without encoding', async t => {
  const root = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'botland-image-dimensions-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bomb.png');
  await fs.writeFile(file, png(20_000, 20_000));
  const meta = await imageMeta(file);
  assert.ok(meta, 'signature discovery remains lightweight for existing callers');
  assert.equal(await validateArtwork(file), null);
  let encodes = 0;
  const cache = new ArtworkCache({ validate: true, encode: () => { encodes++; return null; } });
  await assert.rejects(cache.read(meta, 'cover'), /dimensions.*safety limit/u);
  assert.equal(encodes, 0);
  assert.equal(cache.pending.size, 0);

  const valid = path.join(dir, 'valid.png');
  await fs.writeFile(valid, tinyPng);
  assert.deepEqual(await validateArtwork(valid), { mime: 'image/png', width: 1, height: 1 });
  const validMeta = await imageMeta(valid);
  const validCache = new ArtworkCache({ validate: true });
  assert.deepEqual((await validCache.read(validMeta, 'cover')).body, tinyPng);
});
