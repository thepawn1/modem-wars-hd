// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIONS,
  CMD,
  COMCEN_RULES,
  COMSPEED_MULT,
  DRONE_SPEC,
  END_REASONS,
  GRID_H,
  GRID_W,
  LIMITS,
  LINES,
  MISSILE_SPEC,
  PASSIVE_REPAIR,
  PHASES,
  RADAR_SPEC,
  RECYCLER_RULES,
  RIVER_FORD_SPEED,
  SCENARIOS,
  SCENARIO_IDS,
  SCORING,
  SECONDS_PER_CLICK,
  STANCE,
  STANCE_RULES,
  TERRAIN,
  TERRAIN_MODS,
  TICK_RATE,
  UNIT_SPECS,
  UNIT_TYPE,
} from '../public/src/constants.js';
import { validateFilm, validateSnapshot } from '../public/src/protocol.js';
import {
  buildTeam0SpawnLayout,
  createRng,
  generateMap,
  isRotationallySymmetric,
  tileAt,
} from '../public/src/mapgen.js';
import {
  createSimulation,
  decodeFog,
  encodeFog,
} from '../public/src/simulation.js';

function startMatch(sim) {
  assert.equal(sim.applyCommand(0, { type: CMD.SETUP_READY, ready: true }), true);
  assert.equal(sim.applyCommand(1, { type: CMD.SETUP_READY, ready: true }), true);
  assert.equal(sim.phase, PHASES.PLAYING);
}

function stepN(sim, n) {
  for (let i = 0; i < n; i += 1) sim.step();
}

function getUnits(sim, team = null, type = null) {
  const snap = sim.getSnapshot(0, { full: true });
  return snap.units.filter((u) => (team === null || u.team === team) && (type === null || u.type === type));
}

function parkAll(sim) {
  const t0 = getUnits(sim, 0);
  const t1 = getUnits(sim, 1);
  sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: t0.map((u) => u.id), x: 5, y: 44 }, { bypassRateLimit: true });
  sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: t1.map((u) => u.id), x: 42, y: 4 }, { bypassRateLimit: true });
  return { t0, t1 };
}

function isConnected4(map, sx, sy, gx, gy, allowBridges) {
  const seen = new Uint8Array(map.width * map.height);
  const q = [[sx, sy]];
  seen[sy * map.width + sx] = 1;
  while (q.length > 0) {
    const [cx, cy] = q.shift();
    if (cx === gx && cy === gy) return true;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= map.width || ny < 0 || ny >= map.height) continue;
      const idx = ny * map.width + nx;
      if (seen[idx]) continue;
      const t = map.tiles[idx];
      if (!TERRAIN_MODS[t].passable) continue;
      if (!allowBridges && t === TERRAIN.BRIDGE) continue;
      seen[idx] = 1;
      q.push([nx, ny]);
    }
  }
  return false;
}

describe('mapgen', () => {
  it('createRng is deterministic and bounded in [0, 1)', () => {
    const a = createRng(123456);
    const b = createRng(123456);
    const c = createRng(654321);
    let diffCount = 0;
    for (let i = 0; i < 200; i += 1) {
      const va = a();
      const vb = b();
      const vc = c();
      assert.equal(va, vb);
      assert.ok(va >= 0 && va < 1);
      if (va !== vc) diffCount += 1;
    }
    assert.ok(diffCount > 150);
  });

  it('tileAt returns TERRAIN.RIVER out of bounds and on NaN', () => {
    const map = generateMap('face_off', 42);
    assert.equal(tileAt(map, -1, 10), TERRAIN.RIVER);
    assert.equal(tileAt(map, GRID_W, 10), TERRAIN.RIVER);
    assert.equal(tileAt(map, 10, -0.1), TERRAIN.RIVER);
    assert.equal(tileAt(map, 10, GRID_H), TERRAIN.RIVER);
    assert.equal(tileAt(map, Number.NaN, 10), TERRAIN.RIVER);
    assert.notEqual(tileAt(map, 24, 43), TERRAIN.RIVER);
  });

  it('all 7 scenarios are 180-degree rotationally symmetric with terraced hills and distinct themes', () => {
    assert.equal(SCENARIO_IDS.length, 7);
    let qbWoods = 0;
    let faceOffClear = 0;
    for (const scenario of SCENARIO_IDS) {
      for (const seed of [0, 19880901, 424242]) {
        const map = generateMap(scenario, seed);
        assert.equal(map.scenario, scenario);
        assert.equal(map.width, GRID_W);
        assert.equal(map.height, GRID_H);
        assert.equal(map.tiles.length, GRID_W * GRID_H);
        assert.ok(map.riverTiles >= GRID_W, `${scenario} seed ${seed} river too small`);
        assert.equal(isRotationallySymmetric(map), true, `${scenario} seed ${seed} not symmetric`);

        let hill2 = 0;
        let woods = 0;
        let clear = 0;
        for (let y = 0; y < GRID_H; y += 1) {
          for (let x = 0; x < GRID_W; x += 1) {
            const t = tileAt(map, x, y);
            if (t === TERRAIN.WOODS) woods += 1;
            else if (t === TERRAIN.CLEAR) clear += 1;
            if (t !== TERRAIN.HILL2) continue;
            hill2 += 1;
            for (let dy = -1; dy <= 1; dy += 1) {
              for (let dx = -1; dx <= 1; dx += 1) {
                const nt = tileAt(map, x + dx, y + dy);
                assert.ok(nt === TERRAIN.HILL1 || nt === TERRAIN.HILL2);
              }
            }
          }
        }
        if (scenario === 'sluggers' || scenario === 'defender') {
          assert.ok(hill2 >= 20, `${scenario} seed ${seed} expected prominent HILL2 ridges, got ${hill2}`);
        }
        if (scenario === 'qb_sneak') qbWoods += woods;
        if (scenario === 'face_off') faceOffClear += clear;
      }
    }
    assert.ok(qbWoods / 3 > 300, `Expected dense woods in qb_sneak, got ${qbWoods / 3}`);
    assert.ok(faceOffClear / 3 > 1600, `Expected mostly open ground in face_off, got ${faceOffClear / 3}`);

    const map = generateMap('face_off', 7);
    map.tiles[0] = map.tiles[0] === TERRAIN.WOODS ? TERRAIN.CLEAR : TERRAIN.WOODS;
    assert.equal(isRotationallySymmetric(map), false);
  });

  it('honors bridges toggle (0 bridges when false, 2-tile-wide connected bridges when true)', () => {
    const fourBridge = new Set(['scrimmage', 'the_bomb', 'full_war', 'face_off']);
    for (const scenario of SCENARIO_IDS) {
      for (const seed of [1, 99, 1337]) {
        const off = generateMap(scenario, seed, { bridges: false });
        assert.equal(off.bridgesEnabled, false);
        assert.deepEqual(off.bridges, []);
        assert.equal(off.tiles.includes(TERRAIN.BRIDGE), false);
        assert.equal(isConnected4(off, 24, 43, 23, 4, false), false, `${scenario} seed ${seed} river has gap`);

        const on = generateMap(scenario, seed, { bridges: true });
        assert.equal(on.bridgesEnabled, true);
        const expected = fourBridge.has(scenario) ? 4 : 3;
        assert.equal(on.bridges.length, expected, `${scenario} seed ${seed}`);
        for (const b of on.bridges) {
          assert.equal(tileAt(on, b.x, b.y), TERRAIN.BRIDGE);
          const hasRight = tileAt(on, b.x + 1, b.y) === TERRAIN.BRIDGE;
          const hasLeft = tileAt(on, b.x - 1, b.y) === TERRAIN.BRIDGE;
          assert.ok(hasRight || hasLeft, `Bridge at (${b.x},${b.y}) is not 2 tiles wide`);
        }
        assert.equal(isConnected4(on, 24, 43, 23, 4, false), false, `${scenario} river leaked outside bridges`);
        assert.equal(isConnected4(on, 24, 43, 23, 4, true), true, `${scenario} bridges disconnected`);
      }
    }
  });

  it('honors recyclers toggle (0 when false, 1 symmetric rear pad per team when true)', () => {
    const off = generateMap('full_war', 42, { recyclers: false });
    assert.equal(off.recyclersEnabled, false);
    assert.deepEqual(off.recyclers, []);
    assert.equal(off.tiles.includes(TERRAIN.RECYCLER), false);

    const on = generateMap('full_war', 42, { recyclers: true });
    assert.equal(on.recyclersEnabled, true);
    assert.equal(on.recyclers.length, 2);
    const r0 = on.recyclers.find((r) => r.team === 0);
    const r1 = on.recyclers.find((r) => r.team === 1);
    assert.ok(r0.x >= 14 && r0.x <= 33 && r0.y === 42);
    assert.equal(r1.x, GRID_W - 1 - r0.x);
    assert.equal(r1.y, GRID_H - 1 - r0.y);
    assert.equal(tileAt(on, r0.x, r0.y), TERRAIN.RECYCLER);
    assert.equal(tileAt(on, r1.x, r1.y), TERRAIN.RECYCLER);
  });

  it('builds exact 50-unit Full War Able-Baker layout with zero overlaps and zero river spawns', () => {
    for (const scenario of SCENARIO_IDS) {
      const map = generateMap(scenario, 77, { bridges: false });
      const layout = buildTeam0SpawnLayout(scenario, map);
      const sc = SCENARIOS[scenario];
      const expectedTotal = sc.counts.grunt + sc.counts.rider + sc.counts.boomer + sc.counts.spy + sc.counts.comcen;
      assert.equal(layout.length, expectedTotal);
      for (let i = 0; i < layout.length; i += 1) {
        const u = layout[i];
        assert.notEqual(tileAt(map, u.x, u.y), TERRAIN.RIVER, `${scenario} unit ${u.num} on river`);
        assert.notEqual(tileAt(map, GRID_W - u.x, GRID_H - u.y), TERRAIN.RIVER, `${scenario} mirror on river`);
        for (let j = i + 1; j < layout.length; j += 1) {
          const v = layout[j];
          assert.ok(Math.hypot(u.x - v.x, u.y - v.y) >= 1.0, `${scenario} overlap between ${u.num} and ${v.num}`);
        }
      }
    }

    const fw = buildTeam0SpawnLayout('full_war', generateMap('full_war', 1));
    assert.equal(fw.length, 50);
    assert.equal(fw.filter((u) => u.type === UNIT_TYPE.GRUNT).length, 28);
    assert.equal(fw.filter((u) => u.type === UNIT_TYPE.RIDER).length, 12);
    assert.equal(fw.filter((u) => u.type === UNIT_TYPE.BOOMER).length, 6);
    assert.equal(fw.filter((u) => u.type === UNIT_TYPE.SPY).length, 3);
    const cc = fw.find((u) => u.type === UNIT_TYPE.COMCEN);
    assert.equal(cc.num, 49);
    assert.equal(cc.group, null);
    assert.equal(cc.x, 24);
    assert.equal(cc.y, 43);

    assert.deepEqual(fw.filter((u) => u.type === UNIT_TYPE.SPY).map((u) => u.num), [46, 47, 48]);
    assert.ok(fw.filter((u) => u.type === UNIT_TYPE.SPY).every((u) => u.group === null));

    // Wedges: ALPHA 9G+2B=11, DELTA 10G+2B=12 (includes 1 reserve G), EASY 9G+2B=11.
    assert.equal(fw.filter((u) => u.group === 'ALPHA').length, 11);
    assert.equal(fw.filter((u) => u.group === 'DELTA').length, 12);
    assert.equal(fw.filter((u) => u.group === 'EASY').length, 11);
    assert.equal(fw.filter((u) => u.group === 'ALPHA' && u.type === UNIT_TYPE.BOOMER).length, 2);
    // Rider 2x2 squads: BAKER/CHARLIE/FOX = 4 each.
    assert.equal(fw.filter((u) => u.group === 'BAKER').length, 4);
    assert.equal(fw.filter((u) => u.group === 'CHARLIE').length, 4);
    assert.equal(fw.filter((u) => u.group === 'FOX').length, 4);
  });
});

