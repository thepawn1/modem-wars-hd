// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Deterministic 180-degree rotationally symmetric map generator for Modem Wars HD.

import {
  GRID_H,
  GRID_W,
  GROUPS,
  SCENARIOS,
  TERRAIN,
  TERRAIN_MODS,
  UNIT_TYPE,
  getRecyclerTeams,
  getScenarioRoster,
} from './constants.js';

const TOTAL_TILES = GRID_W * GRID_H;
const HALF_W = GRID_W >> 1;
const HALF_H = GRID_H >> 1;

const WEDGE_GROUPS = Object.freeze([GROUPS[0], GROUPS[3], GROUPS[4]]); // ALPHA, DELTA, EASY
const RIDER_GROUPS = Object.freeze([GROUPS[1], GROUPS[2], GROUPS[5]]); // BAKER, CHARLIE, FOX

const WEDGE_APEXES = Object.freeze([
  Object.freeze({ x: 11.5, y: 30.5 }), // ALPHA (left)
  Object.freeze({ x: 24.0, y: 30.0 }), // DELTA (center)
  Object.freeze({ x: 36.5, y: 30.5 }), // EASY (right)
]);

// Crisp 1-3-5 forward chevron triangle for up to 9 Grunts (Team 0 faces north, -y).
const CHEVRON_SLOTS = Object.freeze([
  Object.freeze([0.0, 0.0]),
  Object.freeze([-1.6, 1.5]),
  Object.freeze([0.0, 1.5]),
  Object.freeze([1.6, 1.5]),
  Object.freeze([-3.2, 3.0]),
  Object.freeze([-1.6, 3.0]),
  Object.freeze([0.0, 3.0]),
  Object.freeze([1.6, 3.0]),
  Object.freeze([3.2, 3.0]),
]);

const RIDER_CENTERS = Object.freeze([
  Object.freeze({ x: 5.0, y: 36.0 }), // BAKER (left flank/rear)
  Object.freeze({ x: 24.0, y: 38.8 }), // CHARLIE (center rear)
  Object.freeze({ x: 43.0, y: 36.0 }), // FOX (right flank/rear)
]);

const RIDER_2X2_SLOTS = Object.freeze([
  Object.freeze([-0.85, -0.8]),
  Object.freeze([0.85, -0.8]),
  Object.freeze([-0.85, 0.8]),
  Object.freeze([0.85, 0.8]),
  Object.freeze([-0.85, 2.2]),
  Object.freeze([0.85, 2.2]),
]);

const FOUR_BRIDGE_SCENARIOS = new Set(['scrimmage', 'the_bomb', 'full_war', 'face_off']);

