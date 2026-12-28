// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Strict runtime validation and sanitization for all peer messages, dial codes, map IDs, and game films.

import {
  ACTION_VALUES,
  AI_DIFFICULTIES,
  ALLOWED_CLICKS,
  LEGACY_CLICKS,
  ALLOWED_COMSPEED,
  ALLOWED_TERPTS,
  CMD,
  DEFAULT_MATCH_CONFIG,
  END_REASONS,
  GRID_H,
  GRID_W,
  GROUPS,
  GROUP_FROM_SHORT,
  LIMITS,
  MSG,
  PHASES,
  PROTOCOL_VERSION,
  SCENARIO_IDS,
  STANCE_VALUES,
  UNIT_TYPE,
} from './constants.js';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const CALLSIGN_ALLOWED_RE = /[^A-Z0-9 _.-]/g;
const UNIT_TYPE_SET = new Set(Object.values(UNIT_TYPE));
const ACTION_SET = new Set(ACTION_VALUES);
const STANCE_SET = new Set(STANCE_VALUES);
const GROUP_SET = new Set(GROUPS);
const SCENARIO_SET = new Set(SCENARIO_IDS);
// Current classic lengths plus legacy values so older films and configs still load.
const CLICKS_SET = new Set([...ALLOWED_CLICKS, ...LEGACY_CLICKS]);
const COMSPEED_SET = new Set(ALLOWED_COMSPEED);
const TERPTS_SET = new Set(ALLOWED_TERPTS);
const PHASE_SET = new Set(Object.values(PHASES));
const END_REASON_SET = new Set(Object.values(END_REASONS));
const DIFFICULTY_SET = new Set(AI_DIFFICULTIES);
const GROUP_OPTION_SET = new Set(['cloak', 'dig_in', 'blitz']);
const FORMATION_OP_SET = new Set(['sweep_left', 'sweep_right', 'reverse', 'custom']);
const REPAIR_TARGET_SET = new Set(['unstun', 'energy', 'battle', 'radar', 'drone']);
const SUBSYS_STATE_SET = new Set(['ok', 'damaged']);
const RECYCLER_STATE_SET = new Set(['none', 'active', 'blocked']);
const RADAR_KIND_SET = new Set(['unit', 'drone', 'spy', 'comcen']);
const ROOM_CODE_RE = /^[A-Z2-9]{3,4}-?[A-Z2-9]{4}$/;
const STUN_TURN_RE = /^(stuns?|turns?):[a-zA-Z0-9.-]+(:\d{1,5})?(\?transport=(udp|tcp))?$/;

// 32-char unambiguous Crockford-style alphabet for shareable 5-char MAP IDs (e.g. "1WVT=").
const MAP_ID_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTVWXY';
const MAP_ID_LOOKUP = new Map([...MAP_ID_ALPHABET].map((ch, i) => [ch, i]));

const textEncoder = new TextEncoder();

export function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function byteLength(str) {
  return textEncoder.encode(str).byteLength;
}

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function sanitizeText(value, maxLen = LIMITS.MAX_CHAT_LEN) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS_RE, '').trim().slice(0, maxLen);
}

export function sanitizeCallsign(value, fallback = 'COMMANDER') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .replace(CONTROL_CHARS_RE, '')
    .toUpperCase()
    .replace(CALLSIGN_ALLOWED_RE, '')
    .trim()
    .slice(0, LIMITS.MAX_CALLSIGN_LEN);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function normalizeGroupName(value) {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (GROUP_SET.has(upper)) return upper;
  if (Object.prototype.hasOwnProperty.call(GROUP_FROM_SHORT, upper)) {
    return GROUP_FROM_SHORT[upper];
  }
  return undefined;
}