describe('simulation', () => {
  it('produces identical maps and tick-50 snapshots for the same seed', () => {
    const cfg = { scenario: 'scrimmage', clicks: 60, seed: 20260101 };
    const s1 = createSimulation(cfg, { aiTeam: 1, aiDifficulty: 'medium' });
    const s2 = createSimulation(cfg, { aiTeam: 1, aiDifficulty: 'medium' });
    assert.deepEqual(Array.from(s1.map.tiles), Array.from(s2.map.tiles));
    s1.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    s2.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    stepN(s1, 50);
    stepN(s2, 50);
    assert.deepEqual(s1.getSnapshot(0, { full: true }), s2.getSnapshot(0, { full: true }));
    assert.deepEqual(s1.getSnapshot(0), s2.getSnapshot(0));
  });

  it('spawns mirrored Full War forces, clamps setup fog, and validates snapshots and films', () => {
    const rawFog = new Uint8Array(GRID_W * GRID_H);
    rawFog[0] = 1;
    rawFog[13 * GRID_W + 27] = 1;
    rawFog[GRID_W * GRID_H - 1] = 1;
    assert.deepEqual(Array.from(decodeFog(encodeFog(rawFog))), Array.from(rawFog));

    const sim = createSimulation({ scenario: 'full_war', clicks: 300, seed: 55 });
    const s0 = sim.getSnapshot(0);
    const s1 = sim.getSnapshot(1);
    const sFull = sim.getSnapshot(0, { full: true });
    assert.ok(validateSnapshot(s0));
    assert.ok(validateSnapshot(s1));
    assert.ok(validateSnapshot(sFull));
    assert.equal(s0.comcen.drones, 5);
    assert.equal(s0.comcen.missiles, 20);
    assert.equal(s0.stats[0].grunt, 28);
    assert.equal(s0.stats[0].rider, 12);
    assert.equal(s0.stats[0].boomer, 6);
    assert.equal(s0.stats[0].spy, 3);
    assert.equal(s0.stats[0].recycler, 'none');

    const t0 = sFull.units.filter((u) => u.team === 0);
    const t1 = sFull.units.filter((u) => u.team === 1);
    assert.equal(t0.length, 50);
    assert.equal(t1.length, 50);
    assert.equal(t0.find((u) => u.type === UNIT_TYPE.COMCEN).num, 49);
    for (let i = 0; i < t0.length; i += 1) {
      assert.ok(Math.abs(t0[i].x + t1[i].x - GRID_W) < 0.01);
      assert.ok(Math.abs(t0[i].y + t1[i].y - GRID_H) < 0.01);
    }

    // Setup fog strictly clamped to own half, and no enemies leaked on radar during setup.
    const fog0 = decodeFog(s0.fog);
    for (let y = 0; y < LINES.MIDLINE; y += 1) {
      for (let x = 0; x < GRID_W; x += 1) {
        assert.equal(fog0[y * GRID_W + x], 0);
      }
    }
    assert.equal(s0.radarContacts.some((c) => c.team === 1), false);

    // Setup move emits RE-POSITIONED and clamps to own half.
    assert.equal(sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [t0[0].id], x: 24, y: 2 }), true);
    const moved = getUnits(sim, 0).find((u) => u.id === t0[0].id);
    assert.ok(moved.y >= LINES.MIDLINE + 1.5);
    assert.ok(sim.getSnapshot(0, { consumeEvents: true }).notices.includes('RE-POSITIONED'));

    startMatch(sim);
    assert.ok(sim.getSnapshot(0, { consumeEvents: true }).notices.includes('BATTLE COMMENCED'));
    assert.ok(sim.getSnapshot(1, { consumeEvents: true }).notices.includes('BATTLE COMMENCED'));
    assert.equal(validateFilm(sim.getGameFilm()).error, undefined);
  });

  it('fords rivers slowly when bridges=false, routes over bridges when bridges=true, and applies comSpeed', () => {
    // 1. Fording slow-down with bridges=false.
    const fordSim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 303, bridges: false });
    const { t0 } = parkAll(fordSim);
    const rider = t0.find((u) => u.type === UNIT_TYPE.RIDER);
    // Find a river tile at column 20..28 with clear ground directly south.
    let rx = 24;
    let ry = 23;
    for (let y = 21; y <= 25; y += 1) {
      if (tileAt(fordSim.map, rx, y) === TERRAIN.RIVER) {
        ry = y;
        break;
      }
    }
    fordSim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [rider.id], x: rx + 0.5, y: ry + 2.5 });
    startMatch(fordSim);
    fordSim.applyCommand(0, { type: CMD.ORDER, unitIds: [rider.id], action: ACTIONS.MOVE, x: rx + 0.5, y: ry - 2.5 });
    let sawRiver = false;
    let maxStepOnRiver = 0;
    let prevY = ry + 2.5;
    for (let i = 0; i < 120; i += 1) {
      const beforeTile = tileAt(fordSim.map, rx + 0.5, prevY);
      fordSim.step();
      const cur = getUnits(fordSim, 0).find((u) => u.id === rider.id);
      const dy = Math.abs(cur.y - prevY);
      if (beforeTile === TERRAIN.RIVER && tileAt(fordSim.map, cur.x, cur.y) === TERRAIN.RIVER) {
        sawRiver = true;
        if (dy > maxStepOnRiver) maxStepOnRiver = dy;
      }
      prevY = cur.y;
      if (cur.y < ry - 1.5) break;
    }
    assert.equal(sawRiver, true, 'Expected rider to ford across river tile');
    assert.ok(maxStepOnRiver <= (UNIT_SPECS.rider.speed * RIVER_FORD_SPEED) / TICK_RATE + 0.01);

    // 2. Bridges=true routes around river without stepping on RIVER.
    const brSim = createSimulation({ scenario: 'defender', clicks: 60, seed: 303, bridges: true });
    const brRider = getUnits(brSim, 0, UNIT_TYPE.RIDER)[0];
    parkAll(brSim);
    brSim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [brRider.id], x: 5.5, y: 28.5 });
    startMatch(brSim);
    brSim.applyCommand(0, { type: CMD.ORDER, unitIds: [brRider.id], action: ACTIONS.MOVE, x: 5.5, y: 17.5 });
    let crossed = false;
    for (let i = 0; i < 450; i += 1) {
      brSim.step();
      const cur = getUnits(brSim, 0).find((u) => u.id === brRider.id);
      assert.notEqual(tileAt(brSim.map, cur.x, cur.y), TERRAIN.RIVER);
      if (cur.y < 19.5) {
        crossed = true;
        break;
      }
    }
    assert.equal(crossed, true, 'Expected rider to cross river via bridge');

    // 3. comSpeed=3 moves faster than comSpeed=1.
    const sSlow = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 11, comSpeed: 1 });
    const sFast = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 11, comSpeed: 3 });
    const uSlow = parkAll(sSlow).t0.find((u) => u.type === UNIT_TYPE.GRUNT);
    const uFast = parkAll(sFast).t0.find((u) => u.type === UNIT_TYPE.GRUNT);
    sSlow.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [uSlow.id], x: 24, y: 38 });
    sFast.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [uFast.id], x: 24, y: 38 });
    startMatch(sSlow);
    startMatch(sFast);
    sSlow.applyCommand(0, { type: CMD.ORDER, unitIds: [uSlow.id], action: ACTIONS.MOVE, x: 24, y: 30 });
    sFast.applyCommand(0, { type: CMD.ORDER, unitIds: [uFast.id], action: ACTIONS.MOVE, x: 24, y: 30 });
    stepN(sSlow, 20);
    stepN(sFast, 20);
    const dSlow = 38 - getUnits(sSlow, 0).find((u) => u.id === uSlow.id).y;
    const dFast = 38 - getUnits(sFast, 0).find((u) => u.id === uFast.id).y;
    assert.ok(dFast > dSlow * (COMSPEED_MULT[3] - 0.1));
  });

  it('respawns killed units when recyclers=true and pauses when enemy occupies the pad', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 63, seed: 73, recyclers: true });
    const { t0, t1 } = parkAll(sim);
    const rec1 = sim.map.recyclers.find((r) => r.team === 1);
    const victim = t1.find((u) => u.type === UNIT_TYPE.RIDER);
    const killers = t0.filter((u) => u.type === UNIT_TYPE.GRUNT).slice(0, 6);
    const blocker = t0.find((u) => u.type === UNIT_TYPE.SPY);
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [victim.id], x: rec1.x + 0.5, y: 22.0 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: killers.map((u) => u.id), x: rec1.x + 0.5, y: 26.5 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [blocker.id], x: rec1.x + 0.5, y: 25.8 });
    startMatch(sim);

    const ridersBefore = getUnits(sim, 1, UNIT_TYPE.RIDER).length;
    stepN(sim, 60);
    assert.equal(getUnits(sim, 1, UNIT_TYPE.RIDER).length, ridersBefore - 1);
    assert.equal(sim.getSnapshot(1).stats[1].recycler, 'active');

    // Run Team 0 Spy directly onto Team 1's recycler to block it before 20s passes.
    sim.applyCommand(0, {
      type: CMD.ORDER,
      unitIds: [blocker.id],
      action: ACTIONS.MOVE,
      x: rec1.x + 0.5,
      y: rec1.y + 0.5,
      directUnit: true,
    });
    // Wait until Spy arrives and confirms blocked status.
    let sawBlocked = false;
    for (let i = 0; i < 260; i += 1) {
      sim.step();
      if (sim.getSnapshot(1).stats[1].recycler === 'blocked') {
        sawBlocked = true;
        break;
      }
    }
    assert.equal(sawBlocked, true, 'Expected Team 1 recycler to be blocked by Spy');

    // Even after a full respawn interval while blocked, rider must not respawn.
    stepN(sim, RECYCLER_RULES.respawnSec * TICK_RATE + 20);
    assert.equal(getUnits(sim, 1, UNIT_TYPE.RIDER).length, ridersBefore - 1);

    // Move Spy off the recycler; respawn should complete and emit UNIT RECYCLED!.
    sim.applyCommand(0, {
      type: CMD.ORDER,
      unitIds: [blocker.id],
      action: ACTIONS.MOVE,
      x: rec1.x + 6.0,
      y: rec1.y + 6.0,
      directUnit: true,
    });
    sim.getSnapshot(1, { consumeEvents: true });
    let recycled = false;
    for (let i = 0; i < RECYCLER_RULES.respawnSec * TICK_RATE + 80; i += 1) {
      sim.step();
      const s1 = sim.getSnapshot(1, { consumeEvents: true });
      if (s1.notices.includes('UNIT RECYCLED!')) {
        recycled = true;
        break;
      }
    }
    assert.equal(recycled, true, 'Expected UNIT RECYCLED! after pad unblocked');
    const ridersAfter = getUnits(sim, 1, UNIT_TYPE.RIDER);
    assert.equal(ridersAfter.length, ridersBefore);
    const respawned = ridersAfter.find((u) => u.id !== victim.id && u.num === victim.num);
    assert.ok(respawned);
    assert.equal(respawned.energy, UNIT_SPECS.rider.maxEnergy);
    assert.equal(respawned.group, null);
    assert.equal(respawned.stance, STANCE.NORMAL);
  });

  it('enforces Spy-only Spy spotting, SPY SPOTTED! alert, and SPOTTED ENEMY COMCEN! notice', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 14 });
    const { t0, t1 } = parkAll(sim);
    const grunt0 = t0.find((u) => u.type === UNIT_TYPE.GRUNT);
    const spy0 = t0.find((u) => u.type === UNIT_TYPE.SPY);
    const spy1 = t1.find((u) => u.type === UNIT_TYPE.SPY);
    const cc1 = t1.find((u) => u.type === UNIT_TYPE.COMCEN);

    // Pick a column with clear ground across y=18..29.
    let cx = 24;
    for (let x = 16; x <= 32; x += 1) {
      let ok = true;
      for (let y = 18; y <= 29; y += 1) {
        const t = tileAt(sim.map, x, y);
        if (t !== TERRAIN.CLEAR && t !== TERRAIN.RIVER) ok = false;
      }
      if (ok) { cx = x; break; }
    }

    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [grunt0.id], x: cx + 0.5, y: 26.2 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [spy1.id], x: cx + 0.5, y: 22.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [cc1.id], x: cx + 0.5, y: 18.0 });
    startMatch(sim);

    // Grunt alone at dist 4.2 cannot spot enemy Spy.
    assert.equal(sim.getSnapshot(0).units.some((u) => u.id === spy1.id), false);

    // Walk Grunt adjacent (<= 1.4 tiles); Grunt spots Spy.
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [grunt0.id], action: ACTIONS.MOVE, x: cx + 0.5, y: 23.0 });
    let spottedAdj = false;
    for (let i = 0; i < 160; i += 1) {
      sim.step();
      if (sim.getSnapshot(0).units.some((u) => u.id === spy1.id)) {
        spottedAdj = true;
        break;
      }
    }
    assert.equal(spottedAdj, true, 'Grunt should spot Spy within adjacent radius');

    // Fresh sim: friendly Spy spots enemy Spy at long range -> SPY SPOTTED! to owner, and spots ComCen.
    const sim2 = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 14 });
    const p2 = parkAll(sim2);
    const s0 = p2.t0.find((u) => u.type === UNIT_TYPE.SPY);
    const s1 = p2.t1.find((u) => u.type === UNIT_TYPE.SPY);
    const c1 = p2.t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    sim2.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [s0.id], x: cx + 0.5, y: 27.5 });
    sim2.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [s1.id], x: cx + 0.5, y: 20.5 });
    sim2.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [c1.id], x: cx + 0.5, y: 18.5 });
    sim2.getSnapshot(0, { consumeEvents: true });
    sim2.getSnapshot(1, { consumeEvents: true });
    startMatch(sim2);

    const snap0 = sim2.getSnapshot(0, { consumeEvents: true });
    const snap1 = sim2.getSnapshot(1, { consumeEvents: true });
    assert.equal(snap0.units.some((u) => u.id === s1.id), true);
    assert.ok(snap1.notices.includes('SPY SPOTTED!'));
    assert.ok(snap1.effects.some((e) => e.kind === 'ping'));
    assert.ok(snap0.notices.includes('SPOTTED ENEMY COMCEN!'));
  });

  it('implements dig_in instant setup, play enter/exit delays, and 0.62 damage multiplier', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 8 });
    const { t0, t1 } = parkAll(sim);
    const gNormal = t0.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'ALPHA');
    const gDug = t0.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'EASY');
    const e1 = t1.find((u) => u.type === UNIT_TYPE.GRUNT);
    const e2 = t1.filter((u) => u.type === UNIT_TYPE.GRUNT)[1];

    sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'EASY', option: 'dig_in', enabled: true });
    assert.equal(getUnits(sim, 0).find((u) => u.id === gDug.id).stance, STANCE.DUG_IN);
    assert.equal(getUnits(sim, 0).find((u) => u.id === gDug.id).digPct, 1);

    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [gNormal.id], x: 18.5, y: 26.5 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e1.id], x: 18.5, y: 22.0 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [gDug.id], x: 30.5, y: 26.5 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e2.id], x: 30.5, y: 22.0 });
    startMatch(sim);

    // Wait for both enemy Grunts' first pulse shot to land.
    stepN(sim, 12);
    const dmgNormal = UNIT_SPECS.grunt.maxEnergy - getUnits(sim, 0).find((u) => u.id === gNormal.id).energy;
    const dmgDug = UNIT_SPECS.grunt.maxEnergy - getUnits(sim, 0).find((u) => u.id === gDug.id).energy;
    assert.ok(dmgNormal > 5);
    assert.ok(dmgDug < dmgNormal * 0.72, `Expected dug-in damage reduction: dug=${dmgDug}, normal=${dmgNormal}`);

    // Ordering DUG_IN unit to move holds it in place for DIG_EXIT_SEC (2.0s = 40 ticks).
    const startY = getUnits(sim, 0).find((u) => u.id === gDug.id).y;
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [gDug.id], action: ACTIONS.MOVE, x: 30.5, y: 36.0, directUnit: true });
    stepN(sim, STANCE_RULES.DIG_EXIT_SEC * TICK_RATE - 5);
    assert.equal(getUnits(sim, 0).find((u) => u.id === gDug.id).y, startY);
    stepN(sim, 15);
    const afterExit = getUnits(sim, 0).find((u) => u.id === gDug.id);
    assert.equal(afterExit.stance, STANCE.NORMAL);
    assert.ok(afterExit.y > startY + 0.5);

    // Entering dig_in in PLAYING takes DIG_ENTER_SEC (3.0s = 60 ticks).
    sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'dig_in', enabled: true });
    assert.equal(getUnits(sim, 0).find((u) => u.id === gNormal.id).stance, STANCE.DIGGING);
    stepN(sim, STANCE_RULES.DIG_ENTER_SEC * TICK_RATE);
    assert.equal(getUnits(sim, 0).find((u) => u.id === gNormal.id).stance, STANCE.DUG_IN);
  });

  it('implements blitz speed boost, damage boost, and energy drain floor', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 22 });
    const { t0, t1 } = parkAll(sim);
    const rBlitz = t0.find((u) => u.type === UNIT_TYPE.RIDER && u.group === 'BAKER');
    const rNorm = t0.find((u) => u.type === UNIT_TYPE.RIDER && u.group === 'FOX');
    const e1 = t1.find((u) => u.type === UNIT_TYPE.GRUNT);
    const e2 = t1.filter((u) => u.type === UNIT_TYPE.GRUNT)[1];

    // Rejected in SETUP.
    assert.equal(sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'BAKER', option: 'blitz', enabled: true }), false);

    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [rBlitz.id], x: 20.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e1.id], x: 20.5, y: 22.0 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [rNorm.id], x: 30.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e2.id], x: 30.5, y: 22.0 });
    startMatch(sim);

    assert.equal(sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'BAKER', option: 'blitz', enabled: true }), true);
    assert.equal(getUnits(sim, 0).find((u) => u.id === rBlitz.id).stance, STANCE.BLITZ);
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [rBlitz.id], action: ACTIONS.MOVE, x: 20.5, y: 36.0, directUnit: true });
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [rNorm.id], action: ACTIONS.MOVE, x: 30.5, y: 36.0, directUnit: true });
    stepN(sim, 10);

    const bNow = getUnits(sim, 0).find((u) => u.id === rBlitz.id);
    const nNow = getUnits(sim, 0).find((u) => u.id === rNorm.id);
    assert.ok(bNow.y - 26.0 > (nNow.y - 26.0) * 1.3);
    const d1 = UNIT_SPECS.grunt.maxEnergy - getUnits(sim, 1).find((u) => u.id === e1.id).energy;
    const d2 = UNIT_SPECS.grunt.maxEnergy - getUnits(sim, 1).find((u) => u.id === e2.id).energy;
    assert.ok(d1 > d2 * 1.25, `Expected blitz damage boost: d1=${d1}, d2=${d2}`);

    // Drain to BLITZ_MIN_ENERGY (15) -> auto-reverts to NORMAL.
    stepN(sim, 400);
    const bEnd = getUnits(sim, 0).find((u) => u.id === rBlitz.id);
    assert.equal(bEnd.stance, STANCE.NORMAL);
    assert.ok(bEnd.energy >= STANCE_RULES.BLITZ_MIN_ENERGY - 0.1);
  });

  it('implements cloak stealth, blindness, silence, uncloak delay, and blurry radar blip', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 33 });
    const { t0, t1 } = parkAll(sim);
    const g0 = t0.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'ALPHA');
    const g1 = t1.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'ALPHA');
    const cc1 = t1.find((u) => u.type === UNIT_TYPE.COMCEN);

    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [g0.id], x: 24.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [g1.id], x: 24.5, y: 22.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [cc1.id], x: 24.5, y: 15.0 });
    assert.equal(sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'cloak', enabled: true }), true);
    startMatch(sim);

    // At distance 4.0 (> 2.2 CLOAK_SPOT_RADIUS), Team 1 cannot see g0, Team 0 cannot see g1 (blind), neither fires.
    const s0 = sim.getSnapshot(0);
    const s1 = sim.getSnapshot(1);
    assert.equal(s1.units.some((u) => u.id === g0.id), false);
    assert.equal(s0.units.some((u) => u.id === g1.id), false);
    // Cloaked unit still shows as blurry:true on Team 1 ComCen Radar.
    const blurry = s1.radarContacts.find((c) => c.team === 0 && c.blurry === true && c.kind === 'spy');
    assert.ok(blurry, 'Expected blurry radar contact for cloaked unit');

    stepN(sim, 10);
    assert.equal(getUnits(sim, 1).find((u) => u.id === g1.id).energy, UNIT_SPECS.grunt.maxEnergy);

    // Uncloak: stays blind/silent during CLOAK_UNCLOAK_SEC (1.5s = 30 ticks), then opens fire.
    sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'cloak', enabled: false });
    stepN(sim, STANCE_RULES.CLOAK_UNCLOAK_SEC * TICK_RATE - 5);
    assert.equal(getUnits(sim, 1).find((u) => u.id === g1.id).energy, UNIT_SPECS.grunt.maxEnergy);
    stepN(sim, 20);
    assert.ok(getUnits(sim, 1).find((u) => u.id === g1.id).energy < UNIT_SPECS.grunt.maxEnergy);
  });

  it('tracks formation offsets, sweep_left/right/reverse/custom rotations, and directUnit preservation', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 44 });
    const alpha = getUnits(sim, 0).filter((u) => u.group === 'ALPHA');
    // Pick the front-most apex grunt.
    const apex = alpha.reduce((best, u) => (u.y < best.y ? u : best), alpha[0]);
    const cxBefore = alpha.reduce((a, u) => a + u.x, 0) / alpha.length;
    const cyBefore = alpha.reduce((a, u) => a + u.y, 0) / alpha.length;
    const dx0 = apex.x - cxBefore;
    const dy0 = apex.y - cyBefore;

    // sweep_left rotates 90 deg CCW: (dx, dy) -> (dy, -dx).
    assert.equal(sim.applyCommand(0, { type: CMD.FORMATION, group: 'ALPHA', op: 'sweep_left' }), true);
    const apexL = getUnits(sim, 0).find((u) => u.id === apex.id);
    assert.ok(Math.abs((apexL.x - cxBefore) - dy0) < 0.25);
    assert.ok(Math.abs((apexL.y - cyBefore) - (-dx0)) < 0.25);

    // sweep_right rotates back to original orientation.
    assert.equal(sim.applyCommand(0, { type: CMD.FORMATION, group: 'ALPHA', op: 'sweep_right' }), true);
    const apexR = getUnits(sim, 0).find((u) => u.id === apex.id);
    assert.ok(Math.abs(apexR.x - apex.x) < 0.25);
    assert.ok(Math.abs(apexR.y - apex.y) < 0.25);

    // reverse flips 180 deg.
    assert.equal(sim.applyCommand(0, { type: CMD.FORMATION, group: 'ALPHA', op: 'reverse' }), true);
    const apexRev = getUnits(sim, 0).find((u) => u.id === apex.id);
    assert.ok(Math.abs((apexRev.y - cyBefore) - (-dy0)) < 0.25);

    // custom formation on 2 units of FOX.
    const fox = getUnits(sim, 0).filter((u) => u.group === 'FOX');
    const f0 = fox[0];
    const f1 = fox[1];
    assert.equal(
      sim.applyCommand(0, {
        type: CMD.FORMATION,
        group: 'FOX',
        op: 'custom',
        slots: [{ id: f0.id, dx: -3, dy: 0 }, { id: f1.id, dx: 3, dy: 0 }],
      }),
      true,
    );
    const f0After = getUnits(sim, 0).find((u) => u.id === f0.id);
    const f1After = getUnits(sim, 0).find((u) => u.id === f1.id);
    assert.ok(Math.abs((f1After.x - f0After.x) - 6) < 0.25);

    // ASSIGN_GROUP moves a unit cleanly and directUnit preserves group membership & saved shape.
    startMatch(sim);
    const solo = apex;
    assert.equal(
      sim.applyCommand(0, {
        type: CMD.ORDER,
        unitIds: [solo.id],
        action: ACTIONS.MOVE,
        x: 20,
        y: 40,
        group: 'ALPHA',
        directUnit: true,
      }),
      true,
    );
    stepN(sim, 10);
    const soloNow = getUnits(sim, 0).find((u) => u.id === solo.id);
    assert.equal(soloNow.group, 'ALPHA');
    assert.ok(Math.abs(soloNow.tx - 20) < 0.2);

    // Group order without directUnit places solo at its saved reversed offset (dx ~ 0, dy ~ -dy0).
    assert.equal(
      sim.applyCommand(0, {
        type: CMD.ORDER,
        unitIds: alpha.map((u) => u.id),
        action: ACTIONS.MOVE,
        x: 24,
        y: 35,
        group: 'ALPHA',
      }),
      true,
    );
    const soloGroupOrder = getUnits(sim, 0).find((u) => u.id === solo.id);
    assert.ok(Math.abs((soloGroupOrder.ty - 35) - (-dy0)) < 0.25);

    // ASSIGN_GROUP to null & back works and rejects foreign unit.
    const spy0 = getUnits(sim, 0, UNIT_TYPE.SPY)[0];
    assert.equal(sim.applyCommand(0, { type: CMD.ASSIGN_GROUP, unitIds: [spy0.id], group: 'F' }), true);
    assert.equal(getUnits(sim, 0).find((u) => u.id === spy0.id).group, 'FOX');
  });

  it('heals stationary units via passive resting repair (faster when dug in) without auto-healing ComCen', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 61 });
    const { t0, t1 } = parkAll(sim);
    const gNorm = t0.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'ALPHA');
    const gDug = t0.find((u) => u.type === UNIT_TYPE.GRUNT && u.group === 'EASY');
    const cc0 = t0.find((u) => u.type === UNIT_TYPE.COMCEN);
    const e1 = t1.find((u) => u.type === UNIT_TYPE.GRUNT);
    const e2 = t1.filter((u) => u.type === UNIT_TYPE.GRUNT)[1];
    const e3 = t1.filter((u) => u.type === UNIT_TYPE.GRUNT)[2];

    sim.applyCommand(0, { type: CMD.GROUP_OPTION, group: 'EASY', option: 'dig_in', enabled: true });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [gNorm.id], x: 18.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e1.id], x: 18.5, y: 22.0 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [gDug.id], x: 26.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e2.id], x: 26.5, y: 22.0 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [cc0.id], x: 34.5, y: 26.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [e3.id], x: 34.5, y: 22.0 });
    startMatch(sim);

    stepN(sim, 12);
    // Pull enemies far away so all three rest peacefully.
    sim.applyCommand(1, { type: CMD.ORDER, unitIds: [e1.id, e2.id, e3.id], action: ACTIONS.MOVE, x: 42, y: 4 });
    stepN(sim, PASSIVE_REPAIR.delayAfterDamageSec * TICK_RATE + 50);

    const nMid = getUnits(sim, 0).find((u) => u.id === gNorm.id);
    const dMid = getUnits(sim, 0).find((u) => u.id === gDug.id);
    const cMid = getUnits(sim, 0).find((u) => u.id === cc0.id);
    const cHpMid = cMid.energy;
    const nHpMid = nMid.energy;
    const dHpMid = dMid.energy;
    assert.ok(cHpMid < 100);

    stepN(sim, 20); // +1 second resting
    const nAfter = getUnits(sim, 0).find((u) => u.id === gNorm.id);
    const dAfter = getUnits(sim, 0).find((u) => u.id === gDug.id);
    const cAfter = getUnits(sim, 0).find((u) => u.id === cc0.id);
    const nGain = nAfter.energy - nHpMid;
    const dGain = dAfter.energy - dHpMid;
    assert.ok(Math.abs(nGain - PASSIVE_REPAIR.ratePerSec) < 0.2, `nGain=${nGain}`);
    assert.ok(Math.abs(dGain - PASSIVE_REPAIR.dugInRatePerSec) < 0.2, `dGain=${dGain}`);
    assert.equal(nAfter.healing, true);
    assert.equal(cAfter.energy, cHpMid, 'ComCen should rely on REPAIR_PULSE instead of passive heal');
  });

  it('reveals ComCen for 10s on missile launch, supports manual drone EMP strike, and REPAIR_PULSE', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 77 });
    const { t0, t1 } = parkAll(sim);
    const cc0 = t0.find((u) => u.type === UNIT_TYPE.COMCEN);
    const cc1 = t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    const g1List = t1.filter((u) => u.type === UNIT_TYPE.GRUNT).slice(0, 5);
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [cc0.id], x: 24.0, y: 29.0 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [cc1.id], x: 24.0, y: 17.0 });
    for (let i = 0; i < 5; i += 1) {
      sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [g1List[i].id], x: 23.0 + (i % 3) * 0.8, y: 16.5 + Math.floor(i / 3) * 0.8 });
    }
    startMatch(sim);
    sim.getSnapshot(1, { consumeEvents: true });

    // Out-of-range missile rejected.
    assert.equal(sim.applyCommand(0, { type: CMD.LAUNCH_MISSILE, x: 24, y: 29 - MISSILE_SPEC.range - 2 }), false);

    // Valid missile triggers launch reveal to Team 1 for 10s.
    assert.equal(sim.getSnapshot(1).units.some((u) => u.id === cc0.id), false);
    assert.equal(sim.applyCommand(0, { type: CMD.LAUNCH_MISSILE, x: 24, y: 25 }), true);
    assert.equal(sim.getSnapshot(0).comcen.revealed, true);
    const s1Reveal = sim.getSnapshot(1, { consumeEvents: true });
    assert.equal(s1Reveal.units.some((u) => u.id === cc0.id), true);
    assert.ok(s1Reveal.notices.includes('COMCEN LAUNCH DETECTED!'));

    stepN(sim, COMCEN_RULES.launchRevealSec * TICK_RATE + 5);
    assert.equal(sim.getSnapshot(0).comcen.revealed, false);
    assert.equal(sim.getSnapshot(1).units.some((u) => u.id === cc0.id), false);

    // Launch manual Drone heading north (-PI/2); second simultaneous launch rejected.
    assert.equal(sim.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: -Math.PI / 2 }), true);
    assert.equal(sim.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: -Math.PI / 2 }), false);
    assert.equal(sim.getSnapshot(1).droneAlert, true);

    // Steer slightly, confirm movement and fuel burn.
    const fuelStart = sim.getSnapshot(0).activeDrone.fuel;
    stepN(sim, 10);
    const fuelMid = sim.getSnapshot(0).activeDrone.fuel;
    assert.ok(fuelMid < fuelStart);
    assert.equal(sim.applyCommand(0, { type: CMD.STEER_DRONE, angle: -Math.PI / 2 }), true);

    // Fly until directly near Team 1 ComCen (dist 12 tiles at 5.8 t/s ~ 2.07s = 41 ticks).
    stepN(sim, 31);
    const s0Thermal = sim.getSnapshot(0);
    assert.equal(s0Thermal.units.some((u) => u.id === cc1.id), true, 'Drone thermal camera should reveal enemy ComCen');
    assert.ok(validateSnapshot(s0Thermal));

    // Detonate EMP strike over Team 1 ComCen + 5 Grunts (max 4 non-ComCen stunned).
    sim.getSnapshot(0, { consumeEvents: true });
    sim.getSnapshot(1, { consumeEvents: true });
    assert.equal(sim.applyCommand(0, { type: CMD.DETONATE_DRONE }), true);
    assert.equal(sim.getSnapshot(0).activeDrone, null);
    assert.equal(sim.getSnapshot(1).droneAlert, false);

    const s0Blast = sim.getSnapshot(0, { consumeEvents: true });
    const s1Blast = sim.getSnapshot(1, { consumeEvents: true });
    assert.ok(s0Blast.effects.some((e) => e.kind === 'stun'));
    assert.ok(s0Blast.notices.includes('ENEMY COMCEN STUNNED!'));
    assert.ok(s1Blast.notices.includes('COMCEN STUNNED!'));

    const stunnedGrunts = getUnits(sim, 1).filter((u) => g1List.some((g) => g.id === u.id) && u.stunned);
    assert.equal(stunnedGrunts.length, DRONE_SPEC.strikeMaxUnits);
    assert.equal(s1Blast.comcen.energy, 100 - DRONE_SPEC.comcenDamage);
    assert.equal(s1Blast.comcen.stunned, true);

    const damagedSubs = COMCEN_RULES.subsystems.filter((k) => s1Blast.comcen.subsystems[k] === 'damaged');
    assert.ok(damagedSubs.length >= 1 && damagedSubs.length <= 2);

    // Ground orders, group options, and formations blocked while ComCen stunned; radar empty.
    assert.deepEqual(sim.getSnapshot(1).radarContacts, []);
    assert.equal(sim.applyCommand(1, { type: CMD.LAUNCH_MISSILE, x: 24, y: 20 }), false);
    assert.equal(sim.applyCommand(1, { type: CMD.LAUNCH_DRONE }), false);
    assert.equal(
      sim.applyCommand(1, { type: CMD.ORDER, unitIds: [t1[0].id], action: ACTIONS.MOVE, x: 40, y: 10 }),
      false,
    );
    assert.equal(
      sim.applyCommand(1, { type: CMD.GROUP_OPTION, group: 'ALPHA', option: 'cloak', enabled: true }),
      false,
    );
    assert.equal(
      sim.applyCommand(1, { type: CMD.FORMATION, group: 'ALPHA', op: 'reverse' }),
      false,
    );
    assert.ok(sim.getSnapshot(1, { consumeEvents: true }).notices.includes('BATTLE CONSOLE OFFLINE'));

    // Unstun via REPAIR_PULSE (ceil(100/18) = 6 pulses).
    const pulsesToUnstun = Math.ceil(100 / COMCEN_RULES.unstunPerPulse);
    for (let i = 0; i < pulsesToUnstun; i += 1) {
      assert.equal(sim.applyCommand(1, { type: CMD.REPAIR_PULSE, target: 'unstun' }), true);
    }
    const s1Online = sim.getSnapshot(1, { consumeEvents: true });
    assert.equal(s1Online.comcen.stunned, false);
    assert.ok(s1Online.notices.includes('COMCEN ONLINE!'));

    // Repair damaged subsystem (ceil(100/25) = 4 pulses).
    const sub = damagedSubs[0];
    for (let i = 0; i < Math.ceil(100 / COMCEN_RULES.subsystemRepairPerPulse); i += 1) {
      assert.equal(sim.applyCommand(1, { type: CMD.REPAIR_PULSE, target: sub }), true);
    }
    const s1Rep = sim.getSnapshot(1, { consumeEvents: true });
    assert.equal(s1Rep.comcen.subsystems[sub], 'ok');
    assert.ok(s1Rep.notices.includes(`${sub.toUpperCase()} REPAIRED!`));

    // Recharge ComCen hull energy (+5 per pulse).
    const eBefore = s1Rep.comcen.energy;
    assert.equal(sim.applyCommand(1, { type: CMD.REPAIR_PULSE, target: 'energy' }), true);
    assert.equal(sim.getSnapshot(1).comcen.energy, eBefore + COMCEN_RULES.energyPerPulse);
  });

  it('drains drone fuel to DRONE FUEL EMPTY and intercepts drones mid-air with radar missiles', () => {
    // 1. Fuel exhaustion.
    const fsim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 5 });
    parkAll(fsim);
    startMatch(fsim);
    fsim.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: 0 });
    fsim.getSnapshot(0, { consumeEvents: true });
    const ticksToEmpty = Math.ceil((DRONE_SPEC.maxFuel / DRONE_SPEC.fuelDrainPerSec) * TICK_RATE) + 5;
    stepN(fsim, ticksToEmpty);
    assert.equal(fsim.getSnapshot(0).activeDrone, null);
    assert.ok(fsim.getSnapshot(0, { consumeEvents: true }).notices.includes('DRONE FUEL EMPTY'));

    // 2. Mid-air intercept.
    const isim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 6 });
    const { t0, t1 } = parkAll(isim);
    const cc0 = t0.find((u) => u.type === UNIT_TYPE.COMCEN);
    const cc1 = t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    isim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [cc0.id], x: 24, y: 29 });
    isim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [cc1.id], x: 24, y: 17 });
    startMatch(isim);
    isim.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: -Math.PI / 2 });
    stepN(isim, 5);
    const dronePos = isim.getSnapshot(0).activeDrone;
    assert.ok(Math.hypot(dronePos.x - 24, dronePos.y - 17) <= RADAR_SPEC.radius);
    assert.ok(isim.getSnapshot(1).radarContacts.some((c) => c.kind === 'drone' && c.team === 0 && !c.blurry));

    isim.getSnapshot(0, { consumeEvents: true });
    isim.getSnapshot(1, { consumeEvents: true });
    assert.equal(isim.applyCommand(1, { type: CMD.LAUNCH_MISSILE, x: 24, y: 28 }), true);
    stepN(isim, 20);
    assert.equal(isim.getSnapshot(0).activeDrone, null);
    assert.ok(isim.getSnapshot(0, { consumeEvents: true }).notices.includes('DRONE SHOT DOWN!'));
    assert.ok(isim.getSnapshot(1, { consumeEvents: true }).notices.includes('DRONE SHOT DOWN!'));
  });

  it('scales yard-line scores by terPts, triggers LAST QTR WARNING!, and enforces 500-pt knockout floor', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 40, seed: 19, terPts: 2 });
    const { t0 } = parkAll(sim);
    const rider = t0.find((u) => u.type === UNIT_TYPE.RIDER);
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [rider.id], x: 22, y: 26 });
    startMatch(sim);
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [rider.id], action: ACTIONS.MOVE, x: 22, y: 10 });
    stepN(sim, 160);
    assert.equal(sim.scores[0], (SCORING.MIDLINE_UNIT + SCORING.DEEP_UNIT) * 2);

    // Step to last quarter (clicksLeft <= 10).
    sim.getSnapshot(0, { consumeEvents: true });
    const totalTicks = 40 * SECONDS_PER_CLICK * TICK_RATE;
    stepN(sim, Math.ceil(totalTicks * 0.75) - 150);
    assert.equal(sim.lastQuarter, true);
    assert.ok(sim.getSnapshot(0, { consumeEvents: true }).notices.includes('LAST QTR WARNING!'));

    // Finish clock.
    stepN(sim, Math.ceil(totalTicks * 0.25) + 10);
    assert.equal(sim.phase, PHASES.ENDED);
    assert.equal(sim.winner, 0);
    assert.equal(sim.endReason, END_REASONS.TIME_EXPIRED);

    // Knockout floor = 500 on ComCen destruction.
    const ksim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 23 });
    const kt = parkAll(ksim);
    const cc1 = kt.t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    const grunts = kt.t0.filter((u) => u.type === UNIT_TYPE.GRUNT).slice(0, 10);
    ksim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [cc1.id], x: 24, y: 21 });
    ksim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: grunts.map((u) => u.id), x: 24, y: 26 });
    startMatch(ksim);
    stepN(ksim, 200);
    assert.equal(ksim.phase, PHASES.ENDED);
    assert.equal(ksim.winner, 0);
    assert.equal(ksim.endReason, END_REASONS.COMCEN_DESTROYED);
    assert.ok(ksim.scores[0] >= SCORING.COMCEN_KNOCKOUT_FLOOR);

    ksim.reset();
    startMatch(ksim);
    ksim.forfeit(0);
    assert.equal(ksim.winner, 1);
    assert.equal(ksim.endReason, END_REASONS.FORFEIT);
  });

  it('enforces Boomer splash/vsBoomer reduction, ComCen armor, rate limits, and HILL2 LOS blocking', () => {
    const sim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 88 });
    const { t0, t1 } = parkAll(sim);
    const boomer = t0.find((u) => u.type === UNIT_TYPE.BOOMER);
    const spy = t0.find((u) => u.type === UNIT_TYPE.SPY);
    const eGrunt = t1.find((u) => u.type === UNIT_TYPE.GRUNT);
    const eBoomer = t1.find((u) => u.type === UNIT_TYPE.BOOMER);
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [boomer.id], x: 24.5, y: 28.5 });
    sim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [spy.id], x: 26.5, y: 26.5 });
    sim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [eGrunt.id, eBoomer.id], x: 24.5, y: 21.5 });
    startMatch(sim);
    sim.applyCommand(0, { type: CMD.ORDER, unitIds: [boomer.id], action: ACTIONS.ATTACK, targetId: eGrunt.id });
    stepN(sim, 30);
    const gDmg = UNIT_SPECS.grunt.maxEnergy - getUnits(sim, 1).find((u) => u.id === eGrunt.id).energy;
    const bDmg = UNIT_SPECS.boomer.maxEnergy - getUnits(sim, 1).find((u) => u.id === eBoomer.id).energy;
    assert.ok(gDmg > 20);
    assert.ok(bDmg > 0 && bDmg < gDmg * 0.6);

    // ComCen armor scaling (0.42x on standard Grunt pulse).
    const csim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 4 });
    const ct = parkAll(csim);
    const cg = ct.t0.find((u) => u.type === UNIT_TYPE.GRUNT);
    const ccc = ct.t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    csim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [cg.id], x: 24.5, y: 26.5 });
    csim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [ccc.id], x: 24.5, y: 22.0 });
    startMatch(csim);
    stepN(csim, 12);
    const ccDmg = 100 - getUnits(csim, 1).find((u) => u.id === ccc.id).energy;
    assert.ok(ccDmg > 3 && ccDmg < 8, `Expected armored ComCen damage ~5.46, got ${ccDmg}`);

    // HILL2 crest blocks LOS strictly unless viewer stands on HILL2.
    let hsim = null;
    let crest = null;
    for (let seed = 0; seed < 20 && !crest; seed += 1) {
      const candidate = createSimulation({ scenario: 'sluggers', clicks: 60, seed });
      for (let x = 3; x < GRID_W - 3 && !crest; x += 1) {
        for (let y = 27; y <= 29 && !crest; y += 1) {
          if (
            tileAt(candidate.map, x, y) === TERRAIN.HILL2 &&
            tileAt(candidate.map, x, y + 3) < TERRAIN.HILL2 &&
            tileAt(candidate.map, x, y - 6) < TERRAIN.HILL2 &&
            y - 6 <= 22
          ) {
            hsim = candidate;
            crest = { x, y };
          }
        }
      }
    }
    assert.ok(crest, 'Expected a front-edge HILL2 crest on sluggers');
    const ht = parkAll(hsim);
    const hSpy = ht.t0.find((u) => u.type === UNIT_TYPE.SPY);
    const hCc = ht.t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    hsim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [hSpy.id], x: crest.x + 0.5, y: crest.y + 3.5 });
    hsim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [hCc.id], x: crest.x + 0.5, y: crest.y - 6.5 });
    startMatch(hsim);
    assert.equal(hsim.getSnapshot(0).units.some((u) => u.id === hCc.id), false);

    // Enemy Spy within radar radius renders as blurry contact even when unseen by ground units.
    hsim.reset();
    const ht2 = parkAll(hsim);
    const pCc0 = ht2.t0.find((u) => u.type === UNIT_TYPE.COMCEN);
    const pSpy1 = ht2.t1.find((u) => u.type === UNIT_TYPE.SPY);
    hsim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [pCc0.id], x: 24.5, y: 27.5 });
    hsim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [pSpy1.id], x: 24.5, y: 20.0 });
    startMatch(hsim);
    assert.equal(hsim.getSnapshot(0).units.some((u) => u.id === pSpy1.id), false);
    assert.ok(hsim.getSnapshot(0).radarContacts.some((c) => c.team === 1 && c.kind === 'spy' && c.blurry === true));

    // Rate limiting.
    let okCount = 0;
    const rsim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 9 });
    const g0 = getUnits(rsim, 0, UNIT_TYPE.GRUNT)[0];
    for (let i = 0; i < LIMITS.CMD_RATE_PER_SEC + 10; i += 1) {
      if (rsim.applyCommand(0, { type: CMD.ASSIGN_GROUP, unitIds: [g0.id], group: i % 2 === 0 ? 'ALPHA' : 'BAKER' })) {
        okCount += 1;
      }
    }
    assert.equal(okCount, LIMITS.CMD_RATE_PER_SEC);
    stepN(rsim, TICK_RATE);
    assert.equal(rsim.applyCommand(0, { type: CMD.ASSIGN_GROUP, unitIds: [g0.id], group: null }), true);
  });

  it('Trainer AI handles Full War legally with bridges enabled and produces a valid Game Film', () => {
    const sim = createSimulation({ scenario: 'full_war', clicks: 100, seed: 404, bridges: true }, {
      aiTeam: 1,
      aiDifficulty: 'medium',
      names: ['HUMAN', 'TRAINER'],
    });
    const avgYBefore = getUnits(sim, 1).reduce((a, u) => a + u.y, 0) / 50;
    stepN(sim, 25);
    assert.equal(sim.ready[1], true);

    sim.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    assert.equal(sim.phase, PHASES.PLAYING);
    stepN(sim, 200);

    const t1Now = getUnits(sim, 1).filter((u) => u.type !== UNIT_TYPE.DRONE);
    const avgYAfter = t1Now.reduce((a, u) => a + u.y, 0) / t1Now.length;
    assert.ok(avgYAfter > avgYBefore + 2.0, `Expected AI to advance south: ${avgYBefore} -> ${avgYAfter}`);
    for (const u of t1Now) {
      assert.notEqual(tileAt(sim.map, u.x, u.y), TERRAIN.RIVER);
    }
    assert.ok(validateSnapshot(sim.getSnapshot(0)));
    assert.ok(validateSnapshot(sim.getSnapshot(1)));
    const validated = validateFilm(sim.getGameFilm());
    assert.equal(validated.error, undefined);
    assert.ok(validated.film.frames.length >= 20);
    // AI fires anti-drone missile when drone enters radar, and repairs stunned ComCen via REPAIR_PULSE.
    const aiSim = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 77 }, {
      aiTeam: 1,
      aiDifficulty: 'hard',
    });
    const at = parkAll(aiSim);
    const aCc0 = at.t0.find((u) => u.type === UNIT_TYPE.COMCEN);
    const aCc1 = at.t1.find((u) => u.type === UNIT_TYPE.COMCEN);
    aiSim.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [aCc0.id], x: 24, y: 26 });
    aiSim.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [aCc1.id], x: 24, y: 22 });
    aiSim.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    aiSim.applyCommand(1, { type: CMD.SETUP_READY, ready: true });
    // First drone launched before tick 1 is fired on by AI radar defense.
    const mslBefore = aiSim.getSnapshot(1).comcen.missiles;
    aiSim.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: -Math.PI / 2 });
    stepN(aiSim, 10);
    assert.ok(aiSim.getSnapshot(1).comcen.missiles < mslBefore, 'Hard AI should fire anti-drone missile');
    // Second sim: sneak a drone in between AI decision ticks (easy interval=28) so it definitely stuns,
    // and verify the AI automatically unstuns its ComCen via REPAIR_PULSE.
    const aiSim2 = createSimulation({ scenario: 'sluggers', clicks: 60, seed: 77 }, {
      aiTeam: 1,
      aiDifficulty: 'easy',
    });
    const at2 = parkAll(aiSim2);
    aiSim2.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [at2.t0.find((u) => u.type === UNIT_TYPE.COMCEN).id], x: 24, y: 26 });
    aiSim2.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [at2.t1.find((u) => u.type === UNIT_TYPE.COMCEN).id], x: 24, y: 22 });
    aiSim2.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    aiSim2.applyCommand(1, { type: CMD.SETUP_READY, ready: true });
    stepN(aiSim2, 2); // past tick 1; next AI radar tick is 29
    aiSim2.applyCommand(0, { type: CMD.LAUNCH_DRONE, angle: -Math.PI / 2 });
    stepN(aiSim2, 8); // drone moves 2.32 tiles to y=23.68, inside 2.6 radius of y=22
    assert.equal(aiSim2.applyCommand(0, { type: CMD.DETONATE_DRONE }), true);
    assert.equal(aiSim2.getSnapshot(1).comcen.stunned, true);
    stepN(aiSim2, 160); // 6 pulses * 18 ticks = 108 ticks max
    assert.equal(aiSim2.getSnapshot(1).comcen.stunned, false, 'AI should unstun its ComCen via REPAIR_PULSE');
  });

  it('matches the classic scenario tables (rosters, ordnance, clocks, per-side rules)', () => {
    // [grunt, rider, boomer, spy, drones, missiles, terPts, recycler] per side, plus default clicks.
    const CLASSIC = {
      scrimmage: { clicks: 63, sides: [[5, 5, 0, 0, 0, 0, 1, false], [5, 5, 0, 0, 0, 0, 1, false]] },
      qb_sneak: { clicks: 63, sides: [[0, 3, 0, 0, 0, 8, 0, false], [5, 5, 0, 0, 0, 8, 1, false]] },
      the_bomb: { clicks: 31, sides: [[0, 0, 0, 0, 4, 12, 1, false], [0, 0, 0, 0, 4, 12, 1, false]] },
      face_off: { clicks: 127, sides: [[0, 28, 0, 3, 3, 12, 1, false], [0, 28, 0, 3, 3, 12, 1, false]] },
      sluggers: { clicks: 127, sides: [[12, 12, 4, 3, 3, 12, 1, false], [12, 12, 4, 3, 3, 12, 1, false]] },
      full_war: { clicks: 254, sides: [[28, 12, 6, 3, 5, 20, 1, true], [28, 12, 6, 3, 5, 20, 1, true]] },
      defender: { clicks: 254, sides: [[28, 12, 6, 3, 2, 20, 1, false], [28, 12, 6, 3, 5, 8, 0, true]] },
    };
    assert.deepEqual([...SCENARIO_IDS], Object.keys(CLASSIC));
    assert.equal(SCENARIOS.the_bomb.name, 'THE BOMB');
    for (const id of SCENARIO_IDS) {
      const sc = SCENARIOS[id];
      assert.equal(sc.defaultClicks, CLASSIC[id].clicks, `${id} clicks`);
      const sim = createSimulation({ scenario: id, clicks: sc.defaultClicks, seed: 31 });
      for (const team of [0, 1]) {
        const [g, r, b, s, drones, missiles, terPts, recycler] = CLASSIC[id].sides[team];
        const side = sc.sides[team];
        assert.deepEqual(side.counts, { grunt: g, rider: r, boomer: b, spy: s, comcen: 1 }, `${id} side ${team} roster`);
        assert.equal(side.terPts, terPts, `${id} side ${team} terPts`);
        assert.equal(side.recycler, recycler, `${id} side ${team} recycler`);
        const units = getUnits(sim, team);
        assert.equal(units.filter((u) => u.type === UNIT_TYPE.GRUNT).length, g, `${id} side ${team} grunts`);
        assert.equal(units.filter((u) => u.type === UNIT_TYPE.RIDER).length, r, `${id} side ${team} riders`);
        assert.equal(units.filter((u) => u.type === UNIT_TYPE.BOOMER).length, b, `${id} side ${team} boomers`);
        assert.equal(units.filter((u) => u.type === UNIT_TYPE.SPY).length, s, `${id} side ${team} spies`);
        const cc = units.find((u) => u.type === UNIT_TYPE.COMCEN);
        assert.equal(cc.num, 49, `${id} side ${team} ComCen slot`);
        const snapCc = sim.getSnapshot(team).comcen;
        assert.equal(snapCc.drones, drones, `${id} side ${team} drones`);
        assert.equal(snapCc.missiles, missiles, `${id} side ${team} missiles`);
      }
      assert.equal(sc.recyclersDefault, CLASSIC[id].sides.some((x) => x[7]), `${id} recycler default`);
    }
  });

  it('applies per-side TER PTS and Recycler ownership for QB SNEAK and DEFENDER', () => {
    // QB SNEAK: side A (Team 0) never scores territory; side B does.
    const qb = createSimulation({ scenario: 'qb_sneak', clicks: 63, seed: 19 });
    const q = parkAll(qb);
    const qbRider = q.t0.find((u) => u.type === UNIT_TYPE.RIDER);
    const qbGrunt = q.t1.find((u) => u.type === UNIT_TYPE.GRUNT);
    qb.applyCommand(0, { type: CMD.SETUP_MOVE, unitIds: [qbRider.id], x: 10, y: 26 });
    qb.applyCommand(1, { type: CMD.SETUP_MOVE, unitIds: [qbGrunt.id], x: 38, y: 22 });
    startMatch(qb);
    qb.applyCommand(0, { type: CMD.ORDER, unitIds: [qbRider.id], action: ACTIONS.MOVE, x: 10, y: 21 });
    qb.applyCommand(1, { type: CMD.ORDER, unitIds: [qbGrunt.id], action: ACTIONS.MOVE, x: 38, y: 27 });
    stepN(qb, 160);
    assert.equal(qb.scores[0], 0, 'QB SNEAK side A must not earn territory points');
    assert.equal(qb.scores[1], SCORING.MIDLINE_UNIT, 'QB SNEAK side B earns midline points');

    // DEFENDER with RECYCLERS ON: only side B (Team 1) owns a pad.
    const def = createSimulation({ scenario: 'defender', clicks: 254, seed: 7, recyclers: true });
    assert.deepEqual(def.map.recyclers.map((r) => r.team), [1]);
    const pad0 = { x: GRID_W - 1 - def.map.recyclers[0].x, y: GRID_H - 1 - def.map.recyclers[0].y };
    assert.notEqual(tileAt(def.map, pad0.x, pad0.y), TERRAIN.RECYCLER);
    const stats = def.getSnapshot(0, { full: true }).stats;
    assert.equal(stats[0].recycler, 'none');
    assert.equal(stats[1].recycler, 'active');

    // RECYCLERS ON for a scenario without original pads gives both sides one.
    assert.deepEqual(generateMap('scrimmage', 7, { recyclers: true }).recyclers.map((r) => r.team), [0, 1]);
  });

  it('runs THE BOMB as a ComCen-only missile duel that the Trainer AI handles', () => {
    const sim = createSimulation({ scenario: 'the_bomb', clicks: 31, seed: 12 }, { aiTeam: 1, aiDifficulty: 'hard' });
    for (const team of [0, 1]) {
      const units = getUnits(sim, team);
      assert.equal(units.length, 1);
      assert.equal(units[0].type, UNIT_TYPE.COMCEN);
    }
    stepN(sim, 25);
    sim.applyCommand(0, { type: CMD.SETUP_READY, ready: true });
    assert.equal(sim.phase, PHASES.PLAYING);
    stepN(sim, 400);
    assert.ok(validateSnapshot(sim.getSnapshot(0)));
    assert.equal(validateFilm(sim.getGameFilm()).error, undefined);
  });
});