export function createRng(seed) {
  let state = (seed >>> 0);
  return function nextRandom() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function tileAt(map, tx, ty) {
  if (!map || !map.tiles) return TERRAIN.RIVER;
  const x = Math.floor(tx);
  const y = Math.floor(ty);
  if (!(x >= 0 && x < map.width && y >= 0 && y < map.height)) {
    return TERRAIN.RIVER;
  }
  return map.tiles[y * map.width + x];
}

export function isRotationallySymmetric(map) {
  if (!map || !(map.tiles instanceof Uint8Array)) return false;
  if (map.width <= 0 || map.height <= 0 || map.tiles.length !== map.width * map.height) {
    return false;
  }
  const { width, height, tiles } = map;
  for (let y = 0; y < height; y += 1) {
    const my = height - 1 - y;
    const row = y * width;
    const mrow = my * width;
    for (let x = 0; x < width; x += 1) {
      if (tiles[row + x] !== tiles[mrow + (width - 1 - x)]) {
        return false;
      }
    }
  }
  return true;
}

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mixSeed(seed, scenario) {
  let h = (seed >>> 0) ^ 0x811C9DC5;
  for (let i = 0; i < scenario.length; i += 1) {
    h ^= scenario.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

function makeValueNoise2D(rng, cellSize) {
  const gw = Math.ceil(GRID_W / cellSize) + 2;
  const gh = Math.ceil(GRID_H / cellSize) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i += 1) {
    grid[i] = rng();
  }
  return function sample(x, y) {
    const fx = x / cellSize;
    const fy = y / cellSize;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const sx = fx - x0;
    const sy = fy - y0;
    const ux = sx * sx * (3 - 2 * sx);
    const uy = sy * sy * (3 - 2 * sy);
    const n00 = grid[y0 * gw + x0];
    const n10 = grid[y0 * gw + x0 + 1];
    const n01 = grid[(y0 + 1) * gw + x0];
    const n11 = grid[(y0 + 1) * gw + x0 + 1];
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return nx0 + (nx1 - nx0) * uy;
  };
}

function setSym(tiles, x, y, val) {
  if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return;
  tiles[y * GRID_W + x] = val;
  tiles[(GRID_H - 1 - y) * GRID_W + (GRID_W - 1 - x)] = val;
}

function addSymmetricBlob(field, cx, cy, rx, ry, strength, noiseFn) {
  const pad = 2;
  const xMin = Math.max(0, Math.floor(cx - rx - pad));
  const xMax = Math.min(GRID_W - 1, Math.ceil(cx + rx + pad));
  const yMin = Math.max(0, Math.floor(cy - ry - pad));
  const yMax = Math.min(GRID_H - 1, Math.ceil(cy + ry + pad));
  for (let y = yMin; y <= yMax; y += 1) {
    for (let x = xMin; x <= xMax; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const warp = noiseFn ? (noiseFn(x, y) - 0.5) * 0.42 : 0;
      const d = Math.sqrt(dx * dx + dy * dy) + warp;
      if (d < 1.0) {
        const falloff = (1 - d) * (1 - d) * (1 + 2 * d);
        const add = strength * falloff;
        const i1 = y * GRID_W + x;
        const i2 = (GRID_H - 1 - y) * GRID_W + (GRID_W - 1 - x);
        if (i1 === i2) {
          field[i1] = Math.max(field[i1], add);
        } else {
          field[i1] += add;
          field[i2] += add;
        }
      }
    }
  }
}

function enforceTerracedHills(tiles) {
  // Demote any HILL2 whose 8-neighborhood contains a non-hill tile so crests stay terraced.
  const demote = [];
  for (let y = 0; y < GRID_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      if (tiles[y * GRID_W + x] !== TERRAIN.HILL2) continue;
      let surrounded = true;
      for (let dy = -1; dy <= 1 && surrounded; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= GRID_W || ny < 0 || ny >= GRID_H) {
            surrounded = false;
            break;
          }
          const nt = tiles[ny * GRID_W + nx];
          if (nt !== TERRAIN.HILL1 && nt !== TERRAIN.HILL2) {
            surrounded = false;
            break;
          }
        }
      }
      if (!surrounded) {
        demote.push(y * GRID_W + x);
      }
    }
  }
  for (let i = 0; i < demote.length; i += 1) {
    tiles[demote[i]] = TERRAIN.HILL1;
  }
}

