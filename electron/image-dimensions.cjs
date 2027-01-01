// Encoded image size is not a safe proxy for decoded memory use. Read dimensions
// from the container header before nativeImage (or Chromium) decodes the bytes.
const MAX_ARTWORK_PIXELS = 16_000_000;
const MAX_ARTWORK_EDGE = 16_384;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function detectedMime(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
function u24(buffer, offset) { return buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16); }
function dimensions(width, height) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 ? { width, height } : null;
}
function bounded(dimensions) {
  if (!dimensions) return null;
  const { width, height } = dimensions;
  if (width > MAX_ARTWORK_EDGE || height > MAX_ARTWORK_EDGE || width > Math.floor(MAX_ARTWORK_PIXELS / height)) return null;
  return dimensions;
}

function pngDimensions(buffer) {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  // IHDR must be the first chunk and is exactly 13 bytes.
  if (buffer.readUInt32BE(8) !== 13 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return dimensions(buffer.readUInt32BE(16), buffer.readUInt32BE(20));
}

function jpegDimensions(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    while (offset < buffer.length && buffer[offset] === 0xff) offset++;
    if (offset >= buffer.length) return null;
    const marker = buffer[offset++];
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return null;
    // Standalone markers do not have a length field.
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buffer.length) return null;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) return null;
    if (JPEG_SOF.has(marker)) {
      if (length < 8) return null;
      const data = offset + 2;
      return dimensions(buffer.readUInt16BE(data + 3), buffer.readUInt16BE(data + 1));
    }
    offset += length;
  }
  return null;
}

function webpDimensions(buffer) {
  if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (size > buffer.length - data) return null;
    if (type === 'VP8X') {
      if (size < 10) return null;
      return dimensions(u24(buffer, data + 4) + 1, u24(buffer, data + 7) + 1);
    }
    if (type === 'VP8 ') {
      if (size < 10 || buffer[data + 3] !== 0x9d || buffer[data + 4] !== 0x01 || buffer[data + 5] !== 0x2a) return null;
      return dimensions(buffer.readUInt16LE(data + 6) & 0x3fff, buffer.readUInt16LE(data + 8) & 0x3fff);
    }
    if (type === 'VP8L') {
      if (size < 5 || buffer[data] !== 0x2f) return null;
      const width = 1 + (buffer[data + 1] | ((buffer[data + 2] & 0x3f) << 8));
      const height = 1 + ((buffer[data + 2] >> 6) | (buffer[data + 3] << 2) | ((buffer[data + 4] & 0x0f) << 10));
      return dimensions(width, height);
    }
    // Chunks are word-aligned; skip unknown metadata without trusting its size.
    offset = data + size + (size & 1);
  }
  return null;
}

function dimensionsFor(buffer, mime) {
  if (!Buffer.isBuffer(buffer)) {
    if (!(buffer instanceof Uint8Array)) return null;
    buffer = Buffer.from(buffer);
  }
  const actual = detectedMime(buffer);
  if (!actual || (mime && mime !== actual)) return null;
  if (actual === 'image/png') return pngDimensions(buffer);
  if (actual === 'image/jpeg') return jpegDimensions(buffer);
  if (actual === 'image/webp') return webpDimensions(buffer);
  return null;
}

function assertBoundedArtwork(buffer, mime) {
  const parsed = dimensionsFor(buffer, mime);
  const safe = bounded(parsed);
  if (!safe) throw new Error('Artwork dimensions are invalid or exceed the safety limit.');
  return safe;
}

module.exports = { MAX_ARTWORK_PIXELS, MAX_ARTWORK_EDGE, dimensionsFor, assertBoundedArtwork };
