const dgram = require('node:dgram');
const crypto = require('node:crypto');

const OOB_PREFIX = Buffer.from([0xff, 0xff, 0xff, 0xff]);
const DEFAULT_TIMEOUT_MS = 1200;
const MAX_RESPONSE_BYTES = 16 * 1024;

function stripControlChars(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 32 && code !== 127) out += value[i];
  }
  return out;
}

function stripColorCodes(value) {
  return stripControlChars(String(value || '').replace(/\^[0-9:;]/g, '')).trim();
}

function parseInfoString(raw) {
  const parts = raw.split('\\');
  const data = Object.create(null);
  // Info strings start with a leading backslash: \k1\v1\k2\v2
  for (let i = parts[0] === '' ? 1 : 0; i + 1 < parts.length; i += 2) {
    const key = parts[i].toLowerCase().trim();
    if (!key || key.length > 64) continue;
    data[key] = parts[i + 1];
  }
  return data;
}

function parseInfoResponse(buffer, expectedChallenge) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > MAX_RESPONSE_BYTES) return null;
  if (!buffer.subarray(0, 4).equals(OOB_PREFIX)) return null;
  const text = buffer.subarray(4).toString('latin1');
  const newline = text.indexOf('\n');
  if (newline < 0) return null;
  const header = text.slice(0, newline).trim().toLowerCase();
  if (header !== 'inforesponse') return null;
  const info = parseInfoString(text.slice(newline + 1).replace(/\0.*$/, ''));
  if (expectedChallenge && info.challenge && info.challenge !== expectedChallenge) return null;
  const clients = /^\d+$/.test(info.clients || '') ? Number(info.clients) : null;
  const maxClients = /^\d+$/.test(info.sv_maxclients || '') ? Number(info.sv_maxclients) : null;
  const mapname = typeof info.mapname === 'string' && /^[a-z0-9_]{1,64}$/i.test(info.mapname) ? info.mapname : null;
  const gametype = typeof info.gametype === 'string' && /^[a-z0-9_]{1,32}$/i.test(info.gametype) ? info.gametype : null;
  const hostname = typeof info.hostname === 'string' ? stripColorCodes(info.hostname).slice(0, 128) : null;
  if (!mapname && clients === null && !hostname) return null;
  return {
    mapname,
    gametype,
    clients,
    maxClients,
    hostname,
    queriedAt: new Date().toISOString(),
  };
}

/**
 * Send a local loopback Quake 3 OOB `getinfo` UDP query to a running server.
 * Only contacts 127.0.0.1 and never sends passwords or RCON commands.
 * @param {number} port
 * @param {{ timeoutMs?: number, createSocket?: typeof dgram.createSocket }} [options]
 * @returns {Promise<{ mapname: string|null, gametype: string|null, clients: number|null, maxClients: number|null, hostname: string|null, queriedAt: string } | null>}
 */
function queryLocalServer(port, { timeoutMs = DEFAULT_TIMEOUT_MS, createSocket = dgram.createSocket } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return Promise.resolve(null);
  return new Promise(resolve => {
    let socket;
    let settled = false;
    let timer;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.close(); } catch { /* Already closed. */ }
      resolve(result);
    };
    try {
      socket = createSocket('udp4');
    } catch { return finish(null); }
    const challenge = crypto.randomBytes(4).toString('hex');
    const payload = Buffer.concat([OOB_PREFIX, Buffer.from(`getinfo ${challenge}`, 'ascii')]);
    timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref?.();
    socket.on('error', () => finish(null));
    socket.on('message', (msg, rinfo) => {
      if (rinfo?.port !== port) return;
      if (rinfo.address !== '127.0.0.1' && rinfo.address !== '::ffff:127.0.0.1') return;
      const parsed = parseInfoResponse(msg, challenge);
      if (parsed) finish(parsed);
    });
    socket.send(payload, port, '127.0.0.1', error => {
      if (error) finish(null);
    });
  });
}

module.exports = { queryLocalServer, parseInfoResponse, stripColorCodes };
