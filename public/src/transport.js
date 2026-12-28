// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Browser P2P and local transport layer for Modem Wars HD.
// Uses only standard Web APIs (BroadcastChannel, WebRTC, CompressionStream, Fetch).

import {
  DEFAULT_STUN_URLS,
  LIMITS,
  MSG,
  PROTOCOL_VERSION,
} from './constants.js';
import {
  decodeEnvelope,
  encodeEnvelope,
  isPlainObject,
  sanitizeCallsign,
  sanitizeRoomCode,
  sanitizeText,
  validateDialPayload,
  validateIceServerUrl,
  validateSignalingUrl,
} from './protocol.js';

const DIAL_PREFIX_COMPRESSED = 'MW1Z-';
const DIAL_PREFIX_RAW = 'MW1R-';
const MAX_DECOMPRESSED_BYTES = LIMITS.MAX_DIAL_CODE_LEN * 2;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const HAS_CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/;
const MAX_PENDING_ICE = 64;
const MAX_PENDING_PINGS = 16;
const MAX_POLL_RETRIES = 3;
const INFLATE_WRITE_CHUNK = 4096;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function concatBytes(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  if (!str || !BASE64URL_RE.test(str)) {
    throw new Error('Dial code contains invalid characters.');
  }
  const mod = str.length % 4;
  if (mod === 1) {
    throw new Error('Dial code is truncated or malformed.');
  }
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  if (mod > 0) {
    base64 += '='.repeat(4 - mod);
  }
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Dial code is not valid base64url data.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deflateRaw(bytes) {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const writePromise = (async () => {
    await writer.write(bytes);
    await writer.close();
  })().catch((err) => err);

  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const writeErr = await writePromise;
    if (writeErr instanceof Error) throw writeErr;
  } finally {
    reader.releaseLock();
    writer.releaseLock();
  }
  return concatBytes(chunks, total);
}

async function inflateRawBounded(bytes, maxBytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser cannot decompress MW1Z dial codes.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let cancelled = false;

  // Feed small slices concurrently so backpressure triggers early on zip bombs.
  const writePromise = (async () => {
    try {
      for (let offset = 0; offset < bytes.byteLength; offset += INFLATE_WRITE_CHUNK) {
        if (cancelled) return;
        const slice = bytes.subarray(offset, offset + INFLATE_WRITE_CHUNK);
        await writer.write(slice);
      }
      if (!cancelled) {
        await writer.close();
      }
    } catch {
      // Write failures after cancellation or on corrupt input surface on reader.
    }
  })();

  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        cancelled = true;
        await reader.cancel().catch(() => {});
        await writer.abort().catch(() => {});
        throw new Error('Dial code exceeds maximum allowed size after decompression.');
      }
      chunks.push(value);
    }
    await writePromise;
  } catch (err) {
    cancelled = true;
    await reader.cancel().catch(() => {});
    await writer.abort().catch(() => {});
    await writePromise;
    if (err instanceof Error && err.message.startsWith('Dial code')) {
      throw err;
    }
    throw new Error('Dial code is corrupted and could not be decompressed.');
  }
  return concatBytes(chunks, total);
}

function randomSessionId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function normalizeRole(role) {
  return role === 'host' ? 'host' : 'guest';
}

function sanitizeCredential(value) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS_RE, '').trim().slice(0, 512);
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createStateEmitter(onState) {
  let current = 'idle';
  let closedEmitted = false;
  return {
    getState() {
      return current;
    },
    emit(nextState, detail = '', extra = null) {
      if (closedEmitted && nextState !== 'closed') return;
      if (nextState === 'closed') {
        if (closedEmitted) return;
        closedEmitted = true;
      }
      current = nextState;
      if (typeof onState === 'function') {
        const event = { state: nextState, detail };
        if (extra && typeof extra.rttMs === 'number') {
          event.rttMs = extra.rttMs;
        }
        onState(event);
      }
    },
  };
}