export function seedToMapId(seed) {
  const n = (Number(seed) >>> 0);
  // 20-bit short code (4 chars) + trailing '=' for the classic 5-char look (e.g. 1WVT=),
  // preserving upper bits via fold if outside 20-bit, or full 25-bit if larger.
  const chars = [];
  let v = n >>> 0;
  for (let i = 0; i < 4; i += 1) {
    chars.push(MAP_ID_ALPHABET[v & 31]);
    v >>>= 5;
  }
  const hi = v & 31;
  const tail = hi === 0 ? '=' : MAP_ID_ALPHABET[hi];
  return chars.reverse().join('') + tail;
}

export function mapIdToSeed(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^0-9A-Z=]/g, '');
  if (!cleaned || cleaned.length > 10) return null;
  if (cleaned.length === 5) {
    let val = 0;
    let ok = true;
    for (let i = 0; i < 4; i += 1) {
      const idx = MAP_ID_LOOKUP.get(cleaned[i]);
      if (idx === undefined) { ok = false; break; }
      val = (val << 5) | idx;
    }
    const tail = cleaned[4];
    const hi = tail === '=' ? 0 : MAP_ID_LOOKUP.get(tail);
    if (ok && hi !== undefined) return ((hi << 20) | val) >>> 0;
    if (!/^\d{5}$/.test(cleaned)) return null;
  }
  if (/^\d{1,10}$/.test(cleaned)) {
    const parsed = Number(cleaned);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 0xFFFFFFFF) return parsed >>> 0;
    return null;
  }
  // Hash arbitrary 1..8 char alphanumeric map code deterministically via FNV-1a (masked to 25-bit).
  let h = 0x811c9dc5;
  for (let i = 0; i < cleaned.length; i += 1) {
    h ^= cleaned.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h & 0x01FFFFFF;
}

export function sanitizeRoomCode(value) {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(upper)) return null;
  const compact = upper.replace('-', '');
  if (compact.length === 8) return `${compact.slice(0, 4)}-${compact.slice(4)}`;
  return `${compact.slice(0, 3)}-${compact.slice(3)}`;
}

export function validateMatchConfig(raw) {
  if (!isPlainObject(raw)) return null;
  const scenario = typeof raw.scenario === 'string' && SCENARIO_SET.has(raw.scenario)
    ? raw.scenario
    : null;
  const clicks = Number.isInteger(raw.clicks) && CLICKS_SET.has(raw.clicks) ? raw.clicks : null;
  const seed = Number.isInteger(raw.seed) && raw.seed >= 0 && raw.seed <= 0xFFFFFFFF
    ? raw.seed
    : null;
  if (!scenario || !clicks || seed === null) return null;

  const bridges = typeof raw.bridges === 'boolean' ? raw.bridges : DEFAULT_MATCH_CONFIG.bridges;
  const recyclers = typeof raw.recyclers === 'boolean'
    ? raw.recyclers
    : DEFAULT_MATCH_CONFIG.recyclers;
  const comSpeed = Number.isInteger(raw.comSpeed) && COMSPEED_SET.has(raw.comSpeed)
    ? raw.comSpeed
    : DEFAULT_MATCH_CONFIG.comSpeed;
  const terPts = Number.isInteger(raw.terPts) && TERPTS_SET.has(raw.terPts)
    ? raw.terPts
    : DEFAULT_MATCH_CONFIG.terPts;

  return { scenario, clicks, seed, bridges, recyclers, comSpeed, terPts };
}

export function validateDifficulty(value) {
  return typeof value === 'string' && DIFFICULTY_SET.has(value) ? value : 'medium';
}