function buildRiver(tiles, rng, { minRow, maxRow, jogChance, hasFourBridges, bridgesEnabled }) {
  // Pick bridge anchors unconditionally so terrain/river shape is identical with or without bridges.
  const leftBridgeStarts = hasFourBridges
    ? [randInt(rng, 7, 10), randInt(rng, 16, 18)]
    : [randInt(rng, 9, 13)];
  const hasCenterBridge = !hasFourBridges; // Center bridge spans x = 23, 24 (self-symmetric).

  const ry = new Int16Array(HALF_W);
  const isFlatBridgeZone = (x) => {
    if (hasCenterBridge && x >= HALF_W - 3) return true;
    for (let i = 0; i < leftBridgeStarts.length; i += 1) {
      const bx = leftBridgeStarts[i];
      if (x >= bx - 1 && x <= bx + 2) return true;
    }
    return false;
  };

  const seamFlatStart = hasCenterBridge ? HALF_W - 2 : HALF_W - 1;
  let cur = clampVal(randInt(rng, minRow, maxRow), minRow, maxRow);
  let hold = 0;
  for (let x = 0; x < HALF_W; x += 1) {
    if (x >= seamFlatStart) {
      cur = 23;
      ry[x] = cur;
      continue;
    }
    const distToSeam = seamFlatStart - x;
    if (distToSeam <= Math.abs(cur - 23)) {
      if (cur < 23) cur += 1;
      else if (cur > 23) cur -= 1;
      ry[x] = cur;
      continue;
    }
    if (isFlatBridgeZone(x)) {
      ry[x] = cur;
      continue;
    }
    if (hold > 0) {
      hold -= 1;
    } else if (rng() < jogChance) {
      const step = rng() < 0.5 ? -1 : 1;
      const next = cur + step;
      if (next >= minRow && next <= maxRow) {
        cur = next;
        hold = 2;
      }
    }
    ry[x] = cur;
  }

  // Paint continuous thin 4-connected river symmetrically across [0, HALF_W - 1].
  for (let x = 0; x < HALF_W; x += 1) {
    const r = ry[x];
    setSym(tiles, x, r, TERRAIN.RIVER);
    if (x > 0 && ry[x] !== ry[x - 1]) {
      const lo = Math.min(ry[x], ry[x - 1]);
      const hi = Math.max(ry[x], ry[x - 1]);
      for (let y = lo; y <= hi; y += 1) {
        setSym(tiles, x, y, TERRAIN.RIVER);
      }
    }
  }
  // Seam join between (23, 23) and mirrored (24, 24) so the barrier has no diagonal leak.
  setSym(tiles, HALF_W - 1, HALF_H, TERRAIN.RIVER);

  if (!bridgesEnabled) {
    return [];
  }

  const bridges = [];
  const carveBridge = (bx) => {
    let minY = GRID_H;
    let maxY = -1;
    for (let dx = 0; dx <= 1; dx += 1) {
      const col = bx + dx;
      for (let y = 16; y <= 31; y += 1) {
        if (tiles[y * GRID_W + col] === TERRAIN.RIVER) {
          setSym(tiles, col, y, TERRAIN.BRIDGE);
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    // Guarantee clean passable ramps immediately north and south of each bridge.
    if (minY <= maxY) {
      for (let dx = 0; dx <= 1; dx += 1) {
        const col = bx + dx;
        if (minY - 1 >= 0 && tiles[(minY - 1) * GRID_W + col] !== TERRAIN.BRIDGE) {
          setSym(tiles, col, minY - 1, TERRAIN.CLEAR);
        }
        if (maxY + 1 < GRID_H && tiles[(maxY + 1) * GRID_W + col] !== TERRAIN.BRIDGE) {
          setSym(tiles, col, maxY + 1, TERRAIN.CLEAR);
        }
      }
    }
    return minY <= maxY ? Math.floor((minY + maxY) / 2) : HALF_H - 1;
  };

  for (let i = 0; i < leftBridgeStarts.length; i += 1) {
    const bx = leftBridgeStarts[i];
    const ay = carveBridge(bx);
    bridges.push({ x: bx, y: ay });
    bridges.push({ x: GRID_W - 2 - bx, y: GRID_H - 1 - ay });
  }
  if (hasCenterBridge) {
    const ay = carveBridge(HALF_W - 1);
    bridges.push({ x: HALF_W - 1, y: ay });
  }

  bridges.sort((a, b) => a.x - b.x || a.y - b.y);
  return bridges;
}

function isPassable4Connected(tiles, sx, sy, gx, gy) {
  const visited = new Uint8Array(TOTAL_TILES);
  const queue = new Int16Array(TOTAL_TILES);
  let head = 0;
  let tail = 0;
  const start = sy * GRID_W + sx;
  const goal = gy * GRID_W + gx;
  if (!TERRAIN_MODS[tiles[start]].passable || !TERRAIN_MODS[tiles[goal]].passable) {
    return false;
  }
  visited[start] = 1;
  queue[tail++] = start;
  const dirs = [-1, 1, -GRID_W, GRID_W];
  while (head < tail) {
    const cur = queue[head++];
    if (cur === goal) return true;
    const cx = cur % GRID_W;
    const cy = (cur - cx) / GRID_W;
    for (let d = 0; d < 4; d += 1) {
      const nx = d === 0 ? cx - 1 : d === 1 ? cx + 1 : cx;
      const ny = d === 2 ? cy - 1 : d === 3 ? cy + 1 : cy;
      if (nx < 0 || nx >= GRID_W || ny < 0 || ny >= GRID_H) continue;
      const ni = cur + dirs[d];
      if (visited[ni] || !TERRAIN_MODS[tiles[ni]].passable) continue;
      visited[ni] = 1;
      queue[tail++] = ni;
    }
  }
  return false;
}

function clearComCenPads(tiles) {
  // Keep ComCen staging area around (24, 43) and symmetric mirror (24, 5) clear.
  for (let y = 41; y <= 44; y += 1) {
    for (let x = 22; x <= 25; x += 1) {
      setSym(tiles, x, y, TERRAIN.CLEAR);
    }
  }
}

function placeRecyclers(tiles, rng, teams = [true, true]) {
  // Clear 1 symmetric rear pad per team away from ComCen (x=24, y=43), then mark a RECYCLER tile
  // only for the teams that own one (DEFENDER gives the pad to side B alone).
  const rx = rng() < 0.5 ? randInt(rng, 14, 19) : randInt(rng, 28, 33);
  const ry = 42;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      setSym(tiles, rx + dx, ry + dy, TERRAIN.CLEAR);
    }
  }
  const pads = [
    { x: rx, y: ry, team: 0 },
    { x: GRID_W - 1 - rx, y: GRID_H - 1 - ry, team: 1 },
  ];
  const out = [];
  for (const pad of pads) {
    if (!teams[pad.team]) continue;
    tiles[pad.y * GRID_W + pad.x] = TERRAIN.RECYCLER;
    out.push(pad);
  }
  return out;
}

function splitThreeSymmetric(total) {
  const base = Math.floor(total / 3);
  const rem = total - base * 3;
  const out = [base, base, base];
  if (rem === 1) {
    out[1] += 1;
  } else if (rem === 2) {
    out[0] += 1;
    out[2] += 1;
  }
  return out;
}

function boomerOffsetsForCount(count) {
  if (count <= 0) return [];
  if (count === 1) return [[0.0, 4.8]];
  if (count === 2) return [[-1.4, 4.8], [1.4, 4.8]];
  if (count === 3) return [[-2.2, 4.8], [0.0, 4.8], [2.2, 4.8]];
  const out = [[-2.4, 4.8], [-0.8, 4.8], [0.8, 4.8], [2.4, 4.8]];
  for (let i = 4; i < count; i += 1) {
    out.push([((i - 4) - 0.5) * 1.8, 6.2]);
  }
  return out;
}

function isRiverForEitherMirror(map, x, y) {
  if (!map) return false;
  const t0 = tileAt(map, x, y);
  const mx = clampVal(GRID_W - x, 0, GRID_W - 1e-4);
  const my = clampVal(GRID_H - y, 0, GRID_H - 1e-4);
  const t1 = tileAt(map, mx, my);
  return t0 === TERRAIN.RIVER || t1 === TERRAIN.RIVER;
}

function placeSouthSafe(map, x, y) {
  const px = clampVal(Math.round(x * 100) / 100, 1.5, GRID_W - 1.5);
  let py = clampVal(Math.round(y * 100) / 100, HALF_H + 1.5, GRID_H - 1.5);
  while (isRiverForEitherMirror(map, px, py) && py < GRID_H - 1.5) {
    py = clampVal(Math.round((py + 1.0) * 100) / 100, HALF_H + 1.5, GRID_H - 1.5);
  }
  return { x: px, y: py };
}

// Build authentic Able-Baker combined-arms spawn coordinates for one team's roster, in
// getScenarioRoster() order and south-side (Team 0) orientation. The simulation rotates Team 1's
// layout 180 degrees via (GRID_W - x, GRID_H - y).
export function buildTeam0SpawnLayout(scenarioId, map = null, team = 0) {
  const roster = getScenarioRoster(scenarioId, team);
  const counts = {};
  const starts = {};
  for (let i = 0; i < roster.length; i += 1) {
    counts[roster[i].type] = roster[i].count;
    starts[roster[i].type] = roster[i].startNum;
  }

  const gCount = counts[UNIT_TYPE.GRUNT] || 0;
  const rCount = counts[UNIT_TYPE.RIDER] || 0;
  const bCount = counts[UNIT_TYPE.BOOMER] || 0;
  const sCount = counts[UNIT_TYPE.SPY] || 0;
  const cCount = counts[UNIT_TYPE.COMCEN] || 0;

  const layout = [];

  // 1. Grunts: up to 3 combined-arms chevron wedges (ALPHA, DELTA, EASY), up to 9 each.
  const mainGrunts = Math.min(gCount, 27);
  const wedgeG = splitThreeSymmetric(mainGrunts);
  const reserveGrunts = Math.max(0, gCount - 27);
  let gNum = starts[UNIT_TYPE.GRUNT];

  for (let w = 0; w < 3; w += 1) {
    const apex = WEDGE_APEXES[w];
    const group = WEDGE_GROUPS[w];
    for (let k = 0; k < wedgeG[w]; k += 1) {
      const [ox, oy] = CHEVRON_SLOTS[k];
      const pos = placeSouthSafe(map, apex.x + ox, apex.y + oy);
      layout.push({ type: UNIT_TYPE.GRUNT, num: gNum++, x: pos.x, y: pos.y, group });
    }
  }
  // Extra reserve Grunts (e.g. 28th Grunt in Full War) tuck behind center DELTA wedge.
  for (let k = 0; k < reserveGrunts; k += 1) {
    const apex = WEDGE_APEXES[1];
    const row = Math.floor(k / 3);
    const col = k % 3;
    const ox = col === 0 ? 0 : col === 1 ? -1.6 : 1.6;
    const oy = 6.3 + row * 1.3;
    const pos = placeSouthSafe(map, apex.x + ox, apex.y + oy);
    layout.push({ type: UNIT_TYPE.GRUNT, num: gNum++, x: pos.x, y: pos.y, group: WEDGE_GROUPS[1] });
  }

  // 2. Riders: 2x2 squads in BAKER, CHARLIE, FOX behind/flanking the wedges (4 each). Big cavalry
  // forces (FACE OFF's 28 Riders) overflow into the open chevron slots of the Grunt wedges.
  const wedgeFree = wedgeG.map((g) => (reserveGrunts > 0 ? 0 : CHEVRON_SLOTS.length - g));
  const overflowWanted = splitThreeSymmetric(Math.max(0, rCount - 12));
  const wedgeR = overflowWanted.map((n, w) => Math.min(n, wedgeFree[w]));
  const squadR = splitThreeSymmetric(rCount - wedgeR[0] - wedgeR[1] - wedgeR[2]);
  let rNum = starts[UNIT_TYPE.RIDER];
  for (let w = 0; w < 3; w += 1) {
    const apex = WEDGE_APEXES[w];
    const group = WEDGE_GROUPS[w];
    for (let k = 0; k < wedgeR[w]; k += 1) {
      const [ox, oy] = CHEVRON_SLOTS[wedgeG[w] + k];
      const pos = placeSouthSafe(map, apex.x + ox, apex.y + oy);
      layout.push({ type: UNIT_TYPE.RIDER, num: rNum++, x: pos.x, y: pos.y, group });
    }
  }
  for (let s = 0; s < 3; s += 1) {
    const center = RIDER_CENTERS[s];
    const group = RIDER_GROUPS[s];
    for (let k = 0; k < squadR[s]; k += 1) {
      const slot = RIDER_2X2_SLOTS[k] || [((k % 2) - 0.5) * 1.7, -0.8 + Math.floor(k / 2) * 1.5];
      const pos = placeSouthSafe(map, center.x + slot[0], center.y + slot[1]);
      layout.push({ type: UNIT_TYPE.RIDER, num: rNum++, x: pos.x, y: pos.y, group });
    }
  }

  // 3. Boomers: backed right behind each combined-arms wedge (ALPHA, DELTA, EASY).
  const wedgeB = splitThreeSymmetric(bCount);
  let bNum = starts[UNIT_TYPE.BOOMER];
  for (let w = 0; w < 3; w += 1) {
    const apex = WEDGE_APEXES[w];
    const group = WEDGE_GROUPS[w];
    const offsets = boomerOffsetsForCount(wedgeB[w]);
    for (let k = 0; k < offsets.length; k += 1) {
      const [ox, oy] = offsets[k];
      const pos = placeSouthSafe(map, apex.x + ox, apex.y + oy);
      layout.push({ type: UNIT_TYPE.BOOMER, num: bNum++, x: pos.x, y: pos.y, group });
    }
  }

  // 4. Spies: ungrouped forward recon spread just behind midfield (y ~ 27.5).
  let sNum = starts[UNIT_TYPE.SPY];
  const spyXs = sCount === 1
    ? [24.0]
    : sCount === 2
      ? [15.5, 32.5]
      : sCount === 3
        ? [12.5, 24.0, 35.5]
        : Array.from({ length: sCount }, (_, i) => 8.0 + (32.0 * i) / Math.max(1, sCount - 1));
  for (let k = 0; k < sCount; k += 1) {
    const pos = placeSouthSafe(map, spyXs[k], 27.5);
    layout.push({ type: UNIT_TYPE.SPY, num: sNum++, x: pos.x, y: pos.y, group: null });
  }

  // 5. ComCen: ungrouped in the rear at (24, 43).
  let cNum = starts[UNIT_TYPE.COMCEN];
  for (let k = 0; k < cCount; k += 1) {
    const pos = placeSouthSafe(map, 24.0 + k * 2.0, 43.0);
    layout.push({ type: UNIT_TYPE.COMCEN, num: cNum++, x: pos.x, y: pos.y, group: null });
  }

  return layout;
}

export function generateMap(scenarioId, seed, options = {}) {
  const scenario = typeof scenarioId === 'string' && Object.hasOwn(SCENARIOS, scenarioId)
    ? scenarioId
    : 'scrimmage';
  const opts = options && typeof options === 'object' ? options : {};
  const bridgesEnabled = Boolean(opts.bridges);
  const recyclersEnabled = Boolean(opts.recyclers);

  const normSeed = (seed >>> 0);
  const rng = createRng(mixSeed(normSeed, scenario));
  const noiseCoarse = makeValueNoise2D(rng, 7);
  const noiseFine = makeValueNoise2D(rng, 3.5);
  const warpNoise = (x, y) => 0.65 * noiseCoarse(x, y) + 0.35 * noiseFine(x, y);

  const tiles = new Uint8Array(TOTAL_TILES);
  const hillField = new Float32Array(TOTAL_TILES);
  const woodsField = new Float32Array(TOTAL_TILES);

  if (scenario === 'scrimmage' || scenario === 'the_bomb') {
    // Balanced terraced hills and scattered woods patches.
    addSymmetricBlob(hillField, randRange(rng, 6, 12), randRange(rng, 29, 34), 4.8, 3.4, 1.0, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 35, 41), randRange(rng, 28, 33), 4.8, 3.4, 0.95, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 20, 27), randRange(rng, 35, 39), 4.2, 2.9, 0.82, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 14, 21), randRange(rng, 27, 30), 3.6, 2.6, 0.72, warpNoise);
    for (let i = 0; i < 6; i += 1) {
      addSymmetricBlob(
        woodsField,
        randRange(rng, 4, GRID_W - 5),
        randRange(rng, 27, 43),
        randRange(rng, 2.6, 4.4),
        randRange(rng, 2.2, 3.6),
        0.95,
        warpNoise,
      );
    }
  } else if (scenario === 'full_war') {
    // Classic full-scale battlefield: balanced terraced hills and generous scattered woods.
    addSymmetricBlob(hillField, randRange(rng, 6, 12), randRange(rng, 29, 34), 5.2, 3.6, 1.05, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 35, 41), randRange(rng, 29, 34), 5.2, 3.6, 1.0, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 20, 27), randRange(rng, 34, 38), 4.6, 3.2, 0.88, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 13, 19), randRange(rng, 27, 31), 3.8, 2.8, 0.78, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 29, 34), randRange(rng, 36, 40), 4.0, 2.9, 0.78, warpNoise);
    for (let i = 0; i < 7; i += 1) {
      addSymmetricBlob(
        woodsField,
        randRange(rng, 4, GRID_W - 5),
        randRange(rng, 27, 43),
        randRange(rng, 2.8, 4.5),
        randRange(rng, 2.4, 3.8),
        0.95,
        warpNoise,
      );
    }
  } else if (scenario === 'qb_sneak') {
    // Dense woodland stealth lanes flanking central hills.
    const denseCenters = [
      [4, 28], [13, 27], [34, 27], [43, 28],
      [6, 34], [14, 34], [33, 34], [41, 34],
      [5, 40], [16, 40], [31, 40], [42, 40],
    ];
    for (let i = 0; i < denseCenters.length; i += 1) {
      const [bx, by] = denseCenters[i];
      addSymmetricBlob(
        woodsField,
        bx + randRange(rng, -1.6, 1.6),
        by + randRange(rng, -1.5, 1.5),
        randRange(rng, 3.6, 5.2),
        randRange(rng, 2.8, 4.2),
        1.15,
        warpNoise,
      );
    }
    // Central hills flanked by stealth lanes.
    addSymmetricBlob(hillField, randRange(rng, 19, 23), randRange(rng, 29, 33), 4.6, 3.4, 0.96, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 25, 29), randRange(rng, 33, 37), 4.4, 3.2, 0.9, warpNoise);
  } else if (scenario === 'face_off') {
    // Mostly open ground with flanking ridges.
    addSymmetricBlob(hillField, randRange(rng, 4, 8), randRange(rng, 28, 34), 4.6, 4.4, 0.95, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 39, 43), randRange(rng, 28, 34), 4.6, 4.4, 0.95, warpNoise);
    for (let i = 0; i < 3; i += 1) {
      addSymmetricBlob(
        woodsField,
        randRange(rng, 10, 37),
        randRange(rng, 28, 39),
        randRange(rng, 2.0, 2.8),
        randRange(rng, 1.8, 2.4),
        0.78,
        warpNoise,
      );
    }
  } else if (scenario === 'sluggers') {
    // Prominent twin HILL2 ridges bracketing a central valley (x ~ 19..28).
    addSymmetricBlob(hillField, randRange(rng, 9, 12), randRange(rng, 29, 33), 7.8, 5.2, 1.38, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 35, 38), randRange(rng, 29, 33), 7.8, 5.2, 1.38, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 7, 11), randRange(rng, 37, 40), 5.2, 3.4, 1.0, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 36, 40), randRange(rng, 37, 40), 5.2, 3.4, 1.0, warpNoise);
    for (let i = 0; i < 4; i += 1) {
      const side = i % 2 === 0 ? randRange(rng, 16, 19) : randRange(rng, 28, 32);
      addSymmetricBlob(woodsField, side, randRange(rng, 28, 41), 2.6, 2.4, 0.88, warpNoise);
    }
  } else {
    // 'defender': wide HILL2 ridge strongholds backing a winding central stream.
    addSymmetricBlob(hillField, randRange(rng, 12, 16), randRange(rng, 32, 35), 7.6, 4.4, 1.38, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 23, 25), randRange(rng, 33, 36), 6.8, 4.2, 1.32, warpNoise);
    addSymmetricBlob(hillField, randRange(rng, 31, 35), randRange(rng, 32, 35), 7.6, 4.4, 1.38, warpNoise);
    for (let i = 0; i < 5; i += 1) {
      addSymmetricBlob(
        woodsField,
        randRange(rng, 4, GRID_W - 5),
        randRange(rng, 28, 40),
        randRange(rng, 2.6, 3.8),
        randRange(rng, 2.2, 3.2),
        0.92,
        warpNoise,
      );
    }
  }

  // Classify tiles symmetrically from north half (y < HALF_H) using setSym.
  const hill1Thresh = 0.36;
  const hill2Thresh = scenario === 'sluggers' || scenario === 'defender' ? 0.68 : 0.74;
  const woodsThresh = scenario === 'qb_sneak' ? 0.32 : 0.42;
  for (let y = 0; y < HALF_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      const idx = y * GRID_W + x;
      const h = hillField[idx];
      const w = woodsField[idx];
      if (h >= hill2Thresh) {
        setSym(tiles, x, y, TERRAIN.HILL2);
      } else if (h >= hill1Thresh) {
        setSym(tiles, x, y, TERRAIN.HILL1);
      } else if (w >= woodsThresh) {
        setSym(tiles, x, y, TERRAIN.WOODS);
      }
    }
  }

  // Keep open central valley lane in 'sluggers'.
  if (scenario === 'sluggers') {
    for (let y = 0; y < HALF_H; y += 1) {
      for (let x = 21; x <= 26; x += 1) {
        const t = tiles[y * GRID_W + x];
        if (t === TERRAIN.HILL2) setSym(tiles, x, y, TERRAIN.HILL1);
        else if (t === TERRAIN.HILL1 && x >= 22 && x <= 25) setSym(tiles, x, y, TERRAIN.CLEAR);
      }
    }
  }

  // Keep subtle cleared movement lanes in 'qb_sneak'.
  if (scenario === 'qb_sneak') {
    const laneXs = [9, 23, 24, 38];
    for (let y = 0; y < HALF_H; y += 1) {
      for (let i = 0; i < laneXs.length; i += 1) {
        const lx = laneXs[i];
        if (tiles[y * GRID_W + lx] === TERRAIN.WOODS) {
          setSym(tiles, lx, y, TERRAIN.CLEAR);
        }
      }
    }
  }

  const isWinding = scenario === 'defender';
  const bridges = buildRiver(tiles, rng, {
    minRow: isWinding ? 21 : 22,
    maxRow: isWinding ? 25 : 24,
    jogChance: isWinding ? 0.55 : scenario === 'face_off' ? 0.22 : 0.32,
    hasFourBridges: FOUR_BRIDGE_SCENARIOS.has(scenario),
    bridgesEnabled,
  });

  clearComCenPads(tiles);
  const recyclers = recyclersEnabled ? placeRecyclers(tiles, rng, getRecyclerTeams(scenario)) : [];
  enforceTerracedHills(tiles);

  // Defensive connectivity guarantee across the midfield river when bridges are enabled.
  if (bridgesEnabled && !isPassable4Connected(tiles, 24, 43, 23, 4)) {
    let added = false;
    for (let y = 16; y <= 31; y += 1) {
      if (tiles[y * GRID_W + 23] === TERRAIN.RIVER) {
        setSym(tiles, 23, y, TERRAIN.BRIDGE);
        added = true;
      }
      if (tiles[y * GRID_W + 24] === TERRAIN.RIVER) {
        setSym(tiles, 24, y, TERRAIN.BRIDGE);
        added = true;
      }
    }
    if (added && !bridges.some((b) => b.x === 23)) {
      bridges.push({ x: 23, y: 23 });
      bridges.sort((a, b) => a.x - b.x || a.y - b.y);
    }
    enforceTerracedHills(tiles);
  }

  let riverTiles = 0;
  for (let i = 0; i < TOTAL_TILES; i += 1) {
    if (tiles[i] === TERRAIN.RIVER) riverTiles += 1;
  }

  return {
    scenario,
    seed: normSeed,
    bridgesEnabled,
    recyclersEnabled,
    width: GRID_W,
    height: GRID_H,
    tiles,
    recyclers,
    bridges,
    riverTiles,
  };
}