function encodeCheckedEnvelope(envelope) {
  try {
    const raw = encodeEnvelope(envelope);
    if (textEncoder.encode(raw).byteLength > LIMITS.MAX_MSG_BYTES) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

function resolveIceServers(iceServers) {
  if (Array.isArray(iceServers)) return iceServers;
  return buildIceServers({ stunEnabled: true });
}

function hasPublicCandidate(sdp) {
  return typeof sdp === 'string' && /\btyp\s+(srflx|relay)\b/.test(sdp);
}

function waitForIceGathering(pc, hasIceServers, timeoutMs, signal) {
  if (pc.iceGatheringState === 'complete' || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    let sawReflexive = hasPublicCandidate(pc.localDescription?.sdp);
    let softTimer = null;
    let hardTimer = null;

    function finish() {
      if (done) return;
      done = true;
      if (softTimer !== null) clearTimeout(softTimer);
      if (hardTimer !== null) clearTimeout(hardTimer);
      pc.removeEventListener('icegatheringstatechange', onStateChange);
      pc.removeEventListener('icecandidate', onCandidate);
      signal?.removeEventListener('abort', finish);
      resolve();
    }

    function scheduleSoft(delayMs) {
      if (softTimer !== null) return;
      softTimer = setTimeout(finish, delayMs);
    }

    function onStateChange() {
      if (pc.iceGatheringState === 'complete') finish();
    }

    function onCandidate(event) {
      if (!event.candidate || !event.candidate.candidate) {
        finish();
        return;
      }
      if (!sawReflexive && hasPublicCandidate(event.candidate.candidate)) {
        sawReflexive = true;
        scheduleSoft(450);
      }
    }

    pc.addEventListener('icegatheringstatechange', onStateChange);
    pc.addEventListener('icecandidate', onCandidate);
    signal?.addEventListener('abort', finish, { once: true });

    hardTimer = setTimeout(finish, timeoutMs);
    if (!hasIceServers) {
      scheduleSoft(Math.min(600, timeoutMs));
    } else if (sawReflexive) {
      scheduleSoft(450);
    }
  });
}

function validateIceCandidateInit(raw) {
  if (!isPlainObject(raw) || typeof raw.candidate !== 'string') return null;
  if (raw.candidate.length === 0 || raw.candidate.length > 1024) return null;
  if (HAS_CONTROL_CHAR_RE.test(raw.candidate)) return null;
  const out = { candidate: raw.candidate };
  if (raw.sdpMid !== undefined && raw.sdpMid !== null) {
    if (typeof raw.sdpMid !== 'string' || raw.sdpMid.length > 64) return null;
    out.sdpMid = raw.sdpMid;
  }
  if (raw.sdpMLineIndex !== undefined && raw.sdpMLineIndex !== null) {
    if (!Number.isInteger(raw.sdpMLineIndex) || raw.sdpMLineIndex < 0 || raw.sdpMLineIndex > 16) {
      return null;
    }
    out.sdpMLineIndex = raw.sdpMLineIndex;
  }
  return out;
}

async function readPeerStats(pc) {
  if (!pc || typeof pc.getStats !== 'function') return null;
  try {
    const report = await pc.getStats();
    let nominated = null;
    for (const stat of report.values()) {
      if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') {
        nominated = stat;
        break;
      }
    }
    if (!nominated) return null;
    const local = nominated.localCandidateId ? report.get(nominated.localCandidateId) : null;
    const remote = nominated.remoteCandidateId ? report.get(nominated.remoteCandidateId) : null;
    return {
      rttMs: typeof nominated.currentRoundTripTime === 'number'
        ? Math.round(nominated.currentRoundTripTime * 1000)
        : null,
      localCandidateType: local?.candidateType ?? null,
      remoteCandidateType: remote?.candidateType ?? null,
      bytesSent: typeof nominated.bytesSent === 'number' ? nominated.bytesSent : 0,
      bytesReceived: typeof nominated.bytesReceived === 'number' ? nominated.bytesReceived : 0,
    };
  } catch {
    return null;
  }
}

function createPingTracker(sendFn) {
  let timer = null;
  const pending = new Set();

  function stop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    pending.clear();
  }

  function start(intervalMs = LIMITS.PING_INTERVAL_MS) {
    stop();
    const safeInterval = Math.max(500, Math.min(30000, Number(intervalMs) || LIMITS.PING_INTERVAL_MS));
    const sendPing = () => {
      const ts = Date.now();
      if (pending.size >= MAX_PENDING_PINGS) {
        const oldest = pending.values().next().value;
        pending.delete(oldest);
      }
      if (sendFn({ t: MSG.PING, ts })) {
        pending.add(ts);
      }
    };
    sendPing();
    timer = setInterval(sendPing, safeInterval);
  }

  function observePong(ts) {
    if (!pending.has(ts)) return null;
    pending.delete(ts);
    return Math.max(0, Math.round(Date.now() - ts));
  }

  return { start, stop, observePong };
}

