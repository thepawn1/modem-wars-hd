// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';

import { LIMITS, PROTOCOL_VERSION } from '../public/src/constants.js';
import {
  buildIceServers,
  decodeDialCode,
  encodeDialCode,
  summarizeSdpCandidates,
} from '../public/src/transport.js';
import { createSignalingServer } from '../server/signaling.mjs';

const ALLOWED_ORIGIN = 'http://127.0.0.1:8080';
const BLOCKED_ORIGIN = 'https://evil.example';

const SAMPLE_OFFER_SDP = [
  'v=0',
  'o=- 123456789 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=ice-ufrag:abcd',
  'a=ice-pwd:supersecreticepassword1234',
  'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:1 1 udp 2122260223 192.168.1.5 54321 typ host',
  'a=candidate:2 1 udp 1686052607 203.0.113.9 54321 typ srflx raddr 192.168.1.5 rport 54321',
  'a=candidate:3 1 udp 41885439 198.51.100.2 3478 typ relay raddr 203.0.113.9 rport 54321',
  '',
].join('\r\n');

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function assertSecurityHeaders(res) {
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'");
}

describe('signaling relay server', () => {
  let instance;
  let baseUrl;

  before(async () => {
    instance = createSignalingServer({
      host: '127.0.0.1',
      port: 0,
      pollTimeoutMs: 250,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    const info = await instance.listen();
    baseUrl = info.url;
  });

  after(async () => {
    await instance.close();
  });

  test('rejects wildcard CORS origin at configuration time', () => {
    assert.throws(
      () => createSignalingServer({ host: '127.0.0.1', port: 0, allowedOrigins: ['*'] }),
      /Wildcard/,
    );
  });

  test('GET /healthz returns ok with required security headers', async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  test('CORS allow-list accepts listed origin and rejects unlisted origins without wildcard', async () => {
    const okPreflight = await fetch(`${baseUrl}/api/rooms`, {
      method: 'OPTIONS',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    assert.equal(okPreflight.status, 204);
    assertSecurityHeaders(okPreflight);
    assert.equal(okPreflight.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
    assert.equal(okPreflight.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');

    const badPreflight = await fetch(`${baseUrl}/api/rooms`, {
      method: 'OPTIONS',
      headers: { Origin: BLOCKED_ORIGIN },
    });
    assert.equal(badPreflight.status, 403);
    assertSecurityHeaders(badPreflight);
    assert.equal(badPreflight.headers.get('access-control-allow-origin'), null);

    const badPost = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { Origin: BLOCKED_ORIGIN },
    });
    assert.equal(badPost.status, 403);
    assertSecurityHeaders(badPost);
    const acao = badPost.headers.get('access-control-allow-origin');
    assert.equal(acao, null);
    assert.notEqual(acao, '*');

    const badHealth = await fetch(`${baseUrl}/healthz`, {
      headers: { Origin: BLOCKED_ORIGIN },
    });
    assert.equal(badHealth.headers.get('access-control-allow-origin'), null);
  });

  test('disallowed HTTP methods return 405 with security headers', async () => {
    for (const method of ['DELETE', 'PUT']) {
      const res = await fetch(`${baseUrl}/api/rooms`, { method });
      assert.equal(res.status, 405);
      assertSecurityHeaders(res);
      assert.equal(res.headers.get('allow'), 'GET, POST, OPTIONS');
    }
  });

  test('room lifecycle: create, join, reject 3rd join (409), reject missing (404)', async () => {
    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    assert.equal(createRes.status, 201);
    assertSecurityHeaders(createRes);
    assert.equal(createRes.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
    const hostData = await createRes.json();
    assert.match(hostData.roomCode, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(hostData.role, 'host');
    assert.ok(typeof hostData.token === 'string' && hostData.token.length >= 32);
    assert.ok(typeof hostData.expiresAt === 'number' && hostData.expiresAt > Date.now());

    const joinRes = await fetch(`${baseUrl}/api/rooms/${hostData.roomCode}/join`, {
      method: 'POST',
    });
    assert.equal(joinRes.status, 200);
    const guestData = await joinRes.json();
    assert.equal(guestData.roomCode, hostData.roomCode);
    assert.equal(guestData.role, 'guest');
    assert.notEqual(guestData.token, hostData.token);

    const thirdRes = await fetch(`${baseUrl}/api/rooms/${hostData.roomCode}/join`, {
      method: 'POST',
    });
    assert.equal(thirdRes.status, 409);

    const missingRes = await fetch(`${baseUrl}/api/rooms/ZZZZ-9999/join`, {
      method: 'POST',
    });
    assert.equal(missingRes.status, 404);
  });

  test('rejects missing, wrong, and query-string-only tokens with 401', async () => {
    const { roomCode, token } = await (await fetch(`${baseUrl}/api/rooms`, { method: 'POST' })).json();

    const missingRes = await fetch(`${baseUrl}/api/rooms/${roomCode}/poll`, { method: 'POST' });
    assert.equal(missingRes.status, 401);
    assertSecurityHeaders(missingRes);

    const wrongRes = await fetch(`${baseUrl}/api/rooms/${roomCode}/poll`, {
      method: 'POST',
      headers: { Authorization: 'Bearer not-a-valid-token' },
    });
    assert.equal(wrongRes.status, 401);

    const queryOnlyRes = await fetch(
      `${baseUrl}/api/rooms/${roomCode}/poll?token=${encodeURIComponent(token)}`,
      { method: 'POST' },
    );
    assert.equal(queryOnlyRes.status, 401);
  });

  test('signal wakes concurrent long-poll immediately and timeout returns empty array', async () => {
    const slow = createSignalingServer({
      host: '127.0.0.1',
      port: 0,
      pollTimeoutMs: 2000,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    const slowInfo = await slow.listen();
    try {
      const host = await (await fetch(`${slowInfo.url}/api/rooms`, { method: 'POST' })).json();
      const guest = await (
        await fetch(`${slowInfo.url}/api/rooms/${host.roomCode}/join`, { method: 'POST' })
      ).json();

      const startedAt = Date.now();
      const pollPromise = fetch(`${slowInfo.url}/api/rooms/${host.roomCode}/poll`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${host.token}` },
      });

      await new Promise((resolve) => setTimeout(resolve, 40));
      const sigRes = await fetch(`${slowInfo.url}/api/rooms/${host.roomCode}/signal`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${guest.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ type: 'guest_joined', payload: { cs: 'BRAVO' } }),
      });
      assert.equal(sigRes.status, 200);
      assert.deepEqual(await sigRes.json(), { ok: true });

      const pollRes = await pollPromise;
      const elapsed = Date.now() - startedAt;
      assert.equal(pollRes.status, 200);
      const pollBody = await pollRes.json();
      assert.equal(pollBody.messages.length, 1);
      assert.equal(pollBody.messages[0].type, 'guest_joined');
      assert.equal(pollBody.messages[0].from, 'guest');
      assert.deepEqual(pollBody.messages[0].payload, { cs: 'BRAVO' });
      assert.ok(elapsed < 1000, `expected immediate wake, took ${elapsed}ms`);
    } finally {
      await slow.close();
    }

    // Timeout on the main server (pollTimeoutMs: 250).
    const host = await (await fetch(`${baseUrl}/api/rooms`, { method: 'POST' })).json();
    const timeoutRes = await fetch(`${baseUrl}/api/rooms/${host.roomCode}/poll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${host.token}` },
    });
    assert.equal(timeoutRes.status, 200);
    assert.deepEqual(await timeoutRes.json(), { messages: [] });
  });

  test('rejects invalid signal types (400) and oversize bodies/payloads (413)', async () => {
    const host = await (await fetch(`${baseUrl}/api/rooms`, { method: 'POST' })).json();
    const authHeaders = {
      Authorization: `Bearer ${host.token}`,
      'Content-Type': 'application/json',
    };

    const badType = await fetch(`${baseUrl}/api/rooms/${host.roomCode}/signal`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'execute_order_66', payload: {} }),
    });
    assert.equal(badType.status, 400);

    const badJson = await fetch(`${baseUrl}/api/rooms/${host.roomCode}/signal`, {
      method: 'POST',
      headers: authHeaders,
      body: '{not-json',
    });
    assert.equal(badJson.status, 400);

    const oversizePayload = await fetch(`${baseUrl}/api/rooms/${host.roomCode}/signal`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'offer', payload: 'A'.repeat(19 * 1024) }),
    });
    assert.equal(oversizePayload.status, 413);

    const oversizeBody = await fetch(`${baseUrl}/api/rooms/${host.roomCode}/signal`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'offer', payload: 'B'.repeat(40 * 1024) }),
    });
    assert.equal(oversizeBody.status, 413);
    assertSecurityHeaders(oversizeBody);
  });

  test('expires and sweeps rooms after TTL', async () => {
    const shortTtl = createSignalingServer({
      host: '127.0.0.1',
      port: 0,
      roomTtlMs: 80,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    const info = await shortTtl.listen();
    try {
      const host = await (await fetch(`${info.url}/api/rooms`, { method: 'POST' })).json();
      assert.equal(shortTtl.stats().activeRooms, 1);

      await new Promise((resolve) => setTimeout(resolve, 160));
      assert.equal(shortTtl.stats().activeRooms, 0);

      const joinRes = await fetch(`${info.url}/api/rooms/${host.roomCode}/join`, {
        method: 'POST',
      });
      assert.equal(joinRes.status, 404);
    } finally {
      await shortTtl.close();
    }
  });

  test('enforces maxRooms capacity cap', async () => {
    const capped = createSignalingServer({
      host: '127.0.0.1',
      port: 0,
      maxRooms: 2,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    const info = await capped.listen();
    try {
      assert.equal((await fetch(`${info.url}/api/rooms`, { method: 'POST' })).status, 201);
      assert.equal((await fetch(`${info.url}/api/rooms`, { method: 'POST' })).status, 201);
      assert.equal((await fetch(`${info.url}/api/rooms`, { method: 'POST' })).status, 503);
    } finally {
      await capped.close();
    }
  });

  test('per-IP rate limit triggers 429', async () => {
    const limited = createSignalingServer({
      host: '127.0.0.1',
      port: 0,
      rateLimitMax: 4,
      rateLimitWindowMs: 5000,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    const info = await limited.listen();
    try {
      for (let i = 0; i < 4; i += 1) {
        const ok = await fetch(`${info.url}/healthz`);
        assert.equal(ok.status, 200);
      }
      const blocked = await fetch(`${info.url}/healthz`);
      assert.equal(blocked.status, 429);
      assertSecurityHeaders(blocked);
      assert.ok(blocked.headers.get('retry-after'));
    } finally {
      await limited.close();
    }
  });
});

describe('transport dial code codec and helpers', () => {
  test('encodeDialCode / decodeDialCode round-trips offer with compression and ignores whitespace', async () => {
    const payload = {
      v: PROTOCOL_VERSION,
      t: 'offer',
      sdp: SAMPLE_OFFER_SDP,
      cs: 'ALPHA-1',
    };
    const code = await encodeDialCode(payload);
    assert.ok(code.startsWith('MW1Z-') || code.startsWith('MW1R-'));
    assert.equal(code.includes('='), false);

    const spaced = `  ${code.slice(0, 40)}\n\t${code.slice(40)}  `;
    const decoded = await decodeDialCode(spaced);
    assert.deepEqual(decoded, payload);
  });

  test('decodeDialCode accepts uncompressed MW1R- payloads', async () => {
    const payload = {
      v: PROTOCOL_VERSION,
      t: 'answer',
      sdp: SAMPLE_OFFER_SDP,
      cs: 'BRAVO',
    };
    const rawCode = `MW1R-${toBase64Url(JSON.stringify(payload))}`;
    const decoded = await decodeDialCode(rawCode);
    assert.deepEqual(decoded, payload);
  });

  test('rejects malformed, oversize, corrupt, and zip-bomb dial codes', async () => {
    await assert.rejects(() => decodeDialCode(''), /empty/i);
    await assert.rejects(() => decodeDialCode(12345), /string/i);
    await assert.rejects(() => decodeDialCode('BAD1-abcd'), /prefix/i);
    await assert.rejects(() => decodeDialCode('MW1R-!@#$'), /invalid characters/i);
    await assert.rejects(
      () => decodeDialCode(`MW1R-${'A'.repeat(LIMITS.MAX_DIAL_CODE_LEN)}`),
      /too long/i,
    );
    await assert.rejects(
      () => decodeDialCode(`MW1R-${toBase64Url('{"v":1,"t":"offer","sdp":"short"}')}`),
      /missing required/i,
    );
    await assert.rejects(
      () => decodeDialCode(`MW1Z-${toBase64Url(Buffer.from([0xff, 0x00, 0xfe, 0x01]))}`),
      /corrupted|decompressed/i,
    );

    // Highly compressible payload exceeding LIMITS.MAX_DIAL_CODE_LEN * 2 after inflation.
    const huge = Buffer.alloc(LIMITS.MAX_DIAL_CODE_LEN * 4, 0x41);
    const bomb = `MW1Z-${toBase64Url(deflateRawSync(huge))}`;
    assert.ok(bomb.length < LIMITS.MAX_DIAL_CODE_LEN);
    await assert.rejects(() => decodeDialCode(bomb), /maximum allowed size/i);
  });

  test('buildIceServers sanitizes URLs, caps count, and keeps credentials off STUN', () => {
    const servers = buildIceServers({
      stunEnabled: true,
      customStunUrl: 'stun:stun.example.org:3478',
      turnUrl: 'turns:turn.example.org:5349?transport=tcp',
      turnUsername: 'temp-user',
      turnCredential: 'temp-pass+123=',
    });
    assert.equal(servers.length, LIMITS.MAX_ICE_SERVERS);
    assert.deepEqual(servers[0], {
      urls: 'turns:turn.example.org:5349?transport=tcp',
      username: 'temp-user',
      credential: 'temp-pass+123=',
    });
    assert.equal(servers[1].urls, 'stun:stun.example.org:3478');
    assert.equal(servers[1].username, undefined);

    const noStun = buildIceServers({
      stunEnabled: false,
      turnUrl: 'javascript:alert(1)',
    });
    assert.deepEqual(noStun, []);
  });

  test('summarizeSdpCandidates counts host, srflx, relay, and total candidates', () => {
    assert.deepEqual(summarizeSdpCandidates(SAMPLE_OFFER_SDP), {
      host: 1,
      srflx: 1,
      relay: 1,
      total: 3,
    });
    assert.deepEqual(summarizeSdpCandidates(''), { host: 0, srflx: 0, relay: 0, total: 0 });
  });
});
