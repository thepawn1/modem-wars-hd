// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Shared immutable game constants, scenarios, unit specs, and protocol limits for Modem Wars HD.

export const GRID_W = 48;
export const GRID_H = 48;
export const TACTICAL_VIEW_TILES = 11;

export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_INTERVAL_TICKS = 2; // 10 Hz over remote links
export const FILM_INTERVAL_TICKS = 5; // 4 Hz replay keyframes

export const SECONDS_PER_CLICK = 6; // Original Modem Wars: 10 clicks = 1 minute
export const DEFAULT_CLICKS = 60;
export const ALLOWED_CLICKS = Object.freeze([40, 60, 100, 180, 300]); // 4m, 6m, 10m, 18m, 30m
export const ALLOWED_COMSPEED = Object.freeze([1, 2, 3]);
export const ALLOWED_TERPTS = Object.freeze([1, 2]);
export const COMSPEED_MULT = Object.freeze({ 1: 1.0, 2: 1.28, 3: 1.55 });

export const TERRAIN = Object.freeze({
  CLEAR: 0,
  WOODS: 1,
  HILL1: 2,
  HILL2: 3,
  RIVER: 4,
  BRIDGE: 5,
  RECYCLER: 6,
});

// Note: RIVER passability depends on match config.bridges.
// Classic (bridges=false): fordable slow stream (RIVER_FORD_SPEED).
// Retro update (bridges=true): impassable off-bridge so bridges act as choke points.
export const RIVER_FORD_SPEED = 0.4;
export const RIVER_FORD_DMG_TAKEN = 1.15;

export const TERRAIN_MODS = Object.freeze({
  [TERRAIN.CLEAR]: Object.freeze({ speed: 1.0, elevation: 0, dmgTaken: 1.0, passable: true }),
  [TERRAIN.WOODS]: Object.freeze({ speed: 0.65, elevation: 0, dmgTaken: 0.75, passable: true }),
  [TERRAIN.HILL1]: Object.freeze({ speed: 0.8, elevation: 1, dmgTaken: 0.85, passable: true }),
  [TERRAIN.HILL2]: Object.freeze({ speed: 0.7, elevation: 2, dmgTaken: 0.75, passable: true }),
  [TERRAIN.RIVER]: Object.freeze({ speed: 0, elevation: -1, dmgTaken: 1.15, passable: false }),
  [TERRAIN.BRIDGE]: Object.freeze({ speed: 1.0, elevation: 0, dmgTaken: 1.1, passable: true }),
  [TERRAIN.RECYCLER]: Object.freeze({ speed: 0.95, elevation: 0, dmgTaken: 1.0, passable: true }),
});

export const UNIT_TYPE = Object.freeze({
  GRUNT: 'grunt',
  RIDER: 'rider',
  BOOMER: 'boomer',
  SPY: 'spy',
  COMCEN: 'comcen',
  DRONE: 'drone',
});

// Able-Baker phonetic battle groups matching original 1988 Modem Wars.
export const GROUPS = Object.freeze(['ALPHA', 'BAKER', 'CHARLIE', 'DELTA', 'EASY', 'FOX']);
export const GROUP_SHORT = Object.freeze({
  ALPHA: 'A',
  BAKER: 'B',
  CHARLIE: 'C',
  DELTA: 'D',
  EASY: 'E',
  FOX: 'F',
});
export const GROUP_FROM_SHORT = Object.freeze({
  A: 'ALPHA',
  B: 'BAKER',
  C: 'CHARLIE',
  D: 'DELTA',
  E: 'EASY',
  F: 'FOX',
});

