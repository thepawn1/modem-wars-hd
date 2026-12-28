// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Headless authoritative simulation, LOS/fog of war, A* pathfinding, Trainer AI, and Game Film recorder.

import {
  ACTIONS,
  CMD,
  COMCEN_RULES,
  COMSPEED_MULT,
  DEFAULT_MATCH_CONFIG,
  DRONE_SPEC,
  END_REASONS,
  FILM_INTERVAL_TICKS,
  GRID_H,
  GRID_W,
  GROUPS,
  LIMITS,
  LINES,
  MISSILE_SPEC,
  PASSIVE_REPAIR,
  PHASES,
  PROTOCOL_VERSION,
  RADAR_SPEC,
  RECYCLER_RULES,
  RIVER_FORD_DMG_TAKEN,
  RIVER_FORD_SPEED,
  SCORING,
  SECONDS_PER_CLICK,
  STANCE,
  STANCE_RULES,
  TERRAIN,
  TERRAIN_MODS,
  TICK_DT,
  TICK_RATE,
  UNIT_SPECS,
  UNIT_TYPE,
  getScenarioSide,
} from './constants.js';
import {
  clamp,
  createRateLimiter,
  sanitizeCallsign,
  validateCommand,
  validateDifficulty,
  validateMatchConfig,
} from './protocol.js';
import { buildTeam0SpawnLayout, createRng, generateMap, tileAt } from './mapgen.js';

const TOTAL_TILES = GRID_W * GRID_H;
const FOG_BYTE_LEN = TOTAL_TILES >> 3;
const PASSIVE_REPAIR_DELAY_TICKS = Math.round(PASSIVE_REPAIR.delayAfterDamageSec * TICK_RATE);
const MS_PER_TICK = 1000 / TICK_RATE;
const WOODS_SIGHT_DRAG = 0.85;
const CLOSE_DETECT_DIST = 1.8;
const DRONE_THERMAL_RADIUS = DRONE_SPEC.cameraTiles * 0.72;
const DRONE_THERMAL_RADIUS_SQ = DRONE_THERMAL_RADIUS * DRONE_THERMAL_RADIUS;
const DRONE_FOG_RADIUS = Math.max(UNIT_SPECS[UNIT_TYPE.DRONE].vision, DRONE_SPEC.cameraTiles * 0.65);
const MISSILE_IMPACT_DRONE_RADIUS = 1.9;
const MAX_BUFFERED_EFFECTS = 100;
const MAX_BUFFERED_NOTICES = 16;
const EPS = 1e-9;

const WEDGE_GROUPS = Object.freeze([GROUPS[0], GROUPS[3], GROUPS[4]]); // ALPHA, DELTA, EASY
const RIDER_GROUPS = Object.freeze([GROUPS[1], GROUPS[2], GROUPS[5]]); // BAKER, CHARLIE, FOX

const DIRS_8 = Object.freeze([
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
]);

// Reusable scratch buffers for tile A* (single-threaded synchronous calls).
const astarG = new Float32Array(TOTAL_TILES);
const astarF = new Float32Array(TOTAL_TILES);
const astarCameFrom = new Int16Array(TOTAL_TILES);
const astarStamp = new Uint32Array(TOTAL_TILES);
const astarClosedStamp = new Uint32Array(TOTAL_TILES);
let currentAstarStamp = 1;

function nextAstarStamp() {
  currentAstarStamp += 1;
  if (currentAstarStamp >= 0xFFFFFFFE) {
    astarStamp.fill(0);
    astarClosedStamp.fill(0);
    currentAstarStamp = 1;
  }
  return currentAstarStamp;
}

class MinHeap {
  constructor() {
    this.nodes = [];
  }

  get size() {
    return this.nodes.length;
  }

  push(idx) {
    const arr = this.nodes;
    let i = arr.length;
    arr.push(idx);
    const f = astarF[idx];
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (astarF[arr[p]] <= f) break;
      arr[i] = arr[p];
      i = p;
    }
    arr[i] = idx;
  }

  pop() {
    const arr = this.nodes;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      const f = astarF[last];
      let i = 0;
      const len = arr.length;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        let sf = f;
        if (l < len && astarF[arr[l]] < sf) {
          smallest = l;
          sf = astarF[arr[l]];
        }
        if (r < len && astarF[arr[r]] < sf) {
          smallest = r;
        }
        if (smallest === i) break;
        arr[i] = arr[smallest];
        i = smallest;
      }
      arr[i] = last;
    }
    return top;
  }
}

export function encodeFog(fogBytes) {
  const packed = new Uint8Array(FOG_BYTE_LEN);
  if (fogBytes && typeof fogBytes.length === 'number') {
    const limit = Math.min(fogBytes.length, TOTAL_TILES);
    for (let i = 0; i < limit; i += 1) {
      if (fogBytes[i]) {
        packed[i >> 3] |= 1 << (i & 7);
      }
    }
  }
  let bin = '';
  for (let i = 0; i < FOG_BYTE_LEN; i += 1) {
    bin += String.fromCharCode(packed[i]);
  }
  return btoa(bin);
}

export function decodeFog(base64Str) {
  const out = new Uint8Array(TOTAL_TILES);
  if (typeof base64Str !== 'string' || base64Str.length === 0) return out;
  let bin;
  try {
    bin = atob(base64Str);
  } catch {
    return out;
  }
  const byteCount = Math.min(bin.length, FOG_BYTE_LEN);
  for (let b = 0; b < byteCount; b += 1) {
    const val = bin.charCodeAt(b);
    if (val === 0) continue;
    const base = b << 3;
    for (let bit = 0; bit < 8; bit += 1) {
      if (val & (1 << bit)) {
        out[base + bit] = 1;
      }
    }
  }
  return out;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function quantizeQuarter(v) {
  return Math.round(v * 4) / 4;
}

function normAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function isTilePassable(map, tx, ty, allowRiver) {
  if (tx < 0 || tx >= GRID_W || ty < 0 || ty >= GRID_H) return false;
  const t = map.tiles[ty * GRID_W + tx];
  if (t === TERRAIN.RIVER) return allowRiver;
  return TERRAIN_MODS[t].passable;
}

function terrainSpeedMult(t, allowRiver) {
  if (t === TERRAIN.RIVER) return allowRiver ? RIVER_FORD_SPEED : 0;
  return TERRAIN_MODS[t].speed;
}

function terrainDmgMult(t) {
  if (t === TERRAIN.RIVER) return RIVER_FORD_DMG_TAKEN;
  return TERRAIN_MODS[t].dmgTaken;
}

function snapToPassable(map, x, y, minY = 0.5, maxY = GRID_H - 0.5, allowRiver = false) {
  const cx = clamp(x, 0.5, GRID_W - 0.5);
  const cy = clamp(y, minY, maxY);
  const tx = Math.floor(cx);
  const ty = Math.floor(cy);
  if (isTilePassable(map, tx, ty, allowRiver)) {
    return { x: cx, y: cy };
  }
  let bestX = cx;
  let bestY = cy;
  let bestD2 = Infinity;
  for (let r = 1; r < GRID_W; r += 1) {
    let foundInRing = false;
    const x0 = Math.max(0, tx - r);
    const x1 = Math.min(GRID_W - 1, tx + r);
    const y0 = Math.max(0, ty - r);
    const y1 = Math.min(GRID_H - 1, ty + r);
    for (let ny = y0; ny <= y1; ny += 1) {
      const py = clamp(ny + 0.5, minY, maxY);
      if (Math.floor(py) !== ny) continue;
      for (let nx = x0; nx <= x1; nx += 1) {
        if (nx !== x0 && nx !== x1 && ny !== y0 && ny !== y1) continue;
        if (!isTilePassable(map, nx, ny, allowRiver)) continue;
        const px = nx + 0.5;
        const dx = px - cx;
        const dy = py - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestX = px;
          bestY = py;
          foundInRing = true;
        }
      }
    }
    if (foundInRing) return { x: bestX, y: bestY };
  }
  return { x: clamp(24.0, 0.5, GRID_W - 0.5), y: clamp(minY + 1, minY, maxY) };
}

function segmentCrossesBlocked(map, x0, y0, x1, y1, allowRiver) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / 0.15));
  let prevTx = Math.floor(x0);
  let prevTy = Math.floor(y0);
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const sx = x0 + dx * t;
    const sy = y0 + dy * t;
    const tx = Math.floor(sx);
    const ty = Math.floor(sy);
    if (!isTilePassable(map, tx, ty, allowRiver)) return true;
    if (tx !== prevTx && ty !== prevTy) {
      if (!isTilePassable(map, prevTx, ty, allowRiver) || !isTilePassable(map, tx, prevTy, allowRiver)) {
        return true;
      }
    }
    prevTx = tx;
    prevTy = ty;
  }
  return false;
}

function canStepCleanly(map, x0, y0, x1, y1, allowRiver) {
  if (x1 < 0.35 || x1 > GRID_W - 0.35 || y1 < 0.35 || y1 > GRID_H - 0.35) return false;
  const tx0 = Math.floor(x0);
  const ty0 = Math.floor(y0);
  const tx1 = Math.floor(x1);
  const ty1 = Math.floor(y1);
  if (!isTilePassable(map, tx1, ty1, allowRiver)) return false;
  if (tx1 !== tx0 && ty1 !== ty0) {
    if (!isTilePassable(map, tx0, ty1, allowRiver) || !isTilePassable(map, tx1, ty0, allowRiver)) {
      return false;
    }
  }
  return true;
}

function octile(ax, ay, bx, by) {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  const lo = dx < dy ? dx : dy;
  const hi = dx < dy ? dy : dx;
  return hi + (Math.SQRT2 - 1) * lo;
}

function findPath(map, sx, sy, gx, gy, allowRiver) {
  const goal = snapToPassable(map, gx, gy, 0.5, GRID_H - 0.5, allowRiver);
  const stx = clamp(Math.floor(sx), 0, GRID_W - 1);
  const sty = clamp(Math.floor(sy), 0, GRID_H - 1);
  const gtx = clamp(Math.floor(goal.x), 0, GRID_W - 1);
  const gty = clamp(Math.floor(goal.y), 0, GRID_H - 1);

  if (stx === gtx && sty === gty) {
    return [{ x: goal.x, y: goal.y }];
  }
  if (allowRiver || !segmentCrossesBlocked(map, sx, sy, goal.x, goal.y, allowRiver)) {
    return [{ x: goal.x, y: goal.y }];
  }

  const stamp = nextAstarStamp();
  const startIdx = sty * GRID_W + stx;
  const goalIdx = gty * GRID_W + gtx;
  astarStamp[startIdx] = stamp;
  astarG[startIdx] = 0;
  astarF[startIdx] = octile(stx, sty, gtx, gty);
  astarCameFrom[startIdx] = -1;

  const open = new MinHeap();
  open.push(startIdx);

  let bestIdx = startIdx;
  let bestH = astarF[startIdx];
  let reached = false;

  while (open.size > 0) {
    const cur = open.pop();
    if (astarClosedStamp[cur] === stamp) continue;
    astarClosedStamp[cur] = stamp;

    if (cur === goalIdx) {
      bestIdx = cur;
      reached = true;
      break;
    }

    const cx = cur % GRID_W;
    const cy = (cur - cx) / GRID_W;
    const curG = astarG[cur];

    for (let d = 0; d < 8; d += 1) {
      const [ox, oy, baseCost] = DIRS_8[d];
      const nx = cx + ox;
      const ny = cy + oy;
      if (!isTilePassable(map, nx, ny, allowRiver)) continue;
      if (ox !== 0 && oy !== 0) {
        if (!isTilePassable(map, cx + ox, cy, allowRiver) || !isTilePassable(map, cx, cy + oy, allowRiver)) {
          continue;
        }
      }
      const nIdx = ny * GRID_W + nx;
      if (astarClosedStamp[nIdx] === stamp) continue;
      const speed = terrainSpeedMult(map.tiles[nIdx], allowRiver);
      const tentativeG = curG + baseCost / (speed > 0 ? speed : 1);
      if (astarStamp[nIdx] !== stamp || tentativeG < astarG[nIdx]) {
        const h = octile(nx, ny, gtx, gty);
        astarStamp[nIdx] = stamp;
        astarCameFrom[nIdx] = cur;
        astarG[nIdx] = tentativeG;
        astarF[nIdx] = tentativeG + h;
        open.push(nIdx);
        if (h < bestH) {
          bestH = h;
          bestIdx = nIdx;
        }
      }
    }
  }

  const raw = [];
  let trace = bestIdx;
  while (trace !== -1 && trace !== startIdx) {
    const tx = trace % GRID_W;
    const ty = (trace - tx) / GRID_W;
    raw.push({ x: tx + 0.5, y: ty + 0.5 });
    trace = astarCameFrom[trace];
  }
  raw.reverse();
  if (raw.length === 0) {
    return [{ x: stx + 0.5, y: sty + 0.5 }];
  }
  if (reached) {
    raw[raw.length - 1] = { x: goal.x, y: goal.y };
  }

  // Greedy string-pulling to smooth redundant waypoints.
  const smoothed = [];
  let anchorX = sx;
  let anchorY = sy;
  let cursor = 0;
  while (cursor < raw.length) {
    let farthest = cursor;
    for (let j = cursor + 1; j < raw.length; j += 1) {
      if (!segmentCrossesBlocked(map, anchorX, anchorY, raw[j].x, raw[j].y, allowRiver)) {
        farthest = j;
      } else {
        break;
      }
    }
    const wp = raw[farthest];
    smoothed.push(wp);
    anchorX = wp.x;
    anchorY = wp.y;
    cursor = farthest + 1;
  }
  return smoothed;
}

function computeFormationOffsets(count, spacing) {
  if (count <= 1) return [{ ox: 0, oy: 0 }];
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const offsets = [];
  for (let i = 0; i < count; i += 1) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const rowCols = r === rows - 1 ? count - r * cols : cols;
    offsets.push({
      ox: (c - (rowCols - 1) / 2) * spacing,
      oy: (r - (rows - 1) / 2) * spacing,
    });
  }
  return offsets;
}

// Precomputed sorted grid offsets for placing newly assigned group members without overlap.
const SLOT_CANDIDATES = (() => {
  const list = [];
  const step = 1.35;
  for (let iy = -6; iy <= 6; iy += 1) {
    for (let ix = -6; ix <= 6; ix += 1) {
      const dx = ix * step;
      const dy = iy * step;
      list.push({ dx, dy, d2: dx * dx + dy * dy });
    }
  }
  list.sort((a, b) => a.d2 - b.d2 || a.dy - b.dy || a.dx - b.dx);
  return list;
})();

function distPointToSegmentSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) return apx * apx + apy * apy;
  const t = clamp((apx * abx + apy * aby) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

function traceLosRay(tiles, x0, y0, x1, y1, viewerIsHill2) {
  // Returns accumulated woods sight drag (>= 0), or -1 if strictly blocked by HILL2.
  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let woodsDrag = 0;

  while (true) {
    const e2 = err << 1;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
    if (cx === x1 && cy === y1) {
      return woodsDrag;
    }
    const t = tiles[cy * GRID_W + cx];
    if (!viewerIsHill2 && t === TERRAIN.HILL2) {
      return -1;
    }
    if (t === TERRAIN.WOODS) {
      woodsDrag += WOODS_SIGHT_DRAG;
    }
  }
}

function normalizeConfig(raw) {
  const merged = {
    ...DEFAULT_MATCH_CONFIG,
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  return validateMatchConfig(merged) || { ...DEFAULT_MATCH_CONFIG };
}

function normalizeOptions(raw) {
  const opts = raw && typeof raw === 'object' ? raw : {};
  const aiTeam = opts.aiTeam === 0 || opts.aiTeam === 1 ? opts.aiTeam : null;
  const aiDifficulty = validateDifficulty(opts.aiDifficulty);
  const namesArr = Array.isArray(opts.names) ? opts.names : [];
  const names = [
    sanitizeCallsign(namesArr[0], 'ALPHA'),
    sanitizeCallsign(namesArr[1], 'BRAVO'),
  ];
  const recordFilm = opts.recordFilm !== false;
  return { aiTeam, aiDifficulty, names, recordFilm };
}

export function createSimulation(initialConfig, initialOptions = {}) {
  let simConfig = normalizeConfig(initialConfig);
  let simOptions = normalizeOptions(initialOptions);
  let canFord = true;

  let map;
  let rng;
  let tick = 0;
  let playingTicks = 0;
  let phase = PHASES.SETUP;
  let winner = null;
  let endReason = null;
  let scores = [0, 0];
  let ready = [false, false];
  let clicksLeft = DEFAULT_MATCH_CONFIG.clicks;
  let lastQuarter = false;
  let units = [];
  let unitsById = new Map();
  let projectiles = [];
  let nextUnitId = 1;
  let nextProjectileId = 1;
  let nextDroneNum = [50, 50];
  let comcenState = [];
  let groupFormations = [new Map(), new Map()];
  let deadQueue = [[], []];
  let recyclerTimer = [0, 0];
  let recyclerStatus = ['none', 'none'];
  let kills = [0, 0];
  let deathsByType = [{ grunt: 0, rider: 0, boomer: 0, spy: 0 }, { grunt: 0, rider: 0, boomer: 0, spy: 0 }];
  let fog = [new Uint8Array(TOTAL_TILES), new Uint8Array(TOTAL_TILES)];
  let visibleEnemies = [new Set(), new Set()];
  let spottedSpyBySpy = new Set();
  let fogDirty = true;
  let rateLimiters = [];
  let effectsBuf = { 0: [], 1: [], full: [] };
  let noticesBuf = { 0: [], 1: [], full: [] };
  let lastNoticeTick = new Map();
  let filmFrames = [];
  let aiReadyTick = 15;
  let aiSetupNudged = false;
  let aiLaneIndex = 0;

  function getElevation(x, y) {
    return TERRAIN_MODS[tileAt(map, x, y)].elevation;
  }

  function isTileVisible(team, x, y) {
    const tx = clamp(Math.floor(x), 0, GRID_W - 1);
    const ty = clamp(Math.floor(y), 0, GRID_H - 1);
    return fog[team][ty * GRID_W + tx] === 1;
  }

  function pushToBuffer(buf, item, maxLen) {
    if (buf.length >= maxLen) {
      buf.shift();
    }
    buf.push(item);
  }

  function pushEffect(kind, x, y, r, team, alwaysVisibleTo = null) {
    const eff = {
      kind,
      x: round3(clamp(x, 0, GRID_W)),
      y: round3(clamp(y, 0, GRID_H)),
      r: round2(clamp(r, 0.2, 6)),
      team,
    };
    pushToBuffer(effectsBuf.full, eff, MAX_BUFFERED_EFFECTS);
    for (let v = 0; v <= 1; v += 1) {
      if (alwaysVisibleTo === 'both' || v === alwaysVisibleTo || isTileVisible(v, eff.x, eff.y)) {
        pushToBuffer(effectsBuf[v], { ...eff }, MAX_BUFFERED_EFFECTS);
      }
    }
  }

  function pushNotice(text, viewerTeam = null, throttleKey = null, throttleTicks = 60) {
    if (throttleKey && throttleTicks > 0) {
      const key = `${throttleKey}:${viewerTeam === null ? 'all' : viewerTeam}`;
      const prev = lastNoticeTick.get(key);
      if (prev !== undefined && tick - prev < throttleTicks) return;
      lastNoticeTick.set(key, tick);
    }
    if (viewerTeam === null) {
      pushToBuffer(noticesBuf[0], text, MAX_BUFFERED_NOTICES);
      pushToBuffer(noticesBuf[1], text, MAX_BUFFERED_NOTICES);
      pushToBuffer(noticesBuf.full, text, MAX_BUFFERED_NOTICES);
    } else if (viewerTeam === 0 || viewerTeam === 1) {
      pushToBuffer(noticesBuf[viewerTeam], text, MAX_BUFFERED_NOTICES);
      pushToBuffer(noticesBuf.full, text, MAX_BUFFERED_NOTICES);
    }
  }

  function isUnitStunned(u) {
    if (u.type === UNIT_TYPE.COMCEN) return Boolean(comcenState[u.team].stunned);
    return u.stunTimer > EPS;
  }

  function isBattleConsoleOffline(team) {
    const cs = comcenState[team];
    return cs.stunned || cs.subsystems.battle === 'damaged';
  }

  function serializeUnit(u) {
    return {
      id: u.id,
      num: u.num,
      team: u.team,
      type: u.type,
      x: round3(u.x),
      y: round3(u.y),
      angle: round3(u.angle),
      energy: round2(u.energy),
      maxEnergy: u.maxEnergy,
      action: u.action,
      stance: u.stance,
      cloaked: Boolean(u.cloaked),
      stunned: isUnitStunned(u),
      reloading: u.cooldown > 0.05,
      firing: u.firing,
      healing: u.healing,
      digPct: round2(u.digPct),
      group: u.group,
      tx: u.tx === null ? null : round3(u.tx),
      ty: u.ty === null ? null : round3(u.ty),
      targetId: u.targetId,
      fuel: u.type === UNIT_TYPE.DRONE ? round2(u.fuel) : null,
    };
  }

  function buildFilmFrame() {
    const living = [];
    for (let i = 0; i < units.length; i += 1) {
      if (units[i].alive) living.push(serializeUnit(units[i]));
    }
    return {
      tick,
      clicksLeft: round3(clicksLeft),
      scores: [scores[0], scores[1]],
      units: living,
    };
  }

  function recordFilmFrame(forceFinal = false) {
    if (!simOptions.recordFilm) return;
    if (filmFrames.length > 0 && filmFrames[filmFrames.length - 1].tick === tick) {
      filmFrames[filmFrames.length - 1] = buildFilmFrame();
      return;
    }
    if (filmFrames.length >= LIMITS.MAX_FILM_FRAMES) {
      if (forceFinal) {
        filmFrames[LIMITS.MAX_FILM_FRAMES - 1] = buildFilmFrame();
      }
      return;
    }
    filmFrames.push(buildFilmFrame());
  }

  function endMatch(winTeam, reason) {
    if (phase === PHASES.ENDED) return;
    phase = PHASES.ENDED;
    winner = winTeam;
    endReason = reason;
    if (reason === END_REASONS.COMCEN_DESTROYED) {
      scores[winTeam] = Math.max(scores[winTeam], SCORING.COMCEN_KNOCKOUT_FLOOR);
    } else if (reason === END_REASONS.COMCEN_TOUCHDOWN) {
      pushNotice(`${simOptions.names[winTeam]} COMCEN TOUCHDOWN!`, null);
    } else if (reason === END_REASONS.TIME_EXPIRED) {
      pushNotice(`TIME EXPIRED - ${simOptions.names[winTeam]} WINS`, null);
    } else if (reason === END_REASONS.FORFEIT) {
      pushNotice(`${simOptions.names[1 - winTeam]} FORFEITED`, null);
    }
    recordFilmFrame(true);
  }

  function findComCen(team) {
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.alive && u.team === team && u.type === UNIT_TYPE.COMCEN) return u;
    }
    return null;
  }

  function findActiveDrone(team) {
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.alive && u.team === team && u.type === UNIT_TYPE.DRONE) return u;
    }
    return null;
  }

  function getGroupAliveUnits(team, group) {
    const out = [];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.alive && u.team === team && u.group === group && u.type !== UNIT_TYPE.DRONE) {
        out.push(u);
      }
    }
    return out;
  }

  function recenterFormationMap(formMap) {
    if (!formMap || formMap.size === 0) return;
    let sx = 0;
    let sy = 0;
    for (const off of formMap.values()) {
      sx += off.dx;
      sy += off.dy;
    }
    const mx = sx / formMap.size;
    const my = sy / formMap.size;
    for (const [id, off] of formMap.entries()) {
      formMap.set(id, { dx: round3(off.dx - mx), dy: round3(off.dy - my) });
    }
  }

  function rebuildGroupFormation(team, group) {
    const members = getGroupAliveUnits(team, group);
    if (members.length === 0) {
      groupFormations[team].delete(group);
      return null;
    }
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < members.length; i += 1) {
      cx += members[i].x;
      cy += members[i].y;
    }
    cx /= members.length;
    cy /= members.length;
    const formMap = new Map();
    for (let i = 0; i < members.length; i += 1) {
      const u = members[i];
      formMap.set(u.id, { dx: round3(u.x - cx), dy: round3(u.y - cy) });
    }
    groupFormations[team].set(group, formMap);
    return formMap;
  }

  function removeUnitFromFormation(u) {
    if (!u.group) return;
    const formMap = groupFormations[u.team].get(u.group);
    if (!formMap) return;
    formMap.delete(u.id);
    if (formMap.size === 0) {
      groupFormations[u.team].delete(u.group);
    } else {
      recenterFormationMap(formMap);
    }
  }

  function pickNonOverlappingSlot(formMap) {
    const existing = Array.from(formMap.values());
    const minDistSq = 1.15 * 1.15;
    for (let i = 0; i < SLOT_CANDIDATES.length; i += 1) {
      const cand = SLOT_CANDIDATES[i];
      let clear = true;
      for (let j = 0; j < existing.length; j += 1) {
        const dx = cand.dx - existing[j].dx;
        const dy = cand.dy - existing[j].dy;
        if (dx * dx + dy * dy < minDistSq) {
          clear = false;
          break;
        }
      }
      if (clear) return { dx: round3(cand.dx), dy: round3(cand.dy) };
    }
    return { dx: round3(existing.length * 0.4), dy: 0 };
  }

  function getOrderOffsets(team, owned, group, directUnit, fallbackSpacing) {
    if (group && !directUnit) {
      const formMap = groupFormations[team].get(group);
      if (formMap && formMap.size > 0) {
        const raw = [];
        let sx = 0;
        let sy = 0;
        for (let i = 0; i < owned.length; i += 1) {
          const off = formMap.get(owned[i].id) || { dx: 0, dy: 0 };
          raw.push(off);
          sx += off.dx;
          sy += off.dy;
        }
        const mx = sx / raw.length;
        const my = sy / raw.length;
        return raw.map((o) => ({ ox: o.dx - mx, oy: o.dy - my }));
      }
    }
    return computeFormationOffsets(owned.length, fallbackSpacing);
  }

  function updateFog() {
    const prevVisible = [new Set(visibleEnemies[0]), new Set(visibleEnemies[1])];
    const prevSpottedSpy = new Set(spottedSpyBySpy);

    fog[0].fill(0);
    fog[1].fill(0);
    visibleEnemies[0].clear();
    visibleEnemies[1].clear();
    spottedSpyBySpy.clear();

    const tiles = map.tiles;
    const isSetup = phase === PHASES.SETUP;

    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;
      if (u.cloaked || u.uncloakDelay > EPS) continue;
      if (isUnitStunned(u)) continue;

      const spec = UNIT_SPECS[u.type];
      const vision = u.type === UNIT_TYPE.DRONE ? DRONE_FOG_RADIUS : spec.vision;
      const visionSq = vision * vision;
      const vx = clamp(Math.floor(u.x), 0, GRID_W - 1);
      const vy = clamp(Math.floor(u.y), 0, GRID_H - 1);
      const teamFog = fog[u.team];
      const viewerIsHill2 = u.flying || tiles[vy * GRID_W + vx] === TERRAIN.HILL2;
      const r = Math.ceil(vision);
      const x0 = Math.max(0, vx - r);
      const x1 = Math.min(GRID_W - 1, vx + r);
      let y0 = Math.max(0, vy - r);
      let y1 = Math.min(GRID_H - 1, vy + r);
      if (isSetup) {
        if (u.team === 0) y0 = Math.max(y0, LINES.MIDLINE);
        else y1 = Math.min(y1, LINES.MIDLINE - 1);
      }

      if (!isSetup || (u.team === 0 ? vy >= LINES.MIDLINE : vy < LINES.MIDLINE)) {
        teamFog[vy * GRID_W + vx] = 1;
      }

      for (let ty = y0; ty <= y1; ty += 1) {
        const dy = ty + 0.5 - u.y;
        const dy2 = dy * dy;
        const row = ty * GRID_W;
        for (let tx = x0; tx <= x1; tx += 1) {
          const idx = row + tx;
          if (teamFog[idx] === 1) continue;
          const dx = tx + 0.5 - u.x;
          const d2 = dx * dx + dy2;
          if (d2 > visionSq) continue;
          if (u.flying) {
            teamFog[idx] = 1;
            continue;
          }
          const drag = traceLosRay(tiles, vx, vy, tx, ty, viewerIsHill2);
          if (drag < 0) continue;
          if (drag === 0) {
            teamFog[idx] = 1;
          } else {
            const eff = Math.max(CLOSE_DETECT_DIST, vision - drag);
            if (d2 <= eff * eff) {
              teamFog[idx] = 1;
            }
          }
        }
      }
    }

    // During SETUP keep each team's visibility strictly within its own half.
    if (isSetup) {
      fogDirty = false;
      return;
    }

    const spyAdjSq = STANCE_RULES.SPY_ADJACENT_SPOT_RADIUS * STANCE_RULES.SPY_ADJACENT_SPOT_RADIUS;
    const cloakSpotSq = STANCE_RULES.CLOAK_SPOT_RADIUS * STANCE_RULES.CLOAK_SPOT_RADIUS;

    // Determine exact spotted enemy units.
    for (let i = 0; i < units.length; i += 1) {
      const target = units[i];
      if (!target.alive) continue;
      const viewerTeam = 1 - target.team;
      const etx = clamp(Math.floor(target.x), 0, GRID_W - 1);
      const ety = clamp(Math.floor(target.y), 0, GRID_H - 1);
      const targetSpec = UNIT_SPECS[target.type];
      const inWoods = !target.flying && tiles[ety * GRID_W + etx] === TERRAIN.WOODS;
      const isCloaked = target.cloaked || target.uncloakDelay > EPS;
      const isSpy = target.type === UNIT_TYPE.SPY;

      let spotted = false;
      let spySpottedByEnemySpy = false;

      // ComCen launch reveal unconditionally exposes ComCen to the opponent.
      if (target.type === UNIT_TYPE.COMCEN && comcenState[target.team].revealTimer > EPS) {
        spotted = true;
        fog[viewerTeam][ety * GRID_W + etx] = 1;
      }

      if (!spotted || isSpy) {
        for (let j = 0; j < units.length; j += 1) {
          const viewer = units[j];
          if (!viewer.alive || viewer.team !== viewerTeam) continue;
          if (viewer.cloaked || viewer.uncloakDelay > EPS) continue;
          if (isUnitStunned(viewer)) continue;

          const dx = target.x - viewer.x;
          const dy = target.y - viewer.y;
          const d2 = dx * dx + dy * dy;

          // Overhead Drone thermal camera sees across fog, woods, and cloaking.
          if (viewer.type === UNIT_TYPE.DRONE) {
            if (d2 <= DRONE_THERMAL_RADIUS_SQ) {
              spotted = true;
              if (!isSpy) break;
            }
            continue;
          }

          const vSpec = UNIT_SPECS[viewer.type];
          const maxV = vSpec.vision;
          if (d2 > maxV * maxV) continue;

          if (target.flying) {
            spotted = true;
            break;
          }

          // Cloaked units are only spotted inside CLOAK_SPOT_RADIUS.
          if (isCloaked) {
            if (d2 <= cloakSpotSq) {
              spotted = true;
              break;
            }
            continue;
          }

          // Enemy SPY: spotted only by non-cloaked, non-stunned SPY (normal LOS)
          // or by any non-cloaked, non-stunned unit within SPY_ADJACENT_SPOT_RADIUS.
          if (isSpy) {
            if (d2 <= spyAdjSq) {
              spotted = true;
            }
            if (viewer.type === UNIT_TYPE.SPY) {
              const vx = clamp(Math.floor(viewer.x), 0, GRID_W - 1);
              const vy = clamp(Math.floor(viewer.y), 0, GRID_H - 1);
              let effVision = maxV;
              let losOk = true;
              if (vx !== etx || vy !== ety) {
                const viewerIsHill2 = tiles[vy * GRID_W + vx] === TERRAIN.HILL2;
                const drag = traceLosRay(tiles, vx, vy, etx, ety, viewerIsHill2);
                if (drag < 0) losOk = false;
                else effVision = Math.max(0, maxV - drag);
              }
              if (losOk) {
                const detectRange = inWoods
                  ? Math.max(CLOSE_DETECT_DIST, effVision * targetSpec.stealthWoods)
                  : Math.max(CLOSE_DETECT_DIST, effVision);
                if (d2 <= detectRange * detectRange) {
                  spotted = true;
                  spySpottedByEnemySpy = true;
                  break;
                }
              }
            }
            continue;
          }

          if (d2 <= CLOSE_DETECT_DIST * CLOSE_DETECT_DIST) {
            spotted = true;
            break;
          }

          const vx = clamp(Math.floor(viewer.x), 0, GRID_W - 1);
          const vy = clamp(Math.floor(viewer.y), 0, GRID_H - 1);
          let effVision = maxV;
          if (vx !== etx || vy !== ety) {
            const viewerIsHill2 = tiles[vy * GRID_W + vx] === TERRAIN.HILL2;
            const drag = traceLosRay(tiles, vx, vy, etx, ety, viewerIsHill2);
            if (drag < 0) continue;
            effVision = Math.max(0, maxV - drag);
          }
          const detectRange = inWoods
            ? Math.max(CLOSE_DETECT_DIST, effVision * targetSpec.stealthWoods)
            : Math.max(CLOSE_DETECT_DIST, effVision);
          if (d2 <= detectRange * detectRange) {
            spotted = true;
            break;
          }
        }
      }

      if (spotted) {
        visibleEnemies[viewerTeam].add(target.id);
        if (target.type === UNIT_TYPE.COMCEN && !prevVisible[viewerTeam].has(target.id)) {
          pushNotice('SPOTTED ENEMY COMCEN!', viewerTeam, `spot_cc_${viewerTeam}`, 100);
          pushEffect('ping', target.x, target.y, 2.0, target.team, viewerTeam);
        }
      }
      if (spySpottedByEnemySpy) {
        spottedSpyBySpy.add(target.id);
        if (!prevSpottedSpy.has(target.id)) {
          pushNotice('SPY SPOTTED!', target.team, `spy_spot_${target.id}`, 60);
          pushEffect('ping', target.x, target.y, 1.5, target.team, target.team);
        }
      }
    }

    fogDirty = false;
  }

  function assignPath(u, gx, gy) {
    if (u.flying) {
      u.path = [{ x: gx, y: gy }];
      u.pathIdx = 0;
      return;
    }
    u.path = findPath(map, u.x, u.y, gx, gy, canFord);
    u.pathIdx = 0;
    u.replanTick = tick;
  }

  function triggerUndigForMove(u) {
    if (u.stance === STANCE.DIGGING) {
      u.stance = STANCE.NORMAL;
      u.digTimer = 0;
      u.digExitTimer = 0;
      u.digPct = 0;
    } else if (u.stance === STANCE.DUG_IN && u.digExitTimer <= EPS) {
      u.digExitTimer = STANCE_RULES.DIG_EXIT_SEC;
    }
  }

  function createUnit({ team, type, num, x, y, angle, group, fuel = null }) {
    const spec = UNIT_SPECS[type];
    const unit = {
      id: nextUnitId++,
      num,
      team,
      type,
      x,
      y,
      angle,
      desiredFacing: null,
      energy: spec.maxEnergy,
      maxEnergy: spec.maxEnergy,
      action: ACTIONS.HOLD,
      stance: STANCE.NORMAL,
      cloaked: false,
      uncloakDelay: 0,
      digTimer: 0,
      digExitTimer: 0,
      digPct: 0,
      stunTimer: 0,
      group,
      tx: null,
      ty: null,
      targetId: null,
      firing: false,
      healing: false,
      fuel: type === UNIT_TYPE.DRONE ? (fuel === null ? DRONE_SPEC.maxFuel : fuel) : null,
      alive: true,
      flying: spec.flying,
      radius: spec.radius,
      cooldown: 0,
      lastDamagedTick: -99999,
      movedThisTick: false,
      path: null,
      pathIdx: 0,
      replanTick: -99999,
      crossedMid: false,
      crossedDeep: false,
    };
    units.push(unit);
    unitsById.set(unit.id, unit);
    return unit;
  }

  function spawnTeams() {
    for (let team = 0; team <= 1; team += 1) {
      // Rosters can differ per side (QB SNEAK), so each team gets its own canonical layout.
      const layout = buildTeam0SpawnLayout(simConfig.scenario, map, team);
      const facing = team === 0 ? -Math.PI / 2 : Math.PI / 2;
      const minY = team === 0 ? LINES.MIDLINE + 1.5 : 1.5;
      const maxY = team === 0 ? GRID_H - 1.5 : LINES.MIDLINE - 1.5;
      for (let i = 0; i < layout.length; i += 1) {
        const entry = layout[i];
        const rawX = team === 0 ? entry.x : GRID_W - entry.x;
        const rawY = team === 0 ? entry.y : GRID_H - entry.y;
        // Never spawn on RIVER even when bridges are disabled.
        const pos = snapToPassable(map, rawX, rawY, minY, maxY, false);
        createUnit({
          team,
          type: entry.type,
          num: entry.num,
          x: pos.x,
          y: pos.y,
          angle: facing,
          group: entry.group,
        });
      }
      for (let g = 0; g < GROUPS.length; g += 1) {
        rebuildGroupFormation(team, GROUPS[g]);
      }
    }
  }

  function triggerComCenReveal(team, cc) {
    const cs = comcenState[team];
    const wasRevealed = cs.revealTimer > EPS;
    cs.revealTimer = COMCEN_RULES.launchRevealSec;
    fogDirty = true;
    if (!wasRevealed) {
      pushNotice('COMCEN LAUNCH DETECTED!', 1 - team, `rev_${team}`, 10);
      pushEffect('ping', cc.x, cc.y, 2.2, team, 1 - team);
    }
  }

  function elevationDamageMult(attackerElev, defenderElev) {
    const diff = clamp(attackerElev - defenderElev, -2, 2);
    return 1 + diff * 0.15;
  }

  function elevationRangeMult(attackerElev, defenderElev) {
    const diff = clamp(attackerElev - defenderElev, 0, 2);
    return 1 + diff * 0.15;
  }

  function damageUnit(target, rawDmg, attackerTeam, opts = {}) {
    if (!target.alive || phase === PHASES.ENDED) return;
    let scaled = rawDmg;
    if (target.type === UNIT_TYPE.COMCEN && !opts.ignoreComcenArmor) {
      scaled *= COMCEN_RULES.comcenArmorMult;
    }
    if (!opts.ignoreStance && target.stance === STANCE.DUG_IN) {
      scaled *= STANCE_RULES.DIG_DMG_MULT;
    }
    const dmg = Math.max(0.5, scaled);
    target.energy = Math.max(0, target.energy - dmg);
    target.lastDamagedTick = tick;
    if (target.type === UNIT_TYPE.COMCEN && target.energy > 0) {
      pushNotice('COMCEN UNDER FIRE!', target.team, `cc_fire_${target.team}`, 100);
    }
    if (target.energy <= 0) {
      target.alive = false;
      fogDirty = true;
      removeUnitFromFormation(target);
      const spec = UNIT_SPECS[target.type];
      if ((attackerTeam === 0 || attackerTeam === 1) && attackerTeam !== target.team) {
        scores[attackerTeam] += spec.scoreKill;
        if (target.type !== UNIT_TYPE.DRONE) {
          kills[attackerTeam] += 1;
        }
      }
      if (!target.flying && target.type !== UNIT_TYPE.COMCEN) {
        if (Object.hasOwn(deathsByType[target.team], target.type)) {
          deathsByType[target.team][target.type] += 1;
        }
        if (teamHasRecycler(target.team)) {
          deadQueue[target.team].push({ type: target.type, num: target.num });
        }
      }
      pushEffect(
        'kill',
        target.x,
        target.y,
        target.type === UNIT_TYPE.COMCEN ? 2.8 : 1.15,
        target.team,
        attackerTeam,
      );
      if (target.type === UNIT_TYPE.COMCEN) {
        pushNotice(`${simOptions.names[target.team]} COMCEN DESTROYED!`, null);
        endMatch(attackerTeam, END_REASONS.COMCEN_DESTROYED);
      }
    }
  }

  function applySplashDamage({ x, y, damage, splashRadius, team, attackerType, attackerElev, useElev }) {
    const r2 = splashRadius * splashRadius;
    for (let i = 0; i < units.length; i += 1) {
      const e = units[i];
      if (!e.alive || e.team === team || e.flying) continue;
      const d2 = (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y);
      if (d2 > r2) continue;
      const d = Math.sqrt(d2);
      const falloff = 1 - 0.55 * (d / splashRadius);
      let dmg = damage * falloff;
      if (useElev) {
        const defElev = getElevation(e.x, e.y);
        dmg *= elevationDamageMult(attackerElev, defElev);
      }
      if (attackerType === UNIT_TYPE.BOOMER && e.type === UNIT_TYPE.BOOMER) {
        dmg *= UNIT_SPECS[UNIT_TYPE.BOOMER].vsBoomerMult;
      }
      dmg *= terrainDmgMult(tileAt(map, e.x, e.y));
      damageUnit(e, dmg, team);
    }
  }

  function destroyDroneByIntercept(drone, interceptorTeam) {
    drone.alive = false;
    drone.energy = 0;
    fogDirty = true;
    pushEffect('blast', drone.x, drone.y, 1.6, interceptorTeam, 'both');
    pushNotice('DRONE SHOT DOWN!', null, `dsd_${drone.id}`, 20);
  }

  function detonateDrone(drone) {
    if (!drone || !drone.alive || drone.type !== UNIT_TYPE.DRONE) return;
    drone.alive = false;
    drone.energy = 0;
    fogDirty = true;

    const r = DRONE_SPEC.strikeRadius;
    const r2 = r * r;
    pushEffect('stun', drone.x, drone.y, r, drone.team, 'both');
    pushEffect('blast', drone.x, drone.y, r, drone.team, 'both');

    // Strike up to strikeMaxUnits nearest alive enemy non-ComCen ground units.
    const candidates = [];
    let enemyComCen = null;
    for (let i = 0; i < units.length; i += 1) {
      const e = units[i];
      if (!e.alive || e.team === drone.team || e.flying) continue;
      const d2 = (e.x - drone.x) * (e.x - drone.x) + (e.y - drone.y) * (e.y - drone.y);
      if (d2 > r2) continue;
      if (e.type === UNIT_TYPE.COMCEN) {
        enemyComCen = e;
      } else {
        candidates.push({ unit: e, d2 });
      }
    }
    candidates.sort((a, b) => a.d2 - b.d2 || a.unit.id - b.unit.id);
    const hitCount = Math.min(DRONE_SPEC.strikeMaxUnits, candidates.length);
    for (let i = 0; i < hitCount; i += 1) {
      const victim = candidates[i].unit;
      victim.stunTimer = DRONE_SPEC.unitStunSec;
      damageUnit(victim, DRONE_SPEC.unitDamage, drone.team, { ignoreStance: true });
    }

    // Strike enemy ComCen: unreduced damage + stun + damage 1-2 ok subsystems deterministically.
    if (enemyComCen && enemyComCen.alive) {
      damageUnit(enemyComCen, DRONE_SPEC.comcenDamage, drone.team, {
        ignoreComcenArmor: true,
        ignoreStance: true,
      });
      if (enemyComCen.alive) {
        const ecs = comcenState[enemyComCen.team];
        ecs.stunned = true;
        ecs.stunProgress = 0;
        const okSubs = COMCEN_RULES.subsystems.filter((k) => ecs.subsystems[k] === 'ok');
        const toDamage = Math.min(okSubs.length, enemyComCen.energy < enemyComCen.maxEnergy * 0.5 ? 2 : 1);
        for (let k = okSubs.length - 1; k > 0; k -= 1) {
          const j = Math.floor(rng() * (k + 1));
          const tmp = okSubs[k];
          okSubs[k] = okSubs[j];
          okSubs[j] = tmp;
        }
        for (let k = 0; k < toDamage; k += 1) {
          const sub = okSubs[k];
          ecs.subsystems[sub] = 'damaged';
          ecs.repairProgress[sub] = 0;
        }
        pushNotice('COMCEN STUNNED!', enemyComCen.team, `cc_st_${enemyComCen.team}`, 10);
        pushNotice('ENEMY COMCEN STUNNED!', drone.team, `ecc_st_${drone.team}`, 10);
      }
    }
  }

  function findFreeSpawnNear(rx, ry) {
    const base = { x: rx + 0.5, y: ry + 0.5 };
    const isFree = (px, py) => {
      if (px < 0.8 || px > GRID_W - 0.8 || py < 0.8 || py > GRID_H - 0.8) return false;
      if (tileAt(map, px, py) === TERRAIN.RIVER) return false;
      for (let i = 0; i < units.length; i += 1) {
        const u = units[i];
        if (!u.alive || u.flying) continue;
        const dx = u.x - px;
        const dy = u.y - py;
        if (dx * dx + dy * dy < 0.85 * 0.85) return false;
      }
      return true;
    };
    if (isFree(base.x, base.y)) return base;
    for (let i = 0; i < SLOT_CANDIDATES.length; i += 1) {
      const px = base.x + SLOT_CANDIDATES[i].dx;
      const py = base.y + SLOT_CANDIDATES[i].dy;
      if (isFree(px, py)) return { x: px, y: py };
    }
    return snapToPassable(map, base.x, base.y, 1.0, GRID_H - 1.0, false);
  }

  function teamHasRecycler(team) {
    return Boolean(simConfig.recyclers && map && map.recyclers.some((r) => r.team === team));
  }

  function getNearestRecycler(team, x, y) {
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < map.recyclers.length; i += 1) {
      const r = map.recyclers[i];
      if (r.team !== team) continue;
      const rx = r.x + 0.5;
      const ry = r.y + 0.5;
      const d2 = (rx - x) * (rx - x) + (ry - y) * (ry - y);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { x: rx, y: ry };
      }
    }
    if (best) return best;
    const cc = findComCen(team);
    if (cc) return { x: cc.x, y: cc.y };
    return { x: 24, y: team === 0 ? 41 : 7 };
  }

  function collectOwnedLiving(team, unitIds, includeDrone = false) {
    const out = [];
    for (let i = 0; i < unitIds.length; i += 1) {
      const u = unitsById.get(unitIds[i]);
      if (u && u.alive && u.team === team && (includeDrone || u.type !== UNIT_TYPE.DRONE)) {
        out.push(u);
      }
    }
    return out;
  }

  function applyCommand(team, rawCmd, opts = {}) {
    if (team !== 0 && team !== 1) return false;
    const cmd = validateCommand(rawCmd);
    if (!cmd) return false;
    const bypass = Boolean(opts && opts.bypassRateLimit);
    if (!bypass && !rateLimiters[team].allow()) return false;
    if (phase === PHASES.ENDED) return false;

    switch (cmd.type) {
      case CMD.SETUP_MOVE: {
        if (phase !== PHASES.SETUP) return false;
        const owned = collectOwnedLiving(team, cmd.unitIds);
        if (owned.length === 0) return false;
        const minY = team === 0 ? LINES.MIDLINE + 1.5 : 1.5;
        const maxY = team === 0 ? GRID_H - 1.5 : LINES.MIDLINE - 1.5;
        const cx = clamp(cmd.x, 1.0, GRID_W - 1.0);
        const cy = clamp(cmd.y, minY, maxY);
        const spacing = owned.some((u) => u.type === UNIT_TYPE.COMCEN) ? 1.55 : 1.3;
        const offsets = getOrderOffsets(team, owned, cmd.group || null, false, spacing);
        for (let i = 0; i < owned.length; i += 1) {
          const u = owned[i];
          const pos = snapToPassable(map, cx + offsets[i].ox, cy + offsets[i].oy, minY, maxY, false);
          u.x = pos.x;
          u.y = pos.y;
          u.tx = null;
          u.ty = null;
          u.targetId = null;
          u.path = null;
          u.action = ACTIONS.HOLD;
        }
        ready[team] = false;
        updateFog();
        pushNotice('RE-POSITIONED', team, `repos_${team}`, 0);
        return true;
      }

      case CMD.SETUP_READY: {
        if (phase !== PHASES.SETUP) return false;
        ready[team] = cmd.ready;
        if (ready[0] && ready[1]) {
          phase = PHASES.PLAYING;
          updateFog();
          pushNotice('BATTLE COMMENCED', null);
          recordFilmFrame();
        }
        return true;
      }

      case CMD.ASSIGN_GROUP: {
        if (phase !== PHASES.SETUP && phase !== PHASES.PLAYING) return false;
        const owned = collectOwnedLiving(team, cmd.unitIds);
        if (owned.length === 0) return false;
        for (let i = 0; i < owned.length; i += 1) {
          const u = owned[i];
          if (u.group === cmd.group) continue;
          removeUnitFromFormation(u);
          u.group = cmd.group;
          if (cmd.group !== null) {
            let formMap = groupFormations[team].get(cmd.group);
            if (!formMap) {
              formMap = new Map();
              groupFormations[team].set(cmd.group, formMap);
            }
            const slot = pickNonOverlappingSlot(formMap);
            formMap.set(u.id, slot);
          }
        }
        if (cmd.group !== null) {
          recenterFormationMap(groupFormations[team].get(cmd.group));
        }
        return true;
      }

      case CMD.GROUP_OPTION: {
        if (phase === PHASES.PLAYING && isBattleConsoleOffline(team)) {
          pushNotice('BATTLE CONSOLE OFFLINE', team, `boff_${team}`, 20);
          return false;
        }
        const members = getGroupAliveUnits(team, cmd.group);
        if (members.length === 0) return false;

        if (cmd.option === 'dig_in') {
          if (phase !== PHASES.SETUP && phase !== PHASES.PLAYING) return false;
          const eligible = members.filter((u) => UNIT_SPECS[u.type].canDigIn);
          if (eligible.length === 0) return false;
          for (let i = 0; i < eligible.length; i += 1) {
            const u = eligible[i];
            if (phase === PHASES.SETUP) {
              u.stance = cmd.enabled ? STANCE.DUG_IN : STANCE.NORMAL;
              u.digTimer = 0;
              u.digExitTimer = 0;
              u.digPct = cmd.enabled ? 1 : 0;
            } else if (cmd.enabled) {
              if (u.stance === STANCE.DUG_IN) {
                u.digExitTimer = 0;
                u.digPct = 1;
              } else if (u.stance !== STANCE.DIGGING) {
                u.stance = STANCE.DIGGING;
                u.digTimer = STANCE_RULES.DIG_ENTER_SEC;
                u.digExitTimer = 0;
                u.digPct = 0;
              }
              u.action = ACTIONS.HOLD;
              u.tx = null;
              u.ty = null;
              u.targetId = null;
              u.path = null;
            } else if (u.stance === STANCE.DIGGING) {
              u.stance = STANCE.NORMAL;
              u.digTimer = 0;
              u.digExitTimer = 0;
              u.digPct = 0;
            } else if (u.stance === STANCE.DUG_IN) {
              u.digExitTimer = STANCE_RULES.DIG_EXIT_SEC;
            }
          }
          return true;
        }

        if (cmd.option === 'blitz') {
          if (phase !== PHASES.PLAYING) return false;
          const eligible = members.filter((u) => UNIT_SPECS[u.type].canBlitz);
          if (eligible.length === 0) return false;
          for (let i = 0; i < eligible.length; i += 1) {
            const u = eligible[i];
            if (cmd.enabled) {
              u.digTimer = 0;
              u.digExitTimer = 0;
              u.digPct = 0;
              u.stance = u.energy > STANCE_RULES.BLITZ_MIN_ENERGY + EPS
                ? STANCE.BLITZ
                : STANCE.NORMAL;
            } else if (u.stance === STANCE.BLITZ) {
              u.stance = STANCE.NORMAL;
            }
          }
          return true;
        }

        if (cmd.option === 'cloak') {
          if (phase !== PHASES.SETUP && phase !== PHASES.PLAYING) return false;
          const eligible = members.filter((u) => UNIT_SPECS[u.type].canCloak);
          if (eligible.length === 0) return false;
          for (let i = 0; i < eligible.length; i += 1) {
            const u = eligible[i];
            if (cmd.enabled) {
              u.cloaked = true;
              u.uncloakDelay = 0;
            } else {
              if (u.cloaked && phase === PHASES.PLAYING) {
                u.uncloakDelay = STANCE_RULES.CLOAK_UNCLOAK_SEC;
              }
              u.cloaked = false;
            }
          }
          fogDirty = true;
          if (phase === PHASES.SETUP) updateFog();
          return true;
        }
        return false;
      }

      case CMD.FORMATION: {
        if (phase === PHASES.PLAYING && isBattleConsoleOffline(team)) {
          pushNotice('BATTLE CONSOLE OFFLINE', team, `boff_${team}`, 20);
          return false;
        }
        if (phase !== PHASES.SETUP && phase !== PHASES.PLAYING) return false;
        const members = getGroupAliveUnits(team, cmd.group);
        if (members.length === 0) return false;

        let formMap = groupFormations[team].get(cmd.group);
        if (!formMap || formMap.size === 0) {
          formMap = rebuildGroupFormation(team, cmd.group);
        }

        // Compute current centroid of alive members.
        let cx = 0;
        let cy = 0;
        for (let i = 0; i < members.length; i += 1) {
          cx += members[i].x;
          cy += members[i].y;
        }
        cx /= members.length;
        cy /= members.length;

        let angleDelta = 0;
        if (cmd.op === 'sweep_left') {
          angleDelta = -Math.PI / 2;
          for (let i = 0; i < members.length; i += 1) {
            const u = members[i];
            const prev = formMap.get(u.id) || { dx: u.x - cx, dy: u.y - cy };
            formMap.set(u.id, { dx: round3(prev.dy), dy: round3(-prev.dx) });
          }
        } else if (cmd.op === 'sweep_right') {
          angleDelta = Math.PI / 2;
          for (let i = 0; i < members.length; i += 1) {
            const u = members[i];
            const prev = formMap.get(u.id) || { dx: u.x - cx, dy: u.y - cy };
            formMap.set(u.id, { dx: round3(-prev.dy), dy: round3(prev.dx) });
          }
        } else if (cmd.op === 'reverse') {
          angleDelta = Math.PI;
          for (let i = 0; i < members.length; i += 1) {
            const u = members[i];
            const prev = formMap.get(u.id) || { dx: u.x - cx, dy: u.y - cy };
            formMap.set(u.id, { dx: round3(-prev.dx), dy: round3(-prev.dy) });
          }
        } else if (cmd.op === 'custom') {
          let applied = 0;
          for (let i = 0; i < cmd.slots.length; i += 1) {
            const s = cmd.slots[i];
            const u = unitsById.get(s.id);
            if (!u || !u.alive || u.team !== team || u.group !== cmd.group) continue;
            formMap.set(u.id, { dx: round3(s.dx), dy: round3(s.dy) });
            applied += 1;
          }
          if (applied === 0) return false;
        }
        recenterFormationMap(formMap);

        const isSetup = phase === PHASES.SETUP;
        const minY = isSetup ? (team === 0 ? LINES.MIDLINE + 1.5 : 1.5) : 0.5;
        const maxY = isSetup ? (team === 0 ? GRID_H - 1.5 : LINES.MIDLINE - 1.5) : GRID_H - 0.5;

        for (let i = 0; i < members.length; i += 1) {
          const u = members[i];
          const off = formMap.get(u.id) || { dx: 0, dy: 0 };
          const targetAngle = angleDelta !== 0 ? normAngle(u.angle + angleDelta) : u.angle;
          const dest = snapToPassable(map, cx + off.dx, cy + off.dy, minY, maxY, !isSetup && canFord);
          if (isSetup) {
            u.x = dest.x;
            u.y = dest.y;
            u.angle = targetAngle;
            u.tx = null;
            u.ty = null;
            u.targetId = null;
            u.path = null;
            u.action = ACTIONS.HOLD;
          } else {
            triggerUndigForMove(u);
            u.action = ACTIONS.MOVE;
            u.targetId = null;
            u.tx = dest.x;
            u.ty = dest.y;
            u.desiredFacing = angleDelta !== 0 ? targetAngle : null;
            if (Math.hypot(dest.x - u.x, dest.y - u.y) <= 0.14) {
              u.angle = targetAngle;
            }
            assignPath(u, dest.x, dest.y);
          }
        }

        if (isSetup) {
          ready[team] = false;
          updateFog();
          pushNotice('RE-POSITIONED', team, `repos_${team}`, 0);
        }
        return true;
      }

      case CMD.ORDER: {
        if (phase !== PHASES.PLAYING) return false;
        if (isBattleConsoleOffline(team)) {
          pushNotice('BATTLE CONSOLE OFFLINE', team, `boff_${team}`, 20);
          return false;
        }
        const owned = collectOwnedLiving(team, cmd.unitIds);
        if (owned.length === 0) return false;

        if (cmd.action === ACTIONS.HOLD) {
          for (let i = 0; i < owned.length; i += 1) {
            const u = owned[i];
            u.action = ACTIONS.HOLD;
            u.tx = null;
            u.ty = null;
            u.targetId = null;
            u.path = null;
            u.desiredFacing = null;
          }
          return true;
        }

        const directUnit = Boolean(cmd.directUnit);
        const orderGroup = cmd.group || null;

        if (cmd.action === ACTIONS.ATTACK) {
          if (cmd.targetId !== undefined) {
            const target = unitsById.get(cmd.targetId);
            if (
              target &&
              target.alive &&
              target.team !== team &&
              !target.flying &&
              visibleEnemies[team].has(target.id)
            ) {
              for (let i = 0; i < owned.length; i += 1) {
                const u = owned[i];
                u.action = ACTIONS.ATTACK;
                u.targetId = target.id;
                u.tx = target.x;
                u.ty = target.y;
                u.desiredFacing = null;
                if (!isInWeaponRange(u, target)) {
                  triggerUndigForMove(u);
                }
                assignPath(u, target.x, target.y);
              }
              return true;
            }
            if (cmd.x === undefined || cmd.y === undefined) return false;
          } else if (cmd.x === undefined || cmd.y === undefined) {
            return false;
          }
          const offsets = getOrderOffsets(team, owned, orderGroup, directUnit, 1.25);
          for (let i = 0; i < owned.length; i += 1) {
            const u = owned[i];
            const dest = snapToPassable(map, cmd.x + offsets[i].ox, cmd.y + offsets[i].oy, 0.5, GRID_H - 0.5, canFord);
            triggerUndigForMove(u);
            u.action = ACTIONS.ATTACK;
            u.targetId = null;
            u.tx = dest.x;
            u.ty = dest.y;
            u.desiredFacing = null;
            assignPath(u, dest.x, dest.y);
          }
          return true;
        }

        if (cmd.action === ACTIONS.RETREAT) {
          const hasCoords = cmd.x !== undefined && cmd.y !== undefined;
          const offsets = hasCoords
            ? getOrderOffsets(team, owned, orderGroup, directUnit, 1.25)
            : computeFormationOffsets(owned.length, 0.9);
          for (let i = 0; i < owned.length; i += 1) {
            const u = owned[i];
            const base = hasCoords ? { x: cmd.x, y: cmd.y } : getNearestRecycler(team, u.x, u.y);
            const dest = snapToPassable(map, base.x + offsets[i].ox, base.y + offsets[i].oy, 0.5, GRID_H - 0.5, canFord);
            triggerUndigForMove(u);
            u.action = ACTIONS.RETREAT;
            u.targetId = null;
            u.tx = dest.x;
            u.ty = dest.y;
            u.desiredFacing = null;
            assignPath(u, dest.x, dest.y);
          }
          return true;
        }

        // MOVE or ATTACK_MOVE.
        const offsets = getOrderOffsets(team, owned, orderGroup, directUnit, 1.25);
        for (let i = 0; i < owned.length; i += 1) {
          const u = owned[i];
          const dest = snapToPassable(map, cmd.x + offsets[i].ox, cmd.y + offsets[i].oy, 0.5, GRID_H - 0.5, canFord);
          triggerUndigForMove(u);
          u.action = cmd.action;
          u.targetId = null;
          u.tx = dest.x;
          u.ty = dest.y;
          u.desiredFacing = null;
          assignPath(u, dest.x, dest.y);
        }
        return true;
      }

      case CMD.LAUNCH_MISSILE: {
        if (phase !== PHASES.PLAYING) return false;
        const cc = findComCen(team);
        if (!cc) return false;
        const cs = comcenState[team];
        if (cs.stunned || cs.subsystems.radar !== 'ok') return false;
        if (cs.missiles <= 0 || cs.missileCd > EPS) return false;
        const dist = Math.hypot(cmd.x - cc.x, cmd.y - cc.y);
        if (dist > MISSILE_SPEC.range + 1e-6) return false;
        cs.missiles -= 1;
        cs.missileCd = MISSILE_SPEC.cooldownSec;
        triggerComCenReveal(team, cc);
        projectiles.push({
          id: nextProjectileId++,
          team,
          kind: 'missile',
          x: cc.x,
          y: cc.y,
          sx: cc.x,
          sy: cc.y,
          tx: cmd.x,
          ty: cmd.y,
          speed: MISSILE_SPEC.speed,
          damage: MISSILE_SPEC.damage,
          splashRadius: MISSILE_SPEC.splashRadius,
          attackerType: UNIT_TYPE.COMCEN,
          attackerElev: getElevation(cc.x, cc.y),
          targetId: null,
        });
        pushEffect('ping', cmd.x, cmd.y, 1.4, team, team);
        pushNotice('MISSILE LAUNCHED', team, `msl_${team}`, 40);
        return true;
      }

      case CMD.LAUNCH_DRONE: {
        if (phase !== PHASES.PLAYING) return false;
        const cc = findComCen(team);
        if (!cc) return false;
        const cs = comcenState[team];
        if (cs.stunned || cs.subsystems.drone !== 'ok') return false;
        if (findActiveDrone(team)) return false;
        if (cs.drones <= 0 || cs.droneCd > EPS) return false;
        cs.drones -= 1;
        cs.droneCd = DRONE_SPEC.cooldownSec;
        const angle = cmd.angle !== undefined ? normAngle(cmd.angle) : (team === 0 ? -Math.PI / 2 : Math.PI / 2);
        const drone = createUnit({
          team,
          type: UNIT_TYPE.DRONE,
          num: nextDroneNum[team]++,
          x: clamp(cc.x, 0.5, GRID_W - 0.5),
          y: clamp(cc.y, 0.5, GRID_H - 0.5),
          angle,
          group: null,
          fuel: DRONE_SPEC.maxFuel,
        });
        drone.action = ACTIONS.MOVE;
        triggerComCenReveal(team, cc);
        pushNotice('DRONE DEPLOYED', team, `drn_${team}`, 20);
        pushNotice('DRONE ALERT!', 1 - team, `da_${1 - team}`, 20);
        return true;
      }

      case CMD.STEER_DRONE: {
        if (phase !== PHASES.PLAYING) return false;
        const drone = findActiveDrone(team);
        if (!drone) return false;
        drone.angle = normAngle(cmd.angle);
        return true;
      }

      case CMD.DETONATE_DRONE: {
        if (phase !== PHASES.PLAYING) return false;
        let drone = null;
        if (cmd.droneId !== undefined) {
          const candidate = unitsById.get(cmd.droneId);
          if (candidate && candidate.alive && candidate.team === team && candidate.type === UNIT_TYPE.DRONE) {
            drone = candidate;
          }
        } else {
          drone = findActiveDrone(team);
        }
        if (!drone) return false;
        detonateDrone(drone);
        return true;
      }

      case CMD.REPAIR_PULSE: {
        if (phase !== PHASES.PLAYING) return false;
        const cc = findComCen(team);
        if (!cc) return false;
        const cs = comcenState[team];
        if (cs.stunned) {
          cs.stunProgress = Math.min(100, cs.stunProgress + COMCEN_RULES.unstunPerPulse);
          if (cs.stunProgress >= 100) {
            cs.stunned = false;
            cs.stunProgress = 0;
            fogDirty = true;
            pushNotice('COMCEN ONLINE!', team, `cc_on_${team}`, 10);
          }
          return true;
        }
        if (
          (cmd.target === 'battle' || cmd.target === 'radar' || cmd.target === 'drone') &&
          cs.subsystems[cmd.target] === 'damaged'
        ) {
          cs.repairProgress[cmd.target] = Math.min(
            100,
            cs.repairProgress[cmd.target] + COMCEN_RULES.subsystemRepairPerPulse,
          );
          if (cs.repairProgress[cmd.target] >= 100) {
            cs.subsystems[cmd.target] = 'ok';
            cs.repairProgress[cmd.target] = 0;
            pushNotice(`${cmd.target.toUpperCase()} REPAIRED!`, team, `rep_${cmd.target}_${team}`, 5);
          }
          return true;
        }
        if (cmd.target === 'energy' && cc.energy < cc.maxEnergy) {
          cc.energy = Math.min(cc.maxEnergy, cc.energy + COMCEN_RULES.energyPerPulse);
          return true;
        }
        return false;
      }

      default:
        return false;
    }
  }

  function forfeit(team) {
    if (team !== 0 && team !== 1) return;
    endMatch(1 - team, END_REASONS.FORFEIT);
  }

  function isInWeaponRange(attacker, defender) {
    if (defender.flying) return false;
    const spec = UNIT_SPECS[attacker.type];
    if (spec.range <= 0) return false;
    const dist = Math.hypot(defender.x - attacker.x, defender.y - attacker.y);
    if (dist < spec.minRange) return false;
    const aElev = attacker.flying ? 0 : getElevation(attacker.x, attacker.y);
    const dElev = getElevation(defender.x, defender.y);
    const effRange = spec.range * elevationRangeMult(aElev, dElev);
    return dist <= effRange;
  }

  function pickTargetInRange(u) {
    const spec = UNIT_SPECS[u.type];
    if (spec.range <= 0) return null;
    const spotted = visibleEnemies[u.team];
    if (spotted.size === 0) return null;
    let best = null;
    let bestScore = Infinity;
    for (const eid of spotted) {
      const e = unitsById.get(eid);
      if (!e || !e.alive || e.flying) continue;
      if (!isInWeaponRange(u, e)) continue;
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      const priorityBias = e.type === UNIT_TYPE.COMCEN ? -2.5 : e.type === UNIT_TYPE.BOOMER ? -1.0 : 0;
      const score = d + priorityBias;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  function fireWeapon(attacker, target) {
    const spec = UNIT_SPECS[attacker.type];
    const blitzMult = attacker.stance === STANCE.BLITZ ? STANCE_RULES.BLITZ_DMG_MULT : 1.0;
    attacker.cooldown = spec.fireCooldown;
    attacker.firing = true;
    attacker.angle = Math.atan2(target.y - attacker.y, target.x - attacker.x);
    projectiles.push({
      id: nextProjectileId++,
      team: attacker.team,
      kind: spec.projectileKind,
      x: attacker.x,
      y: attacker.y,
      sx: attacker.x,
      sy: attacker.y,
      tx: target.x,
      ty: target.y,
      speed: spec.projectileSpeed,
      damage: spec.damage * blitzMult,
      splashRadius: spec.splashRadius,
      attackerType: attacker.type,
      attackerElev: attacker.flying ? 0 : getElevation(attacker.x, attacker.y),
      targetId: spec.splashRadius > 0 ? null : target.id,
    });
  }

  function moveUnitTowardGoal(u) {
    if (u.tx === null || u.ty === null) return false;
    if (u.stance === STANCE.DUG_IN || u.stance === STANCE.DIGGING || u.digExitTimer > EPS) {
      return false;
    }
    if (!u.path || u.path.length === 0 || u.pathIdx >= u.path.length) {
      assignPath(u, u.tx, u.ty);
    }
    const spec = UNIT_SPECS[u.type];
    const tSpeed = terrainSpeedMult(tileAt(map, u.x, u.y), canFord);
    const blitzMult = u.stance === STANCE.BLITZ ? STANCE_RULES.BLITZ_SPEED_MULT : 1.0;
    const comMult = COMSPEED_MULT[simConfig.comSpeed] || 1.0;
    let remaining = spec.speed * (tSpeed > 0 ? tSpeed : 1.0) * blitzMult * comMult * TICK_DT;
    let moved = false;

    while (remaining > 1e-4 && u.path && u.pathIdx < u.path.length) {
      const wp = u.path[u.pathIdx];
      const dx = wp.x - u.x;
      const dy = wp.y - u.y;
      const dist = Math.hypot(dx, dy);
      const isLast = u.pathIdx === u.path.length - 1;
      const arriveTol = isLast ? 0.14 : 0.24;
      if (dist <= arriveTol) {
        u.pathIdx += 1;
        if (u.pathIdx >= u.path.length) {
          if (u.desiredFacing !== null) {
            u.angle = u.desiredFacing;
            u.desiredFacing = null;
          }
          if (u.action !== ACTIONS.ATTACK || u.targetId === null) {
            u.tx = null;
            u.ty = null;
            u.path = null;
            u.action = ACTIONS.HOLD;
          }
        }
        continue;
      }

      const step = Math.min(remaining, dist);
      const nx = u.x + (dx / dist) * step;
      const ny = u.y + (dy / dist) * step;
      u.angle = Math.atan2(dy, dx);

      if (canStepCleanly(map, u.x, u.y, nx, ny, canFord)) {
        u.x = nx;
        u.y = ny;
        moved = true;
        remaining -= step;
      } else if (canStepCleanly(map, u.x, u.y, nx, u.y, canFord) && Math.abs(nx - u.x) > 1e-4) {
        u.x = nx;
        moved = true;
        remaining -= Math.abs(nx - u.x);
      } else if (canStepCleanly(map, u.x, u.y, u.x, ny, canFord) && Math.abs(ny - u.y) > 1e-4) {
        u.y = ny;
        moved = true;
        remaining -= Math.abs(ny - u.y);
      } else {
        if (tick - u.replanTick >= 10) {
          assignPath(u, u.tx, u.ty);
        } else {
          u.tx = null;
          u.ty = null;
          u.path = null;
          u.action = ACTIONS.HOLD;
        }
        break;
      }
    }
    return moved;
  }

  function applySeparation() {
    let anyMoved = false;
    const len = units.length;
    for (let i = 0; i < len; i += 1) {
      const a = units[i];
      if (!a.alive || a.flying) continue;
      for (let j = i + 1; j < len; j += 1) {
        const b = units[j];
        if (!b.alive || b.flying) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const minDist = a.radius + b.radius + 0.08;
        if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minDist * minDist) continue;
        let dist;
        if (d2 < 1e-8) {
          dx = a.id < b.id ? 0.01 : -0.01;
          dy = 0;
          dist = 0.01;
        } else {
          dist = Math.sqrt(d2);
        }
        const overlap = minDist - dist;
        if (overlap < 0.002) continue;
        const push = Math.min(0.1, overlap * 0.25);
        const px = (dx / dist) * push;
        const py = (dy / dist) * push;

        const aAnchored = a.stance === STANCE.DUG_IN || a.stance === STANCE.DIGGING || isUnitStunned(a);
        const bAnchored = b.stance === STANCE.DUG_IN || b.stance === STANCE.DIGGING || isUnitStunned(b);

        if (!aAnchored && canStepCleanly(map, a.x, a.y, a.x - px, a.y - py, canFord)) {
          const nax = clamp(a.x - px, 0.35, GRID_W - 0.35);
          const nay = clamp(a.y - py, 0.35, GRID_H - 0.35);
          if (Math.abs(nax - a.x) > 1e-4 || Math.abs(nay - a.y) > 1e-4) {
            a.x = nax;
            a.y = nay;
            anyMoved = true;
          }
        }
        if (!bAnchored && canStepCleanly(map, b.x, b.y, b.x + px, b.y + py, canFord)) {
          const nbx = clamp(b.x + px, 0.35, GRID_W - 0.35);
          const nby = clamp(b.y + py, 0.35, GRID_H - 0.35);
          if (Math.abs(nbx - b.x) > 1e-4 || Math.abs(nby - b.y) > 1e-4) {
            b.x = nbx;
            b.y = nby;
            anyMoved = true;
          }
        }
      }
    }
    return anyMoved;
  }

  function runAiSetup() {
    const team = simOptions.aiTeam;
    if (team === null || ready[team]) return;
    if (simOptions.aiDifficulty !== 'easy' && !aiSetupNudged && tick === 6) {
      aiSetupNudged = true;
      const spies = units.filter((u) => u.alive && u.team === team && u.type === UNIT_TYPE.SPY);
      if (spies.length > 0 && map.bridgesEnabled && map.bridges.length > 0) {
        const b = map.bridges[Math.floor(map.bridges.length / 2)];
        const targetY = team === 0 ? LINES.MIDLINE + 3.0 : LINES.MIDLINE - 3.0;
        applyCommand(
          team,
          { type: CMD.SETUP_MOVE, unitIds: [spies[0].id], x: b.x + 1, y: targetY },
          { bypassRateLimit: true },
        );
      }
    }
    if (tick >= aiReadyTick) {
      applyCommand(team, { type: CMD.SETUP_READY, ready: true }, { bypassRateLimit: true });
    }
  }

  function runAiBattle() {
    const team = simOptions.aiTeam;
    if (team === null) return;
    const diff = simOptions.aiDifficulty;
    const aiCmd = (payload) => applyCommand(team, payload, { bypassRateLimit: true });
    const cs = comcenState[team];
    const comcen = findComCen(team);

    // Repair console actions work even while ComCen is stunned or battle console is offline.
    const repairInterval = diff === 'hard' ? 6 : diff === 'medium' ? 10 : 18;
    if (comcen && tick % repairInterval === 0) {
      if (cs.stunned) {
        aiCmd({ type: CMD.REPAIR_PULSE, target: 'unstun' });
      } else if (cs.subsystems.battle === 'damaged') {
        aiCmd({ type: CMD.REPAIR_PULSE, target: 'battle' });
      } else if (cs.subsystems.radar === 'damaged') {
        aiCmd({ type: CMD.REPAIR_PULSE, target: 'radar' });
      } else if (cs.subsystems.drone === 'damaged') {
        aiCmd({ type: CMD.REPAIR_PULSE, target: 'drone' });
      } else if (comcen.energy < comcen.maxEnergy * 0.85) {
        aiCmd({ type: CMD.REPAIR_PULSE, target: 'energy' });
      }
    }

    const interval = diff === 'hard' ? 10 : diff === 'medium' ? 18 : 28;
    if (tick % interval !== 1) return;

    const dir = team === 0 ? -1 : 1;
    const midY = LINES.MIDLINE;
    const enemyDeepY = team === 0 ? LINES.P0_DEEP : LINES.P1_DEEP;
    const enemyBackY = team === 0 ? 5.5 : 42.5;
    const ownBackY = team === 0 ? 42.0 : 6.0;

    const lanes = map.bridgesEnabled && map.bridges.length > 0
      ? map.bridges.map((b) => clamp(b.x + 1, 4, GRID_W - 4))
      : [11.5, 24.0, 36.5];

    const spotted = [];
    for (const eid of visibleEnemies[team]) {
      const e = unitsById.get(eid);
      if (e && e.alive) spotted.push(e);
    }

    const nearestSpotted = (x, y, filterFn = null) => {
      let best = null;
      let bestD2 = Infinity;
      for (let i = 0; i < spotted.length; i += 1) {
        const e = spotted[i];
        if (filterFn && !filterFn(e)) continue;
        const d2 = (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y);
        if (d2 < bestD2) {
          bestD2 = d2;
          best = e;
        }
      }
      return best ? { unit: best, dist: Math.sqrt(bestD2) } : null;
    };

    const enemyComCen = spotted.find((e) => e.type === UNIT_TYPE.COMCEN) || null;

    // 1. Radar Console: intercept enemy drones and launch anti-ground missiles.
    if (comcen && !cs.stunned && cs.subsystems.radar === 'ok' && cs.missiles > 0 && cs.missileCd <= EPS) {
      const enemyDrone = findActiveDrone(1 - team);
      if (enemyDrone) {
        const dToDrone = Math.hypot(enemyDrone.x - comcen.x, enemyDrone.y - comcen.y);
        if (dToDrone <= RADAR_SPEC.radius) {
          const leadT = (dToDrone / MISSILE_SPEC.speed) * (diff === 'hard' ? 0.85 : diff === 'medium' ? 0.65 : 0.3);
          let aimX = clamp(enemyDrone.x + Math.cos(enemyDrone.angle) * DRONE_SPEC.speed * leadT, 0.5, GRID_W - 0.5);
          let aimY = clamp(enemyDrone.y + Math.sin(enemyDrone.angle) * DRONE_SPEC.speed * leadT, 0.5, GRID_H - 0.5);
          const aimDist = Math.hypot(aimX - comcen.x, aimY - comcen.y);
          if (aimDist > MISSILE_SPEC.range - 0.3) {
            const scale = (MISSILE_SPEC.range - 0.3) / aimDist;
            aimX = comcen.x + (aimX - comcen.x) * scale;
            aimY = comcen.y + (aimY - comcen.y) * scale;
          }
          aiCmd({ type: CMD.LAUNCH_MISSILE, x: aimX, y: aimY });
        }
      } else if (diff !== 'easy' && spotted.length > 0) {
        let bestTarget = null;
        let bestVal = 0;
        for (let i = 0; i < spotted.length; i += 1) {
          const e = spotted[i];
          if (e.flying) continue;
          const d = Math.hypot(e.x - comcen.x, e.y - comcen.y);
          if (d > MISSILE_SPEC.range - 0.4) continue;
          let count = 0;
          for (let j = 0; j < spotted.length; j += 1) {
            if (!spotted[j].flying && Math.hypot(spotted[j].x - e.x, spotted[j].y - e.y) <= MISSILE_SPEC.splashRadius) {
              count += 1;
            }
          }
          const val = e.type === UNIT_TYPE.COMCEN
            ? 100
            : count >= 2
              ? count * 10
              : diff === 'hard' && e.type === UNIT_TYPE.BOOMER
                ? 8
                : 0;
          if (val > bestVal) {
            bestVal = val;
            bestTarget = e;
          }
        }
        if (bestTarget) {
          aiCmd({ type: CMD.LAUNCH_MISSILE, x: bestTarget.x, y: bestTarget.y });
        }
      }
    }

    // 2. Drone Pilot Console: steer & detonate active drone, or launch a new one.
    const activeDrone = findActiveDrone(team);
    if (activeDrone) {
      if (enemyComCen && Math.hypot(enemyComCen.x - activeDrone.x, enemyComCen.y - activeDrone.y) <= 2.4) {
        aiCmd({ type: CMD.DETONATE_DRONE, droneId: activeDrone.id });
      } else {
        let nearCount = 0;
        for (let i = 0; i < spotted.length; i += 1) {
          const e = spotted[i];
          if (!e.flying && Math.hypot(e.x - activeDrone.x, e.y - activeDrone.y) <= 2.3) {
            nearCount += 1;
          }
        }
        if (nearCount >= 2 || (activeDrone.fuel < 8 && nearCount >= 1)) {
          aiCmd({ type: CMD.DETONATE_DRONE, droneId: activeDrone.id });
        } else {
          const targetPt = enemyComCen
            ? { x: enemyComCen.x, y: enemyComCen.y }
            : (() => {
                const hvt = nearestSpotted(activeDrone.x, activeDrone.y, (e) => !e.flying);
                if (hvt && hvt.dist <= 16) return { x: hvt.unit.x, y: hvt.unit.y };
                return { x: lanes[aiLaneIndex % lanes.length], y: enemyBackY };
              })();
          const ang = Math.atan2(targetPt.y - activeDrone.y, targetPt.x - activeDrone.x);
          aiCmd({ type: CMD.STEER_DRONE, angle: ang });
        }
      }
    } else if (
      comcen &&
      diff !== 'easy' &&
      !cs.stunned &&
      cs.subsystems.drone === 'ok' &&
      cs.drones > 0 &&
      cs.droneCd <= EPS &&
      tick > 140
    ) {
      const tx = enemyComCen ? enemyComCen.x : lanes[aiLaneIndex++ % lanes.length];
      const ty = enemyComCen ? enemyComCen.y : enemyBackY;
      aiCmd({ type: CMD.LAUNCH_DRONE, angle: Math.atan2(ty - comcen.y, tx - comcen.x) });
    }

    // 3. Battle Console orders require battle console online and ComCen unstunned.
    if (isBattleConsoleOffline(team)) return;

    const spies = [];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive || u.team !== team) continue;
      if (u.type === UNIT_TYPE.SPY) spies.push(u);
    }

    const progress = clamp(tick / 1400, 0, 1);
    const waveY = progress < 0.35
      ? midY - dir * 1.5
      : progress < 0.72
        ? enemyDeepY
        : enemyBackY;

    // 3a. Spies: recon forward, evade close armed threats.
    for (let i = 0; i < spies.length; i += 1) {
      const s = spies[i];
      const threat = diff !== 'easy'
        ? nearestSpotted(s.x, s.y, (e) => UNIT_SPECS[e.type].range > 0)
        : null;
      if (threat && threat.dist < 5.5) {
        const awayX = clamp(s.x + (s.x - threat.unit.x) * 1.2, 2, GRID_W - 2);
        const awayY = clamp(s.y + (s.y - threat.unit.y) * 1.2 - dir * 1.5, 2, GRID_H - 2);
        aiCmd({ type: CMD.ORDER, unitIds: [s.id], action: ACTIONS.MOVE, x: awayX, y: awayY, directUnit: true });
        continue;
      }
      if (s.action === ACTIONS.HOLD) {
        const lx = lanes[i % lanes.length];
        const ry = clamp(midY + dir * (4 + (i % 2) * 5 + progress * 6), 5, GRID_H - 5);
        aiCmd({ type: CMD.ORDER, unitIds: [s.id], action: ACTIONS.MOVE, x: lx, y: ry, directUnit: true });
      }
    }

    // 3b. Combined-arms wedges (ALPHA, DELTA, EASY).
    for (let gi = 0; gi < WEDGE_GROUPS.length; gi += 1) {
      const gName = WEDGE_GROUPS[gi];
      const squad = getGroupAliveUnits(team, gName);
      if (squad.length === 0) continue;
      let sx = 0;
      let sy = 0;
      let onHill = 0;
      let idleCount = 0;
      for (let i = 0; i < squad.length; i += 1) {
        sx += squad[i].x;
        sy += squad[i].y;
        if (tileAt(map, squad[i].x, squad[i].y) >= TERRAIN.HILL1 && tileAt(map, squad[i].x, squad[i].y) <= TERRAIN.HILL2) {
          onHill += 1;
        }
        if (squad[i].action === ACTIONS.HOLD) idleCount += 1;
      }
      const avgX = sx / squad.length;
      const avgY = sy / squad.length;
      const local = nearestSpotted(avgX, avgY, (e) => !e.flying);

      // Dig in on medium/hard when holding a ridge with nearby contact.
      if (diff !== 'easy' && onHill >= Math.ceil(squad.length / 2) && idleCount === squad.length && local && local.dist < 10) {
        const hasNormal = squad.some((u) => UNIT_SPECS[u.type].canDigIn && u.stance === STANCE.NORMAL);
        if (hasNormal) {
          aiCmd({ type: CMD.GROUP_OPTION, group: gName, option: 'dig_in', enabled: true });
        }
        continue;
      }

      if (idleCount === 0 && !enemyComCen) continue;
      const laneX = lanes[Math.min(lanes.length - 1, Math.floor((gi / 3) * lanes.length))];
      let tx = laneX;
      let ty = waveY;
      if (enemyComCen && diff !== 'easy') {
        tx = enemyComCen.x;
        ty = enemyComCen.y;
      } else if (local && local.dist < 14) {
        tx = local.unit.x;
        ty = local.unit.y;
      } else if ((dir < 0 && avgY <= enemyDeepY + 2) || (dir > 0 && avgY >= enemyDeepY - 2)) {
        tx = 24;
        ty = enemyBackY;
      }
      const targetUnits = enemyComCen ? squad : squad.filter((u) => u.action === ACTIONS.HOLD);
      if (targetUnits.length > 0) {
        aiCmd({
          type: CMD.ORDER,
          unitIds: targetUnits.map((u) => u.id),
          action: ACTIONS.ATTACK_MOVE,
          x: clamp(tx, 3, GRID_W - 3),
          y: clamp(ty, 3, GRID_H - 3),
          group: gName,
        });
      }
    }

    // 3c. Rider flanking squads (BAKER, CHARLIE, FOX).
    for (let ri = 0; ri < RIDER_GROUPS.length; ri += 1) {
      const gName = RIDER_GROUPS[ri];
      const squad = getGroupAliveUnits(team, gName);
      if (squad.length === 0) continue;
      let sx = 0;
      let sy = 0;
      let avgHp = 0;
      for (let i = 0; i < squad.length; i += 1) {
        sx += squad[i].x;
        sy += squad[i].y;
        avgHp += squad[i].energy;
      }
      const avgX = sx / squad.length;
      const avgY = sy / squad.length;
      avgHp /= squad.length;
      const laneX = lanes[Math.min(lanes.length - 1, Math.floor((ri / 3) * lanes.length))];

      if (enemyComCen && diff !== 'easy') {
        if (avgHp > 45 && squad.some((u) => u.stance !== STANCE.BLITZ)) {
          aiCmd({ type: CMD.GROUP_OPTION, group: gName, option: 'blitz', enabled: true });
        }
        aiCmd({
          type: CMD.ORDER,
          unitIds: squad.map((u) => u.id),
          action: ACTIONS.ATTACK,
          targetId: enemyComCen.id,
          group: gName,
        });
        continue;
      }

      const hvt = nearestSpotted(
        avgX,
        avgY,
        (e) => e.type === UNIT_TYPE.BOOMER || e.type === UNIT_TYPE.SPY,
      );
      if (hvt && hvt.dist < 16 && diff !== 'easy') {
        aiCmd({
          type: CMD.ORDER,
          unitIds: squad.map((u) => u.id),
          action: ACTIONS.ATTACK,
          targetId: hvt.unit.id,
          group: gName,
        });
      } else {
        const idle = squad.filter((u) => u.action === ACTIONS.HOLD);
        if (idle.length > 0) {
          const ty = clamp(progress < 0.45 ? midY + dir * 2 : enemyBackY, 4, GRID_H - 4);
          const fx = map.bridgesEnabled && ((dir < 0 && avgY > midY) || (dir > 0 && avgY < midY))
            ? laneX
            : ri === 0 ? 7 : ri === 1 ? 24 : GRID_W - 7;
          aiCmd({
            type: CMD.ORDER,
            unitIds: idle.map((u) => u.id),
            action: ACTIONS.ATTACK_MOVE,
            x: fx,
            y: ty,
            group: gName,
          });
        }
      }
    }

    // 3d. ComCen evasion on medium/hard.
    if (comcen && diff !== 'easy') {
      const ccThreat = nearestSpotted(comcen.x, comcen.y, (e) => UNIT_SPECS[e.type].range > 0 || e.type === UNIT_TYPE.DRONE);
      if ((ccThreat && ccThreat.dist < 10.5) || tick - comcen.lastDamagedTick < 40) {
        const awayX = ccThreat
          ? clamp(comcen.x + (comcen.x < ccThreat.unit.x ? -6 : 6), 5, GRID_W - 5)
          : clamp(comcen.x + (rng() < 0.5 ? -6 : 6), 5, GRID_W - 5);
        aiCmd({
          type: CMD.ORDER,
          unitIds: [comcen.id],
          action: ACTIONS.MOVE,
          x: awayX,
          y: clamp(ownBackY, 4, GRID_H - 4),
          directUnit: true,
        });
      }
    }
  }

  function step() {
    if (phase === PHASES.ENDED) return;
    tick += 1;

    if (phase === PHASES.SETUP) {
      runAiSetup();
      if (fogDirty) updateFog();
      return;
    }

    // 1. Advance match clock using exact integer tick count to avoid float drift.
    playingTicks += 1;
    clicksLeft = Math.max(0, simConfig.clicks - playingTicks / (TICK_RATE * SECONDS_PER_CLICK));
    if (!lastQuarter && clicksLeft <= simConfig.clicks * 0.25) {
      lastQuarter = true;
      pushNotice('LAST QTR WARNING!', null, 'last_qtr', 1000000);
    }

    // 2. ComCen cooldowns and launch reveal timers.
    for (let t = 0; t <= 1; t += 1) {
      const cs = comcenState[t];
      if (cs.missileCd > 0) {
        cs.missileCd = Math.max(0, cs.missileCd - TICK_DT);
        if (cs.missileCd <= EPS) cs.missileCd = 0;
      }
      if (cs.droneCd > 0) {
        cs.droneCd = Math.max(0, cs.droneCd - TICK_DT);
        if (cs.droneCd <= EPS) cs.droneCd = 0;
      }
      if (cs.revealTimer > 0) {
        cs.revealTimer = Math.max(0, cs.revealTimer - TICK_DT);
        if (cs.revealTimer <= EPS) {
          cs.revealTimer = 0;
          fogDirty = true;
        }
      }
    }

    // 3. Per-unit timers, stances, stun, uncloak delay, and cooldowns.
    let positionsChanged = false;
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;
      u.firing = false;
      u.healing = false;
      u.movedThisTick = false;

      if (u.cooldown > 0) {
        u.cooldown = Math.max(0, u.cooldown - TICK_DT);
        if (u.cooldown <= EPS) u.cooldown = 0;
      }
      if (u.stunTimer > 0) {
        u.stunTimer = Math.max(0, u.stunTimer - TICK_DT);
        if (u.stunTimer <= EPS) {
          u.stunTimer = 0;
          fogDirty = true;
        }
      }
      if (u.uncloakDelay > 0) {
        u.uncloakDelay = Math.max(0, u.uncloakDelay - TICK_DT);
        if (u.uncloakDelay <= EPS) {
          u.uncloakDelay = 0;
          fogDirty = true;
        }
      }
      if (u.stunTimer <= EPS) {
        if (u.stance === STANCE.DIGGING) {
          u.digTimer = Math.max(0, u.digTimer - TICK_DT);
          u.digPct = clamp(1 - u.digTimer / STANCE_RULES.DIG_ENTER_SEC, 0, 1);
          if (u.digTimer <= EPS) {
            u.digTimer = 0;
            u.stance = STANCE.DUG_IN;
            u.digPct = 1;
          }
        } else if (u.stance === STANCE.DUG_IN && u.digExitTimer > 0) {
          u.digExitTimer = Math.max(0, u.digExitTimer - TICK_DT);
          u.digPct = clamp(u.digExitTimer / STANCE_RULES.DIG_EXIT_SEC, 0, 1);
          if (u.digExitTimer <= EPS) {
            u.digExitTimer = 0;
            u.stance = STANCE.NORMAL;
            u.digPct = 0;
          }
        }
      }
      if (u.stance === STANCE.BLITZ) {
        u.energy = Math.max(STANCE_RULES.BLITZ_MIN_ENERGY, u.energy - STANCE_RULES.BLITZ_DRAIN_PER_SEC * TICK_DT);
        if (u.energy <= STANCE_RULES.BLITZ_MIN_ENERGY + EPS) {
          u.stance = STANCE.NORMAL;
        }
      }
    }

    // 4. Refresh visibility when dirty.
    if (fogDirty) {
      updateFog();
    }

    // 5. Trainer AI decisions (strictly using visibleEnemies[aiTeam]).
    runAiBattle();
    if (phase === PHASES.ENDED) return;
    if (fogDirty) {
      updateFog();
    }

    // 6. Unit movement and weapon firing.
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;

      // Active Drone flies continuously along angle, consuming fuel.
      if (u.type === UNIT_TYPE.DRONE) {
        const dist = DRONE_SPEC.speed * TICK_DT;
        const nx = clamp(u.x + Math.cos(u.angle) * dist, 0.5, GRID_W - 0.5);
        const ny = clamp(u.y + Math.sin(u.angle) * dist, 0.5, GRID_H - 0.5);
        if (nx !== u.x || ny !== u.y) {
          u.x = nx;
          u.y = ny;
          u.movedThisTick = true;
          positionsChanged = true;
        }
        u.fuel = Math.max(0, u.fuel - DRONE_SPEC.fuelDrainPerSec * TICK_DT);
        if (u.fuel <= EPS) {
          u.alive = false;
          u.energy = 0;
          u.fuel = 0;
          fogDirty = true;
          pushNotice('DRONE FUEL EMPTY', u.team, `dfe_${u.team}`, 10);
        }
        continue;
      }

      if (isUnitStunned(u)) {
        continue;
      }

      const spec = UNIT_SPECS[u.type];
      const canFire = !u.cloaked && u.uncloakDelay <= EPS;

      if (u.action === ACTIONS.HOLD) {
        if (canFire) {
          const tgt = pickTargetInRange(u);
          if (tgt) {
            u.angle = Math.atan2(tgt.y - u.y, tgt.x - u.x);
            if (u.cooldown <= EPS) fireWeapon(u, tgt);
          }
        }
      } else if (u.action === ACTIONS.MOVE || u.action === ACTIONS.RETREAT) {
        if (moveUnitTowardGoal(u)) {
          u.movedThisTick = true;
          positionsChanged = true;
        }
        if (canFire && u.cooldown <= EPS) {
          const tgt = pickTargetInRange(u);
          if (tgt) fireWeapon(u, tgt);
        }
      } else if (u.action === ACTIONS.ATTACK_MOVE) {
        const tgt = canFire ? pickTargetInRange(u) : null;
        if (tgt) {
          u.angle = Math.atan2(tgt.y - u.y, tgt.x - u.x);
          if (u.cooldown <= EPS) fireWeapon(u, tgt);
        } else if (moveUnitTowardGoal(u)) {
          u.movedThisTick = true;
          positionsChanged = true;
        }
      } else if (u.action === ACTIONS.ATTACK) {
        if (u.targetId !== null) {
          const target = unitsById.get(u.targetId);
          if (!target || !target.alive || target.flying) {
            u.targetId = null;
            u.action = ACTIONS.HOLD;
            u.tx = null;
            u.ty = null;
            u.path = null;
          } else if (visibleEnemies[u.team].has(target.id)) {
            const dist = Math.hypot(target.x - u.x, target.y - u.y);
            if (canFire && isInWeaponRange(u, target)) {
              u.angle = Math.atan2(target.y - u.y, target.x - u.x);
              if (u.cooldown <= EPS) fireWeapon(u, target);
            } else if (dist < spec.minRange && spec.minRange > 0 && u.stance !== STANCE.DUG_IN) {
              const ang = Math.atan2(u.y - target.y, u.x - target.x);
              const bx = u.x + Math.cos(ang) * spec.speed * TICK_DT;
              const by = u.y + Math.sin(ang) * spec.speed * TICK_DT;
              if (canStepCleanly(map, u.x, u.y, bx, by, canFord)) {
                u.x = bx;
                u.y = by;
                u.angle = ang;
                u.movedThisTick = true;
                positionsChanged = true;
              }
            } else {
              if (u.tx === null || Math.hypot(target.x - u.tx, target.y - u.ty) > 1.0) {
                u.tx = target.x;
                u.ty = target.y;
                if (tick - u.replanTick >= 8) {
                  assignPath(u, target.x, target.y);
                }
              }
              if (moveUnitTowardGoal(u)) {
                u.movedThisTick = true;
                positionsChanged = true;
              }
            }
          } else if (moveUnitTowardGoal(u)) {
            u.movedThisTick = true;
            positionsChanged = true;
          } else if (u.stance !== STANCE.DUG_IN) {
            u.targetId = null;
            u.action = ACTIONS.HOLD;
            u.tx = null;
            u.ty = null;
            u.path = null;
          }
        } else {
          const tgt = canFire ? pickTargetInRange(u) : null;
          if (tgt) {
            u.angle = Math.atan2(tgt.y - u.y, tgt.x - u.x);
            if (u.cooldown <= EPS) fireWeapon(u, tgt);
          } else if (moveUnitTowardGoal(u)) {
            u.movedThisTick = true;
            positionsChanged = true;
          }
        }
      }
    }

    // 7. Soft unit separation.
    if (applySeparation()) positionsChanged = true;
    if (positionsChanged) fogDirty = true;

    // 8. Advance projectiles and resolve impacts + missile anti-drone intercept.
    const interceptR2 = MISSILE_SPEC.interceptRadius * MISSILE_SPEC.interceptRadius;
    const impactDroneR2 = MISSILE_IMPACT_DRONE_RADIUS * MISSILE_IMPACT_DRONE_RADIUS;
    for (let i = projectiles.length - 1; i >= 0; i -= 1) {
      const p = projectiles[i];
      const oldX = p.x;
      const oldY = p.y;
      const dx = p.tx - oldX;
      const dy = p.ty - oldY;
      const dist = Math.hypot(dx, dy);
      const stepDist = p.speed * TICK_DT;
      const arrived = dist <= stepDist;
      const newX = arrived ? p.tx : oldX + (dx / dist) * stepDist;
      const newY = arrived ? p.ty : oldY + (dy / dist) * stepDist;

      // In-flight missile checks against alive enemy Drones.
      if (p.kind === 'missile') {
        const enemyDrone = findActiveDrone(1 - p.team);
        if (enemyDrone && distPointToSegmentSq(enemyDrone.x, enemyDrone.y, oldX, oldY, newX, newY) <= interceptR2) {
          projectiles.splice(i, 1);
          destroyDroneByIntercept(enemyDrone, p.team);
          continue;
        }
      }

      if (arrived) {
        p.x = p.tx;
        p.y = p.ty;
        projectiles.splice(i, 1);
        if (p.kind === 'missile') {
          const enemyDrone = findActiveDrone(1 - p.team);
          if (enemyDrone) {
            const dd2 = (enemyDrone.x - p.tx) * (enemyDrone.x - p.tx) + (enemyDrone.y - p.ty) * (enemyDrone.y - p.ty);
            if (dd2 <= impactDroneR2) {
              destroyDroneByIntercept(enemyDrone, p.team);
            }
          }
        }
        if (p.splashRadius > 0) {
          pushEffect('blast', p.tx, p.ty, p.splashRadius, p.team, p.team);
          applySplashDamage({
            x: p.tx,
            y: p.ty,
            damage: p.damage,
            splashRadius: p.splashRadius,
            team: p.team,
            attackerType: p.attackerType,
            attackerElev: p.attackerElev,
            useElev: p.attackerType !== UNIT_TYPE.COMCEN,
          });
        } else if (p.targetId !== null) {
          const target = unitsById.get(p.targetId);
          if (target && target.alive) {
            const defElev = target.flying ? 0 : getElevation(target.x, target.y);
            let dmg = p.damage * elevationDamageMult(p.attackerElev, defElev);
            if (!target.flying) {
              dmg *= terrainDmgMult(tileAt(map, target.x, target.y));
            }
            pushEffect('hit', target.x, target.y, 0.55, p.team);
            damageUnit(target, dmg, p.team);
          } else {
            pushEffect('hit', p.tx, p.ty, 0.45, p.team);
          }
        }
        if (phase === PHASES.ENDED) return;
      } else {
        p.x = newX;
        p.y = newY;
      }
    }

    // 9. Yard-line scoring (scaled by config.terPts and each side's scenario TER PTS) and ComCen touchdown.
    // A side with scenario terPts 0 (QB SNEAK side A, DEFENDER side B) never earns territory points.
    const terMultByTeam = [
      (simConfig.terPts || 1) * getScenarioSide(simConfig.scenario, 0).terPts,
      (simConfig.terPts || 1) * getScenarioSide(simConfig.scenario, 1).terPts,
    ];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive || u.type === UNIT_TYPE.DRONE) continue;
      const terMult = terMultByTeam[u.team];
      if (u.team === 0) {
        if (!u.crossedMid && u.y < LINES.MIDLINE) {
          u.crossedMid = true;
          if (u.type === UNIT_TYPE.COMCEN) {
            const pts = SCORING.MIDLINE_COMCEN * terMult;
            scores[0] += pts;
            if (pts > 0) pushNotice(
              `${simOptions.names[0]} COMCEN CROSSED MIDLINE +${pts}`,
              null,
              'mid_cc_0',
              1000000,
            );
          } else {
            const pts = SCORING.MIDLINE_UNIT * terMult;
            scores[0] += pts;
            if (pts > 0) pushNotice(`MIDLINE CROSSED +${pts}`, 0, 'mid_0', 60);
          }
        }
        if (!u.crossedDeep && u.y < LINES.P0_DEEP) {
          u.crossedDeep = true;
          if (u.type === UNIT_TYPE.COMCEN) {
            endMatch(0, END_REASONS.COMCEN_TOUCHDOWN);
            return;
          }
          const pts = SCORING.DEEP_UNIT * terMult;
          scores[0] += pts;
          if (pts > 0) pushNotice(`DEEP LINE CROSSED +${pts}`, 0, 'deep_0', 60);
        }
      } else {
        if (!u.crossedMid && u.y > LINES.MIDLINE) {
          u.crossedMid = true;
          if (u.type === UNIT_TYPE.COMCEN) {
            const pts = SCORING.MIDLINE_COMCEN * terMult;
            scores[1] += pts;
            if (pts > 0) pushNotice(
              `${simOptions.names[1]} COMCEN CROSSED MIDLINE +${pts}`,
              null,
              'mid_cc_1',
              1000000,
            );
          } else {
            const pts = SCORING.MIDLINE_UNIT * terMult;
            scores[1] += pts;
            if (pts > 0) pushNotice(`MIDLINE CROSSED +${pts}`, 1, 'mid_1', 60);
          }
        }
        if (!u.crossedDeep && u.y > LINES.P1_DEEP) {
          u.crossedDeep = true;
          if (u.type === UNIT_TYPE.COMCEN) {
            endMatch(1, END_REASONS.COMCEN_TOUCHDOWN);
            return;
          }
          const pts = SCORING.DEEP_UNIT * terMult;
          scores[1] += pts;
          if (pts > 0) pushNotice(`DEEP LINE CROSSED +${pts}`, 1, 'deep_1', 60);
        }
      }
    }

    // 10. Passive resting repair for stationary non-ComCen ground units.
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive || u.flying || u.type === UNIT_TYPE.COMCEN) continue;
      if (u.energy >= u.maxEnergy) continue;
      if (u.stance === STANCE.BLITZ || u.stance === STANCE.DIGGING) continue;
      if (u.stunTimer > EPS || u.movedThisTick || u.tx !== null || u.digExitTimer > EPS) continue;
      if (tick - u.lastDamagedTick < PASSIVE_REPAIR_DELAY_TICKS) continue;
      const rate = u.stance === STANCE.DUG_IN ? PASSIVE_REPAIR.dugInRatePerSec : PASSIVE_REPAIR.ratePerSec;
      u.energy = Math.min(u.maxEnergy, u.energy + rate * TICK_DT);
      u.healing = true;
    }

    // 11. Optional respawning and blockable Recyclers.
    if (simConfig.recyclers) {
      const blockR2 = RECYCLER_RULES.blockRadius * RECYCLER_RULES.blockRadius;
      for (let t = 0; t <= 1; t += 1) {
        const rec = map.recyclers.find((r) => r.team === t);
        if (!rec) {
          recyclerStatus[t] = 'none';
          continue;
        }
        const rx = rec.x + 0.5;
        const ry = rec.y + 0.5;
        let blocked = false;
        for (let i = 0; i < units.length; i += 1) {
          const e = units[i];
          if (!e.alive || e.team === t || e.flying) continue;
          const dx = e.x - rx;
          const dy = e.y - ry;
          if (dx * dx + dy * dy <= blockR2) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          recyclerStatus[t] = 'blocked';
          continue;
        }
        recyclerStatus[t] = 'active';
        if (deadQueue[t].length > 0) {
          recyclerTimer[t] += TICK_DT;
          if (recyclerTimer[t] + EPS >= RECYCLER_RULES.respawnSec) {
            recyclerTimer[t] = 0;
            const item = deadQueue[t].shift();
            const pos = findFreeSpawnNear(rec.x, rec.y);
            createUnit({
              team: t,
              type: item.type,
              num: item.num,
              x: pos.x,
              y: pos.y,
              angle: t === 0 ? -Math.PI / 2 : Math.PI / 2,
              group: null,
            });
            fogDirty = true;
            pushNotice('UNIT RECYCLED!', t, `rec_${t}`, 10);
            pushEffect('ping', pos.x, pos.y, 1.4, t, t);
          }
        } else {
          recyclerTimer[t] = 0;
        }
      }
    }

    // 12. Time expiration check.
    if (clicksLeft <= 0) {
      let winTeam = 0;
      if (scores[0] !== scores[1]) {
        winTeam = scores[0] > scores[1] ? 0 : 1;
      } else {
        const cc0 = findComCen(0);
        const cc1 = findComCen(1);
        const e0 = cc0 ? cc0.energy : 0;
        const e1 = cc1 ? cc1.energy : 0;
        if (e0 !== e1) {
          winTeam = e0 > e1 ? 0 : 1;
        } else {
          let tot0 = 0;
          let tot1 = 0;
          for (let i = 0; i < units.length; i += 1) {
            const u = units[i];
            if (!u.alive) continue;
            if (u.team === 0) tot0 += u.energy;
            else tot1 += u.energy;
          }
          winTeam = tot1 > tot0 ? 1 : 0;
        }
      }
      endMatch(winTeam, END_REASONS.TIME_EXPIRED);
      return;
    }

    // 13. Game Film keyframe.
    if (simOptions.recordFilm && tick % FILM_INTERVAL_TICKS === 0) {
      recordFilmFrame();
    }
  }

  function buildTeamStats(isFull, viewerTeam) {
    const sideCounts = [
      getScenarioSide(simConfig.scenario, 0).counts,
      getScenarioSide(simConfig.scenario, 1).counts,
    ];
    const alive = [
      { grunt: 0, rider: 0, boomer: 0, spy: 0 },
      { grunt: 0, rider: 0, boomer: 0, spy: 0 },
    ];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;
      if (Object.hasOwn(alive[u.team], u.type)) {
        alive[u.team][u.type] += 1;
      }
    }
    const out = [];
    for (let t = 0; t <= 1; t += 1) {
      const useEstimated = !isFull && teamHasRecycler(t) && t !== viewerTeam;
      const c = sideCounts[t];
      out.push({
        grunt: useEstimated ? Math.max(0, c.grunt - deathsByType[t].grunt) : alive[t].grunt,
        rider: useEstimated ? Math.max(0, c.rider - deathsByType[t].rider) : alive[t].rider,
        boomer: useEstimated ? Math.max(0, c.boomer - deathsByType[t].boomer) : alive[t].boomer,
        spy: useEstimated ? Math.max(0, c.spy - deathsByType[t].spy) : alive[t].spy,
        drones: comcenState[t].drones,
        missiles: comcenState[t].missiles,
        kills: kills[t],
        recycler: recyclerStatus[t],
      });
    }
    return out;
  }

  function buildRadarContacts(team, isFull) {
    const cc = findComCen(team);
    const cs = comcenState[team];
    if (!cc || cs.stunned || cs.subsystems.radar !== 'ok') return [];
    const r2 = RADAR_SPEC.radius * RADAR_SPEC.radius;
    const contacts = [];
    const hideEnemies = phase === PHASES.SETUP && !isFull;
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;
      if (hideEnemies && u.team !== team) continue;
      const dx = u.x - cc.x;
      const dy = u.y - cc.y;
      if (dx * dx + dy * dy > r2) continue;
      if (u.team === team) {
        contacts.push({
          x: round2(u.x),
          y: round2(u.y),
          kind: u.type === UNIT_TYPE.DRONE ? 'drone' : u.type === UNIT_TYPE.COMCEN ? 'comcen' : 'unit',
          team: u.team,
          blurry: false,
        });
      } else if (u.type === UNIT_TYPE.DRONE) {
        contacts.push({
          x: round2(u.x),
          y: round2(u.y),
          kind: 'drone',
          team: u.team,
          blurry: false,
        });
      } else if (u.type === UNIT_TYPE.SPY || u.cloaked || u.uncloakDelay > EPS) {
        contacts.push({
          x: quantizeQuarter(u.x),
          y: quantizeQuarter(u.y),
          kind: 'spy',
          team: u.team,
          blurry: true,
        });
      } else {
        contacts.push({
          x: round2(u.x),
          y: round2(u.y),
          kind: u.type === UNIT_TYPE.COMCEN ? 'comcen' : 'unit',
          team: u.team,
          blurry: false,
        });
      }
    }
    return contacts;
  }

  function getSnapshot(viewerTeam, { full = false, consumeEvents = false } = {}) {
    if (fogDirty) updateFog();
    const validTeam = viewerTeam === 0 || viewerTeam === 1 ? viewerTeam : null;
    const isFull = Boolean(full) || validTeam === null;
    const slot = isFull ? 'full' : validTeam;

    const outUnits = [];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u.alive) continue;
      if (!isFull && u.team !== validTeam && !visibleEnemies[validTeam].has(u.id)) {
        continue;
      }
      outUnits.push(serializeUnit(u));
    }

    const outProjectiles = [];
    for (let i = 0; i < projectiles.length; i += 1) {
      const p = projectiles[i];
      if (!isFull && p.team !== validTeam && !isTileVisible(validTeam, p.x, p.y)) {
        continue;
      }
      outProjectiles.push({
        id: p.id,
        team: p.team,
        kind: p.kind,
        x: round3(clamp(p.x, 0, GRID_W)),
        y: round3(clamp(p.y, 0, GRID_H)),
        sx: round3(clamp(p.sx, 0, GRID_W)),
        sy: round3(clamp(p.sy, 0, GRID_H)),
        tx: round3(clamp(p.tx, 0, GRID_W)),
        ty: round3(clamp(p.ty, 0, GRID_H)),
      });
    }

    const effects = effectsBuf[slot].map((e) => ({ ...e }));
    const notices = [...noticesBuf[slot]];
    if (consumeEvents) {
      effectsBuf[slot].length = 0;
      noticesBuf[slot].length = 0;
    }

    const spTeam = validTeam === 1 ? 1 : 0;
    const cs = comcenState[spTeam];
    const cc = findComCen(spTeam);
    const drone = findActiveDrone(spTeam);
    const enemyDrone = findActiveDrone(1 - spTeam);

    const comcen = {
      alive: Boolean(cc),
      x: cc ? round3(cc.x) : GRID_W / 2,
      y: cc ? round3(cc.y) : (spTeam === 0 ? 43 : 5),
      energy: cc ? round2(cc.energy) : 0,
      maxEnergy: cc ? cc.maxEnergy : UNIT_SPECS[UNIT_TYPE.COMCEN].maxEnergy,
      stunned: Boolean(cs.stunned),
      stunProgress: round2(cs.stunProgress),
      subsystems: { ...cs.subsystems },
      repairProgress: {
        battle: round2(cs.repairProgress.battle),
        radar: round2(cs.repairProgress.radar),
        drone: round2(cs.repairProgress.drone),
      },
      missiles: cs.missiles,
      drones: cs.drones,
      missileCd: round2(cs.missileCd),
      droneCd: round2(cs.droneCd),
      revealed: cs.revealTimer > EPS,
    };

    const activeDrone = drone
      ? {
          id: drone.id,
          x: round3(drone.x),
          y: round3(drone.y),
          angle: round3(drone.angle),
          fuel: round2(drone.fuel),
        }
      : null;

    return {
      tick,
      phase,
      clicksLeft: round3(clicksLeft),
      lastQuarter,
      scores: [scores[0], scores[1]],
      ready: [ready[0], ready[1]],
      winner,
      endReason,
      comcen,
      specials: {
        missiles: cs.missiles,
        drones: cs.drones,
        missileCd: round2(cs.missileCd),
        droneCd: round2(cs.droneCd),
      },
      droneAlert: Boolean(enemyDrone),
      activeDrone,
      radarContacts: buildRadarContacts(spTeam, isFull),
      stats: buildTeamStats(isFull, spTeam),
      units: outUnits,
      projectiles: outProjectiles,
      effects,
      notices,
      fog: isFull ? null : encodeFog(fog[validTeam]),
    };
  }

  function getGameFilm() {
    const framesSource = filmFrames.length > 0 ? filmFrames : [buildFilmFrame()];
    return {
      v: PROTOCOL_VERSION,
      createdAt: new Date().toISOString(),
      config: { ...simConfig },
      names: [simOptions.names[0], simOptions.names[1]],
      winner,
      endReason,
      frames: framesSource.map((f) => ({
        tick: f.tick,
        clicksLeft: f.clicksLeft,
        scores: [f.scores[0], f.scores[1]],
        units: f.units.map((u) => ({ ...u })),
      })),
    };
  }

  function reset(newConfig, newOptions) {
    if (newConfig !== undefined) simConfig = normalizeConfig(newConfig);
    if (newOptions !== undefined) simOptions = normalizeOptions(newOptions);
    canFord = !simConfig.bridges;

    map = generateMap(simConfig.scenario, simConfig.seed, {
      bridges: simConfig.bridges,
      recyclers: simConfig.recyclers,
    });
    rng = createRng((simConfig.seed ^ 0x9E3779B9) >>> 0);
    tick = 0;
    playingTicks = 0;
    phase = PHASES.SETUP;
    winner = null;
    endReason = null;
    scores = [0, 0];
    ready = [false, false];
    clicksLeft = simConfig.clicks;
    lastQuarter = false;
    units = [];
    unitsById = new Map();
    projectiles = [];
    nextUnitId = 1;
    nextProjectileId = 1;
    nextDroneNum = [50, 50];

    comcenState = [0, 1].map((team) => ({
      missiles: getScenarioSide(simConfig.scenario, team).missiles,
      drones: getScenarioSide(simConfig.scenario, team).drones,
      stunned: false,
      stunProgress: 0,
      subsystems: { battle: 'ok', radar: 'ok', drone: 'ok' },
      repairProgress: { battle: 0, radar: 0, drone: 0 },
      revealTimer: 0,
      missileCd: 0,
      droneCd: 0,
    }));

    groupFormations = [new Map(), new Map()];
    deadQueue = [[], []];
    recyclerTimer = [0, 0];
    recyclerStatus = [0, 1].map((t) => (teamHasRecycler(t) ? 'active' : 'none'));
    kills = [0, 0];
    deathsByType = [
      { grunt: 0, rider: 0, boomer: 0, spy: 0 },
      { grunt: 0, rider: 0, boomer: 0, spy: 0 },
    ];

    fog = [new Uint8Array(TOTAL_TILES), new Uint8Array(TOTAL_TILES)];
    visibleEnemies = [new Set(), new Set()];
    spottedSpyBySpy = new Set();
    fogDirty = true;

    const simNow = () => tick * MS_PER_TICK;
    rateLimiters = [
      createRateLimiter(LIMITS.CMD_RATE_PER_SEC, 1000, simNow),
      createRateLimiter(LIMITS.CMD_RATE_PER_SEC, 1000, simNow),
    ];
    effectsBuf = { 0: [], 1: [], full: [] };
    noticesBuf = { 0: [], 1: [], full: [] };
    lastNoticeTick = new Map();
    filmFrames = [];
    aiReadyTick = simOptions.aiDifficulty === 'easy'
      ? 15
      : simOptions.aiDifficulty === 'medium'
        ? 15 + Math.floor(rng() * 3)
        : 15 + Math.floor(rng() * 5);
    aiSetupNudged = false;
    aiLaneIndex = 0;

    spawnTeams();
    updateFog();
    recordFilmFrame();
  }

  reset(initialConfig, initialOptions);

  return {
    get config() { return { ...simConfig }; },
    get map() { return map; },
    get tick() { return tick; },
    get phase() { return phase; },
    get winner() { return winner; },
    get endReason() { return endReason; },
    get scores() { return [scores[0], scores[1]]; },
    get ready() { return [ready[0], ready[1]]; },
    get clicksLeft() { return round3(clicksLeft); },
    get lastQuarter() { return lastQuarter; },
    get names() { return [simOptions.names[0], simOptions.names[1]]; },
    applyCommand,
    forfeit,
    step,
    getSnapshot,
    getGameFilm,
    reset,
  };
}
