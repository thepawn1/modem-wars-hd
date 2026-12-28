// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Optional zero-dependency HTTP signaling relay for Modem Wars HD.
// Exchanges ephemeral WebRTC SDP offers, answers, and ICE candidates over short room codes.
// Gameplay traffic never passes through this server once the P2P DataChannel opens.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (power of 2, unbiased)
const ROOM_CODE_INPUT_RE = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/;
const ROOM_ACTION_RE = /^\/api\/rooms\/([A-Za-z0-9-]+)\/(join|signal|poll)$/;

const ALLOWED_METHODS = new Set(['GET', 'POST', 'OPTIONS']);
const ALLOWED_SIGNAL_TYPES = new Set(['guest_joined', 'offer', 'answer', 'ice', 'bye']);

const DEFAULT_ALLOWED_ORIGINS = ['http://127.0.0.1:8080', 'http://localhost:8080'];
const DEFAULT_ROOM_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ROOMS = 500;
const DEFAULT_POLL_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BODY_BYTES = 32 * 1024;
const MAX_SIGNAL_PAYLOAD_BYTES = 18 * 1024;
const MAX_QUEUE_LEN = 64;
const DEFAULT_RATE_LIMIT_MAX = 120;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_BUCKETS = 10_000;

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'",
  Vary: 'Origin',
});