// Six classic scenarios matching the original Modem Wars menu (including 50-unit Full War).
export const SCENARIOS = Object.freeze({
  scrimmage: Object.freeze({
    id: 'scrimmage',
    name: 'STANDARD SCRIMMAGE',
    shortName: 'SCRIMMAGE',
    description: 'Balanced mid-size combined-arms clash with mixed hills, woods, and central stream.',
    defaultClicks: 60,
    counts: Object.freeze({ grunt: 18, rider: 8, boomer: 4, spy: 2, comcen: 1 }),
    drones: 4,
    missiles: 12,
  }),
  qb_sneak: Object.freeze({
    id: 'qb_sneak',
    name: 'QB SNEAK',
    shortName: 'QB SNEAK',
    description: 'Dense woodland lanes and nimble escort squads built for stealth ComCen runs.',
    defaultClicks: 60,
    counts: Object.freeze({ grunt: 10, rider: 8, boomer: 2, spy: 3, comcen: 1 }),
    drones: 5,
    missiles: 10,
  }),
  face_off: Object.freeze({
    id: 'face_off',
    name: 'FACE OFF',
    shortName: 'FACE OFF',
    description: 'Open central river crossing with flanking hills for fast direct engagements.',
    defaultClicks: 100,
    counts: Object.freeze({ grunt: 18, rider: 8, boomer: 4, spy: 2, comcen: 1 }),
    drones: 3,
    missiles: 12,
  }),
  sluggers: Object.freeze({
    id: 'sluggers',
    name: 'SLUGGERS',
    shortName: 'SLUGGERS',
    description: 'Twin high ridges and heavy artillery divisions locked in an attrition duel.',
    defaultClicks: 100,
    counts: Object.freeze({ grunt: 22, rider: 4, boomer: 8, spy: 2, comcen: 1 }),
    drones: 3,
    missiles: 15,
  }),
  full_war: Object.freeze({
    id: 'full_war',
    name: 'STANDARD FULL WAR',
    shortName: 'FULL WAR',
    description: 'Maximum 50-unit force per side: 28 Grunts, 12 Riders, 6 Boomers, 3 Spies, ComCen 49.',
    defaultClicks: 300,
    counts: Object.freeze({ grunt: 28, rider: 12, boomer: 6, spy: 3, comcen: 1 }),
    drones: 5,
    missiles: 20,
  }),
  defender: Object.freeze({
    id: 'defender',
    name: 'DEFENDER',
    shortName: 'DEFENDER',
    description: 'Winding riverfront backed by ridge strongholds built for dug-in defense.',
    defaultClicks: 180,
    counts: Object.freeze({ grunt: 20, rider: 8, boomer: 6, spy: 2, comcen: 1 }),
    drones: 4,
    missiles: 16,
  }),
});

export const SCENARIO_IDS = Object.freeze(Object.keys(SCENARIOS));

export const UNIT_SPECS = Object.freeze({
  [UNIT_TYPE.GRUNT]: Object.freeze({
    type: UNIT_TYPE.GRUNT,
    label: 'GRUNT',
    role: 'INFANTRY WALKER',
    maxEnergy: 100,
    speed: 2.15,
    vision: 7.5,
    range: 5.5,
    minRange: 0,
    damage: 13,
    fireCooldown: 1.15,
    splashRadius: 0,
    projectileSpeed: 18,
    projectileKind: 'pulse',
    weaponLabel: 'PULSE CANNON',
    scoreKill: 4,
    radius: 0.34,
    stealthWoods: 0.55,
    flying: false,
    canDigIn: true,
    canBlitz: true,
    canCloak: true,
  }),
  [UNIT_TYPE.RIDER]: Object.freeze({
    type: UNIT_TYPE.RIDER,
    label: 'RIDER',
    role: 'FAST CAVALRY',
    maxEnergy: 75,
    speed: 3.65,
    vision: 8.5,
    range: 4.5,
    minRange: 0,
    damage: 10,
    fireCooldown: 0.9,
    splashRadius: 0,
    projectileSpeed: 20,
    projectileKind: 'bolt',
    weaponLabel: 'RAPID BOLTER',
    scoreKill: 5,
    radius: 0.32,
    stealthWoods: 0.65,
    flying: false,
    canDigIn: true,
    canBlitz: true,
    canCloak: true,
  }),
  [UNIT_TYPE.BOOMER]: Object.freeze({
    type: UNIT_TYPE.BOOMER,
    label: 'BOOMER',
    role: 'MOBILE ARTILLERY',
    maxEnergy: 80,
    speed: 1.35,
    vision: 6.0,
    range: 12.0,
    minRange: 2.8,
    damage: 30,
    vsBoomerMult: 0.45,
    fireCooldown: 2.85,
    splashRadius: 1.85,
    projectileSpeed: 11.5,
    projectileKind: 'shell',
    weaponLabel: 'SIEGE MORTAR',
    scoreKill: 7,
    radius: 0.4,
    stealthWoods: 0.75,
    flying: false,
    canDigIn: true,
    canBlitz: true,
    canCloak: true,
  }),
  [UNIT_TYPE.SPY]: Object.freeze({
    type: UNIT_TYPE.SPY,
    label: 'SPY',
    role: 'STEALTH RECON',
    maxEnergy: 100,
    speed: 3.4,
    vision: 14.0,
    range: 0,
    minRange: 0,
    damage: 0,
    fireCooldown: 0,
    splashRadius: 0,
    projectileSpeed: 0,
    projectileKind: 'none',
    weaponLabel: 'OPTICS ONLY',
    scoreKill: 6,
    radius: 0.3,
    stealthWoods: 0.6,
    flying: false,
    canDigIn: false,
    canBlitz: false,
    canCloak: false,
  }),
  [UNIT_TYPE.COMCEN]: Object.freeze({
    type: UNIT_TYPE.COMCEN,
    label: 'COMCEN',
    role: 'COMMAND CENTER',
    maxEnergy: 100,
    speed: 1.15,
    vision: 8.5,
    range: 0,
    minRange: 0,
    damage: 0,
    fireCooldown: 0,
    splashRadius: 0,
    projectileSpeed: 0,
    projectileKind: 'none',
    weaponLabel: 'RADAR/DRONE',
    scoreKill: 500,
    radius: 0.56,
    stealthWoods: 0.6,
    flying: false,
    canDigIn: false,
    canBlitz: false,
    canCloak: false,
  }),
  [UNIT_TYPE.DRONE]: Object.freeze({
    type: UNIT_TYPE.DRONE,
    label: 'DRONE',
    role: 'RECON/EMP UAV',
    maxEnergy: 20,
    speed: 5.8,
    vision: 7.5,
    range: 0,
    minRange: 0,
    damage: 20,
    fireCooldown: 0,
    splashRadius: 2.6,
    projectileSpeed: 0,
    projectileKind: 'none',
    weaponLabel: 'EMP STRIKE',
    scoreKill: 0,
    radius: 0.28,
    stealthWoods: 1.0,
    flying: true,
    canDigIn: false,
    canBlitz: false,
    canCloak: false,
  }),
});

