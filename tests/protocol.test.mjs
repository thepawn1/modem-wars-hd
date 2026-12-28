// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIONS,
  CMD,
  GRID_H,
  GRID_W,
  GROUPS,
  GROUP_SHORT,
  LIMITS,
  MSG,
  PHASES,
  PROTOCOL_VERSION,
  SCENARIO_IDS,
  STANCE,
} from '../public/src/constants.js';
import {
  createRateLimiter,
  decodeEnvelope,
  encodeEnvelope,
  isPlainObject,
  mapIdToSeed,
  normalizeGroupName,
  sanitizeCallsign,
  sanitizeRoomCode,
  sanitizeText,
  seedToMapId,
  validateCommand,
  validateDialPayload,
  validateEnvelope,
  validateFilm,
  validateIceServerUrl,
  validateMatchConfig,
  validateSignalingUrl,
  validateSnapshot,
} from '../public/src/protocol.js';

const VALID_SDP = [
  'v=0',
  'o=- 123456 2 IN IP4 127.0.0.1',
  's=-',
  'a=ice-ufrag:abcd',
  'a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF',
  '',
].join('\r\n');

describe('protocol validation and sanitization', () => {
  it('isPlainObject rejects non-plain values and allows plain/null-proto objects', () => {
    class Custom {}
    assert.equal(isPlainObject({}), true);
    assert.equal(isPlainObject(Object.create(null)), true);
    assert.equal(isPlainObject(null), false);
    assert.equal(isPlainObject([]), false);
    assert.equal(isPlainObject('hi'), false);
    assert.equal(isPlainObject(42), false);
    assert.equal(isPlainObject(new Date()), false);
    assert.equal(isPlainObject(new Custom()), false);
  });

  it('normalizes Able-Baker group names and single-letter aliases', () => {
    for (const g of GROUPS) {
      assert.equal(normalizeGroupName(g), g);
      assert.equal(normalizeGroupName(g.toLowerCase()), g);
      assert.equal(normalizeGroupName(`  ${GROUP_SHORT[g]}  `), g);
      assert.equal(normalizeGroupName(GROUP_SHORT[g].toLowerCase()), g);
    }
    assert.equal(normalizeGroupName(null), null);
    assert.equal(normalizeGroupName('Z'), undefined);
    assert.equal(normalizeGroupName(''), undefined);
    assert.equal(normalizeGroupName(123), undefined);
  });

  it('round-trips shareable map IDs and seeds', () => {
    for (const seed of [0, 1, 42, 65535, 1048575, 123456, 0x01ABCDE]) {
      const id = seedToMapId(seed);
      assert.equal(id.length, 5);
      if (seed < (1 << 20)) {
        assert.equal(id.endsWith('='), true);
      }
      assert.equal(mapIdToSeed(id), seed, `Round-trip failed for seed ${seed} (${id})`);
    }
    assert.equal(mapIdToSeed('19880901'), 19880901);
    assert.equal(typeof mapIdToSeed('CLASSIC'), 'number');
    assert.equal(mapIdToSeed(''), null);
    assert.equal(mapIdToSeed('!!!'), null);
    assert.equal(mapIdToSeed(42), null);
  });

  it('validates all 7 scenarios and match config flags with prototype-pollution stripping', () => {
    for (const scenario of SCENARIO_IDS) {
      const cfg = validateMatchConfig({ scenario, clicks: 60, seed: 7 });
      assert.deepEqual(cfg, {
        scenario,
        clicks: 60,
        seed: 7,
        bridges: false,
        recyclers: false,
        comSpeed: 1,
        terPts: 1,
      });
    }
    const fullCfg = validateMatchConfig({
      scenario: 'full_war',
      clicks: 300,
      seed: 19880901,
      bridges: true,
      recyclers: true,
      comSpeed: 3,
      terPts: 2,
    });
    assert.deepEqual(fullCfg, {
      scenario: 'full_war',
      clicks: 300,
      seed: 19880901,
      bridges: true,
      recyclers: true,
      comSpeed: 3,
      terPts: 2,
    });
    // Out-of-range optional fields fall back safely to defaults.
    const fallbackCfg = validateMatchConfig({
      scenario: 'defender',
      clicks: 180,
      seed: 9,
      bridges: 'yes',
      recyclers: 1,
      comSpeed: 9,
      terPts: 5,
    });
    assert.equal(fallbackCfg.bridges, false);
    assert.equal(fallbackCfg.recyclers, false);
    assert.equal(fallbackCfg.comSpeed, 1);
    assert.equal(fallbackCfg.terPts, 1);

    assert.equal(validateMatchConfig({ scenario: 'blitz', clicks: 60, seed: 1 }), null);
    assert.equal(validateMatchConfig({ scenario: 'scrimmage', clicks: 55, seed: 1 }), null);
    // Classic lengths are accepted alongside legacy lengths.
    for (const clicks of [31, 63, 127, 254, 40, 60, 100, 180, 300]) {
      assert.equal(validateMatchConfig({ scenario: 'the_bomb', clicks, seed: 1 }).clicks, clicks);
    }
    assert.equal(validateMatchConfig({ scenario: 'scrimmage', clicks: 60, seed: -1 }), null);

    const rawEnv = JSON.parse(
      '{"v":1,"t":"hello","callsign":"ACE","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}',
    );
    const env = validateEnvelope(rawEnv);
    assert.deepEqual(env, { v: 1, t: MSG.HELLO, callsign: 'ACE' });
    assert.equal(Object.hasOwn(env, '__proto__'), false);
    assert.equal(({}).polluted, undefined);
    assert.equal(({}).polluted2, undefined);

    const rawCmd = JSON.parse(
      '{"type":"setup_ready","ready":true,"__proto__":{"admin":1},"extra":"drop"}',
    );
    const cmd = validateCommand(rawCmd);
    assert.deepEqual(cmd, { type: CMD.SETUP_READY, ready: true });
    assert.equal(Object.hasOwn(cmd, 'extra'), false);
  });

  it('validates all legacy and v2 commands and rejects malformed inputs', () => {
    for (const bad of [null, undefined, 0, 'order', [], {}, { type: 123 }, { type: 'unknown' }]) {
      assert.equal(validateCommand(bad), null);
    }

    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [1], action: ACTIONS.MOVE, x: Number.NaN, y: 5 }), null);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [1], action: ACTIONS.MOVE, x: 5, y: Infinity }), null);
    assert.equal(validateCommand({ type: CMD.LAUNCH_MISSILE, x: -Infinity, y: 10 }), null);

    const clamped = validateCommand({
      type: CMD.ORDER,
      unitIds: [1, 1, 2],
      action: ACTIONS.MOVE,
      x: -999,
      y: 999,
      group: 'a',
      directUnit: true,
    });
    assert.deepEqual(clamped, {
      type: CMD.ORDER,
      unitIds: [1, 2],
      action: ACTIONS.MOVE,
      x: 0.25,
      y: GRID_H - 0.25,
      group: 'ALPHA',
      directUnit: true,
    });

    assert.deepEqual(
      validateCommand({ type: CMD.SETUP_MOVE, unitIds: [1], x: 10, y: 30, group: 'DELTA' }),
      { type: CMD.SETUP_MOVE, unitIds: [1], x: 10, y: 30, group: 'DELTA' },
    );

    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [1], action: ACTIONS.MOVE }), null);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [1], action: ACTIONS.ATTACK_MOVE }), null);
    assert.deepEqual(validateCommand({ type: CMD.ORDER, unitIds: [1], action: ACTIONS.RETREAT }), {
      type: CMD.ORDER,
      unitIds: [1],
      action: ACTIONS.RETREAT,
    });

    const tooMany = Array.from({ length: LIMITS.MAX_IDS_PER_CMD + 1 }, (_, i) => i + 1);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: tooMany, action: ACTIONS.HOLD }), null);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [], action: ACTIONS.HOLD }), null);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [0], action: ACTIONS.HOLD }), null);
    assert.equal(validateCommand({ type: CMD.ORDER, unitIds: [1.5], action: ACTIONS.HOLD }), null);

    // ASSIGN_GROUP
    assert.equal(validateCommand({ type: CMD.ASSIGN_GROUP, unitIds: [1], group: 'Z' }), null);
    assert.deepEqual(validateCommand({ type: CMD.ASSIGN_GROUP, unitIds: [1], group: 'B' }), {
      type: CMD.ASSIGN_GROUP,
      unitIds: [1],
      group: 'BAKER',
    });
    assert.deepEqual(validateCommand({ type: CMD.ASSIGN_GROUP, unitIds: [1], group: null }), {
      type: CMD.ASSIGN_GROUP,
      unitIds: [1],
      group: null,
    });

    // GROUP_OPTION
    assert.deepEqual(
      validateCommand({ type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'dig_in', enabled: true }),
      { type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'dig_in', enabled: true },
    );
    assert.deepEqual(
      validateCommand({ type: CMD.GROUP_OPTION, group: 'E', option: 'blitz', enabled: false }),
      { type: CMD.GROUP_OPTION, group: 'EASY', option: 'blitz', enabled: false },
    );
    assert.deepEqual(
      validateCommand({ type: CMD.GROUP_OPTION, group: 'FOX', option: 'cloak', enabled: true }),
      { type: CMD.GROUP_OPTION, group: 'FOX', option: 'cloak', enabled: true },
    );
    assert.equal(validateCommand({ type: CMD.GROUP_OPTION, group: null, option: 'cloak', enabled: true }), null);
    assert.equal(validateCommand({ type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'bad', enabled: true }), null);
    assert.equal(validateCommand({ type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'cloak', enabled: 1 }), null);

    // FORMATION
    assert.deepEqual(
      validateCommand({ type: CMD.FORMATION, group: 'D', op: 'sweep_left' }),
      { type: CMD.FORMATION, group: 'DELTA', op: 'sweep_left' },
    );
    assert.deepEqual(
      validateCommand({ type: CMD.FORMATION, group: 'DELTA', op: 'sweep_right' }),
      { type: CMD.FORMATION, group: 'DELTA', op: 'sweep_right' },
    );
    assert.deepEqual(
      validateCommand({ type: CMD.FORMATION, group: 'DELTA', op: 'reverse' }),
      { type: CMD.FORMATION, group: 'DELTA', op: 'reverse' },
    );
    const customForm = validateCommand({
      type: CMD.FORMATION,
      group: 'ALPHA',
      op: 'custom',
      slots: [{ id: 1, dx: -99, dy: 99 }, { id: 2, dx: 1.5, dy: -2 }],
    });
    assert.deepEqual(customForm, {
      type: CMD.FORMATION,
      group: 'ALPHA',
      op: 'custom',
      slots: [
        { id: 1, dx: -LIMITS.CUSTOM_SLOT_RANGE, dy: LIMITS.CUSTOM_SLOT_RANGE },
        { id: 2, dx: 1.5, dy: -2 },
      ],
    });
    assert.equal(validateCommand({ type: CMD.FORMATION, group: 'ALPHA', op: 'custom', slots: [] }), null);
    assert.equal(
      validateCommand({
        type: CMD.FORMATION,
        group: 'ALPHA',
        op: 'custom',
        slots: [{ id: 1, dx: 0, dy: 0 }, { id: 1, dx: 1, dy: 0 }],
      }),
      null,
    );
    assert.equal(validateCommand({ type: CMD.FORMATION, group: null, op: 'reverse' }), null);

    // LAUNCH_DRONE, STEER_DRONE, DETONATE_DRONE
    assert.deepEqual(validateCommand({ type: CMD.LAUNCH_DRONE }), { type: CMD.LAUNCH_DRONE });
    assert.deepEqual(validateCommand({ type: CMD.LAUNCH_DRONE, angle: -1.5 }), { type: CMD.LAUNCH_DRONE, angle: -1.5 });
    assert.equal(validateCommand({ type: CMD.LAUNCH_DRONE, angle: Number.NaN }), null);
    assert.deepEqual(validateCommand({ type: CMD.STEER_DRONE, angle: 0.25 }), { type: CMD.STEER_DRONE, angle: 0.25 });
    assert.equal(validateCommand({ type: CMD.STEER_DRONE }), null);
    assert.deepEqual(validateCommand({ type: CMD.DETONATE_DRONE }), { type: CMD.DETONATE_DRONE });
    assert.deepEqual(validateCommand({ type: CMD.DETONATE_DRONE, droneId: 7 }), { type: CMD.DETONATE_DRONE, droneId: 7 });
    assert.equal(validateCommand({ type: CMD.DETONATE_DRONE, droneId: -3 }), null);

    // REPAIR_PULSE
    for (const target of ['unstun', 'energy', 'battle', 'radar', 'drone']) {
      assert.deepEqual(validateCommand({ type: CMD.REPAIR_PULSE, target }), { type: CMD.REPAIR_PULSE, target });
    }
    assert.equal(validateCommand({ type: CMD.REPAIR_PULSE, target: 'invalid' }), null);
    assert.equal(validateCommand({ type: CMD.SETUP_READY, ready: 'yes' }), null);
  });

  it('strips control chars, filters XSS-like callsigns, and enforces length caps', () => {
    const dirty = '  \u0000\u0007hello\u001b[31m\nworld\u007f\u009f  ';
    assert.equal(sanitizeText(dirty, 50), 'hello[31mworld');
    assert.equal(sanitizeText('a'.repeat(500)).length, LIMITS.MAX_CHAT_LEN);
    assert.equal(sanitizeText(12345), '');

    assert.equal(sanitizeCallsign('<script>alert(1)</script>'), 'SCRIPTALERT1SCRI');
    assert.equal(sanitizeCallsign('\u0000<<<>>>', 'FALLBACK'), 'FALLBACK');
    assert.equal(sanitizeCallsign('  red-leader 01  '), 'RED-LEADER 01');
    assert.equal(sanitizeCallsign('A'.repeat(64)).length, LIMITS.MAX_CALLSIGN_LEN);

    assert.equal(sanitizeRoomCode('ab23cd45'), 'AB23-CD45');
    assert.equal(sanitizeRoomCode('ab23-cd45'), 'AB23-CD45');
    assert.equal(sanitizeRoomCode('bad!'), null);
  });

  it('rejects oversize and invalid JSON envelopes', () => {
    const huge = encodeEnvelope({ t: MSG.CHAT, text: 'x'.repeat(LIMITS.MAX_MSG_BYTES + 100) });
    assert.equal(decodeEnvelope(huge), null);
    assert.equal(decodeEnvelope('{not json'), null);
    assert.equal(decodeEnvelope(123), null);
    assert.equal(decodeEnvelope(JSON.stringify({ v: 99, t: MSG.PING, ts: 1 })), null);
    assert.equal(decodeEnvelope(JSON.stringify({ v: 1, t: MSG.PING, ts: null })), null);
    assert.equal(validateEnvelope({ v: 1, t: MSG.PING, ts: Number.NaN }), null);

    const ok = decodeEnvelope(encodeEnvelope({ t: MSG.CHAT, text: 'glhf' }));
    assert.deepEqual(ok, { v: PROTOCOL_VERSION, t: MSG.CHAT, text: 'glhf' });
  });

  it('validates v2 snapshots with stances, comcen status, radar contacts, and stats', () => {
    assert.equal(validateSnapshot(null), null);
    assert.equal(validateSnapshot({ tick: -1, phase: PHASES.SETUP, clicksLeft: 60, scores: [0, 0], ready: [false, false], units: [] }), null);
    assert.equal(validateSnapshot({ tick: 0, phase: 'bad', clicksLeft: 60, scores: [0, 0], ready: [false, false], units: [] }), null);
    const snap = validateSnapshot({
      tick: 5,
      phase: PHASES.PLAYING,
      clicksLeft: 12.5,
      lastQuarter: true,
      scores: [10.9, -5],
      ready: [true, true],
      droneAlert: true,
      comcen: {
        alive: true,
        x: 24,
        y: 43,
        energy: 68,
        maxEnergy: 100,
        stunned: true,
        stunProgress: 36,
        subsystems: { battle: 'damaged', radar: 'ok', drone: 'bogus' },
        repairProgress: { battle: 50, radar: 0, drone: 0 },
        missiles: 19,
        drones: 4,
        missileCd: 0.5,
        droneCd: 1.2,
        revealed: true,
      },
      activeDrone: { id: 99, x: 20, y: 20, angle: -1.5, fuel: 88.5 },
      radarContacts: [
        { x: 22, y: 38, kind: 'spy', team: 1, blurry: true },
        { x: 22, y: 38, kind: 'bad', team: 1, blurry: false },
      ],
      stats: [
        { grunt: 28, rider: 12, boomer: 6, spy: 3, drones: 4, missiles: 19, kills: 2, recycler: 'active' },
        { grunt: 26, rider: 12, boomer: 6, spy: 3, drones: 5, missiles: 20, kills: 0, recycler: 'blocked' },
      ],
      units: [{
        id: 1,
        team: 0,
        type: 'grunt',
        x: 100,
        y: -2,
        energy: 50,
        maxEnergy: 100,
        stance: STANCE.DUG_IN,
        cloaked: true,
        stunned: false,
        reloading: true,
        digPct: 1,
        group: 'A',
      }],
      projectiles: [{ id: 1, team: 0, kind: 'bad', x: 1, y: 1, sx: 0, sy: 0, tx: 2, ty: 2 }],
      effects: [
        { kind: 'stun', x: 10, y: 10, r: 2.6, team: 0 },
        { kind: 'bad', x: 1, y: 1 },
      ],
      notices: ['\u0000HI'],
      fog: 'x'.repeat(7000),
    });
    assert.ok(snap);
    assert.equal(snap.lastQuarter, true);
    assert.equal(snap.droneAlert, true);
    assert.equal(snap.comcen.subsystems.battle, 'damaged');
    assert.equal(snap.comcen.subsystems.drone, 'ok');
    assert.equal(snap.activeDrone.fuel, 88.5);
    assert.equal(snap.radarContacts.length, 1);
    assert.equal(snap.radarContacts[0].blurry, true);
    assert.equal(snap.stats[0].recycler, 'active');
    assert.equal(snap.stats[1].recycler, 'blocked');
    assert.equal(snap.units[0].group, 'ALPHA');
    assert.equal(snap.units[0].stance, STANCE.DUG_IN);
    assert.equal(snap.units[0].x, GRID_W);
    assert.equal(snap.units[0].y, 0);
    assert.equal(snap.projectiles.length, 0);
    assert.equal(snap.effects.length, 1);
    assert.equal(snap.effects[0].kind, 'stun');
    assert.deepEqual(snap.notices, ['HI']);
    assert.equal(snap.fog, null);
  });

  it('enforces sliding-window rate limiter', () => {
    let now = 1000;
    const rl = createRateLimiter(3, 500, () => now);
    assert.equal(rl.allow(), true);
    now = 1100;
    assert.equal(rl.allow(), true);
    now = 1200;
    assert.equal(rl.allow(), true);
    now = 1499;
    assert.equal(rl.allow(), false);
    now = 1500;
    assert.equal(rl.allow(), true);
    rl.reset();
    assert.equal(rl.allow(), true);
    assert.equal(rl.allow(), true);
    assert.equal(rl.allow(), true);
    assert.equal(rl.allow(), false);
  });

  it('validates signaling and ICE server URLs', () => {
    assert.equal(validateSignalingUrl('http://evil.com'), null);
    assert.equal(validateSignalingUrl('javascript:alert(1)'), null);
    assert.equal(validateSignalingUrl('data:text/html,hi'), null);
    assert.equal(validateSignalingUrl('ftp://example.com'), null);
    assert.equal(validateSignalingUrl(''), null);
    assert.equal(validateSignalingUrl('https://signal.example.com/' + 'a'.repeat(300)), null);

    assert.equal(validateSignalingUrl('https://signal.example.com/'), 'https://signal.example.com');
    assert.equal(validateSignalingUrl('https://signal.example.com/v1/'), 'https://signal.example.com/v1');
    assert.equal(validateSignalingUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
    assert.equal(validateSignalingUrl('http://localhost:8787'), 'http://localhost:8787');

    assert.equal(validateIceServerUrl('stun:stun.l.google.com:19302'), 'stun:stun.l.google.com:19302');
    assert.equal(validateIceServerUrl('turns:relay.example.com:443?transport=tcp'), 'turns:relay.example.com:443?transport=tcp');
    assert.equal(validateIceServerUrl('https://evil.com'), null);
  });

  it('validates dial payloads', () => {
    const valid = validateDialPayload({ v: 1, t: 'offer', sdp: VALID_SDP, cs: '<b>Alpha</b>' });
    assert.deepEqual(valid, { v: 1, t: 'offer', sdp: VALID_SDP, cs: 'BALPHAB' });
    assert.equal(validateDialPayload({ v: 2, t: 'offer', sdp: VALID_SDP }), null);
    assert.equal(validateDialPayload({ v: 1, t: 'ice', sdp: VALID_SDP }), null);
    assert.equal(validateDialPayload({ v: 1, t: 'offer', sdp: 'short' }), null);
    assert.equal(validateDialPayload({ v: 1, t: 'offer', sdp: VALID_SDP + '\u0000' }), null);
    assert.equal(validateDialPayload({ v: 1, t: 'offer', sdp: VALID_SDP.replace('a=fingerprint:', 'x=') }), null);
    assert.equal(validateDialPayload({ v: 1, t: 'offer', sdp: VALID_SDP.replace('v=0', 'v=1') }), null);
  });

  it('validates game films', () => {
    const ok = validateFilm({
      v: 1,
      createdAt: '2026-01-01T00:00:00Z',
      config: { scenario: 'full_war', clicks: 300, seed: 1, bridges: true, recyclers: true },
      names: ['Alpha', 'Bravo'],
      winner: 0,
      endReason: 'comcen_destroyed',
      frames: [
        {
          tick: 0,
          clicksLeft: 300,
          scores: [0, 0],
          units: [{ id: 1, num: 0, team: 0, type: 'grunt', x: 10, y: 30, energy: 100, maxEnergy: 100 }],
        },
      ],
    });
    assert.equal(ok.error, undefined);
    assert.equal(ok.film.frames.length, 1);
    assert.equal(ok.film.config.bridges, true);

    assert.ok(validateFilm(null).error);
    assert.ok(validateFilm({ v: 9, config: { scenario: 'scrimmage', clicks: 60, seed: 1 }, frames: [] }).error);
    assert.ok(validateFilm({ v: 1, config: { scenario: 'nope', clicks: 60, seed: 1 }, frames: [{ tick: 0, units: [] }] }).error);
    assert.ok(validateFilm({ v: 1, config: { scenario: 'scrimmage', clicks: 60, seed: 1 }, frames: [] }).error);
    assert.ok(validateFilm({ v: 1, config: { scenario: 'scrimmage', clicks: 60, seed: 1 }, frames: [{ tick: 'bad', units: [] }] }).error);
    assert.ok(validateFilm({ v: 1, config: { scenario: 'scrimmage', clicks: 60, seed: 1 }, frames: [{ tick: 0, units: [{ bad: true }] }] }).error);
  });
});