function validateUnitIds(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.MAX_IDS_PER_CMD) {
    return null;
  }
  const seen = new Set();
  const out = [];
  for (const id of raw) {
    if (!Number.isInteger(id) || id < 1 || id > 100000) return null;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function validateCoord(value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return clamp(value, 0.25, max - 0.25);
}

export function validateCommand(raw) {
  if (!isPlainObject(raw) || typeof raw.type !== 'string') return null;

  switch (raw.type) {
    case CMD.ORDER: {
      const unitIds = validateUnitIds(raw.unitIds);
      if (!unitIds || typeof raw.action !== 'string' || !ACTION_SET.has(raw.action)) return null;
      const out = { type: CMD.ORDER, unitIds, action: raw.action };
      if (raw.x !== undefined || raw.y !== undefined) {
        const x = validateCoord(raw.x, GRID_W);
        const y = validateCoord(raw.y, GRID_H);
        if (x === null || y === null) return null;
        out.x = x;
        out.y = y;
      } else if (raw.action === 'move' || raw.action === 'attack_move') {
        return null;
      }
      if (raw.targetId !== undefined) {
        if (!Number.isInteger(raw.targetId) || raw.targetId < 1 || raw.targetId > 100000) {
          return null;
        }
        out.targetId = raw.targetId;
      }
      if (raw.group !== undefined) {
        const g = normalizeGroupName(raw.group);
        if (g === undefined) return null;
        out.group = g;
      }
      if (raw.directUnit !== undefined) {
        out.directUnit = Boolean(raw.directUnit);
      }
      return out;
    }

    case CMD.SETUP_MOVE: {
      const unitIds = validateUnitIds(raw.unitIds);
      const x = validateCoord(raw.x, GRID_W);
      const y = validateCoord(raw.y, GRID_H);
      if (!unitIds || x === null || y === null) return null;
      const out = { type: CMD.SETUP_MOVE, unitIds, x, y };
      if (raw.group !== undefined) {
        const g = normalizeGroupName(raw.group);
        if (g === undefined) return null;
        out.group = g;
      }
      return out;
    }

    case CMD.SETUP_READY: {
      if (typeof raw.ready !== 'boolean') return null;
      return { type: CMD.SETUP_READY, ready: raw.ready };
    }

    case CMD.ASSIGN_GROUP: {
      const unitIds = validateUnitIds(raw.unitIds);
      if (!unitIds) return null;
      const g = normalizeGroupName(raw.group);
      if (g === undefined) return null;
      return { type: CMD.ASSIGN_GROUP, unitIds, group: g };
    }

    case CMD.GROUP_OPTION: {
      const group = normalizeGroupName(raw.group);
      if (!group) return null;
      if (typeof raw.option !== 'string' || !GROUP_OPTION_SET.has(raw.option)) return null;
      if (typeof raw.enabled !== 'boolean') return null;
      return { type: CMD.GROUP_OPTION, group, option: raw.option, enabled: raw.enabled };
    }

    case CMD.FORMATION: {
      const group = normalizeGroupName(raw.group);
      if (!group) return null;
      if (typeof raw.op !== 'string' || !FORMATION_OP_SET.has(raw.op)) return null;
      const out = { type: CMD.FORMATION, group, op: raw.op };
      if (raw.op === 'custom') {
        if (!Array.isArray(raw.slots) || raw.slots.length === 0 || raw.slots.length > LIMITS.CUSTOM_SLOT_MAX) {
          return null;
        }
        const slots = [];
        const seen = new Set();
        for (const s of raw.slots) {
          if (!isPlainObject(s)) return null;
          if (!Number.isInteger(s.id) || s.id < 1 || s.id > 100000 || seen.has(s.id)) return null;
          if (typeof s.dx !== 'number' || !Number.isFinite(s.dx)) return null;
          if (typeof s.dy !== 'number' || !Number.isFinite(s.dy)) return null;
          seen.add(s.id);
          slots.push({
            id: s.id,
            dx: clamp(s.dx, -LIMITS.CUSTOM_SLOT_RANGE, LIMITS.CUSTOM_SLOT_RANGE),
            dy: clamp(s.dy, -LIMITS.CUSTOM_SLOT_RANGE, LIMITS.CUSTOM_SLOT_RANGE),
          });
        }
        out.slots = slots;
      }
      return out;
    }

    case CMD.LAUNCH_MISSILE: {
      const x = validateCoord(raw.x, GRID_W);
      const y = validateCoord(raw.y, GRID_H);
      if (x === null || y === null) return null;
      return { type: CMD.LAUNCH_MISSILE, x, y };
    }

    case CMD.LAUNCH_DRONE: {
      const out = { type: CMD.LAUNCH_DRONE };
      if (raw.angle !== undefined) {
        if (typeof raw.angle !== 'number' || !Number.isFinite(raw.angle)) return null;
        out.angle = raw.angle;
      }
      return out;
    }

    case CMD.STEER_DRONE: {
      if (typeof raw.angle !== 'number' || !Number.isFinite(raw.angle)) return null;
      return { type: CMD.STEER_DRONE, angle: raw.angle };
    }

    case CMD.DETONATE_DRONE: {
      const out = { type: CMD.DETONATE_DRONE };
      if (raw.droneId !== undefined) {
        if (!Number.isInteger(raw.droneId) || raw.droneId < 1 || raw.droneId > 100000) return null;
        out.droneId = raw.droneId;
      }
      return out;
    }

    case CMD.REPAIR_PULSE: {
      if (typeof raw.target !== 'string' || !REPAIR_TARGET_SET.has(raw.target)) return null;
      return { type: CMD.REPAIR_PULSE, target: raw.target };
    }

    default:
      return null;
  }
}

function validateSnapshotUnit(u) {
  if (!isPlainObject(u)) return null;
  if (!Number.isInteger(u.id) || u.id < 1 || u.id > 100000) return null;
  if (u.team !== 0 && u.team !== 1) return null;
  if (typeof u.type !== 'string' || !UNIT_TYPE_SET.has(u.type)) return null;
  if (!Number.isFinite(u.x) || !Number.isFinite(u.y)) return null;
  if (!Number.isFinite(u.energy) || !Number.isFinite(u.maxEnergy)) return null;
  const action = typeof u.action === 'string' && ACTION_SET.has(u.action) ? u.action : 'hold';
  const stance = typeof u.stance === 'string' && STANCE_SET.has(u.stance) ? u.stance : 'normal';
  const group = normalizeGroupName(u.group === undefined ? null : u.group) ?? null;
  return {
    id: u.id,
    num: Number.isInteger(u.num) ? clamp(u.num, 0, 999) : 0,
    team: u.team,
    type: u.type,
    x: clamp(u.x, 0, GRID_W),
    y: clamp(u.y, 0, GRID_H),
    angle: Number.isFinite(u.angle) ? u.angle : 0,
    energy: clamp(u.energy, 0, 1000),
    maxEnergy: clamp(u.maxEnergy, 1, 1000),
    action,
    stance,
    cloaked: Boolean(u.cloaked),
    stunned: Boolean(u.stunned),
    reloading: Boolean(u.reloading),
    firing: Boolean(u.firing),
    healing: Boolean(u.healing),
    digPct: typeof u.digPct === 'number' && Number.isFinite(u.digPct) ? clamp(u.digPct, 0, 1) : 0,
    group,
    tx: typeof u.tx === 'number' && Number.isFinite(u.tx) ? clamp(u.tx, 0, GRID_W) : null,
    ty: typeof u.ty === 'number' && Number.isFinite(u.ty) ? clamp(u.ty, 0, GRID_H) : null,
    targetId: Number.isInteger(u.targetId) ? u.targetId : null,
    fuel: typeof u.fuel === 'number' && Number.isFinite(u.fuel) ? clamp(u.fuel, 0, 100) : null,
  };
}

function validateProjectile(p) {
  if (!isPlainObject(p)) return null;
  if (!Number.isInteger(p.id) || (p.team !== 0 && p.team !== 1)) return null;
  if (p.kind !== 'pulse' && p.kind !== 'bolt' && p.kind !== 'shell' && p.kind !== 'missile') {
    return null;
  }
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  if (!Number.isFinite(p.sx) || !Number.isFinite(p.sy)) return null;
  if (!Number.isFinite(p.tx) || !Number.isFinite(p.ty)) return null;
  return {
    id: p.id,
    team: p.team,
    kind: p.kind,
    x: clamp(p.x, 0, GRID_W),
    y: clamp(p.y, 0, GRID_H),
    sx: clamp(p.sx, 0, GRID_W),
    sy: clamp(p.sy, 0, GRID_H),
    tx: clamp(p.tx, 0, GRID_W),
    ty: clamp(p.ty, 0, GRID_H),
  };
}

function validateEffect(e) {
  if (!isPlainObject(e)) return null;
  if (e.kind !== 'hit' && e.kind !== 'blast' && e.kind !== 'kill' && e.kind !== 'ping' && e.kind !== 'stun') {
    return null;
  }
  if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return null;
  return {
    kind: e.kind,
    x: clamp(e.x, 0, GRID_W),
    y: clamp(e.y, 0, GRID_H),
    r: Number.isFinite(e.r) ? clamp(e.r, 0.2, 6) : 1,
    team: e.team === 0 || e.team === 1 ? e.team : 0,
  };
}

function validateRadarContact(c) {
  if (!isPlainObject(c)) return null;
  if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  if (typeof c.kind !== 'string' || !RADAR_KIND_SET.has(c.kind)) return null;
  if (c.team !== 0 && c.team !== 1) return null;
  return {
    x: clamp(c.x, 0, GRID_W),
    y: clamp(c.y, 0, GRID_H),
    kind: c.kind,
    team: c.team,
    blurry: Boolean(c.blurry),
  };
}

function validateComcenStatus(raw) {
  const def = {
    alive: false,
    x: GRID_W / 2,
    y: GRID_H / 2,
    energy: 0,
    maxEnergy: 100,
    stunned: false,
    stunProgress: 0,
    subsystems: { battle: 'ok', radar: 'ok', drone: 'ok' },
    repairProgress: { battle: 0, radar: 0, drone: 0 },
    missiles: 0,
    drones: 0,
    missileCd: 0,
    droneCd: 0,
    revealed: false,
  };
  if (!isPlainObject(raw)) return def;
  const sub = isPlainObject(raw.subsystems) ? raw.subsystems : {};
  const rep = isPlainObject(raw.repairProgress) ? raw.repairProgress : {};
  return {
    alive: Boolean(raw.alive),
    x: Number.isFinite(raw.x) ? clamp(raw.x, 0, GRID_W) : def.x,
    y: Number.isFinite(raw.y) ? clamp(raw.y, 0, GRID_H) : def.y,
    energy: Number.isFinite(raw.energy) ? clamp(raw.energy, 0, 1000) : 0,
    maxEnergy: Number.isFinite(raw.maxEnergy) ? clamp(raw.maxEnergy, 1, 1000) : 100,
    stunned: Boolean(raw.stunned),
    stunProgress: Number.isFinite(raw.stunProgress) ? clamp(raw.stunProgress, 0, 100) : 0,
    subsystems: {
      battle: SUBSYS_STATE_SET.has(sub.battle) ? sub.battle : 'ok',
      radar: SUBSYS_STATE_SET.has(sub.radar) ? sub.radar : 'ok',
      drone: SUBSYS_STATE_SET.has(sub.drone) ? sub.drone : 'ok',
    },
    repairProgress: {
      battle: Number.isFinite(rep.battle) ? clamp(rep.battle, 0, 100) : 0,
      radar: Number.isFinite(rep.radar) ? clamp(rep.radar, 0, 100) : 0,
      drone: Number.isFinite(rep.drone) ? clamp(rep.drone, 0, 100) : 0,
    },
    missiles: Number.isInteger(raw.missiles) ? clamp(raw.missiles, 0, 99) : 0,
    drones: Number.isInteger(raw.drones) ? clamp(raw.drones, 0, 99) : 0,
    missileCd: Number.isFinite(raw.missileCd) ? clamp(raw.missileCd, 0, 60) : 0,
    droneCd: Number.isFinite(raw.droneCd) ? clamp(raw.droneCd, 0, 60) : 0,
    revealed: Boolean(raw.revealed),
  };
}

function validateTeamStats(raw) {
  const def = { grunt: 0, rider: 0, boomer: 0, spy: 0, drones: 0, missiles: 0, kills: 0, recycler: 'none' };
  if (!isPlainObject(raw)) return def;
  return {
    grunt: Number.isInteger(raw.grunt) ? clamp(raw.grunt, 0, 99) : 0,
    rider: Number.isInteger(raw.rider) ? clamp(raw.rider, 0, 99) : 0,
    boomer: Number.isInteger(raw.boomer) ? clamp(raw.boomer, 0, 99) : 0,
    spy: Number.isInteger(raw.spy) ? clamp(raw.spy, 0, 99) : 0,
    drones: Number.isInteger(raw.drones) ? clamp(raw.drones, 0, 99) : 0,
    missiles: Number.isInteger(raw.missiles) ? clamp(raw.missiles, 0, 99) : 0,
    kills: Number.isInteger(raw.kills) ? clamp(raw.kills, 0, 999) : 0,
    recycler: RECYCLER_STATE_SET.has(raw.recycler) ? raw.recycler : 'none',
  };
}

export function validateSnapshot(raw) {
  if (!isPlainObject(raw)) return null;
  if (!Number.isInteger(raw.tick) || raw.tick < 0) return null;
  if (typeof raw.phase !== 'string' || !PHASE_SET.has(raw.phase)) return null;
  if (!Number.isFinite(raw.clicksLeft) || raw.clicksLeft < 0 || raw.clicksLeft > 1000) return null;
  if (!Array.isArray(raw.scores) || raw.scores.length !== 2) return null;
  if (!Array.isArray(raw.ready) || raw.ready.length !== 2) return null;
  if (!Array.isArray(raw.units) || raw.units.length > 220) return null;

  const units = [];
  for (const u of raw.units) {
    const vu = validateSnapshotUnit(u);
    if (!vu) return null;
    units.push(vu);
  }

  const projectiles = [];
  if (Array.isArray(raw.projectiles) && raw.projectiles.length <= 200) {
    for (const p of raw.projectiles) {
      const vp = validateProjectile(p);
      if (vp) projectiles.push(vp);
    }
  }

  const effects = [];
  if (Array.isArray(raw.effects) && raw.effects.length <= 120) {
    for (const e of raw.effects) {
      const ve = validateEffect(e);
      if (ve) effects.push(ve);
    }
  }

  const notices = [];
  if (Array.isArray(raw.notices) && raw.notices.length <= 16) {
    for (const n of raw.notices) {
      const clean = sanitizeText(n, 100);
      if (clean) notices.push(clean);
    }
  }

  const radarContacts = [];
  if (Array.isArray(raw.radarContacts) && raw.radarContacts.length <= 140) {
    for (const c of raw.radarContacts) {
      const vc = validateRadarContact(c);
      if (vc) radarContacts.push(vc);
    }
  }

  const winner = raw.winner === 0 || raw.winner === 1 || raw.winner === null ? raw.winner : null;
  const endReason = typeof raw.endReason === 'string' && END_REASON_SET.has(raw.endReason)
    ? raw.endReason
    : null;

  const comcen = validateComcenStatus(raw.comcen);
  const specials = {
    missiles: comcen.missiles,
    drones: comcen.drones,
    missileCd: comcen.missileCd,
    droneCd: comcen.droneCd,
  };

  let activeDrone = null;
  if (isPlainObject(raw.activeDrone) && Number.isInteger(raw.activeDrone.id)
      && Number.isFinite(raw.activeDrone.x) && Number.isFinite(raw.activeDrone.y)) {
    activeDrone = {
      id: raw.activeDrone.id,
      x: clamp(raw.activeDrone.x, 0, GRID_W),
      y: clamp(raw.activeDrone.y, 0, GRID_H),
      angle: Number.isFinite(raw.activeDrone.angle) ? raw.activeDrone.angle : 0,
      fuel: Number.isFinite(raw.activeDrone.fuel) ? clamp(raw.activeDrone.fuel, 0, 100) : 0,
    };
  }

  const stats = Array.isArray(raw.stats) && raw.stats.length === 2
    ? [validateTeamStats(raw.stats[0]), validateTeamStats(raw.stats[1])]
    : [validateTeamStats(null), validateTeamStats(null)];

  return {
    tick: raw.tick,
    phase: raw.phase,
    clicksLeft: raw.clicksLeft,
    lastQuarter: Boolean(raw.lastQuarter),
    scores: [clamp(Math.floor(raw.scores[0]), 0, 99999), clamp(Math.floor(raw.scores[1]), 0, 99999)],
    ready: [Boolean(raw.ready[0]), Boolean(raw.ready[1])],
    winner,
    endReason,
    comcen,
    specials,
    droneAlert: Boolean(raw.droneAlert),
    activeDrone,
    radarContacts,
    stats,
    units,
    projectiles,
    effects,
    notices,
    fog: typeof raw.fog === 'string' && raw.fog.length <= 6000 ? raw.fog : null,
  };
}

export function validateFilm(raw) {
  if (!isPlainObject(raw)) return { error: 'Film payload must be a JSON object.' };
  if (raw.v !== PROTOCOL_VERSION) return { error: 'Unsupported Game Film version.' };
  const config = validateMatchConfig(raw.config);
  if (!config) return { error: 'Invalid match configuration inside Game Film.' };
  if (!Array.isArray(raw.frames) || raw.frames.length === 0 || raw.frames.length > LIMITS.MAX_FILM_FRAMES) {
    return { error: 'Game Film frame count is empty or exceeds limit.' };
  }
  const names = Array.isArray(raw.names) && raw.names.length === 2
    ? [sanitizeCallsign(raw.names[0], 'ALPHA'), sanitizeCallsign(raw.names[1], 'BRAVO')]
    : ['ALPHA', 'BRAVO'];

  const frames = [];
  for (let i = 0; i < raw.frames.length; i += 1) {
    const f = raw.frames[i];
    if (!isPlainObject(f) || !Number.isInteger(f.tick) || !Array.isArray(f.units) || f.units.length > 220) {
      return { error: `Corrupt Game Film frame at index ${i}.` };
    }
    const units = [];
    for (const u of f.units) {
      const vu = validateSnapshotUnit(u);
      if (!vu) return { error: `Corrupt unit entry in frame ${i}.` };
      units.push(vu);
    }
    const scores = Array.isArray(f.scores) && f.scores.length === 2
      ? [clamp(Math.floor(f.scores[0]), 0, 99999), clamp(Math.floor(f.scores[1]), 0, 99999)]
      : [0, 0];
    frames.push({
      tick: Math.max(0, f.tick),
      clicksLeft: Number.isFinite(f.clicksLeft) ? clamp(f.clicksLeft, 0, 1000) : 0,
      scores,
      units,
    });
  }

  return {
    film: {
      v: PROTOCOL_VERSION,
      createdAt: sanitizeText(raw.createdAt || '', 40),
      config,
      names,
      winner: raw.winner === 0 || raw.winner === 1 ? raw.winner : null,
      endReason: typeof raw.endReason === 'string' && END_REASON_SET.has(raw.endReason)
        ? raw.endReason
        : null,
      frames,
    },
  };
}

export function validateEnvelope(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== PROTOCOL_VERSION || typeof raw.t !== 'string') return null;

  switch (raw.t) {
    case MSG.HELLO:
      return {
        v: PROTOCOL_VERSION,
        t: MSG.HELLO,
        callsign: sanitizeCallsign(raw.callsign, 'GUEST'),
      };

    case MSG.WELCOME: {
      const config = validateMatchConfig(raw.config);
      if (!config) return null;
      return {
        v: PROTOCOL_VERSION,
        t: MSG.WELCOME,
        callsign: sanitizeCallsign(raw.callsign, 'HOST'),
        config,
        hostReady: Boolean(raw.hostReady),
      };
    }

    case MSG.CONFIG: {
      const config = validateMatchConfig(raw.config);
      if (!config) return null;
      return { v: PROTOCOL_VERSION, t: MSG.CONFIG, config };
    }

    case MSG.START_MATCH: {
      const config = validateMatchConfig(raw.config);
      if (!config) return null;
      return { v: PROTOCOL_VERSION, t: MSG.START_MATCH, config };
    }

    case MSG.CMD: {
      const cmd = validateCommand(raw.cmd);
      if (!cmd) return null;
      return { v: PROTOCOL_VERSION, t: MSG.CMD, cmd };
    }

    case MSG.SNAPSHOT: {
      const snap = validateSnapshot(raw.snap);
      if (!snap) return null;
      return { v: PROTOCOL_VERSION, t: MSG.SNAPSHOT, snap };
    }

    case MSG.CHAT: {
      const text = sanitizeText(raw.text, LIMITS.MAX_CHAT_LEN);
      if (!text) return null;
      return { v: PROTOCOL_VERSION, t: MSG.CHAT, text };
    }

    case MSG.PING:
    case MSG.PONG: {
      if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts)) return null;
      return { v: PROTOCOL_VERSION, t: raw.t, ts: raw.ts };
    }

    case MSG.REMATCH:
      return { v: PROTOCOL_VERSION, t: MSG.REMATCH, accept: Boolean(raw.accept) };

    case MSG.FORFEIT:
      return { v: PROTOCOL_VERSION, t: MSG.FORFEIT };

    case MSG.FILM: {
      const res = validateFilm(raw.film);
      if (res.error) return null;
      return { v: PROTOCOL_VERSION, t: MSG.FILM, film: res.film };
    }

    default:
      return null;
  }
}