export async function encodeDialCode(payload) {
  const validated = validateDialPayload(payload);
  if (!validated) {
    throw new Error('Dial code payload is invalid.');
  }
  const jsonBytes = textEncoder.encode(JSON.stringify(validated));
  let prefix = DIAL_PREFIX_RAW;
  let encodedBytes = jsonBytes;

  if (typeof CompressionStream === 'function') {
    try {
      encodedBytes = await deflateRaw(jsonBytes);
      prefix = DIAL_PREFIX_COMPRESSED;
    } catch {
      prefix = DIAL_PREFIX_RAW;
      encodedBytes = jsonBytes;
    }
  }

  const code = `${prefix}${bytesToBase64Url(encodedBytes)}`;
  if (code.length > LIMITS.MAX_DIAL_CODE_LEN) {
    throw new Error('Generated dial code exceeds maximum allowed length.');
  }
  return code;
}

export async function decodeDialCode(codeStr) {
  if (typeof codeStr !== 'string') {
    throw new Error('Dial code must be a text string.');
  }
  const compact = codeStr.replace(/\s+/g, '');
  if (!compact) {
    throw new Error('Dial code is empty.');
  }
  if (compact.length > LIMITS.MAX_DIAL_CODE_LEN) {
    throw new Error('Dial code is too long.');
  }

  let compressed = false;
  let body = '';
  if (compact.startsWith(DIAL_PREFIX_COMPRESSED)) {
    compressed = true;
    body = compact.slice(DIAL_PREFIX_COMPRESSED.length);
  } else if (compact.startsWith(DIAL_PREFIX_RAW)) {
    body = compact.slice(DIAL_PREFIX_RAW.length);
  } else {
    throw new Error('Unrecognized dial code format. Expected MW1Z- or MW1R- prefix.');
  }

  const rawBytes = base64UrlToBytes(body);
  const jsonBytes = compressed
    ? await inflateRawBounded(rawBytes, MAX_DECOMPRESSED_BYTES)
    : rawBytes;
  if (jsonBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
    throw new Error('Dial code exceeds maximum allowed size.');
  }

  let parsed;
  try {
    parsed = JSON.parse(textDecoder.decode(jsonBytes));
  } catch {
    throw new Error('Dial code contains invalid JSON data.');
  }

  const validated = validateDialPayload(parsed);
  if (!validated) {
    throw new Error('Dial code is missing required WebRTC session fields.');
  }
  return validated;
}

export function buildIceServers({
  stunEnabled = true,
  customStunUrl = '',
  turnUrl = '',
  turnUsername = '',
  turnCredential = '',
} = {}) {
  const servers = [];
  const seen = new Set();

  function addEntry(rawUrl, allowedSchemes, extra) {
    if (servers.length >= LIMITS.MAX_ICE_SERVERS) return;
    const clean = validateIceServerUrl(rawUrl);
    if (!clean || seen.has(clean)) return;
    if (!allowedSchemes.some((scheme) => clean.startsWith(scheme))) return;
    seen.add(clean);
    servers.push(extra ? { urls: clean, ...extra } : { urls: clean });
  }

  // TODO(security): For public deployments, prefer short-lived TURN credentials fetched
  // from a token broker rather than long-lived static credentials entered by users.
  const turnExtra = {};
  const cleanUser = sanitizeCredential(turnUsername);
  const cleanCred = sanitizeCredential(turnCredential);
  if (cleanUser) turnExtra.username = cleanUser;
  if (cleanCred) turnExtra.credential = cleanCred;
  addEntry(turnUrl, ['turn:', 'turns:'], Object.keys(turnExtra).length > 0 ? turnExtra : null);

  if (stunEnabled) {
    addEntry(customStunUrl, ['stun:', 'stuns:'], null);
    for (const url of DEFAULT_STUN_URLS) {
      addEntry(url, ['stun:', 'stuns:'], null);
    }
  }

  return servers;
}

export function summarizeSdpCandidates(sdp) {
  const counts = { host: 0, srflx: 0, relay: 0, total: 0 };
  if (typeof sdp !== 'string' || !sdp) return counts;
  const lines = sdp.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('a=candidate:')) continue;
    counts.total += 1;
    const match = /\btyp\s+(host|srflx|relay)\b/.exec(line);
    if (match) {
      counts[match[1]] += 1;
    }
  }
  return counts;
}