function parseAllowedOrigins(raw) {
  let list;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    list = raw.split(',');
  } else {
    list = DEFAULT_ALLOWED_ORIGINS;
  }

  const out = new Set();
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed === '*') {
      throw new Error('Wildcard "*" is not permitted in ALLOWED_ORIGINS.');
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid origin in ALLOWED_ORIGINS: ${trimmed}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Origin must use http: or https:: ${trimmed}`);
    }
    if (parsed.origin !== trimmed.replace(/\/+$/, '')) {
      throw new Error(`Origin must not include a path or query: ${trimmed}`);
    }
    out.add(parsed.origin);
  }
  return out;
}

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function generateRoomCode() {
  const bytes = randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += ROOM_ALPHABET[bytes[i] & 31];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const upper = raw.toUpperCase();
  if (!ROOM_CODE_INPUT_RE.test(upper)) return null;
  const compact = upper.replace('-', '');
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

function safeTokenEquals(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const digestA = createHash('sha256').update(provided).digest();
  const digestB = createHash('sha256').update(expected).digest();
  return timingSafeEqual(digestA, digestB);
}

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length > 256) return null;
  return token;
}

function buildHeaders(req, allowedOrigins, extra = {}) {
  const headers = { ...SECURITY_HEADERS, ...extra };
  const origin = req.headers.origin;
  if (typeof origin === 'string' && allowedOrigins.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

function sendJson(req, res, allowedOrigins, status, body, extraHeaders = {}) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  const headers = buildHeaders(req, allowedOrigins, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    ...extraHeaders,
  });
  res.writeHead(status, headers);
  res.end(payload);
}

function readBoundedBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string' && contentLengthHeader.trim() !== '') {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        const err = new Error('Request body exceeds size limit.');
        err.status = 413;
        reject(err);
        return;
      }
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    function finishErr(status, message) {
      if (settled) return;
      settled = true;
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.resume();
      const err = new Error(message);
      err.status = status;
      reject(err);
    }

    function onData(chunk) {
      total += chunk.length;
      if (total > maxBytes) {
        finishErr(413, 'Request body exceeds size limit.');
        return;
      }
      chunks.push(chunk);
    }

    function onEnd() {
      if (settled) return;
      settled = true;
      req.off('error', onError);
      resolve(Buffer.concat(chunks, total));
    }

    function onError() {
      finishErr(400, 'Failed to read request body.');
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

export function createSignalingServer(options = {}) {
  // Default strictly to 127.0.0.1. Set HOST=0.0.0.0 explicitly in container deployments.
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.PORT || 8787);
  const allowedOrigins = parseAllowedOrigins(
    options.allowedOrigins !== undefined ? options.allowedOrigins : process.env.ALLOWED_ORIGINS,
  );
  const roomTtlMs = Math.max(25, Number(options.roomTtlMs ?? DEFAULT_ROOM_TTL_MS));
  const maxRooms = Math.max(1, Number(options.maxRooms ?? DEFAULT_MAX_ROOMS));
  const pollTimeoutMs = Math.max(25, Number(options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS));
  const maxBodyBytes = Math.max(256, Number(options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES));
  const rateLimitMax = Math.max(1, Number(options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX));
  const rateLimitWindowMs = Math.max(100, Number(options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS));
  const trustProxy = Boolean(options.trustProxy ?? process.env.TRUST_PROXY === '1');

  // TODO(security): For public internet deployments, gate room creation with an invite key,
  // Identity-Aware Proxy (IAP), or short-lived app token, and expose a short-TTL TURN
  // credential broker (e.g. coturn use-auth-secret or Cloudflare Calls TURN API) instead of
  // shipping static TURN credentials to browsers.
  // TODO(security): In-memory maps assume a single relay instance. If scaling horizontally,
  // move rooms, waiters, and sliding-window rate limits to a shared store (such as Redis).
  const rooms = new Map();
  const rateBuckets = new Map();
  const dummyToken = randomBytes(32).toString('base64url');
  let closing = false;

  function resolveWaiter(room, role, messages) {
    const waiter = room.waiters[role];
    if (!waiter) return;
    room.waiters[role] = null;
    waiter.finish(messages);
  }

  function evictRoom(code) {
    const room = rooms.get(code);
    if (!room) return;
    rooms.delete(code);
    resolveWaiter(room, 'host', []);
    resolveWaiter(room, 'guest', []);
  }

  function sweepExpired(now = Date.now()) {
    for (const [code, room] of rooms) {
      if (now >= room.expiresAt) {
        evictRoom(code);
      }
    }
    const cutoff = now - rateLimitWindowMs;
    for (const [ip, timestamps] of rateBuckets) {
      while (timestamps.length > 0 && timestamps[0] <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length === 0) {
        rateBuckets.delete(ip);
      }
    }
  }

  const sweepIntervalMs = Math.max(25, Math.min(60_000, Math.floor(roomTtlMs / 2)));
  const sweepTimer = setInterval(() => sweepExpired(), sweepIntervalMs);
  sweepTimer.unref();

  function getClientIp(req) {
    // TODO(security): Behind a trusted reverse proxy (e.g. Cloud Run), enable TRUST_PROXY=1
    // and ensure only the single trusted proxy appends the client address to X-Forwarded-For.
    if (trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded.trim()) {
        const parts = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
        if (parts.length > 0) return parts[parts.length - 1];
      }
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function checkRateLimit(ip, now = Date.now()) {
    let timestamps = rateBuckets.get(ip);
    if (!timestamps) {
      if (rateBuckets.size >= MAX_RATE_BUCKETS) {
        sweepExpired(now);
        if (rateBuckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = rateBuckets.keys().next().value;
          rateBuckets.delete(oldestKey);
        }
      }
      timestamps = [];
      rateBuckets.set(ip, timestamps);
    }
    const cutoff = now - rateLimitWindowMs;
    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= rateLimitMax) {
      return false;
    }
    timestamps.push(now);
    return true;
  }

  function getLiveRoom(code) {
    const room = rooms.get(code);
    if (!room) return null;
    if (Date.now() >= room.expiresAt) {
      evictRoom(code);
      return null;
    }
    return room;
  }

  function authenticate(req, room) {
    // Strictly authenticate via Authorization: Bearer header; ignore URL query params.
    const token = extractBearerToken(req);
    if (!token) return null;
    const isHost = safeTokenEquals(token, room.hostToken);
    const isGuest = room.guestToken !== null && safeTokenEquals(token, room.guestToken);
    if (isHost) return 'host';
    if (isGuest) return 'guest';
    return null;
  }

  async function handleRequest(req, res) {
    if (closing) {
      sendJson(req, res, allowedOrigins, 503, { error: 'Server is shutting down.' });
      return;
    }

    const method = req.method || '';
    if (!ALLOWED_METHODS.has(method)) {
      sendJson(
        req,
        res,
        allowedOrigins,
        405,
        { error: 'Method not allowed.' },
        { Allow: 'GET, POST, OPTIONS' },
      );
      return;
    }

    const origin = req.headers.origin;
    const originAllowed = typeof origin !== 'string' || allowedOrigins.has(origin);

    if (method === 'OPTIONS') {
      if (typeof origin === 'string' && !originAllowed) {
        sendJson(req, res, allowedOrigins, 403, { error: 'Origin not allowed.' });
        return;
      }
      res.writeHead(204, buildHeaders(req, allowedOrigins));
      res.end();
      return;
    }

    if (!checkRateLimit(getClientIp(req))) {
      sendJson(
        req,
        res,
        allowedOrigins,
        429,
        { error: 'Too many requests. Please slow down.' },
        { 'Retry-After': String(Math.ceil(rateLimitWindowMs / 1000)) },
      );
      return;
    }

    const rawUrl = req.url || '/';
    if (rawUrl.length > 1024) {
      sendJson(req, res, allowedOrigins, 414, { error: 'Request URI too long.' });
      return;
    }

    let pathname;
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
      sendJson(req, res, allowedOrigins, 400, { error: 'Malformed request URL.' });
      return;
    }

    if (method === 'GET' && pathname === '/healthz') {
      sendJson(req, res, allowedOrigins, 200, { ok: true });
      return;
    }

    if (typeof origin === 'string' && !originAllowed) {
      sendJson(req, res, allowedOrigins, 403, { error: 'Origin not allowed.' });
      return;
    }

    if (method === 'POST' && pathname === '/api/rooms') {
      try {
        await readBoundedBody(req, maxBodyBytes);
      } catch (err) {
        sendJson(
          req,
          res,
          allowedOrigins,
          err.status || 400,
          { error: err.message },
          err.status === 413 ? { Connection: 'close' } : {},
        );
        return;
      }

      const now = Date.now();
      sweepExpired(now);
      if (rooms.size >= maxRooms) {
        sendJson(req, res, allowedOrigins, 503, { error: 'Room capacity reached. Try again later.' });
        return;
      }

      let code = null;
      for (let attempt = 0; attempt < 16; attempt += 1) {
        const candidate = generateRoomCode();
        if (!rooms.has(candidate)) {
          code = candidate;
          break;
        }
      }
      if (!code) {
        sendJson(req, res, allowedOrigins, 503, { error: 'Unable to allocate a room code.' });
        return;
      }

      const hostToken = randomBytes(32).toString('base64url');
      const expiresAt = now + roomTtlMs;
      rooms.set(code, {
        code,
        hostToken,
        guestToken: null,
        expiresAt,
        queues: { host: [], guest: [] },
        waiters: { host: null, guest: null },
      });

      sendJson(req, res, allowedOrigins, 201, {
        roomCode: code,
        role: 'host',
        token: hostToken,
        expiresAt,
      });
      return;
    }

    const match = method === 'POST' ? ROOM_ACTION_RE.exec(pathname) : null;
    if (!match) {
      sendJson(req, res, allowedOrigins, 404, { error: 'Not found.' });
      return;
    }

    const rawCode = match[1];
    const action = match[2];

    if (action !== 'join' && !extractBearerToken(req)) {
      sendJson(req, res, allowedOrigins, 401, { error: 'Authorization Bearer token required.' });
      return;
    }

    const code = normalizeRoomCode(rawCode);
    if (!code) {
      if (action !== 'join') {
        sendJson(req, res, allowedOrigins, 401, { error: 'Invalid or expired room token.' });
        return;
      }
      sendJson(req, res, allowedOrigins, 400, { error: 'Invalid room code format.' });
      return;
    }

    if (action === 'join') {
      try {
        await readBoundedBody(req, maxBodyBytes);
      } catch (err) {
        sendJson(
          req,
          res,
          allowedOrigins,
          err.status || 400,
          { error: err.message },
          err.status === 413 ? { Connection: 'close' } : {},
        );
        return;
      }

      const room = getLiveRoom(code);
      if (!room) {
        sendJson(req, res, allowedOrigins, 404, { error: 'Room not found or expired.' });
        return;
      }
      if (room.guestToken !== null) {
        sendJson(req, res, allowedOrigins, 409, { error: 'Room is already full.' });
        return;
      }

      const guestToken = randomBytes(32).toString('base64url');
      room.guestToken = guestToken;
      sendJson(req, res, allowedOrigins, 200, {
        roomCode: room.code,
        role: 'guest',
        token: guestToken,
        expiresAt: room.expiresAt,
      });
      return;
    }

    // Return a uniform 401 for missing rooms and invalid tokens so callers cannot
    // distinguish existing vs missing rooms on /signal or /poll.
    const room = getLiveRoom(code);
    if (!room) {
      safeTokenEquals(extractBearerToken(req) || '', dummyToken);
      sendJson(req, res, allowedOrigins, 401, { error: 'Invalid or expired room token.' });
      return;
    }

    const role = authenticate(req, room);
    if (!role) {
      sendJson(req, res, allowedOrigins, 401, { error: 'Invalid or expired room token.' });
      return;
    }

    if (action === 'signal') {
      let bodyBuf;
      try {
        bodyBuf = await readBoundedBody(req, maxBodyBytes);
      } catch (err) {
        sendJson(
          req,
          res,
          allowedOrigins,
          err.status || 400,
          { error: err.message },
          err.status === 413 ? { Connection: 'close' } : {},
        );
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(bodyBuf.toString('utf8'));
      } catch {
        sendJson(req, res, allowedOrigins, 400, { error: 'Request body must be valid JSON.' });
        return;
      }

      if (!isPlainObject(parsed) || typeof parsed.type !== 'string' || !ALLOWED_SIGNAL_TYPES.has(parsed.type)) {
        sendJson(req, res, allowedOrigins, 400, { error: 'Invalid signal message type.' });
        return;
      }

      const payload = parsed.payload === undefined ? null : parsed.payload;
      let serializedPayload;
      try {
        serializedPayload = typeof payload === 'string' ? payload : JSON.stringify(payload);
      } catch {
        sendJson(req, res, allowedOrigins, 400, { error: 'Invalid signal payload.' });
        return;
      }
      if (Buffer.byteLength(serializedPayload, 'utf8') > MAX_SIGNAL_PAYLOAD_BYTES) {
        sendJson(req, res, allowedOrigins, 413, { error: 'Signal payload exceeds 18 KB limit.' });
        return;
      }

      const peerRole = role === 'host' ? 'guest' : 'host';
      if (room.queues[peerRole].length >= MAX_QUEUE_LEN) {
        sendJson(req, res, allowedOrigins, 429, { error: 'Peer signal queue is full.' });
        return;
      }

      room.queues[peerRole].push({
        type: parsed.type,
        from: role,
        payload,
        ts: Date.now(),
      });

      if (room.waiters[peerRole]) {
        const messages = room.queues[peerRole].splice(0);
        resolveWaiter(room, peerRole, messages);
      }

      sendJson(req, res, allowedOrigins, 200, { ok: true });
      return;
    }

    if (action === 'poll') {
      try {
        await readBoundedBody(req, maxBodyBytes);
      } catch (err) {
        sendJson(
          req,
          res,
          allowedOrigins,
          err.status || 400,
          { error: err.message },
          err.status === 413 ? { Connection: 'close' } : {},
        );
        return;
      }

      if (room.queues[role].length > 0) {
        const messages = room.queues[role].splice(0);
        sendJson(req, res, allowedOrigins, 200, { messages });
        return;
      }

      if (room.waiters[role]) {
        resolveWaiter(room, role, []);
      }

      let settled = false;
      const timer = setTimeout(() => {
        if (room.waiters[role] === waiter) {
          room.waiters[role] = null;
        }
        waiter.finish([]);
      }, pollTimeoutMs);
      timer.unref();

      const onClose = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (room.waiters[role] === waiter) {
          room.waiters[role] = null;
        }
      };

      const waiter = {
        finish(messages) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          res.off('close', onClose);
          sendJson(req, res, allowedOrigins, 200, { messages });
        },
      };

      room.waiters[role] = waiter;
      res.on('close', onClose);
    }
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      // Never log or reflect request tokens, headers, or SDP contents.
      sendJson(req, res, allowedOrigins, 500, { error: 'Internal server error.' });
    });
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = Math.max(pollTimeoutMs + 10_000, 30_000);

  function listen() {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve({ host, port: boundPort, url: `http://${host}:${boundPort}` });
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  }

  function close() {
    if (closing) return Promise.resolve();
    closing = true;
    clearInterval(sweepTimer);
    for (const code of [...rooms.keys()]) {
      evictRoom(code);
    }
    rateBuckets.clear();
    return new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
  }

  function stats() {
    sweepExpired();
    return {
      activeRooms: rooms.size,
      maxRooms,
      roomTtlMs,
      pollTimeoutMs,
      allowedOrigins: [...allowedOrigins],
    };
  }

  return { server, listen, close, stats };
}

const isEntryPoint = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href,
);

if (isEntryPoint) {
  const instance = createSignalingServer();
  instance.listen().then((info) => {
    process.stdout.write(`Modem Wars signaling relay listening on ${info.url}\n`);
  }).catch((err) => {
    process.stderr.write(`Failed to start signaling relay: ${err.message}\n`);
    process.exitCode = 1;
  });

  const shutdown = () => {
    void instance.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