export function decodeEnvelope(rawText, maxBytes = LIMITS.MAX_MSG_BYTES) {
  if (typeof rawText !== 'string' || byteLength(rawText) > maxBytes) return null;
  try {
    const parsed = JSON.parse(rawText);
    return validateEnvelope(parsed);
  } catch {
    return null;
  }
}

export function encodeEnvelope(envelope) {
  return JSON.stringify({ v: PROTOCOL_VERSION, ...envelope });
}

export function validateDialPayload(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== PROTOCOL_VERSION) return null;
  if (raw.t !== 'offer' && raw.t !== 'answer') return null;
  if (typeof raw.sdp !== 'string' || raw.sdp.length < 40 || raw.sdp.length > LIMITS.MAX_SDP_LEN) {
    return null;
  }
  if (raw.sdp.includes('\u0000') || !raw.sdp.startsWith('v=0')) return null;
  if (!raw.sdp.includes('a=fingerprint:') || !raw.sdp.includes('a=ice-ufrag:')) return null;
  return {
    v: PROTOCOL_VERSION,
    t: raw.t,
    sdp: raw.sdp,
    cs: sanitizeCallsign(raw.cs || 'COMMANDER'),
  };
}

export function validateSignalingUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 256) return null;
  try {
    const parsed = new URL(trimmed);
    const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (parsed.protocol === 'https:') return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    if (parsed.protocol === 'http:' && isLoopback) {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

export function validateIceServerUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 180) return null;
  return STUN_TURN_RE.test(trimmed) ? trimmed : null;
}

export function createRateLimiter(maxEvents, windowMs, nowFn = () => Date.now()) {
  const timestamps = [];
  return {
    allow() {
      const now = nowFn();
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift();
      }
      if (timestamps.length >= maxEvents) return false;
      timestamps.push(now);
      return true;
    },
    reset() {
      timestamps.length = 0;
    },
  };
}