export function createNullModemTransport({
  channelName = 'mw-link-01',
  role,
  callsign,
  onMessage,
  onState,
} = {}) {
  const normRole = normalizeRole(role);
  const safeChannel = sanitizeText(String(channelName || 'mw-link-01'), 48)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '') || 'mw-link-01';
  const safeCallsign = sanitizeCallsign(callsign || (normRole === 'host' ? 'HOST' : 'GUEST'));
  const sid = randomSessionId();
  const emitter = createStateEmitter(onState);

  if (typeof BroadcastChannel !== 'function') {
    emitter.emit('error', 'BroadcastChannel is not supported in this browser.');
    return {
      kind: 'null-modem',
      role: normRole,
      send: () => false,
      close: () => {},
      getState: emitter.getState,
    };
  }

  const channel = new BroadcastChannel(`modem-wars:${safeChannel}`);
  let peerSid = null;
  let closed = false;
  let helloTimer = null;

  function stopHello() {
    if (helloTimer !== null) {
      clearInterval(helloTimer);
      helloTimer = null;
    }
  }

  function postHello() {
    if (closed || peerSid !== null) return;
    try {
      channel.postMessage({ __nm: 'hello', role: normRole, sid, cs: safeCallsign });
    } catch {
      // Ignore transient channel closure races.
    }
  }

  function closeInternal(detail) {
    if (closed) return;
    closed = true;
    stopHello();
    peerSid = null;
    try {
      channel.close();
    } catch {
      // Already closed.
    }
    emitter.emit('closed', detail);
  }

  channel.onmessage = (event) => {
    if (closed || !isPlainObject(event.data)) return;
    const msg = event.data;

    if (msg.__nm === 'hello' || msg.__nm === 'ack' || msg.__nm === 'bye') {
      if (typeof msg.sid !== 'string' || !msg.sid || msg.sid === sid) return;
      if (msg.role !== 'host' && msg.role !== 'guest') return;
      if (msg.role === normRole) return;

      if (msg.__nm === 'hello') {
        if (peerSid !== null && peerSid !== msg.sid) return;
        try {
          channel.postMessage({
            __nm: 'ack',
            role: normRole,
            sid,
            to: msg.sid,
            cs: safeCallsign,
          });
        } catch {
          return;
        }
        if (peerSid === null) {
          peerSid = msg.sid;
          stopHello();
          emitter.emit('connected', 'NULL-MODEM LINK ACTIVE');
        }
        return;
      }

      if (msg.__nm === 'ack') {
        if (msg.to && msg.to !== sid) return;
        if (peerSid === null) {
          peerSid = msg.sid;
          stopHello();
          emitter.emit('connected', 'NULL-MODEM LINK ACTIVE');
        }
        return;
      }

      if (msg.__nm === 'bye' && peerSid === msg.sid) {
        closeInternal('NULL-MODEM PEER DISCONNECTED');
      }
      return;
    }

    if (msg.__nm === 'data') {
      if (msg.from === normRole) return;
      if (peerSid === null || msg.sid !== peerSid) return;
      if (typeof msg.raw !== 'string') return;
      const decoded = decodeEnvelope(msg.raw);
      if (decoded && typeof onMessage === 'function') {
        onMessage(decoded);
      }
    }
  };

  emitter.emit('waiting', `LISTENING ON ${safeChannel.toUpperCase()}`);
  postHello();
  helloTimer = setInterval(postHello, 500);

  function send(envelope) {
    if (closed || peerSid === null) return false;
    const raw = encodeCheckedEnvelope(envelope);
    if (!raw) return false;
    try {
      channel.postMessage({ __nm: 'data', from: normRole, sid, raw });
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    if (closed) return;
    try {
      channel.postMessage({ __nm: 'bye', role: normRole, sid });
    } catch {
      // Ignore post error while closing.
    }
    closeInternal('NULL-MODEM LINK CLOSED');
  }

  return {
    kind: 'null-modem',
    role: normRole,
    send,
    close,
    getState: emitter.getState,
  };
}