export const STANCE = Object.freeze({
  NORMAL: 'normal',
  DIGGING: 'digging',
  DUG_IN: 'dug_in',
  BLITZ: 'blitz',
});

export const STANCE_VALUES = Object.freeze(Object.values(STANCE));

export const STANCE_RULES = Object.freeze({
  DIG_ENTER_SEC: 3.0,
  DIG_EXIT_SEC: 2.0,
  DIG_DMG_MULT: 0.62,
  BLITZ_SPEED_MULT: 1.45,
  BLITZ_DMG_MULT: 1.35,
  BLITZ_DRAIN_PER_SEC: 3.5,
  BLITZ_MIN_ENERGY: 15,
  CLOAK_SPOT_RADIUS: 2.2,
  CLOAK_UNCLOAK_SEC: 1.5,
  SPY_ADJACENT_SPOT_RADIUS: 1.4,
});

export const RADAR_SPEC = Object.freeze({
  radius: 18.0,
  droneAlertRadius: 22.0,
  sweepPeriodSec: 3.2,
});

export const MISSILE_SPEC = Object.freeze({
  range: 18.0,
  damage: 38,
  splashRadius: 1.65,
  interceptRadius: 1.45,
  speed: 24.0,
  cooldownSec: 0.9,
});

export const DRONE_SPEC = Object.freeze({
  maxFuel: 100,
  fuelDrainPerSec: 3.2, // ~31s flight time
  speed: 5.8,
  cooldownSec: 3.0,
  strikeRadius: 2.6,
  strikeMaxUnits: 4,
  unitDamage: 20,
  unitStunSec: 12.0,
  comcenDamage: 32,
  cameraTiles: 10,
});

export const COMCEN_RULES = Object.freeze({
  launchRevealSec: 10.0,
  unstunPerPulse: 18,
  subsystemRepairPerPulse: 25,
  energyPerPulse: 5,
  subsystems: Object.freeze(['battle', 'radar', 'drone']),
  comcenArmorMult: 0.42, // Tough armored hull scaled to 0..100 displayed energy
});

export const PASSIVE_REPAIR = Object.freeze({
  delayAfterDamageSec: 5.0,
  ratePerSec: 2.2,
  dugInRatePerSec: 3.0,
});

export const RECYCLER_RULES = Object.freeze({
  respawnSec: 20.0,
  blockRadius: 1.5,
});

export const CONSOLES = Object.freeze({
  BATTLE: 'battle',
  RADAR: 'radar',
  DRONE: 'drone',
  SUPPORT: 'support',
});

export const SUPPORT_TABS = Object.freeze({
  STATS: 'stats',
  REPAIR: 'repair',
  MISC: 'misc',
});

export const PHASES = Object.freeze({
  SETUP: 'setup',
  PLAYING: 'playing',
  ENDED: 'ended',
});