export function createWebRtcManualTransport({
  role,
  callsign,
  iceServers,
  onMessage,
  onState,
} = {}) {
  const normRole = normalizeRole(role);
  const safeCallsign = sanitizeCallsign(callsign || (normRole === 'host' ? 'HOST' : 'GUEST'));
  const resolvedIce = resolveIceServers(iceServers);
  const hasIceServers = resolvedIce.length > 0;
  const emitter = createStateEmitter(onState);
  const abortController = new AbortController();
  const connectedDetail = 'CARRIER LOCKED (P2P DTLS)';

  let pc = null;
  let dc = null;
  let closed = false;
  let everOpened = false;

  const pings = createPingTracker((env) => send(env));

  function ensurePeerConnection() {
    if (typeof RTCPeerConnection !== 'function') {
      emitter.emit('error', 'WebRTC is not supported in this browser.');
      throw new Error('WebRTC is not supported in this browser.');
    }
    if (!pc) {
      pc = new RTCPeerConnection({ iceServers: resolvedIce });
      pc.oniceconnectionstatechange = handleConnectionState;
      pc.onconnectionstatechange = handleConnectionState;
    }
    return pc;
  }

  function teardown() {
    pings.stop();
    abortController.abort();
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try {
        dc.close();
      } catch {
        // Ignore close error.
      }
      dc = null;
    }
    if (pc) {
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      try {
        pc.close();
      } catch {
        // Ignore close error.
      }
      pc = null;
    }
  }

  function handleConnectionState() {
    if (closed || !pc) return;
    const connState = pc.connectionState || pc.iceConnectionState;
    if (connState === 'failed' || pc.iceConnectionState === 'failed') {
      closed = true;
      teardown();
      const detail = everOpened
        ? 'CARRIER LOST (ICE CONNECTION FAILED).'
        : 'CARRIER FAILED. SYMMETRIC NAT OR STRICT FIREWALLS REQUIRE A TURN RELAY OR OPTIONAL SIGNALING RELAY.';
      emitter.emit('error', detail);
      return;
    }
    if (connState === 'closed') {
      closed = true;
      teardown();
      emitter.emit('closed', everOpened ? 'CARRIER LOST (PEER DISCONNECTED).' : 'CONNECTION CLOSED.');
      return;
    }
    if (connState === 'disconnected' && everOpened) {
      emitter.emit('connecting', 'SIGNAL FADING (WAITING FOR RECOVERY)...');
      return;
    }
    if (connState === 'connected' && dc && dc.readyState === 'open') {
      emitter.emit('connected', connectedDetail);
    }
  }

  function attachDataChannel(channel) {
    dc = channel;
    dc.onopen = () => {
      if (closed) return;
      everOpened = true;
      emitter.emit('connected', connectedDetail);
    };
    dc.onmessage = (event) => {
      if (closed || typeof event.data !== 'string') return;
      const decoded = decodeEnvelope(event.data);
      if (!decoded) return;
      if (decoded.t === MSG.PONG) {
        const rttMs = pings.observePong(decoded.ts);
        if (rttMs !== null) {
          emitter.emit('connected', connectedDetail, { rttMs });
        }
      }
      if (typeof onMessage === 'function') {
        onMessage(decoded);
      }
    };
    dc.onclose = () => {
      if (closed) return;
      closed = true;
      teardown();
      emitter.emit('closed', everOpened ? 'CARRIER LOST (PEER DISCONNECTED).' : 'DATA CHANNEL CLOSED.');
    };
    dc.onerror = () => {
      if (closed) return;
      closed = true;
      teardown();
      emitter.emit('error', 'DATA CHANNEL ERROR. TRY RECONNECTING.');
    };
  }

  async function createOffer() {
    if (closed) throw new Error('Transport is closed.');
    if (normRole !== 'host') throw new Error('Only the host can create an offer.');
    const conn = ensurePeerConnection();
    emitter.emit('connecting', 'GATHERING ICE CANDIDATES...');
    attachDataChannel(conn.createDataChannel('modem-wars', { ordered: true }));
    const offer = await conn.createOffer();
    await conn.setLocalDescription(offer);
    await waitForIceGathering(conn, hasIceServers, LIMITS.ICE_GATHER_TIMEOUT_MS, abortController.signal);
    if (closed) throw new Error('Transport closed while gathering candidates.');
    const sdp = conn.localDescription?.sdp || '';
    const dialCode = await encodeDialCode({
      v: PROTOCOL_VERSION,
      t: 'offer',
      sdp,
      cs: safeCallsign,
    });
    const candidates = summarizeSdpCandidates(sdp);
    emitter.emit('waiting', 'OFFER READY. SHARE DIAL CODE AND AWAIT ANSWER.');
    return { dialCode, candidates };
  }

  async function acceptAnswer(answerCode) {
    if (closed) throw new Error('Transport is closed.');
    if (normRole !== 'host') throw new Error('Only the host can accept an answer.');
    if (!pc) throw new Error('Create an offer before accepting an answer.');
    const payload = await decodeDialCode(answerCode);
    if (payload.t !== 'answer') {
      throw new Error('Expected an answer dial code, but received an offer.');
    }
    emitter.emit('connecting', 'LOCKING CARRIER WITH PEER...');
    await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
    return { remoteCallsign: payload.cs };
  }

  async function acceptOffer(offerCode) {
    if (closed) throw new Error('Transport is closed.');
    if (normRole !== 'guest') throw new Error('Only the guest can accept an offer.');
    const payload = await decodeDialCode(offerCode);
    if (payload.t !== 'offer') {
      throw new Error('Expected an offer dial code, but received an answer.');
    }
    const conn = ensurePeerConnection();
    emitter.emit('connecting', 'PROCESSING OFFER AND GATHERING ICE...');
    conn.ondatachannel = (event) => {
      if (!closed && event.channel) attachDataChannel(event.channel);
    };
    await conn.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
    const answer = await conn.createAnswer();
    await conn.setLocalDescription(answer);
    await waitForIceGathering(conn, hasIceServers, LIMITS.ICE_GATHER_TIMEOUT_MS, abortController.signal);
    if (closed) throw new Error('Transport closed while gathering candidates.');
    const sdp = conn.localDescription?.sdp || '';
    const dialCode = await encodeDialCode({
      v: PROTOCOL_VERSION,
      t: 'answer',
      sdp,
      cs: safeCallsign,
    });
    const candidates = summarizeSdpCandidates(sdp);
    emitter.emit('waiting', 'ANSWER READY. SEND DIAL CODE BACK TO HOST.');
    return { dialCode, remoteCallsign: payload.cs, candidates };
  }

  function send(envelope) {
    if (closed || !dc || dc.readyState !== 'open') return false;
    const raw = encodeCheckedEnvelope(envelope);
    if (!raw) return false;
    try {
      dc.send(raw);
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    teardown();
    emitter.emit('closed', 'CONNECTION CLOSED.');
  }

  return {
    kind: 'webrtc-manual',
    role: normRole,
    createOffer,
    acceptAnswer,
    acceptOffer,
    send,
    close,
    getState: emitter.getState,
    startPing: (opts) => pings.start(opts?.intervalMs),
    stopPing: () => pings.stop(),
    getRtcStats: () => readPeerStats(pc),
  };
}

export function createRelayWebRtcTransport({
  role,
  serverUrl,
  roomCode,
  callsign,
  iceServers,
  onMessage,
  onState,
} = {}) {
  const baseUrl = validateSignalingUrl(serverUrl);
  if (!baseUrl) {
    throw new Error('Invalid signaling server URL. Use https:// (or http://localhost for local testing).');
  }

  const normRole = normalizeRole(role);
  const safeCallsign = sanitizeCallsign(callsign || (normRole === 'host' ? 'HOST' : 'GUEST'));
  const resolvedIce = resolveIceServers(iceServers);
  const emitter = createStateEmitter(onState);
  const connectedDetail = 'CARRIER LOCKED (P2P DTLS)';

  const lifecycleAbort = new AbortController();
  const pollAbort = new AbortController();

  // Keep bearer token strictly in closure memory; never store in storage or URLs.
  let authToken = null;
  let activeRoomCode = roomCode ? sanitizeRoomCode(roomCode) : null;
  let pc = null;
  let dc = null;
  let closed = false;
  let everOpened = false;
  let offerSent = false;
  let answerSent = false;
  let polling = false;
  const pendingRemoteIce = [];

  const pings = createPingTracker((env) => send(env));

  function teardown() {
    pings.stop();
    pollAbort.abort();
    lifecycleAbort.abort();
    authToken = null;
    pendingRemoteIce.length = 0;
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try {
        dc.close();
      } catch {
        // Ignore close error.
      }
      dc = null;
    }
    if (pc) {
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      try {
        pc.close();
      } catch {
        // Ignore close error.
      }
      pc = null;
    }
  }

  function failWith(detail) {
    if (closed) return;
    closed = true;
    teardown();
    emitter.emit('error', detail);
  }

  async function apiFetch(path, { method = 'POST', body, auth = false, signal } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (auth) {
      if (!authToken) throw new Error('Missing signaling session token.');
      headers.Authorization = `Bearer ${authToken}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      mode: 'cors',
      cache: 'no-store',
      signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg = isPlainObject(data) && typeof data.error === 'string'
        ? sanitizeText(data.error, 120)
        : `Signaling request failed (HTTP ${res.status}).`;
      const err = new Error(msg || `Signaling request failed (HTTP ${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function sendSignal(type, payload) {
    if (closed || !authToken || !activeRoomCode) return;
    await apiFetch(`/api/rooms/${encodeURIComponent(activeRoomCode)}/signal`, {
      method: 'POST',
      body: { type, payload },
      auth: true,
      signal: lifecycleAbort.signal,
    });
  }

  function attachDataChannel(channel) {
    dc = channel;
    dc.onopen = () => {
      if (closed) return;
      everOpened = true;
      pollAbort.abort();
      authToken = null;
      emitter.emit('connected', connectedDetail);
    };
    dc.onmessage = (event) => {
      if (closed || typeof event.data !== 'string') return;
      const decoded = decodeEnvelope(event.data);
      if (!decoded) return;
      if (decoded.t === MSG.PONG) {
        const rttMs = pings.observePong(decoded.ts);
        if (rttMs !== null) {
          emitter.emit('connected', connectedDetail, { rttMs });
        }
      }
      if (typeof onMessage === 'function') {
        onMessage(decoded);
      }
    };
    dc.onclose = () => {
      if (closed) return;
      closed = true;
      teardown();
      emitter.emit('closed', everOpened ? 'CARRIER LOST (PEER DISCONNECTED).' : 'DATA CHANNEL CLOSED.');
    };
    dc.onerror = () => {
      failWith('DATA CHANNEL ERROR. TRY RECONNECTING.');
    };
  }

  function handleConnectionState() {
    if (closed || !pc) return;
    const connState = pc.connectionState || pc.iceConnectionState;
    if (connState === 'failed' || pc.iceConnectionState === 'failed') {
      const detail = everOpened
        ? 'CARRIER LOST (ICE CONNECTION FAILED).'
        : 'CARRIER FAILED. SYMMETRIC NAT OR STRICT FIREWALLS REQUIRE A TURN RELAY.';
      failWith(detail);
      return;
    }
    if (connState === 'closed') {
      closed = true;
      teardown();
      emitter.emit('closed', everOpened ? 'CARRIER LOST (PEER DISCONNECTED).' : 'CONNECTION CLOSED.');
      return;
    }
    if (connState === 'disconnected' && everOpened) {
      emitter.emit('connecting', 'SIGNAL FADING (WAITING FOR RECOVERY)...');
      return;
    }
    if (connState === 'connected' && dc && dc.readyState === 'open') {
      emitter.emit('connected', connectedDetail);
    }
  }

  function createPeerConnection() {
    if (typeof RTCPeerConnection !== 'function') {
      throw new Error('WebRTC is not supported in this browser.');
    }
    const conn = new RTCPeerConnection({ iceServers: resolvedIce });
    conn.oniceconnectionstatechange = handleConnectionState;
    conn.onconnectionstatechange = handleConnectionState;
    conn.onicecandidate = (event) => {
      if (closed || everOpened || !event.candidate || !event.candidate.candidate) return;
      void sendSignal('ice', {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid ?? null,
        sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
      }).catch(() => {});
    };
    pc = conn;
    return conn;
  }

  async function flushPendingIce() {
    if (!pc || !pc.remoteDescription) return;
    while (pendingRemoteIce.length > 0 && !closed) {
      const candidate = pendingRemoteIce.shift();
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale or unsupported candidates.
      }
    }
  }

  async function handleSignal(signalMsg) {
    if (closed || everOpened || !isPlainObject(signalMsg)) return;
    const { type, payload } = signalMsg;

    if (type === 'guest_joined' && normRole === 'host') {
      if (offerSent) return;
      offerSent = true;
      emitter.emit('connecting', 'PEER JOINED. NEGOTIATING P2P CARRIER...');
      const conn = createPeerConnection();
      attachDataChannel(conn.createDataChannel('modem-wars', { ordered: true }));
      const offer = await conn.createOffer();
      await conn.setLocalDescription(offer);
      await sendSignal('offer', { sdp: offer.sdp, cs: safeCallsign });
      return;
    }

    if (type === 'offer' && normRole === 'guest') {
      if (answerSent) return;
      const validated = validateDialPayload({
        v: PROTOCOL_VERSION,
        t: 'offer',
        sdp: payload?.sdp,
        cs: payload?.cs,
      });
      if (!validated) return;
      answerSent = true;
      emitter.emit('connecting', 'OFFER RECEIVED. LOCKING P2P CARRIER...');
      const conn = createPeerConnection();
      conn.ondatachannel = (event) => {
        if (!closed && event.channel) attachDataChannel(event.channel);
      };
      await conn.setRemoteDescription({ type: 'offer', sdp: validated.sdp });
      await flushPendingIce();
      const answer = await conn.createAnswer();
      await conn.setLocalDescription(answer);
      await sendSignal('answer', { sdp: answer.sdp, cs: safeCallsign });
      return;
    }

    if (type === 'answer' && normRole === 'host') {
      if (!pc || pc.remoteDescription) return;
      const validated = validateDialPayload({
        v: PROTOCOL_VERSION,
        t: 'answer',
        sdp: payload?.sdp,
        cs: payload?.cs,
      });
      if (!validated) return;
      emitter.emit('connecting', 'ANSWER RECEIVED. LOCKING P2P CARRIER...');
      await pc.setRemoteDescription({ type: 'answer', sdp: validated.sdp });
      await flushPendingIce();
      return;
    }

    if (type === 'ice') {
      const candidate = validateIceCandidateInit(payload);
      if (!candidate) return;
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(candidate);
        } catch {
          // Ignore invalid or duplicate candidates.
        }
      } else if (pendingRemoteIce.length < MAX_PENDING_ICE) {
        pendingRemoteIce.push(candidate);
      }
      return;
    }

    if (type === 'bye' && !everOpened) {
      closed = true;
      teardown();
      emitter.emit('closed', 'PEER CANCELLED CONNECTION.');
    }
  }

  async function startPollLoop() {
    if (polling) return;
    polling = true;
    let consecutiveFailures = 0;

    while (!closed && !everOpened && !pollAbort.signal.aborted && authToken && activeRoomCode) {
      try {
        const data = await apiFetch(`/api/rooms/${encodeURIComponent(activeRoomCode)}/poll`, {
          method: 'POST',
          auth: true,
          signal: pollAbort.signal,
        });
        consecutiveFailures = 0;
        if (isPlainObject(data) && Array.isArray(data.messages)) {
          for (const msg of data.messages) {
            if (closed || everOpened) break;
            await handleSignal(msg);
          }
        }
      } catch (err) {
        if (closed || everOpened || pollAbort.signal.aborted || isAbortError(err)) {
          break;
        }
        const status = err?.status;
        if (status === 401 || status === 404 || status === 410) {
          failWith('SIGNALING ROOM EXPIRED OR CLOSED.');
          break;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_POLL_RETRIES) {
          failWith('LOST CONTACT WITH SIGNALING RELAY.');
          break;
        }
        await sleep(750 * consecutiveFailures, pollAbort.signal);
      }
    }
    polling = false;
  }

  async function hostRoom() {
    if (closed) throw new Error('Transport is closed.');
    if (normRole !== 'host') throw new Error('Only the host can open a room.');
    emitter.emit('connecting', 'OPENING RELAY ROOM...');
    const data = await apiFetch('/api/rooms', {
      method: 'POST',
      signal: lifecycleAbort.signal,
    });
    const code = sanitizeRoomCode(data?.roomCode);
    if (!code || typeof data?.token !== 'string' || data.token.length < 16) {
      throw new Error('Signaling server returned an invalid room response.');
    }
    activeRoomCode = code;
    authToken = data.token;
    emitter.emit('waiting', `ROOM ${code} OPEN. WAITING FOR PEER...`);
    void startPollLoop();
    return { roomCode: code, expiresAt: data.expiresAt };
  }

  async function joinRoom(code = activeRoomCode) {
    if (closed) throw new Error('Transport is closed.');
    if (normRole !== 'guest') throw new Error('Only the guest can join a room.');
    const cleanCode = sanitizeRoomCode(code);
    if (!cleanCode) {
      throw new Error('Invalid room code format. Example: ABCD-2345.');
    }
    emitter.emit('connecting', `DIALING ROOM ${cleanCode}...`);
    const data = await apiFetch(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
      method: 'POST',
      signal: lifecycleAbort.signal,
    });
    if (typeof data?.token !== 'string' || data.token.length < 16) {
      throw new Error('Signaling server returned an invalid join response.');
    }
    activeRoomCode = sanitizeRoomCode(data.roomCode) || cleanCode;
    authToken = data.token;
    emitter.emit('connecting', 'ROOM JOINED. WAITING FOR HOST OFFER...');
    await sendSignal('guest_joined', { cs: safeCallsign });
    void startPollLoop();
    return { roomCode: activeRoomCode, expiresAt: data.expiresAt };
  }

  function send(envelope) {
    if (closed || !dc || dc.readyState !== 'open') return false;
    const raw = encodeCheckedEnvelope(envelope);
    if (!raw) return false;
    try {
      dc.send(raw);
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    teardown();
    emitter.emit('closed', 'CONNECTION CLOSED.');
  }

  return {
    kind: 'webrtc-relay',
    role: normRole,
    hostRoom,
    joinRoom,
    send,
    close,
    getState: emitter.getState,
    startPing: (opts) => pings.start(opts?.intervalMs),
    stopPing: () => pings.stop(),
    getRtcStats: () => readPeerStats(pc),
  };
}