export const ACTIONS = Object.freeze({
  HOLD: 'hold',
  MOVE: 'move',
  ATTACK_MOVE: 'attack_move',
  ATTACK: 'attack',
  RETREAT: 'retreat',
});

export const ACTION_VALUES = Object.freeze(Object.values(ACTIONS));

export const END_REASONS = Object.freeze({
  COMCEN_DESTROYED: 'comcen_destroyed',
  COMCEN_TOUCHDOWN: 'comcen_touchdown',
  TIME_EXPIRED: 'time_expired',
  FORFEIT: 'forfeit',
});

// Canonical Y coordinates: Team 0 (Host) starts south (y > 24) and advances north (y -> 0).
// Team 1 (Client) starts north (y < 24) and advances south (y -> 48).
export const LINES = Object.freeze({
  P0_DEEP: 12,
  MIDLINE: 24,
  P1_DEEP: 36,
});

export const SCORING = Object.freeze({
  MIDLINE_UNIT: 5,
  MIDLINE_COMCEN: 40,
  DEEP_UNIT: 15,
  COMCEN_KNOCKOUT_FLOOR: 500,
});

export const PALETTE_IDS = Object.freeze(['ega', 'c64', 'cga']);
export const AI_DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard']);

export const PROTOCOL_VERSION = 1;

export const LIMITS = Object.freeze({
  MAX_MSG_BYTES: 262144,
  MAX_CMD_BYTES: 8192,
  MAX_CHAT_LEN: 120,
  MAX_IDS_PER_CMD: 60,
  MAX_CALLSIGN_LEN: 16,
  MAX_FILM_FRAMES: 3600,
  MAX_FILM_BYTES: 3_000_000,
  MAX_DIAL_CODE_LEN: 24576,
  MAX_SDP_LEN: 16384,
  MAX_ICE_SERVERS: 4,
  CMD_RATE_PER_SEC: 45,
  CHAT_RATE_PER_10S: 5,
  PING_INTERVAL_MS: 2000,
  STALE_PEER_MS: 18000,
  ICE_GATHER_TIMEOUT_MS: 3000,
  ROOM_CODE_LEN: 8,
  CUSTOM_SLOT_MAX: 20,
  CUSTOM_SLOT_RANGE: 8,
});

export const DEFAULT_STUN_URLS = Object.freeze([
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
]);

export const MSG = Object.freeze({
  HELLO: 'hello',
  WELCOME: 'welcome',
  START_MATCH: 'start_match',
  CMD: 'cmd',
  SNAPSHOT: 'snapshot',
  CHAT: 'chat',
  PING: 'ping',
  PONG: 'pong',
  REMATCH: 'rematch',
  FORFEIT: 'forfeit',
  FILM: 'film',
  CONFIG: 'config',
});

export const CMD = Object.freeze({
  ORDER: 'order',
  SETUP_MOVE: 'setup_move',
  SETUP_READY: 'setup_ready',
  ASSIGN_GROUP: 'assign_group',
  GROUP_OPTION: 'group_option',
  FORMATION: 'formation',
  LAUNCH_MISSILE: 'launch_missile',
  LAUNCH_DRONE: 'launch_drone',
  STEER_DRONE: 'steer_drone',
  DETONATE_DRONE: 'detonate_drone',
  REPAIR_PULSE: 'repair_pulse',
});

export const DEFAULT_MATCH_CONFIG = Object.freeze({
  scenario: 'scrimmage',
  clicks: DEFAULT_CLICKS,
  seed: 19880901,
  bridges: false, // Classic default: fordable rivers with no bridges. Toggle ON for retro-update bridges.
  recyclers: false, // Classic default: RECYCLER NONE.
  comSpeed: 1,
  terPts: 1,
});

export function getScenarioRoster(scenarioId) {
  const sc = SCENARIOS[scenarioId] || SCENARIOS.scrimmage;
  const c = sc.counts;
  const totalNonComcen = c.grunt + c.rider + c.boomer + c.spy;
  const comcenNum = totalNonComcen === 49 ? 49 : totalNonComcen;
  return [
    { type: UNIT_TYPE.GRUNT, count: c.grunt, startNum: 0 },
    { type: UNIT_TYPE.RIDER, count: c.rider, startNum: c.grunt },
    { type: UNIT_TYPE.BOOMER, count: c.boomer, startNum: c.grunt + c.rider },
    { type: UNIT_TYPE.SPY, count: c.spy, startNum: c.grunt + c.rider + c.boomer },
    { type: UNIT_TYPE.COMCEN, count: c.comcen, startNum: comcenNum },
  ];
}
