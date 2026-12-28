// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Authentic 1988 Commodore 64 VIC-II renderer for Modem Wars HD.
// Every pixel rendered in C64 mode uses strictly the 16 opaque Colodore/Pepto
// VIC-II colors via integer-pixel virtual buffers and nearest-neighbor blits.

import { C64_GLYPHS, drawC64Text, measureC64Text } from './c64_font.js';
import {
  ACTIONS,
  GRID_H,
  GRID_W,
  GROUP_SHORT,
  LINES,
  MISSILE_SPEC,
  PHASES,
  SCENARIOS,
  STANCE,
  TACTICAL_VIEW_TILES,
  TERRAIN,
  UNIT_SPECS,
  UNIT_TYPE,
} from './constants.js';

export const VIC = Object.freeze({
  BLACK: '#000000',
  WHITE: '#ffffff',
  RED: '#813338',
  CYAN: '#75cec8',
  PURPLE: '#8e3c97',
  GREEN: '#56ac4d',
  BLUE: '#2e2c9b',
  YELLOW: '#d8e272',
  ORANGE: '#8e5029',
  BROWN: '#553800',
  LIGHT_RED: '#c46c71',
  DARK_GREY: '#4a4a4a',
  GREY: '#7b7b7b',
  LIGHT_GREEN: '#a9ff9f',
  LIGHT_BLUE: '#706deb',
  LIGHT_GREY: '#b2b2b2',
});

const TITLE_W = 320;
const TITLE_H = 200;
const TITLE_HORIZON_Y = 122;
const STRAT_TILE_PX = 4;
const STRAT_SIZE = GRID_W * STRAT_TILE_PX; // 192x192
const TAC_TILE_PX = 16;
const TEL_W = 256;
const SECTOR_COLS = 'ABCDEFGH';

const TERRAIN_TAGS = Object.freeze({
  [TERRAIN.CLEAR]: 'CLEAR',
  [TERRAIN.WOODS]: 'WOODS',
  [TERRAIN.HILL1]: 'HILL+1',
  [TERRAIN.HILL2]: 'HILL+2',
  [TERRAIN.RIVER]: 'RIVER',
  [TERRAIN.BRIDGE]: 'BRIDGE',
  [TERRAIN.RECYCLER]: 'RECYCLER',
});

const MODE_BANNERS = Object.freeze({
  dest: Object.freeze({ text: 'SETTING DESTINATION', bg: VIC.YELLOW, fg: VIC.BLACK }),
  attack: Object.freeze({ text: 'TARGET ATTACK', bg: VIC.RED, fg: VIC.WHITE }),
  missile: Object.freeze({ text: 'AIMING MISSILE', bg: VIC.RED, fg: VIC.WHITE }),
  drone: Object.freeze({ text: 'DEPLOY DRONE', bg: VIC.YELLOW, fg: VIC.BLACK }),
  setup_place: Object.freeze({ text: 'PLACE FORMATION', bg: VIC.YELLOW, fg: VIC.BLACK }),
});

// Compact 3x5 uppercase/digit bitmap font for tiny yard-line and group markers.
const FONT_3X5 = Object.freeze({
  0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '###', '..#', '###'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '..#', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'],
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '###'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '###'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#.#', '###', '###', '#.#', '#.#'],
  N: ['###', '#.#', '#.#', '#.#', '#.#'],
  O: ['###', '#.#', '#.#', '#.#', '###'],
  P: ['###', '#.#', '###', '#..', '#..'],
  Q: ['###', '#.#', '#.#', '###', '..#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '###', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#.#', '#.#', '###', '###', '#.#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###'],
  '-': ['...', '...', '###', '...', '...'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  '/': ['..#', '..#', '.#.', '#..', '#..'],
  ':': ['...', '.#.', '...', '.#.', '...'],
  '!': ['.#.', '.#.', '.#.', '...', '.#.'],
  ' ': ['...', '...', '...', '...', '...'],
});

// ============================================================================
// HAND-CRAFTED 16x16 TOP-DOWN UNIT BITMAPS (facing North; rotated by 90 deg)
// Legend: '.' transparent, '#' primary, '+' highlight, 'o' outline, '!' accent
// ============================================================================

const SPRITE_PAL_FRIENDLY = Object.freeze({
  '#': VIC.BLUE,
  '+': VIC.LIGHT_BLUE,
  o: VIC.BLACK,
  '!': VIC.WHITE,
});

const SPRITE_PAL_ENEMY = Object.freeze({
  '#': VIC.RED,
  '+': VIC.LIGHT_RED,
  o: VIC.BLACK,
  '!': VIC.YELLOW,
});

const SPRITE_PAL_SELECTED = Object.freeze({
  '#': VIC.YELLOW,
  '+': VIC.WHITE,
  o: VIC.ORANGE,
  '!': VIC.WHITE,
});

const SPRITE_PAL_DRONE_FRIENDLY_A = Object.freeze({
  '#': VIC.BLUE,
  '+': VIC.LIGHT_BLUE,
  o: VIC.BLACK,
  '!': VIC.YELLOW,
});

const SPRITE_PAL_DRONE_FRIENDLY_B = Object.freeze({
  '#': VIC.BLUE,
  '+': VIC.LIGHT_BLUE,
  o: VIC.BLACK,
  '!': VIC.LIGHT_RED,
});

const SPRITE_PAL_DRONE_ENEMY_A = Object.freeze({
  '#': VIC.RED,
  '+': VIC.LIGHT_RED,
  o: VIC.BLACK,
  '!': VIC.YELLOW,
});

const SPRITE_PAL_DRONE_ENEMY_B = Object.freeze({
  '#': VIC.RED,
  '+': VIC.LIGHT_RED,
  o: VIC.BLACK,
  '!': VIC.WHITE,
});

export const C64_SPRITES = Object.freeze({
  [UNIT_TYPE.GRUNT]: Object.freeze([
    Object.freeze([
      '......oooo......',
      '......o++o......',
      '......o##o......',
      '......o+#o......',
      '....ooo##ooo....',
      '...o++####++o...',
      '..o++##!!##++o..',
      '.o+#+######+#+o.',
      '.o#o########o#o.',
      '.o############o.',
      '.o#o#+####+#o#o.',
      '.o+##########+o.',
      '..o+########+o..',
      '...oo######oo...',
      '..o#oooooooo#o..',
      '..oo........oo..',
    ]),
    Object.freeze([
      '......oooo......',
      '......o++o......',
      '......o##o......',
      '......o+#o......',
      '....ooo##ooo....',
      '...o++####++o...',
      '..o++##!!##++o..',
      '.o+#+######+#+o.',
      '.o############o.',
      '.o#o########o#o.',
      '.o##+######+##o.',
      '.o#o########o#o.',
      '..o+########+o..',
      '...oo######oo...',
      '...oooooooooo...',
      '................',
    ]),
  ]),
  [UNIT_TYPE.RIDER]: Object.freeze([
    Object.freeze([
      '.oo..........oo.',
      'o+oo........oo+o',
      '.oo#o......o#oo.',
      '..oo#o.oo.o#oo..',
      '...o+#o++o#+o...',
      '....oo+##+oo....',
      '....o#!##!#o....',
      '...o+######+o...',
      '...o########o...',
      '....o+####+o....',
      '...oo######oo...',
      '..o#ooo##ooo#o..',
      '.o#oo..oo..oo#o.',
      'o+o..........o+o',
      '.oo..........oo.',
      '................',
    ]),
    Object.freeze([
      '.oo.............',
      'o+oo.........oo.',
      '.oo#o.......o+oo',
      '..oo#o.oo..o#oo.',
      '...o+#o++oo#+o..',
      '....oo+##+ooo...',
      '....o#!##!#o....',
      '...o+######+o...',
      '...o########o...',
      '....o+####+o....',
      '...oo######oo...',
      '.oo#ooo##oo#oo..',
      'o+oo...oo...o#o.',
      '.oo..........o+o',
      '..............oo',
      '................',
    ]),
  ]),
  [UNIT_TYPE.BOOMER]: Object.freeze([
    Object.freeze([
      '.....oooooo.....',
      '.....o++++o.....',
      '......o##o......',
      'oooo..o++o..oooo',
      'o#o#ooo##ooo#o#o',
      'o###o++++++o###o',
      'o#o#o+####+o#o#o',
      'o###o+#oo#+o###o',
      'o#o#o+#!!#+o#o#o',
      'o###o+####+o###o',
      'o#o#o######o#o#o',
      'o###oo####oo###o',
      'o#o#o+####+o#o#o',
      'o###o######o###o',
      'oooooooooooooooo',
      '................',
    ]),
    Object.freeze([
      '.....oooooo.....',
      '.....o++++o.....',
      '......o##o......',
      'oooo..o++o..oooo',
      'o###ooo##ooo###o',
      'o#o#o++++++o#o#o',
      'o###o+####+o###o',
      'o#o#o+#oo#+o#o#o',
      'o###o+#!!#+o###o',
      'o#o#o+####+o#o#o',
      'o###o######o###o',
      'o#o#oo####oo#o#o',
      'o###o+####+o###o',
      'o#o#o######o#o#o',
      'oooooooooooooooo',
      '................',
    ]),
    Object.freeze([
      '................',
      '................',
      '.....oooooo.....',
      'ooooo+!!!!+ooooo',
      'o#o#ooo##ooo#o#o',
      'o###o++++++o###o',
      'o#o#o+####+o#o#o',
      'o###o+#oo#+o###o',
      'o#o#o+#!!#+o#o#o',
      'o###o+####+o###o',
      'o#o#o######o#o#o',
      'o###oo####oo###o',
      'o#o#o+####+o#o#o',
      'o###o######o###o',
      'oooooooooooooooo',
      '................',
    ]),
  ]),
  [UNIT_TYPE.SPY]: Object.freeze([
    Object.freeze([
      '................',
      '.ooo........ooo.',
      '.o!o........o!o.',
      '.o+oo......oo+o.',
      '..oo#o....o#oo..',
      '....o+o..o+o....',
      '.....o#oo#o.....',
      '......o##o......',
      '.....o#!!#o.....',
      '......o##o......',
      '......o##o......',
      '......o++o......',
      '......oooo......',
      '......o!!o......',
      '......oooo......',
      '................',
    ]),
    Object.freeze([
      '................',
      '.ooo........ooo.',
      '.o+o........o+o.',
      '.o!oo......oo!o.',
      '..oo#o....o#oo..',
      '....o+o..o+o....',
      '.....o#oo#o.....',
      '......o##o......',
      '.....o#++#o.....',
      '......o##o......',
      '......o##o......',
      '......o++o......',
      '......oooo......',
      '......o++o......',
      '......oooo......',
      '................',
    ]),
  ]),
  [UNIT_TYPE.COMCEN]: Object.freeze([
    Object.freeze([
      '....oooooooo....',
      '...o++++++++o...',
      '..oo##!++!##oo..',
      '.ooo########ooo.',
      'o#oo+######+oo#o',
      'o##o+##oo##+o##o',
      'o#oo#+!++!+#oo#o',
      'o##o#+####+#o##o',
      'o#oo#+####+#oo#o',
      'o##o+##++##+o##o',
      'o#oo+######+oo#o',
      'o##oo######oo##o',
      '.ooo++####++ooo.',
      '...oo+####+oo...',
      '...o.oooooo.o...',
      '...!........!...',
    ]),
    Object.freeze([
      '....oooooooo....',
      '...o++++++++o...',
      '..oo##+!!+##oo..',
      '.ooo########ooo.',
      'o#oo+######+oo#o',
      'o##o+##oo##+o##o',
      'o#oo#++!!++#oo#o',
      'o##o#+!###+#o##o',
      'o#oo#+####+#oo#o',
      'o##o+##++##+o##o',
      'o#oo+######+oo#o',
      'o##oo######oo##o',
      '.ooo++####++ooo.',
      '...oo+####+oo...',
      '...o.oooooo.o...',
      '...o........o...',
    ]),
  ]),
  [UNIT_TYPE.DRONE]: Object.freeze([
    Object.freeze([
      '................',
      '.+++........+++.',
      '..o...oooo...o..',
      '...o.o++++o.o...',
      '....oo####oo....',
      '...o+#oooo#+o...',
      '..o+#o####o#+o..',
      '..o##o#!!#o##o..',
      '..o##o#!!#o##o..',
      '..o+#o####o#+o..',
      '...o+#oooo#+o...',
      '....oo####oo....',
      '...o.o++++o.o...',
      '..o...oooo...o..',
      '.+++........+++.',
      '................',
    ]),
    Object.freeze([
      '..+..........+..',
      '..+..........+..',
      '..o...oooo...o..',
      '...o.o++++o.o...',
      '....oo####oo....',
      '...o+#oooo#+o...',
      '..o+#o####o#+o..',
      '..o##o#!!#o##o..',
      '..o##o#!!#o##o..',
      '..o+#o####o#+o..',
      '...o+#oooo#+o...',
      '....oo####oo....',
      '...o.o++++o.o...',
      '..o...oooo...o..',
      '..+..........+..',
      '..+..........+..',
    ]),
  ]),
});

// ============================================================================
// HAND-CRAFTED 16x12 1-BIT 3-VIEW TELEMETRY BLUEPRINTS
// Legend: '.' background (ORANGE), '#' YELLOW ink, '+' WHITE accent
// ============================================================================

export const C64_BLUEPRINTS = Object.freeze({
  [UNIT_TYPE.GRUNT]: Object.freeze({
    front: Object.freeze([
      '................',
      '.....######.....',
      '....##++++##....',
      '...##########...',
      '...####++####...',
      '..#####++#####..',
      '..#.########.#..',
      '..############..',
      '..##.######.##..',
      '.##############.',
      '.####......####.',
      '................',
    ]),
    side: Object.freeze([
      '................',
      '....######......',
      '...##++++##.....',
      '..#########++...',
      '..##############',
      '..#########.....',
      '.##########.....',
      '.####..####.....',
      '.###....###.....',
      '####....####....',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '.......##.......',
      '......####......',
      '......####......',
      '....########....',
      '...##++++++##...',
      '..#.########.#..',
      '..####++++####..',
      '..#.########.#..',
      '...##########...',
      '....########....',
      '.....######.....',
      '................',
    ]),
  }),
  [UNIT_TYPE.RIDER]: Object.freeze({
    front: Object.freeze([
      '................',
      '................',
      '......####......',
      '....########....',
      '...##+#++#+##...',
      '..#.########.#..',
      '.##..######..##.',
      '.#..#..##..#..#.',
      '##.#........#.##',
      '#..#........#..#',
      '................',
      '................',
    ]),
    side: Object.freeze([
      '................',
      '................',
      '.....######.....',
      '...##########...',
      '..#########+##..',
      '..#.########.#..',
      '.#.#..####..#.#.',
      '##..#......#..##',
      '#...#......#...#',
      '................',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '.##..........##.',
      '..##........##..',
      '...##.####.##...',
      '....########....',
      '....#+#++#+#....',
      '....########....',
      '....########....',
      '....########....',
      '...##.####.##...',
      '..##........##..',
      '.##..........##.',
      '................',
    ]),
  }),
  [UNIT_TYPE.BOOMER]: Object.freeze({
    front: Object.freeze([
      '................',
      '....########....',
      '...##########...',
      '...###++++###...',
      '...####++####...',
      '.##############.',
      '.###.######.###.',
      '.###.######.###.',
      '.###.######.###.',
      '.###.######.###.',
      '.###........###.',
      '................',
    ]),
    side: Object.freeze([
      '................',
      '...........++++#',
      '........#######.',
      '...########.....',
      '..##########....',
      '.############...',
      '##############..',
      '##############..',
      '##+#+##+#+##+#..',
      '.############...',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '.....++++++.....',
      '......####......',
      '####..####..####',
      '####.######.####',
      '####.++++++.####',
      '################',
      '####.##++##.####',
      '################',
      '################',
      '####.######.####',
      '################',
      '................',
    ]),
  }),
  [UNIT_TYPE.SPY]: Object.freeze({
    front: Object.freeze([
      '................',
      '..+..........+..',
      '..#..........#..',
      '..##........##..',
      '...###++++###...',
      '.....######.....',
      '......####......',
      '.....##..##.....',
      '....##....##....',
      '...###....###...',
      '................',
      '................',
    ]),
    side: Object.freeze([
      '................',
      '............+...',
      '...........##...',
      '..........##....',
      '....######......',
      '...##++++###....',
      '....######......',
      '...##....##.....',
      '..##......##....',
      '.###......###...',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '.++..........++.',
      '.##..........##.',
      '..##........##..',
      '...##......##...',
      '....###..###....',
      '.....##++##.....',
      '......####......',
      '......####......',
      '......####......',
      '.....######.....',
      '.....##++##.....',
      '................',
    ]),
  }),
  [UNIT_TYPE.COMCEN]: Object.freeze({
    front: Object.freeze([
      '..+..........+..',
      '..#...####...#..',
      '..#..######..#..',
      '..############..',
      '.###++++++++###.',
      '.##############.',
      '################',
      '###..######..###',
      '################',
      '.####.####.####.',
      '................',
      '................',
    ]),
    side: Object.freeze([
      '...+....+.......',
      '...#....#.......',
      '...######.......',
      '..#########.....',
      '.#########++#...',
      '.############...',
      '##############..',
      '##############..',
      '###.######.###..',
      '.############...',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '....########....',
      '...##########...',
      '..###++++++###..',
      '.##############.',
      '.###+##++##+###.',
      '.###+#++++#+###.',
      '.###+##++##+###.',
      '.##############.',
      '.##############.',
      '..############..',
      '..#..######..#..',
      '..+..........+..',
    ]),
  }),
  [UNIT_TYPE.DRONE]: Object.freeze({
    front: Object.freeze([
      '................',
      '................',
      '.++++......++++.',
      '..##........##..',
      '..####++++####..',
      '...##########...',
      '.....######.....',
      '.......++.......',
      '................',
      '................',
      '................',
      '................',
    ]),
    side: Object.freeze([
      '................',
      '................',
      '.....++++++.....',
      '.......##.......',
      '..############..',
      '.#####++++#####.',
      '....########....',
      '.......++.......',
      '................',
      '................',
      '................',
      '................',
    ]),
    top: Object.freeze([
      '.++..........++.',
      '..##........##..',
      '...##.####.##...',
      '....########....',
      '...###++++###...',
      '..####+##+####..',
      '...###++++###...',
      '....########....',
      '...##.####.##...',
      '..##........##..',
      '.++..........++.',
      '................',
    ]),
  }),
});

// ============================================================================
// OFF-SCREEN BUFFER & INTEGER-PIXEL PRIMITIVES
// ============================================================================

function makeCanvas(w, h) {
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(cw, ch);
  }
  return null;
}

const buffers = {
  title: null,
  stratTerrain: null,
  stratTerrainKey: '',
  stratTerrainMap: null,
  stratFrame: null,
  tacFrame: null,
  telemetry: null,
  woodsVariants: null,
  staticTiles: null,
};

const checkerPatternCache = new WeakMap();
const staticPatternCache = new WeakMap();

export function invalidateC64Cache() {
  buffers.stratTerrainKey = '';
  buffers.stratTerrainMap = null;
}

function getBuffer(slot, w, h) {
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  let entry = buffers[slot];
  if (!entry) {
    const canvas = makeCanvas(cw, ch);
    if (!canvas) return null;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return null;
    entry = { canvas, ctx };
    buffers[slot] = entry;
  } else if (entry.canvas.width !== cw || entry.canvas.height !== ch) {
    entry.canvas.width = cw;
    entry.canvas.height = ch;
  }
  entry.ctx.imageSmoothingEnabled = false;
  return entry;
}

// Direct fallback proxy when running in bare Node without document/OffscreenCanvas.
function createDirectProxy(targetCtx, ox, oy, sx, sy) {
  return {
    get fillStyle() {
      return targetCtx.fillStyle;
    },
    set fillStyle(val) {
      targetCtx.fillStyle = val;
    },
    fillRect(x, y, w, h) {
      targetCtx.fillRect(
        Math.round(ox + x * sx),
        Math.round(oy + y * sy),
        Math.max(1, Math.ceil(w * sx)),
        Math.max(1, Math.ceil(h * sy)),
      );
    },
    clearRect(x, y, w, h) {
      if (typeof targetCtx.clearRect === 'function') {
        targetCtx.clearRect(
          Math.round(ox + x * sx),
          Math.round(oy + y * sy),
          Math.max(1, Math.ceil(w * sx)),
          Math.max(1, Math.ceil(h * sy)),
        );
      }
    },
    drawImage() {},
  };
}

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function hashInt(x, y, salt) {
  let h = Math.imul(x + 374761393, 668265263)
    ^ Math.imul(y + 1274126177, 2246822519)
    ^ Math.imul(salt + 3266489917, 374761393);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function rectFill(ctx, x, y, w, h, color) {
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return;
  if (color) ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), rw, rh);
}

function rectOutline(ctx, x, y, w, h, color, t = 1) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  const it = Math.max(1, Math.round(t));
  if (iw <= 0 || ih <= 0) return;
  ctx.fillStyle = color;
  ctx.fillRect(ix, iy, iw, it);
  ctx.fillRect(ix, iy + ih - it, iw, it);
  ctx.fillRect(ix, iy, it, ih);
  ctx.fillRect(ix + iw - it, iy, it, ih);
}

function drawDashedRect(ctx, x, y, w, h, colorA, colorB, seg = 3, thick = 1) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  const s = Math.max(1, Math.round(seg));
  const t = Math.max(1, Math.round(thick));
  if (iw <= 0 || ih <= 0) return;
  for (let dx = 0; dx < iw; dx += s) {
    const col = ((dx / s) | 0) % 2 === 0 ? colorA : colorB;
    const len = Math.min(s, iw - dx);
    if (col) {
      ctx.fillStyle = col;
      ctx.fillRect(ix + dx, iy, len, t);
      ctx.fillRect(ix + dx, iy + ih - t, len, t);
    }
  }
  for (let dy = 0; dy < ih; dy += s) {
    const col = ((dy / s) | 0) % 2 === 0 ? colorA : colorB;
    const len = Math.min(s, ih - dy);
    if (col) {
      ctx.fillStyle = col;
      ctx.fillRect(ix, iy + dy, t, len);
      ctx.fillRect(ix + iw - t, iy + dy, t, len);
    }
  }
}

function drawLine(ctx, x0, y0, x1, y1, color, dashOn = 0, dashOff = 0, size = 1) {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx - dy;
  const sz = Math.max(1, Math.round(size));
  const off = sz > 1 ? Math.floor(sz / 2) : 0;
  const period = dashOn + dashOff;
  ctx.fillStyle = color;

  let step = 0;
  const maxSteps = Math.min(2048, dx + dy + 2);
  while (step < maxSteps) {
    if (period <= 0 || (step % period) < dashOn) {
      ctx.fillRect(ix0 - off, iy0 - off, sz, sz);
    }
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      ix0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      iy0 += sy;
    }
    step += 1;
  }
}

function drawCircleOutline(ctx, cx, cy, r, color, dashMod = 0, dashOn = 1) {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir <= 0 || ir > 400) return;
  ctx.fillStyle = color;
  let x = ir;
  let y = 0;
  let err = 1 - x;
  const plot = (px, py) => {
    if (dashMod <= 1 || ((((px + py) % dashMod) + dashMod) % dashMod) < dashOn) {
      ctx.fillRect(px, py, 1, 1);
    }
  };
  while (x >= y) {
    plot(icx + x, icy + y);
    plot(icx + y, icy + x);
    plot(icx - y, icy + x);
    plot(icx - x, icy + y);
    plot(icx - x, icy - y);
    plot(icx - y, icy - x);
    plot(icx + y, icy - x);
    plot(icx + x, icy - y);
    y += 1;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x -= 1;
      err += 2 * (y - x) + 1;
    }
  }
}

function drawDisc(ctx, cx, cy, r, color) {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir <= 0) return;
  ctx.fillStyle = color;
  const r2 = ir * ir;
  for (let dy = -ir; dy <= ir; dy += 1) {
    const span = Math.floor(Math.sqrt(r2 - dy * dy));
    ctx.fillRect(icx - span, icy + dy, span * 2 + 1, 1);
  }
}

function getCheckerPattern(ctx, color, phase = 0) {
  if (!ctx || typeof ctx.createPattern !== 'function') return null;
  let map = checkerPatternCache.get(ctx);
  if (!map) {
    map = new Map();
    checkerPatternCache.set(ctx, map);
  }
  const key = `${color}:${phase & 1}`;
  if (map.has(key)) return map.get(key);
  const tile = makeCanvas(2, 2);
  if (!tile) {
    map.set(key, null);
    return null;
  }
  const tctx = typeof tile.getContext === 'function' ? tile.getContext('2d') : null;
  if (!tctx) {
    map.set(key, null);
    return null;
  }
  tctx.fillStyle = color;
  if ((phase & 1) === 0) {
    tctx.fillRect(0, 0, 1, 1);
    tctx.fillRect(1, 1, 1, 1);
  } else {
    tctx.fillRect(1, 0, 1, 1);
    tctx.fillRect(0, 1, 1, 1);
  }
  const pat = ctx.createPattern(tile, 'repeat');
  map.set(key, pat || null);
  return pat || null;
}

function fillCheckerRect(ctx, x, y, w, h, color, phase = 0) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  if (iw <= 0 || ih <= 0) return;
  const pat = getCheckerPattern(ctx, color, phase);
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(ix, iy, iw, ih);
    return;
  }
  const p = phase & 1;
  ctx.fillStyle = color;
  for (let py = iy; py < iy + ih; py += 1) {
    const startX = ix + (((ix + py) & 1) === p ? 0 : 1);
    for (let px = startX; px < ix + iw; px += 2) {
      ctx.fillRect(px, py, 1, 1);
    }
  }
}

function getStaticPattern(ctx, phase = 0) {
  if (!ctx || typeof ctx.createPattern !== 'function') return null;
  let map = staticPatternCache.get(ctx);
  if (!map) {
    map = new Map();
    staticPatternCache.set(ctx, map);
  }
  const idx = phase & 3;
  if (map.has(idx)) return map.get(idx);
  if (!buffers.staticTiles) buffers.staticTiles = [];
  let tile = buffers.staticTiles[idx];
  if (!tile) {
    tile = makeCanvas(32, 32);
    if (!tile) {
      map.set(idx, null);
      return null;
    }
    const tctx = typeof tile.getContext === 'function' ? tile.getContext('2d') : null;
    if (!tctx) {
      map.set(idx, null);
      return null;
    }
    tctx.fillStyle = VIC.BLACK;
    tctx.fillRect(0, 0, 32, 32);
    tctx.fillStyle = VIC.WHITE;
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        if ((hashInt(x, y, 919 + idx * 211) & 1) === 1) {
          tctx.fillRect(x, y, 1, 1);
        }
      }
    }
    buffers.staticTiles[idx] = tile;
  }
  const pat = ctx.createPattern(tile, 'repeat');
  map.set(idx, pat || null);
  return pat || null;
}

function fillStaticNoise(ctx, x, y, w, h, phase = 0) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  if (iw <= 0 || ih <= 0) return;
  const pat = getStaticPattern(ctx, phase);
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(ix, iy, iw, ih);
    return;
  }
  ctx.fillStyle = VIC.BLACK;
  ctx.fillRect(ix, iy, iw, ih);
  ctx.fillStyle = VIC.WHITE;
  const salt = 919 + (phase & 3) * 211;
  for (let py = iy; py < iy + ih; py += 1) {
    for (let px = ix; px < ix + iw; px += 1) {
      if ((hashInt(px, py, salt) & 1) === 1) {
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }
}

function drawDitherDisc(ctx, cx, cy, r, colorBase, colorChecker) {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir <= 0) return;
  const r2 = ir * ir;
  if (colorBase) {
    ctx.fillStyle = colorBase;
    for (let dy = -ir; dy <= ir; dy += 1) {
      const span = Math.floor(Math.sqrt(r2 - dy * dy));
      ctx.fillRect(icx - span, icy + dy, span * 2 + 1, 1);
    }
  }
  if (colorChecker) {
    const pat = getCheckerPattern(ctx, colorChecker, 0);
    if (pat) {
      ctx.fillStyle = pat;
      for (let dy = -ir; dy <= ir; dy += 1) {
        const span = Math.floor(Math.sqrt(r2 - dy * dy));
        ctx.fillRect(icx - span, icy + dy, span * 2 + 1, 1);
      }
    } else {
      for (let dy = -ir; dy <= ir; dy += 1) {
        const span = Math.floor(Math.sqrt(r2 - dy * dy));
        fillCheckerRect(ctx, icx - span, icy + dy, span * 2 + 1, 1, colorChecker, 0);
      }
    }
  }
}

function drawPolyPx(ctx, pts, color, checkerColor = null, outlineColor = null) {
  if (!pts || pts.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    if (pts[i][1] < minY) minY = pts[i][1];
    if (pts[i][1] > maxY) maxY = pts[i][1];
  }
  const y0 = Math.ceil(minY);
  const y1 = Math.floor(maxY);
  const nodes = [];
  const pat = checkerColor ? getCheckerPattern(ctx, checkerColor, 0) : null;

  for (let y = y0; y <= y1; y += 1) {
    nodes.length = 0;
    const sy = y + 0.01;
    let j = pts.length - 1;
    for (let i = 0; i < pts.length; i += 1) {
      const yi = pts[i][1];
      const yj = pts[j][1];
      if ((yi < sy && yj >= sy) || (yj < sy && yi >= sy)) {
        const xi = pts[i][0];
        const xj = pts[j][0];
        nodes.push(xi + ((sy - yi) / (yj - yi)) * (xj - xi));
      }
      j = i;
    }
    nodes.sort((a, b) => a - b);
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const lx = Math.round(nodes[i]);
      const rx = Math.round(nodes[i + 1]);
      if (rx < lx) continue;
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(lx, y, rx - lx + 1, 1);
      }
      if (checkerColor) {
        if (pat) {
          ctx.fillStyle = pat;
          ctx.fillRect(lx, y, rx - lx + 1, 1);
        } else {
          fillCheckerRect(ctx, lx, y, rx - lx + 1, 1, checkerColor, 0);
        }
      }
    }
  }

  if (outlineColor) {
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      drawLine(ctx, a[0], a[1], b[0], b[1], outlineColor);
    }
  }
}

function drawStarburstPx(ctx, cx, cy, spikes, outerR, innerR, rotDeg, color) {
  const pts = [];
  const rad0 = (rotDeg * Math.PI) / 180;
  for (let i = 0; i < spikes * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rad0 + (i * Math.PI) / spikes;
    pts.push([Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r)]);
  }
  drawPolyPx(ctx, pts, color);
}

function drawTinyText(ctx, text, x, y, color, align = 'left', scale = 1) {
  const str = String(text ?? '').toUpperCase();
  if (!str.length) return;
  const s = Math.max(1, Math.round(scale));
  const totalW = (str.length * 4 - 1) * s;
  let sx = Math.round(x);
  if (align === 'center') sx = Math.round(x - totalW * 0.5);
  else if (align === 'right') sx = Math.round(x - totalW);
  const sy = Math.round(y);
  ctx.fillStyle = color;
  for (let i = 0; i < str.length; i += 1) {
    const rows = FONT_3X5[str[i]];
    if (!rows) continue;
    const gx = sx + i * 4 * s;
    for (let r = 0; r < 5; r += 1) {
      const row = rows[r];
      for (let c = 0; c < 3; c += 1) {
        if (row[c] === '#') {
          ctx.fillRect(gx + c * s, sy + r * s, s, s);
        }
      }
    }
  }
}

function drawBitmap(ctx, rows, x, y, palMap, dir = 0, scale = 1, checkerSkip = false) {
  const h = rows.length;
  const w = h > 0 ? rows[0].length : 0;
  const ix = Math.round(x);
  const iy = Math.round(y);
  const s = Math.max(1, Math.round(scale));
  const d = ((dir % 4) + 4) % 4;
  let lastCol = '';

  if (d === 0 && !checkerSkip) {
    for (let r = 0; r < h; r += 1) {
      const row = rows[r];
      let c = 0;
      while (c < w) {
        const ch = row[c];
        const col = ch === '.' ? null : palMap[ch];
        if (!col) {
          c += 1;
          continue;
        }
        let end = c + 1;
        while (end < w && row[end] === ch) end += 1;
        if (col !== lastCol) {
          ctx.fillStyle = col;
          lastCol = col;
        }
        ctx.fillRect(ix + c * s, iy + r * s, (end - c) * s, s);
        c = end;
      }
    }
    return;
  }

  for (let r = 0; r < h; r += 1) {
    const row = rows[r];
    for (let c = 0; c < w; c += 1) {
      const ch = row[c];
      if (ch === '.') continue;
      const col = palMap[ch];
      if (!col) continue;
      let dx;
      let dy;
      if (d === 0) {
        dx = c;
        dy = r;
      } else if (d === 1) {
        dx = h - 1 - r;
        dy = c;
      } else if (d === 2) {
        dx = w - 1 - c;
        dy = h - 1 - r;
      } else {
        dx = r;
        dy = w - 1 - c;
      }
      if (checkerSkip && ((ix + dx + iy + dy) & 1) === 1) continue;
      if (col !== lastCol) {
        ctx.fillStyle = col;
        lastCol = col;
      }
      ctx.fillRect(ix + dx * s, iy + dy * s, s, s);
    }
  }
}

function drawRecessedBezel(ctx, x, y, w, h) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  // Outer 2px stepped bevel: DARK_GREY top/left, LIGHT_GREY bottom/right
  rectFill(ctx, ix - 3, iy - 3, iw + 6, 2, VIC.DARK_GREY);
  rectFill(ctx, ix - 3, iy - 3, 2, ih + 6, VIC.DARK_GREY);
  rectFill(ctx, ix - 1, iy + ih + 1, iw + 4, 2, VIC.LIGHT_GREY);
  rectFill(ctx, ix + iw + 1, iy - 1, 2, ih + 4, VIC.LIGHT_GREY);
  // Crisp 1px BLACK inner hairline
  rectOutline(ctx, ix - 1, iy - 1, iw + 2, ih + 2, VIC.BLACK, 1);
}

// ============================================================================
// SHARED MAP & COORDINATE HELPERS
// ============================================================================

function getTile(map, tx, ty) {
  if (!map || !map.tiles || tx < 0 || ty < 0 || tx >= GRID_W || ty >= GRID_H) {
    return TERRAIN.CLEAR;
  }
  return map.tiles[ty * GRID_W + tx];
}

function getViewTile(map, vx, vy, flip) {
  return getTile(map, flip ? GRID_W - 1 - vx : vx, flip ? GRID_H - 1 - vy : vy);
}

function isWater(t) {
  return t === TERRAIN.RIVER || t === TERRAIN.BRIDGE;
}

function isHill(t) {
  return t === TERRAIN.HILL1 || t === TERRAIN.HILL2;
}

function isBridgeVertical(map, tx, ty) {
  let vertLand = 0;
  let horizLand = 0;
  for (let d = 1; d <= 2; d += 1) {
    if (!isWater(getTile(map, tx, ty - d))) vertLand += 1;
    if (!isWater(getTile(map, tx, ty + d))) vertLand += 1;
    if (!isWater(getTile(map, tx - d, ty))) horizLand += 1;
    if (!isWater(getTile(map, tx + d, ty))) horizLand += 1;
  }
  return vertLand >= horizLand;
}

function worldToView(wx, wy, flip) {
  return {
    x: flip ? GRID_W - wx : wx,
    y: flip ? GRID_H - wy : wy,
  };
}

function resolveCamera(cameraX, cameraY) {
  return {
    x: clamp(cameraX, 0, GRID_W),
    y: clamp(cameraY, 0, GRID_H),
  };
}

function angleToDir4(angle) {
  const a = Number.isFinite(angle) ? angle : -Math.PI * 0.5;
  return ((Math.round((a + Math.PI * 0.5) / (Math.PI * 0.5)) % 4) + 4) % 4;
}

function isSelected(selectedIds, id) {
  if (!selectedIds) return false;
  if (typeof selectedIds.has === 'function') return selectedIds.has(id);
  if (Array.isArray(selectedIds)) return selectedIds.includes(id);
  return false;
}

function countSelected(selectedIds) {
  if (!selectedIds) return 0;
  if (typeof selectedIds.size === 'number') return selectedIds.size;
  if (Array.isArray(selectedIds)) return selectedIds.length;
  return 0;
}

function formatWeapon(unit) {
  if (unit.type === UNIT_TYPE.SPY) return 'OPTICS';
  if (unit.type === UNIT_TYPE.COMCEN) return 'RADAR/DRONE';
  if (unit.type === UNIT_TYPE.DRONE) return 'EMP';
  return unit.reloading ? 'RELOAD' : 'READY';
}

function formatAction(unit, phase) {
  if (phase === PHASES.SETUP) {
    if (unit.cloaked) return 'CLOAKED';
    if (unit.stance === STANCE.DUG_IN) return 'DUG IN';
    if (unit.stance === STANCE.DIGGING) return 'DIGGING';
    if (unit.stance === STANCE.BLITZ) return 'BLITZ';
    return 'HOLDING';
  }
  if (unit.stunned) return 'STUNNED';
  if (unit.cloaked) return 'CLOAKED';
  if (unit.stance === STANCE.BLITZ) return 'BLITZ';
  if (unit.stance === STANCE.DIGGING) return 'DIGGING';
  if (unit.stance === STANCE.DUG_IN) return 'DUG IN';
  switch (unit.action) {
    case ACTIONS.HOLD: return 'HOLDING';
    case ACTIONS.MOVE: return 'MOVING';
    case ACTIONS.ATTACK_MOVE: return 'ATTACK';
    case ACTIONS.ATTACK: return 'ATTACK';
    case ACTIONS.RETREAT: return 'RETREAT';
    default: return 'HOLDING';
  }
}

// ============================================================================
// 1. TITLE SCREEN (320x200 VIC-II PIXEL-ART COMPOSITION)
// ============================================================================

const TITLE_GROUND_BANDS = Object.freeze([
  [122, 1, VIC.BROWN],
  [123, 2, VIC.GREEN],
  [125, 1, VIC.BROWN],
  [126, 3, VIC.YELLOW],
  [129, 1, VIC.BROWN],
  [130, 4, VIC.GREEN],
  [134, 1, VIC.BROWN],
  [135, 5, VIC.YELLOW],
  [140, 1, VIC.BLACK],
  [141, 7, VIC.GREEN],
  [148, 1, VIC.BLACK],
  [149, 9, VIC.YELLOW],
  [158, 1, VIC.BLACK],
  [159, 11, VIC.GREEN],
  [170, 1, VIC.BLACK],
  [171, 13, VIC.YELLOW],
  [184, 1, VIC.BLACK],
  [185, 15, VIC.GREEN],
]);

function paintTitleGroundBands(ctx, totalW, offsetY, scale, maxCanvasH) {
  const horizonScreenY = Math.round(offsetY + TITLE_HORIZON_Y * scale);
  if (horizonScreenY > 0) {
    ctx.fillStyle = VIC.LIGHT_BLUE;
    ctx.fillRect(0, 0, totalW, horizonScreenY + 1);
  }
  for (let i = 0; i < TITLE_GROUND_BANDS.length; i += 1) {
    const [by, bh, color] = TITLE_GROUND_BANDS[i];
    const sy = Math.round(offsetY + by * scale);
    const sh = Math.round(offsetY + (by + bh) * scale) - sy;
    if (sh > 0 && sy < maxCanvasH && sy + sh > 0) {
      ctx.fillStyle = color;
      ctx.fillRect(0, sy, totalW, sh);
    }
  }
  // Seamlessly continue alternating bands past y = 200 on taller aspect ratios.
  let vy = 200;
  let step = 16;
  let isYellow = true;
  while (offsetY + vy * scale < maxCanvasH) {
    const ly = Math.round(offsetY + vy * scale);
    const lh = Math.max(1, Math.round(offsetY + (vy + 1) * scale) - ly);
    ctx.fillStyle = VIC.BLACK;
    ctx.fillRect(0, ly, totalW, lh);
    vy += 1;
    const by = Math.round(offsetY + vy * scale);
    const bh = Math.max(1, Math.round(offsetY + (vy + step) * scale) - by);
    ctx.fillStyle = isYellow ? VIC.YELLOW : VIC.GREEN;
    ctx.fillRect(0, by, totalW, bh);
    vy += step;
    step += 2;
    isYellow = !isYellow;
  }
}

function drawTitleFlankWalker(ctx, cx, groundY, facingRight, tiny) {
  const dir = facingRight ? 1 : -1;
  const s = tiny ? 0.68 : 1.0;
  const px = (lx) => Math.round(cx + lx * dir * s);
  const py = (ly) => Math.round(groundY + ly * s);

  // Ground contact shadow
  rectFill(ctx, cx - Math.round(13 * s), groundY - 1, Math.round(26 * s), 2, VIC.BLACK);

  // Legs
  drawLine(ctx, px(-4), py(-14), px(-9), py(-7), VIC.BLACK, 0, 0, 2);
  drawLine(ctx, px(-9), py(-7), px(-10), py(-1), VIC.DARK_GREY, 0, 0, 2);
  drawLine(ctx, px(4), py(-14), px(9), py(-7), VIC.BLACK, 0, 0, 2);
  drawLine(ctx, px(9), py(-7), px(10), py(-1), VIC.DARK_GREY, 0, 0, 2);
  rectFill(ctx, Math.min(px(-12), px(-7)), py(-2), Math.max(3, Math.round(5 * s)), 2, VIC.BLACK);
  rectFill(ctx, Math.min(px(7), px(12)), py(-2), Math.max(3, Math.round(5 * s)), 2, VIC.BLACK);

  // Hull silhouette
  drawPolyPx(ctx, [
    [px(-10), py(-24)],
    [px(-2), py(-30)],
    [px(8), py(-27)],
    [px(11), py(-18)],
    [px(7), py(-13)],
    [px(-8), py(-13)],
  ], VIC.DARK_GREY, null, VIC.BLACK);

  // Upper highlight ridge
  drawLine(ctx, px(-8), py(-23), px(6), py(-26), VIC.GREY);

  // Stub twin gun barrel
  const gx0 = px(8);
  const gx1 = px(18);
  rectFill(ctx, Math.min(gx0, gx1), py(-22), Math.abs(gx1 - gx0), Math.max(2, Math.round(2 * s)), VIC.BLACK);
  const gx2 = px(16);
  rectFill(ctx, Math.min(gx0, gx2), py(-19), Math.abs(gx2 - gx0), 1, VIC.BLACK);

  // Visor slit
  const vx0 = px(1);
  const vx1 = px(8);
  rectFill(ctx, Math.min(vx0, vx1), py(-24), Math.max(2, Math.abs(vx1 - vx0)), Math.max(1, Math.round(2 * s)), facingRight ? VIC.CYAN : VIC.LIGHT_RED);

  // Antenna
  drawLine(ctx, px(-3), py(-30), px(-6), py(-36), VIC.BLACK);
}

function drawTitleHeroMech(ctx, cx, groundY, recoil, frame2, muzzle) {
  const rx = cx + recoil;

  // Wide ground contact shadow
  rectFill(ctx, cx - 44, groundY - 2, 86, 4, VIC.BLACK);
  fillCheckerRect(ctx, cx - 48, groundY - 3, 94, 6, VIC.BLACK, 0);

  // Rear left leg (reverse-joint)
  drawPolyPx(ctx, [
    [cx - 10, groundY - 52],
    [cx - 26, groundY - 32],
    [cx - 18, groundY - 29],
    [cx - 3, groundY - 48],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawPolyPx(ctx, [
    [cx - 26, groundY - 32],
    [cx - 34, groundY - 6],
    [cx - 23, groundY - 5],
    [cx - 17, groundY - 29],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawPolyPx(ctx, [
    [cx - 42, groundY - 1],
    [cx - 35, groundY - 9],
    [cx - 20, groundY - 8],
    [cx - 16, groundY],
  ], VIC.BLACK, VIC.DARK_GREY, VIC.BLACK);
  drawLine(ctx, cx - 25, groundY - 32, cx - 18, groundY - 29, VIC.GREY);

  // Front right armored leg
  drawPolyPx(ctx, [
    [cx + 6, groundY - 50],
    [cx + 22, groundY - 31],
    [cx + 12, groundY - 27],
    [cx - 1, groundY - 45],
  ], VIC.GREY, null, VIC.BLACK);
  drawPolyPx(ctx, [
    [cx + 13, groundY - 35],
    [cx + 26, groundY - 32],
    [cx + 24, groundY - 22],
    [cx + 11, groundY - 25],
  ], VIC.LIGHT_GREY, null, VIC.BLACK);
  drawLine(ctx, cx + 14, groundY - 34, cx + 25, groundY - 31, VIC.WHITE);
  drawPolyPx(ctx, [
    [cx + 22, groundY - 24],
    [cx + 31, groundY - 6],
    [cx + 17, groundY - 4],
    [cx + 10, groundY - 23],
  ], VIC.GREY, null, VIC.BLACK);
  drawLine(ctx, cx + 21, groundY - 23, cx + 30, groundY - 7, VIC.LIGHT_GREY);
  drawPolyPx(ctx, [
    [cx + 10, groundY + 1],
    [cx + 16, groundY - 9],
    [cx + 34, groundY - 8],
    [cx + 40, groundY + 1],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawLine(ctx, cx + 16, groundY - 8, cx + 33, groundY - 7, VIC.LIGHT_GREY);

  // Pelvis turret ring
  drawPolyPx(ctx, [
    [cx - 15, groundY - 60],
    [cx + 16, groundY - 60],
    [cx + 12, groundY - 47],
    [cx - 12, groundY - 47],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  rectFill(ctx, cx - 10, groundY - 56, 20, 2, VIC.GREY);

  // Far-side shoulder missile pod
  drawPolyPx(ctx, [
    [rx - 32, groundY - 90],
    [rx - 15, groundY - 94],
    [rx - 13, groundY - 71],
    [rx - 30, groundY - 68],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawLine(ctx, rx - 31, groundY - 89, rx - 16, groundY - 93, VIC.LIGHT_GREY);
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      rectFill(
        ctx,
        rx - 28 + c * 5,
        groundY - 85 + r * 6,
        3,
        3,
        (r + c) % 2 === 0 ? VIC.RED : VIC.YELLOW,
      );
    }
  }

  // Twin dorsal comms antennae
  drawLine(ctx, rx - 9, groundY - 96, rx - 14, groundY - 118, VIC.BLACK);
  drawLine(ctx, rx - 8, groundY - 96, rx - 13, groundY - 118, VIC.LIGHT_GREY);
  drawLine(ctx, rx - 1, groundY - 97, rx - 3, groundY - 113, VIC.BLACK);
  rectFill(ctx, rx - 15, groundY - 120, 3, 3, frame2 === 0 ? VIC.RED : VIC.YELLOW);

  // Main hunched armored torso
  drawPolyPx(ctx, [
    [rx - 22, groundY - 86],
    [rx - 9, groundY - 98],
    [rx + 15, groundY - 95],
    [rx + 26, groundY - 81],
    [rx + 20, groundY - 58],
    [rx - 16, groundY - 58],
    [rx - 24, groundY - 70],
  ], VIC.GREY, null, VIC.BLACK);
  // Upper-left bright armor bevel
  drawPolyPx(ctx, [
    [rx - 20, groundY - 85],
    [rx - 9, groundY - 97],
    [rx + 14, groundY - 94],
    [rx + 19, groundY - 86],
    [rx - 14, groundY - 82],
  ], VIC.LIGHT_GREY);
  drawLine(ctx, rx - 9, groundY - 97, rx + 14, groundY - 94, VIC.WHITE);
  drawLine(ctx, rx - 21, groundY - 86, rx - 9, groundY - 97, VIC.WHITE);
  // Lower torso shaded belly with checkerboard transition
  drawPolyPx(ctx, [
    [rx - 20, groundY - 68],
    [rx + 20, groundY - 68],
    [rx + 19, groundY - 59],
    [rx - 15, groundY - 59],
  ], VIC.GREY, VIC.DARK_GREY);

  // Recessed cockpit cowl & RED visor slit
  drawPolyPx(ctx, [
    [rx - 7, groundY - 91],
    [rx + 17, groundY - 88],
    [rx + 20, groundY - 77],
    [rx - 5, groundY - 79],
  ], VIC.BLACK);
  drawPolyPx(ctx, [
    [rx - 4, groundY - 87],
    [rx + 16, groundY - 85],
    [rx + 17, groundY - 80],
    [rx - 3, groundY - 82],
  ], VIC.RED);
  drawLine(ctx, rx - 1, groundY - 86, rx + 14, groundY - 84, VIC.LIGHT_RED);
  rectFill(ctx, rx + 5, groundY - 85, 5, 1, VIC.WHITE);

  // Lower chest grille vents
  for (let i = 0; i < 4; i += 1) {
    rectFill(ctx, rx - 4 + i * 5, groundY - 74, 3, 10, VIC.BLACK);
  }

  // Heavy cannon shoulder pauldron
  rectFill(ctx, rx + 11, groundY - 82, 20, 17, VIC.LIGHT_GREY);
  rectOutline(ctx, rx + 11, groundY - 82, 20, 17, VIC.BLACK, 1);
  rectFill(ctx, rx + 12, groundY - 81, 18, 2, VIC.WHITE);
  rectFill(ctx, rx + 12, groundY - 68, 18, 2, VIC.DARK_GREY);

  // Thick angled dual cannon barrel running to muzzle
  const bx0 = rx + 26;
  const by0 = groundY - 74;
  const midX = rx + 47;
  const midY = by0 + 4;
  // Barrel jacket
  drawPolyPx(ctx, [
    [bx0, by0 - 5],
    [midX, midY - 4],
    [midX, midY + 5],
    [bx0, by0 + 5],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawLine(ctx, bx0 + 1, by0 - 4, midX - 1, midY - 3, VIC.LIGHT_GREY);
  // Upper barrel tube -> muzzle.upper
  drawPolyPx(ctx, [
    [midX, midY - 3],
    [muzzle.upperX, muzzle.upperY - 2],
    [muzzle.upperX, muzzle.upperY + 2],
    [midX, midY + 1],
  ], VIC.GREY, null, VIC.BLACK);
  drawLine(ctx, midX + 1, midY - 2, muzzle.upperX - 1, muzzle.upperY - 1, VIC.WHITE);
  // Lower barrel tube -> muzzle.lower
  drawPolyPx(ctx, [
    [midX, midY + 2],
    [muzzle.lowerX, muzzle.lowerY - 1],
    [muzzle.lowerX, muzzle.lowerY + 2],
    [midX, midY + 4],
  ], VIC.DARK_GREY, null, VIC.BLACK);
  drawLine(ctx, midX + 1, midY + 2, muzzle.lowerX - 1, muzzle.lowerY - 1, VIC.LIGHT_GREY);

  // Jagged animated 2-frame plasma muzzle flash
  const fx = muzzle.upperX + 2;
  const fy = muzzle.upperY + 1;
  drawStarburstPx(ctx, fx, fy, 7, frame2 === 0 ? 15 : 19, frame2 === 0 ? 4 : 6, frame2 === 0 ? 8 : 26, VIC.LIGHT_RED);
  drawStarburstPx(ctx, fx, fy, 6, frame2 === 0 ? 10 : 13, frame2 === 0 ? 3 : 4, frame2 === 0 ? -12 : 12, VIC.YELLOW);
  drawStarburstPx(ctx, fx, fy, 5, frame2 === 0 ? 5 : 7, 2, frame2 === 0 ? 4 : 20, VIC.WHITE);
}

function drawChunkyTitleBanner(ctx, text, cx, topY, scale) {
  const upper = text.toUpperCase();
  const s = scale;
  const totalW = upper.length * 8 * s;
  const startX = Math.round(cx - totalW * 0.5);

  const stampSolid = (ox, oy, color) => {
    ctx.fillStyle = color;
    for (let i = 0; i < upper.length; i += 1) {
      const rows = C64_GLYPHS[upper[i]];
      if (!rows) continue;
      const gx = startX + i * 8 * s + ox;
      for (let r = 0; r < 7; r += 1) {
        const row = rows[r];
        for (let c = 0; c < 8; c += 1) {
          if (row[c] === '#') {
            ctx.fillRect(gx + c * s, topY + r * s + oy, s, s);
          }
        }
      }
    }
  };

  // Chunky stepped BLACK 2px-3px drop shadow + crisp 1px perimeter outline
  stampSolid(3, 3, VIC.BLACK);
  stampSolid(2, 2, VIC.BLACK);
  stampSolid(1, 1, VIC.BLACK);
  stampSolid(-1, 0, VIC.BLACK);
  stampSolid(1, 0, VIC.BLACK);
  stampSolid(0, -1, VIC.BLACK);
  stampSolid(0, 1, VIC.BLACK);

  // Raster-colored glyph face: YELLOW top glint, LIGHT_RED upper body, RED lower body
  const rowColors = [
    VIC.YELLOW, VIC.YELLOW, VIC.LIGHT_RED,
    VIC.LIGHT_RED, VIC.LIGHT_RED, VIC.LIGHT_RED,
    VIC.LIGHT_RED, VIC.LIGHT_RED, VIC.LIGHT_RED,
    VIC.LIGHT_RED, VIC.RED, VIC.LIGHT_RED,
    VIC.RED, VIC.RED, VIC.RED,
    VIC.RED, VIC.RED, VIC.RED,
    VIC.RED, VIC.RED, VIC.RED,
  ];
  for (let i = 0; i < upper.length; i += 1) {
    const rows = C64_GLYPHS[upper[i]];
    if (!rows) continue;
    const gx = startX + i * 8 * s;
    for (let r = 0; r < 7; r += 1) {
      const row = rows[r];
      for (let sub = 0; sub < s; sub += 1) {
        const py = topY + r * s + sub;
        ctx.fillStyle = rowColors[r * s + sub] || VIC.RED;
        for (let c = 0; c < 8; c += 1) {
          if (row[c] === '#') {
            ctx.fillRect(gx + c * s, py, s, 1);
          }
        }
      }
    }
  }
}

export function drawC64TitleArt(ctx, width, height, timeSec) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const t = Number.isFinite(timeSec) ? timeSec : 0;
  const frame2 = Math.floor(t * 4) & 1;
  const blink = Math.floor(t * 2) & 1;
  const drift = Math.round(Math.sin(t * 0.45) * 4);

  // Exact integer scaling when viewport fits (1280x800 = exact 4x, 1920x1080 = 5x, 1024x768 = 3x).
  const rawScale = Math.min(w / TITLE_W, h / TITLE_H);
  const intScale = Math.floor(rawScale);
  const s = intScale >= 1 ? intScale : rawScale;
  const dw = Math.round(TITLE_W * s);
  const dh = Math.round(TITLE_H * s);
  const dx = Math.round((w - dw) * 0.5);
  const dy = Math.round((h - dh) * 0.5);

  // Seamlessly fill outer viewport with exact matching VIC-II sky and ground stripes.
  paintTitleGroundBands(ctx, w, dy, s, h);

  const buf = getBuffer('title', TITLE_W, TITLE_H);
  const vctx = buf ? buf.ctx : createDirectProxy(ctx, dx, dy, s, s);

  // 1. Sky & perspective-striped pixel ground inside 320x200 frame.
  paintTitleGroundBands(vctx, TITLE_W, 0, 1, TITLE_H);

  // Distant hovering pixel drone blips drifting high across sky.
  const d1x = 40 + ((Math.floor(t * 6) + 18) % 240);
  const d2x = 276 - ((Math.floor(t * 4) + 70) % 230);
  rectFill(vctx, d1x - 2, 50, 5, 1, VIC.BLACK);
  rectFill(vctx, d1x, 49, 1, 3, VIC.DARK_GREY);
  rectFill(vctx, d1x, 50, 1, 1, frame2 === 0 ? VIC.WHITE : VIC.CYAN);
  rectFill(vctx, d2x - 2, 62, 5, 1, VIC.BLACK);
  rectFill(vctx, d2x, 61, 1, 3, VIC.DARK_GREY);
  rectFill(vctx, d2x, 62, 1, 1, frame2 === 0 ? VIC.YELLOW : VIC.LIGHT_RED);

  // 2. Chunky checkerboard-dithered smoke clouds kept inside side margins for seamless tiling.
  const puffs = [
    [62 + drift, 114, 15],
    [82 + drift, 108, 18],
    [102 + drift, 114, 14],
    [176 - drift, 112, 16],
    [198 - drift, 106, 20],
    [220 - drift, 112, 15],
    [252 + Math.floor(drift * 0.5), 102, 22],
    [274 + Math.floor(drift * 0.5), 96, 18],
  ];
  for (let i = 0; i < puffs.length; i += 1) {
    const [px, py, pr] = puffs[i];
    drawDitherDisc(vctx, px + 2, py + 3, pr, null, VIC.BLACK);
  }
  for (let i = 0; i < puffs.length; i += 1) {
    const [px, py, pr] = puffs[i];
    drawDitherDisc(vctx, px, py + 2, pr - 1, VIC.DARK_GREY, VIC.BLACK);
  }
  for (let i = 0; i < puffs.length; i += 1) {
    const [px, py, pr] = puffs[i];
    drawDitherDisc(vctx, px - 2, py - 2, pr - 4, VIC.GREY, VIC.DARK_GREY);
  }

  // 3. Explosion anchor & flanking walkers behind beams/hero mech.
  const blastX = 274;
  const blastY = 122;
  drawTitleFlankWalker(vctx, 44, 136, true, false);
  drawTitleFlankWalker(vctx, 214, 134, false, true);

  // Explosion outer starburst rings (drawn behind laser core endpoints).
  rectFill(vctx, blastX - 24, 142, 46, 3, VIC.BLACK);
  fillCheckerRect(vctx, blastX - 28, 140, 54, 6, VIC.BLACK, 1);
  drawStarburstPx(vctx, blastX, blastY, 10, frame2 === 0 ? 31 : 35, frame2 === 0 ? 13 : 16, frame2 === 0 ? 0 : 14, VIC.RED);
  drawStarburstPx(vctx, blastX, blastY - 1, 9, frame2 === 0 ? 24 : 27, frame2 === 0 ? 9 : 11, frame2 === 0 ? 18 : 6, VIC.LIGHT_RED);
  drawStarburstPx(vctx, blastX, blastY - 2, 8, frame2 === 0 ? 16 : 19, frame2 === 0 ? 6 : 8, frame2 === 0 ? -8 : 22, VIC.YELLOW);

  // Flying quantized pixel debris sparks around blast.
  for (let i = 0; i < 12; i += 1) {
    const phase = (Math.floor(t * 5) + i * 3) % 8;
    const ang = -Math.PI + (i / 11) * Math.PI * 1.15;
    const dist = 14 + phase * 4;
    const ex = clamp(Math.round(blastX + Math.cos(ang) * dist), 210, 314);
    const ey = clamp(Math.round(blastY + Math.sin(ang) * dist + phase), 54, 178);
    rectFill(vctx, ex, ey, 2, 2, i % 3 === 0 ? VIC.WHITE : i % 2 === 0 ? VIC.YELLOW : VIC.LIGHT_RED);
  }

  // 4. Hero mech muzzle coords & crisp diagonal Bresenham laser bolts into blast.
  const heroX = 148;
  const heroGroundY = 179;
  const recoil = frame2 === 0 ? 0 : -2;
  const rx = heroX + recoil;
  const muzzle = {
    upperX: rx + 65,
    upperY: heroGroundY - 68,
    lowerX: rx + 61,
    lowerY: heroGroundY - 63,
  };

  drawLine(vctx, muzzle.upperX, muzzle.upperY - 1, blastX - 6, blastY - 4, VIC.CYAN);
  drawLine(vctx, muzzle.upperX, muzzle.upperY, blastX - 6, blastY - 3, VIC.WHITE);
  drawLine(vctx, muzzle.upperX, muzzle.upperY + 1, blastX - 6, blastY - 2, VIC.CYAN);

  if (frame2 === 0) {
    drawLine(vctx, muzzle.lowerX, muzzle.lowerY, blastX - 8, blastY + 3, VIC.YELLOW);
    drawLine(vctx, muzzle.lowerX, muzzle.lowerY + 1, blastX - 8, blastY + 4, VIC.WHITE);
  } else {
    drawLine(vctx, muzzle.lowerX, muzzle.lowerY, blastX - 8, blastY + 3, VIC.WHITE);
    drawLine(vctx, muzzle.lowerX, muzzle.lowerY + 1, blastX - 8, blastY + 4, VIC.CYAN);
  }

  // Hot white explosion starburst center on top of laser arrival.
  drawStarburstPx(vctx, blastX, blastY - 2, 6, frame2 === 0 ? 8 : 10, 3, frame2 === 0 ? 10 : 28, VIC.WHITE);

  // 5. Massive chunky bipedal cannon walker mech.
  drawTitleHeroMech(vctx, heroX, heroGroundY, recoil, frame2, muzzle);

  // 6. Top eyebrow & huge blocky raster-colored MODEM WARS banner.
  drawC64Text(vctx, '**** MODEM WARS 64 ****', 160, 5, 1, VIC.YELLOW, 'center', VIC.BLACK);
  drawChunkyTitleBanner(vctx, 'MODEM WARS', 160, 17, 3);

  // 7. Crisp left white-filled, black-bordered prompt box with blinking BLUE cursor.
  const boxX = 8;
  const boxY = 54;
  const boxW = 116;
  const boxH = 28;
  rectFill(vctx, boxX + 2, boxY + 2, boxW, boxH, VIC.BLACK);
  rectFill(vctx, boxX, boxY, boxW, boxH, VIC.WHITE);
  rectOutline(vctx, boxX, boxY, boxW, boxH, VIC.BLACK, 1);
  drawC64Text(vctx, 'PRESS ANY KEY', boxX + 6, boxY + 6, 1, VIC.BLUE, 'left');
  drawC64Text(vctx, 'TO CONTINUE', boxX + 6, boxY + 16, 1, VIC.BLUE, 'left');
  if (blink === 0) {
    rectFill(vctx, boxX + 6 + 12 * 8, boxY + 16, 7, 7, VIC.BLUE);
  }

  // 8. Bottom tribute credit on dark GREEN foreground stripe.
  drawC64Text(vctx, 'OZARK SOFTSCAPE 1988 TRIBUTE', 160, 189, 1, VIC.YELLOW, 'center', VIC.BLACK);

  if (buf) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf.canvas, dx, dy, dw, dh);
  }
}

// ============================================================================
// 2. STRATEGIC MAP (192x192 VIRTUAL BUFFER, 4x4 PX PER TILE)
// ============================================================================

function paintStrategicTerrain(ctx, map, flip) {
  rectFill(ctx, 0, 0, STRAT_SIZE, STRAT_SIZE, VIC.YELLOW);
  if (!map) return;

  // Hills: flat YELLOW interior, crisp 1px stair-stepped BROWN contour edges.
  for (let vy = 0; vy < GRID_H; vy += 1) {
    for (let vx = 0; vx < GRID_W; vx += 1) {
      const t = getViewTile(map, vx, vy, flip);
      if (!isHill(t)) continue;
      const x = vx * STRAT_TILE_PX;
      const y = vy * STRAT_TILE_PX;
      const n = isHill(getViewTile(map, vx, vy - 1, flip));
      const e = isHill(getViewTile(map, vx + 1, vy, flip));
      const s = isHill(getViewTile(map, vx, vy + 1, flip));
      const w = isHill(getViewTile(map, vx - 1, vy, flip));
      ctx.fillStyle = VIC.BROWN;
      if (!n) ctx.fillRect(x, y, STRAT_TILE_PX, 1);
      if (!s) ctx.fillRect(x, y + STRAT_TILE_PX - 1, STRAT_TILE_PX, 1);
      if (!w) ctx.fillRect(x, y, 1, STRAT_TILE_PX);
      if (!e) ctx.fillRect(x + STRAT_TILE_PX - 1, y, 1, STRAT_TILE_PX);

      if (t === TERRAIN.HILL2) {
        const n2 = getViewTile(map, vx, vy - 1, flip) === TERRAIN.HILL2;
        const e2 = getViewTile(map, vx + 1, vy, flip) === TERRAIN.HILL2;
        const s2 = getViewTile(map, vx, vy + 1, flip) === TERRAIN.HILL2;
        const w2 = getViewTile(map, vx - 1, vy, flip) === TERRAIN.HILL2;
        ctx.fillStyle = VIC.BROWN;
        if (!n2) ctx.fillRect(x, y, STRAT_TILE_PX, 1);
        if (!s2) ctx.fillRect(x, y + STRAT_TILE_PX - 1, STRAT_TILE_PX, 1);
        if (!w2) ctx.fillRect(x, y, 1, STRAT_TILE_PX);
        if (!e2) ctx.fillRect(x + STRAT_TILE_PX - 1, y, 1, STRAT_TILE_PX);
        ctx.fillStyle = VIC.ORANGE;
        if (!n2) ctx.fillRect(x + (w2 ? 0 : 1), y + 1, STRAT_TILE_PX - (w2 ? 0 : 1) - (e2 ? 0 : 1), 1);
        if (!s2) ctx.fillRect(x + (w2 ? 0 : 1), y + 2, STRAT_TILE_PX - (w2 ? 0 : 1) - (e2 ? 0 : 1), 1);
        if (!w2) ctx.fillRect(x + 1, y + (n2 ? 0 : 1), 1, STRAT_TILE_PX - (n2 ? 0 : 1) - (s2 ? 0 : 1));
        if (!e2) ctx.fillRect(x + 2, y + (n2 ? 0 : 1), 1, STRAT_TILE_PX - (n2 ? 0 : 1) - (s2 ? 0 : 1));
      }
    }
  }

  // Winding CYAN river with crisp LIGHT_BLUE / BLUE banks.
  for (let vy = 0; vy < GRID_H; vy += 1) {
    for (let vx = 0; vx < GRID_W; vx += 1) {
      if (!isWater(getViewTile(map, vx, vy, flip))) continue;
      const x = vx * STRAT_TILE_PX;
      const y = vy * STRAT_TILE_PX;
      ctx.fillStyle = VIC.CYAN;
      ctx.fillRect(x, y, STRAT_TILE_PX, STRAT_TILE_PX);
      const n = isWater(getViewTile(map, vx, vy - 1, flip));
      const e = isWater(getViewTile(map, vx + 1, vy, flip));
      const s = isWater(getViewTile(map, vx, vy + 1, flip));
      const w = isWater(getViewTile(map, vx - 1, vy, flip));
      ctx.fillStyle = VIC.LIGHT_BLUE;
      if (!n) ctx.fillRect(x, y, STRAT_TILE_PX, 1);
      if (!w) ctx.fillRect(x, y, 1, STRAT_TILE_PX);
      ctx.fillStyle = VIC.BLUE;
      if (!s) ctx.fillRect(x, y + STRAT_TILE_PX - 1, STRAT_TILE_PX, 1);
      if (!e) ctx.fillRect(x + STRAT_TILE_PX - 1, y, 1, STRAT_TILE_PX);
    }
  }

  // Checkerboard GREEN / YELLOW dithered woods.
  const woodsPat = getCheckerPattern(ctx, VIC.GREEN, 1);
  for (let vy = 0; vy < GRID_H; vy += 1) {
    let runStart = -1;
    for (let vx = 0; vx <= GRID_W; vx += 1) {
      const hit = vx < GRID_W && getViewTile(map, vx, vy, flip) === TERRAIN.WOODS;
      if (hit && runStart < 0) {
        runStart = vx;
      } else if (!hit && runStart >= 0) {
        const rx = runStart * STRAT_TILE_PX;
        const rw = (vx - runStart) * STRAT_TILE_PX;
        if (woodsPat) {
          ctx.fillStyle = woodsPat;
          ctx.fillRect(rx, vy * STRAT_TILE_PX, rw, STRAT_TILE_PX);
        } else {
          fillCheckerRect(ctx, rx, vy * STRAT_TILE_PX, rw, STRAT_TILE_PX, VIC.GREEN, 1);
        }
        runStart = -1;
      }
    }
  }

  // BROWN pixel-planked bridges.
  for (let vy = 0; vy < GRID_H; vy += 1) {
    const ty = flip ? GRID_H - 1 - vy : vy;
    for (let vx = 0; vx < GRID_W; vx += 1) {
      const tx = flip ? GRID_W - 1 - vx : vx;
      if (getTile(map, tx, ty) !== TERRAIN.BRIDGE) continue;
      const x = vx * STRAT_TILE_PX;
      const y = vy * STRAT_TILE_PX;
      if (isBridgeVertical(map, tx, ty)) {
        rectFill(ctx, x, y, 4, 4, VIC.BROWN);
        rectFill(ctx, x + 1, y, 2, 1, VIC.ORANGE);
        rectFill(ctx, x + 1, y + 2, 2, 1, VIC.ORANGE);
      } else {
        rectFill(ctx, x, y, 4, 4, VIC.BROWN);
        rectFill(ctx, x, y + 1, 1, 2, VIC.ORANGE);
        rectFill(ctx, x + 2, y + 1, 1, 2, VIC.ORANGE);
      }
    }
  }

  // Dotted BLUE horizontal 25 / 50 / 75 yard lines with compact edge digits.
  const yards = [
    [12, '75'],
    [24, '50'],
    [36, '25'],
  ];
  for (let i = 0; i < yards.length; i += 1) {
    const [vy, label] = yards[i];
    const py = vy * STRAT_TILE_PX;
    ctx.fillStyle = VIC.BLUE;
    for (let px = 0; px < STRAT_SIZE; px += 6) {
      ctx.fillRect(px, py, 2, 1);
    }
    drawTinyText(ctx, label, 2, py - 6, VIC.BLUE, 'left', 1);
    drawTinyText(ctx, label, STRAT_SIZE - 2, py - 6, VIC.BLUE, 'right', 1);
  }
}

function ensureStrategicTerrain(map, flip) {
  const entry = getBuffer('stratTerrain', STRAT_SIZE, STRAT_SIZE);
  if (!entry) return null;
  const key = `${map ? (map.scenario || '') : ''}:${map ? (map.seed ?? 0) : 0}:${map && map.bridgesEnabled ? 1 : 0}:${map && map.recyclersEnabled ? 1 : 0}:${flip ? 1 : 0}`;
  if (map === buffers.stratTerrainMap && key === buffers.stratTerrainKey) {
    return entry.canvas;
  }
  paintStrategicTerrain(entry.ctx, map, flip);
  buffers.stratTerrainMap = map;
  buffers.stratTerrainKey = key;
  return entry.canvas;
}

export function renderC64Strategic(ctx, size, rect, params, fogBytes, tacTilesX, tacTilesY) {
  const { cssW, cssH, dpr } = size;
  const { map, state, view = {}, timeSec = 0 } = params || {};
  const flip = Boolean(view.flip);
  const localTeam = view.localTeam === 1 ? 1 : 0;
  const blink = Math.floor(timeSec * 4) & 1;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rectFill(ctx, 0, 0, cssW, cssH, VIC.GREY);
  const dx = Math.round(rect.x);
  const dy = Math.round(rect.y);
  const dSize = Math.max(1, Math.round(rect.size));
  drawRecessedBezel(ctx, dx, dy, dSize, dSize);

  const frame = getBuffer('stratFrame', STRAT_SIZE, STRAT_SIZE);
  const vctx = frame ? frame.ctx : createDirectProxy(ctx, dx, dy, dSize / STRAT_SIZE, dSize / STRAT_SIZE);

  // 1. Static cached terrain.
  if (frame) {
    const terrainCanvas = ensureStrategicTerrain(map, flip);
    if (terrainCanvas) {
      vctx.drawImage(terrainCanvas, 0, 0);
    } else {
      paintStrategicTerrain(vctx, map, flip);
    }
  } else {
    paintStrategicTerrain(vctx, map, flip);
  }

  const toVirt = (wx, wy) => {
    const v = worldToView(wx, wy, flip);
    return { x: Math.round(v.x * STRAT_TILE_PX), y: Math.round(v.y * STRAT_TILE_PX) };
  };

  // 2. Recycler pads with blinking core.
  if (map && Array.isArray(map.recyclers)) {
    for (let i = 0; i < map.recyclers.length; i += 1) {
      const rec = map.recyclers[i];
      const v = worldToView(rec.x + 0.5, rec.y + 0.5, flip);
      const rx = Math.round(v.x * STRAT_TILE_PX) - 2;
      const ry = Math.round(v.y * STRAT_TILE_PX) - 2;
      rectFill(vctx, rx, ry, 4, 4, VIC.DARK_GREY);
      rectFill(vctx, rx + 1, ry, 2, 4, VIC.GREY);
      rectFill(vctx, rx, ry + 1, 4, 2, VIC.GREY);
      const core = rec.team === localTeam
        ? (blink === 0 ? VIC.LIGHT_GREEN : VIC.GREEN)
        : (blink === 0 ? VIC.LIGHT_RED : VIC.RED);
      rectFill(vctx, rx + 1, ry + 1, 2, 2, core);
    }
  }

  // 3. Pixel craters.
  if (Array.isArray(view.craters)) {
    for (let i = 0; i < view.craters.length; i += 1) {
      const c = view.craters[i];
      if ((c.alpha ?? 1) <= 0.1) continue;
      const pt = toVirt(c.x, c.y);
      rectFill(vctx, pt.x - 1, pt.y - 1, 2, 2, VIC.BROWN);
      rectFill(vctx, pt.x, pt.y, 1, 1, VIC.DARK_GREY);
    }
  }

  // 4. Checkerboard pixel-dithered fog of war.
  if (fogBytes) {
    const fogPat = getCheckerPattern(vctx, VIC.GREY, 0);
    for (let vy = 0; vy < GRID_H; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      let runStart = -1;
      for (let vx = 0; vx <= GRID_W; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const hidden = vx < GRID_W && fogBytes[ty * GRID_W + tx] === 0;
        if (hidden && runStart < 0) {
          runStart = vx;
        } else if (!hidden && runStart >= 0) {
          const rx = runStart * STRAT_TILE_PX;
          const rw = (vx - runStart) * STRAT_TILE_PX;
          if (fogPat) {
            vctx.fillStyle = fogPat;
            vctx.fillRect(rx, vy * STRAT_TILE_PX, rw, STRAT_TILE_PX);
          } else {
            fillCheckerRect(vctx, rx, vy * STRAT_TILE_PX, rw, STRAT_TILE_PX, VIC.GREY, 0);
          }
          runStart = -1;
        }
      }
    }
  }

  // 5. Setup-phase forbidden enemy half & dashed BLACK/YELLOW midline.
  if (state && state.phase === PHASES.SETUP && !view.replayMode) {
    const isEnemyTop = (localTeam === 0 && !flip) || (localTeam === 1 && flip);
    const midY = LINES.MIDLINE * STRAT_TILE_PX;
    if (isEnemyTop) {
      fillCheckerRect(vctx, 0, 0, STRAT_SIZE, midY, VIC.DARK_GREY, 0);
    } else {
      fillCheckerRect(vctx, 0, midY, STRAT_SIZE, STRAT_SIZE - midY, VIC.DARK_GREY, 0);
    }
    for (let x = 0; x < STRAT_SIZE; x += 4) {
      vctx.fillStyle = ((x >> 2) & 1) === 0 ? VIC.BLACK : VIC.YELLOW;
      vctx.fillRect(x, midY, 4, 1);
    }
  }

  // 6. Missile range preview midpoint circle.
  if (view.missileRangePreview) {
    const mp = view.missileRangePreview;
    const pt = toVirt(mp.x, mp.y);
    drawCircleOutline(vctx, pt.x, pt.y, (mp.r || MISSILE_SPEC.range) * STRAT_TILE_PX, VIC.LIGHT_RED, 4, 2);
  }

  // 7. Waypoint dotted Bresenham lines for selected friendly units.
  const units = state && Array.isArray(state.units) ? state.units : [];
  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    if (u.team !== localTeam || !isSelected(view.selectedIds, u.id)) continue;
    if (u.tx === null || u.ty === null || u.action === ACTIONS.HOLD) continue;
    const p0 = toVirt(u.x, u.y);
    const p1 = toVirt(u.tx, u.ty);
    const col = u.action === ACTIONS.ATTACK
      ? VIC.RED
      : u.action === ACTIONS.RETREAT
        ? VIC.LIGHT_GREEN
        : VIC.WHITE;
    drawLine(vctx, p0.x, p0.y, p1.x, p1.y, col, 1, 2);
    rectFill(vctx, p1.x - 1, p1.y - 1, 2, 2, col);
  }

  // 8. Projectiles & blasts.
  const projectiles = state && Array.isArray(state.projectiles) ? state.projectiles : [];
  for (let i = 0; i < projectiles.length; i += 1) {
    const pr = projectiles[i];
    const pt = toVirt(pr.x, pr.y);
    if (pr.kind === 'missile') {
      const ps = toVirt(pr.sx, pr.sy);
      drawLine(vctx, ps.x, ps.y, pt.x, pt.y, VIC.DARK_GREY, 1, 1);
      rectFill(vctx, pt.x - 1, pt.y - 1, 3, 3, VIC.LIGHT_RED);
      rectFill(vctx, pt.x, pt.y, 1, 1, VIC.WHITE);
    } else if (pr.kind === 'shell') {
      rectFill(vctx, pt.x - 1, pt.y - 1, 2, 2, VIC.ORANGE);
    } else {
      rectFill(vctx, pt.x, pt.y, 2, 2, pr.kind === 'pulse' ? VIC.CYAN : VIC.WHITE);
    }
  }

  if (Array.isArray(view.activeEffects)) {
    for (let i = 0; i < view.activeEffects.length; i += 1) {
      const fx = view.activeEffects[i];
      const dur = fx.duration > 0 ? fx.duration : 0.45;
      const prog = clamp((fx.age || 0) / dur, 0, 1);
      const pt = toVirt(fx.x, fx.y);
      if (fx.kind === 'ping') {
        const pr = Math.round((0.8 + prog * 3.5) * STRAT_TILE_PX);
        drawCircleOutline(vctx, pt.x, pt.y, pr, fx.team === localTeam ? VIC.CYAN : VIC.LIGHT_RED, 3, 2);
      } else if (fx.kind === 'blast' || fx.kind === 'kill') {
        const col = prog < 0.25 ? VIC.WHITE : prog < 0.55 ? VIC.YELLOW : prog < 0.8 ? VIC.LIGHT_RED : VIC.RED;
        rectFill(vctx, pt.x - 1, pt.y, 3, 1, col);
        rectFill(vctx, pt.x, pt.y - 1, 1, 3, col);
        if (fx.kind === 'kill' && prog < 0.5) {
          rectFill(vctx, pt.x, pt.y, 1, 1, VIC.WHITE);
        }
      } else if (fx.kind === 'stun') {
        const sr = Math.round((0.8 + prog * Math.max(2.2, fx.r || 2.6)) * STRAT_TILE_PX);
        drawCircleOutline(vctx, pt.x, pt.y, sr, prog < 0.45 ? VIC.WHITE : VIC.CYAN, 2, 1);
      }
    }
  }

  // 9. Chunky unit pips.
  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    const pt = toVirt(u.x, u.y);
    const isFriendly = u.team === localTeam;
    const sel = isSelected(view.selectedIds, u.id);
    const core = isFriendly ? VIC.BLUE : VIC.RED;
    if (u.type === UNIT_TYPE.DRONE) {
      const dc = blink === 0 ? VIC.WHITE : VIC.YELLOW;
      rectFill(vctx, pt.x - 1, pt.y, 3, 1, dc);
      rectFill(vctx, pt.x, pt.y - 1, 1, 3, dc);
      rectFill(vctx, pt.x, pt.y, 1, 1, sel ? VIC.BLACK : core);
    } else if (u.type === UNIT_TYPE.COMCEN) {
      const px = pt.x - 2;
      const py = pt.y - 2;
      rectOutline(vctx, px - 2, py - 2, 9, 9, VIC.BLACK, 1);
      rectOutline(vctx, px - 1, py - 1, 7, 7, VIC.WHITE, 1);
      rectFill(vctx, px, py, 5, 5, sel ? VIC.YELLOW : core);
      rectFill(vctx, pt.x, pt.y, 1, 1, sel ? VIC.BLACK : (blink === 0 ? VIC.WHITE : VIC.YELLOW));
    } else {
      const px = pt.x - 2;
      const py = pt.y - 2;
      rectOutline(vctx, px - 1, py - 1, 6, 6, sel ? VIC.WHITE : VIC.BLACK, 1);
      if (isFriendly && u.cloaked) {
        rectFill(vctx, px, py, 4, 1, VIC.BLUE);
        rectFill(vctx, px, py + 1, 4, 1, VIC.WHITE);
        rectFill(vctx, px, py + 2, 4, 1, VIC.BLUE);
        rectFill(vctx, px, py + 3, 4, 1, VIC.LIGHT_BLUE);
      } else {
        rectFill(vctx, px, py, 4, 4, core);
        if (sel) {
          rectFill(vctx, px + 1, py + 1, 2, 2, VIC.YELLOW);
        }
      }
    }
  }

  // Hover targeting diamond during active command mode.
  const mode = view.mode || 'normal';
  if (view.hoverWorld && mode !== 'normal') {
    const hp = toVirt(view.hoverWorld.x, view.hoverWorld.y);
    const col = mode === 'attack' || mode === 'missile' ? VIC.LIGHT_RED : VIC.WHITE;
    drawLine(vctx, hp.x, hp.y - 4, hp.x + 4, hp.y, col);
    drawLine(vctx, hp.x + 4, hp.y, hp.x, hp.y + 4, col);
    drawLine(vctx, hp.x, hp.y + 4, hp.x - 4, hp.y, col);
    drawLine(vctx, hp.x - 4, hp.y, hp.x, hp.y - 4, col);
  }

  // 10. Sharp flat hollow WHITE Tactical Viewport highlight box with 1px BLACK outer frame.
  const cam = resolveCamera(view.cameraX ?? GRID_W * 0.5, view.cameraY ?? GRID_H * 0.5);
  const camV = worldToView(cam.x, cam.y, flip);
  const vx0 = clamp(Math.round((camV.x - tacTilesX * 0.5) * STRAT_TILE_PX), 0, STRAT_SIZE - 1);
  const vy0 = clamp(Math.round((camV.y - tacTilesY * 0.5) * STRAT_TILE_PX), 0, STRAT_SIZE - 1);
  const vx1 = clamp(Math.round((camV.x + tacTilesX * 0.5) * STRAT_TILE_PX), vx0 + 1, STRAT_SIZE);
  const vy1 = clamp(Math.round((camV.y + tacTilesY * 0.5) * STRAT_TILE_PX), vy0 + 1, STRAT_SIZE);
  const bx = vx0;
  const by = vy0;
  const bw = vx1 - vx0;
  const bh = vy1 - vy0;
  rectOutline(vctx, bx - 1, by - 1, bw + 2, bh + 2, VIC.BLACK, 1);
  rectOutline(vctx, bx, by, bw, bh, VIC.WHITE, 1);

  if (view.perspectiveLabel) {
    const lbl = String(view.perspectiveLabel).toUpperCase().slice(0, 20);
    const lw = lbl.length * 4 + 3;
    rectFill(vctx, 2, 2, lw, 7, VIC.BLACK);
    drawTinyText(vctx, lbl, 4, 3, VIC.YELLOW, 'left', 1);
  }

  const scaleDpr = dpr || 1;
  if (frame) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      frame.canvas,
      Math.round(dx * scaleDpr),
      Math.round(dy * scaleDpr),
      Math.max(1, Math.round(dSize * scaleDpr)),
      Math.max(1, Math.round(dSize * scaleDpr)),
    );
    ctx.setTransform(scaleDpr, 0, 0, scaleDpr, 0, 0);
  }

  if (view.dragBox && view.dragBox.pane === 'strategic') {
    const db = view.dragBox;
    const mx = Math.min(db.x0, db.x1);
    const my = Math.min(db.y0, db.y1);
    const mw = Math.abs(db.x1 - db.x0);
    const mh = Math.abs(db.y1 - db.y0);
    if (mw >= 2 || mh >= 2) {
      drawDashedRect(ctx, mx, my, mw, mh, VIC.WHITE, VIC.BLACK, 4, 1);
    }
  }
}

// ============================================================================
// 3. TACTICAL CLOSE-UP (16 VIRTUAL PX PER TILE, MULTICOLOR 2x1 WOODS)
// ============================================================================

function paintWoodsTileVariant(ctx, variant, ox, oy) {
  // Authentic C64 multicolor-style 2x1 horizontal pixel foliage clumps on YELLOW ground.
  const clumps = [
    [2 + (variant & 1), 3 + ((variant >> 1) & 1), 3, 4],
    [5 - (variant & 1), 4, 2, 3],
    [2, 10 - (variant & 1), 3, 4],
    [5, 11 + ((variant >> 1) & 1), 2, 3],
  ];
  for (let cy = 0; cy < 16; cy += 1) {
    for (let cx = 0; cx < 8; cx += 1) {
      const h = hashInt(cx, cy, 409 + variant * 97) % 100;
      let inClump = false;
      let isTop = false;
      let isBot = false;
      for (let k = 0; k < clumps.length; k += 1) {
        const [kx, ky, rx, ry] = clumps[k];
        const dx = (cx - kx) / rx;
        const dy = (cy - ky) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 1.05) {
          inClump = true;
          if (dy < -0.35 && dx <= 0.1) isTop = true;
          if (dy > 0.55) isBot = true;
        }
      }
      if (!inClump && h > 16) continue;
      if (inClump && ((cx + cy) & 1) === 0 && h < 22) continue;
      let col = VIC.GREEN;
      if (isTop && h < 28) col = VIC.LIGHT_GREEN;
      else if (isBot && h < 18) col = VIC.BROWN;
      ctx.fillStyle = col;
      ctx.fillRect(ox + cx * 2, oy + cy, 2, 1);
    }
  }
}

function getWoodsVariants() {
  if (buffers.woodsVariants) return buffers.woodsVariants;
  const probe = makeCanvas(16, 16);
  if (!probe) return null;
  const list = [];
  for (let v = 0; v < 8; v += 1) {
    const c = v === 0 ? probe : makeCanvas(16, 16);
    if (!c) return null;
    const cctx = typeof c.getContext === 'function' ? c.getContext('2d') : null;
    if (!cctx) return null;
    paintWoodsTileVariant(cctx, v, 0, 0);
    list.push(c);
  }
  buffers.woodsVariants = list;
  return list;
}

function drawTacticalUnit(ctx, unit, sx, sy, isFriendly, selected, primary, isMoving, frame, blink) {
  const dir = angleToDir4(unit.viewAngle ?? unit.angle);
  const isDrone = unit.type === UNIT_TYPE.DRONE;
  const isCloaked = isFriendly && Boolean(unit.cloaked);
  const isStunned = Boolean(unit.stunned);
  const stance = unit.stance || STANCE.NORMAL;
  const bob = isDrone && frame === 1 ? -1 : 0;
  const py = sy + bob;

  // Sharp BLACK 3x1 offset ground shadow for flying drones.
  if (isDrone && !selected) {
    rectFill(ctx, sx + 10, sy + 16, 3, 1, VIC.BLACK);
  }

  // Authentic 1988 Modem Wars inverted selection box: solid 18x18 BLACK cell;
  // only the primary/active leader unit gets the crisp 1px WHITE outer border.
  if (selected) {
    if (primary) {
      rectOutline(ctx, sx - 2, py - 2, 20, 20, VIC.WHITE, 1);
    }
    rectFill(ctx, sx - 1, py - 1, 18, 18, VIC.BLACK);
  }

  const variants = C64_SPRITES[unit.type] || C64_SPRITES[UNIT_TYPE.GRUNT];
  let idx = 0;
  if (unit.type === UNIT_TYPE.BOOMER && unit.firing && variants.length > 2) {
    idx = 2;
  } else if (unit.type === UNIT_TYPE.GRUNT || unit.type === UNIT_TYPE.RIDER || unit.type === UNIT_TYPE.BOOMER) {
    idx = isMoving ? frame : 0;
  } else {
    idx = variants.length > 1 ? frame : 0;
  }

  let pal;
  if (selected) {
    pal = SPRITE_PAL_SELECTED;
  } else if (isDrone) {
    if (isFriendly) pal = blink === 0 ? SPRITE_PAL_DRONE_FRIENDLY_A : SPRITE_PAL_DRONE_FRIENDLY_B;
    else pal = blink === 0 ? SPRITE_PAL_DRONE_ENEMY_A : SPRITE_PAL_DRONE_ENEMY_B;
  } else {
    pal = isFriendly ? SPRITE_PAL_FRIENDLY : SPRITE_PAL_ENEMY;
  }

  drawBitmap(ctx, variants[idx], sx, py, pal, dir, 1, isCloaked && !selected);

  // Friendly cloaked dashed stealth bracket (strict 16-color VIC-II).
  if (isCloaked) {
    drawDashedRect(ctx, sx - 1, py - 1, 18, 18, VIC.CYAN, selected ? null : VIC.LIGHT_BLUE, 2, 1);
  }

  // Dug-in / digging corner sandbag entrenchment brackets [ ].
  if (stance === STANCE.DUG_IN || stance === STANCE.DIGGING) {
    const isDigging = stance === STANCE.DIGGING;
    if (!isDigging || frame === 0) {
      const arm = isDigging ? 2 : 4;
      const off = selected ? (primary ? 3 : 2) : 1;
      const lx = sx - off;
      const rx = sx + 15 + off;
      const ty = py - off;
      const by = py + 15 + off;
      const colA = VIC.BROWN;
      const colB = VIC.ORANGE;
      // Top-left
      rectFill(ctx, lx, ty, arm, 2, colA);
      rectFill(ctx, lx, ty, 2, arm, colA);
      rectFill(ctx, lx + 1, ty + 1, 1, 1, colB);
      // Top-right
      rectFill(ctx, rx - arm + 1, ty, arm, 2, colA);
      rectFill(ctx, rx - 1, ty, 2, arm, colA);
      rectFill(ctx, rx - 1, ty + 1, 1, 1, colB);
      // Bottom-left
      rectFill(ctx, lx, by - 1, arm, 2, colA);
      rectFill(ctx, lx, by - arm + 1, 2, arm, colA);
      rectFill(ctx, lx + 1, by - 1, 1, 1, colB);
      // Bottom-right
      rectFill(ctx, rx - arm + 1, by - 1, arm, 2, colA);
      rectFill(ctx, rx - 1, by - arm + 1, 2, arm, colA);
      rectFill(ctx, rx - 1, by - 1, 1, 1, colB);
    }
  }

  // Blitz flashing YELLOW / LIGHT_RED pulse outline + forward speed chevron.
  if (stance === STANCE.BLITZ) {
    const colA = frame === 0 ? VIC.YELLOW : VIC.LIGHT_RED;
    const colB = frame === 0 ? VIC.LIGHT_RED : VIC.YELLOW;
    const off = selected ? (primary ? 3 : 2) : 2;
    drawDashedRect(ctx, sx - off, py - off, 16 + off * 2, 16 + off * 2, colA, colB, 3, 1);
    if (dir === 0) {
      rectFill(ctx, sx + 7, py - off - 2, 2, 1, colA);
      rectFill(ctx, sx + 5, py - off - 1, 2, 1, colA);
      rectFill(ctx, sx + 9, py - off - 1, 2, 1, colA);
    } else if (dir === 2) {
      rectFill(ctx, sx + 7, py + 15 + off + 2, 2, 1, colA);
      rectFill(ctx, sx + 5, py + 15 + off + 1, 2, 1, colA);
      rectFill(ctx, sx + 9, py + 15 + off + 1, 2, 1, colA);
    } else if (dir === 1) {
      rectFill(ctx, sx + 15 + off + 2, py + 7, 1, 2, colA);
      rectFill(ctx, sx + 15 + off + 1, py + 5, 1, 2, colA);
      rectFill(ctx, sx + 15 + off + 1, py + 9, 1, 2, colA);
    } else {
      rectFill(ctx, sx - off - 2, py + 7, 1, 2, colA);
      rectFill(ctx, sx - off - 1, py + 5, 1, 2, colA);
      rectFill(ctx, sx - off - 1, py + 9, 1, 2, colA);
    }
  }

  // Brief muzzle spark on firing combat units.
  if (unit.firing && (unit.type === UNIT_TYPE.GRUNT || unit.type === UNIT_TYPE.RIDER || unit.type === UNIT_TYPE.BOOMER)) {
    let fx = sx + 7;
    let fy = py - 2;
    if (dir === 1) {
      fx = sx + 16;
      fy = py + 7;
    } else if (dir === 2) {
      fx = sx + 7;
      fy = py + 16;
    } else if (dir === 3) {
      fx = sx - 2;
      fy = py + 7;
    }
    rectFill(ctx, fx, fy, 2, 2, VIC.YELLOW);
    rectFill(ctx, fx, fy, 1, 1, VIC.WHITE);
  }

  // Crisp 2px HP bar when damaged.
  const maxE = unit.maxEnergy > 0 ? unit.maxEnergy : 100;
  const curE = clamp(unit.energy ?? maxE, 0, maxE);
  const isDamaged = curE < maxE;
  if (isDamaged) {
    const ratio = curE / maxE;
    const fillW = curE > 0 ? Math.max(1, Math.round(ratio * 12)) : 0;
    const col = ratio > 0.55 ? VIC.LIGHT_GREEN : ratio > 0.25 ? VIC.YELLOW : VIC.RED;
    const by = py - (selected ? (primary ? 6 : 5) : 4);
    rectFill(ctx, sx + 1, by, 14, 3, VIC.BLACK);
    if (fillW > 0) rectFill(ctx, sx + 2, by + 1, fillW, 2, col);
  }

  // Stunned flashing LIGHT_RED / WHITE pulse + STUN badge above unit.
  if (isStunned) {
    const flash = blink === 0;
    const sparkCol = flash ? VIC.LIGHT_RED : VIC.WHITE;
    rectFill(ctx, sx - 1, py - 1, 2, 1, sparkCol);
    rectFill(ctx, sx + 15, py - 1, 2, 1, sparkCol);
    rectFill(ctx, sx - 1, py + 16, 2, 1, sparkCol);
    rectFill(ctx, sx + 15, py + 16, 2, 1, sparkCol);
    const sty = py - (isDamaged ? (selected ? 13 : 12) : (selected ? 9 : 8));
    rectFill(ctx, sx - 1, sty, 18, 7, VIC.BLACK);
    drawTinyText(ctx, 'STUN', sx + 8, sty + 1, flash ? VIC.YELLOW : VIC.WHITE, 'center', 1);
  }

  // Compact 3x5 single-letter group chip (GROUP_SHORT) for grouped friendly units.
  if (isFriendly && unit.group) {
    const chip = GROUP_SHORT[unit.group] || String(unit.group).slice(0, 1);
    const gx = sx + 12;
    const gy = py - 2;
    rectFill(ctx, gx, gy, 5, 7, VIC.BLACK);
    drawTinyText(ctx, chip, gx + 1, gy + 1, VIC.YELLOW, 'left', 1);
  }

  // Blinking LIGHT_GREEN '+' indicator when healing on recycler pad.
  if (unit.healing && frame === 0) {
    rectFill(ctx, sx - 2, py, 3, 1, VIC.LIGHT_GREEN);
    rectFill(ctx, sx - 1, py - 1, 1, 3, VIC.LIGHT_GREEN);
  }
}

export function renderC64Tactical(ctx, tacSize, rect, params, fogBytes) {
  const { cssW, cssH, dpr } = tacSize;
  const { map, state, view = {}, timeSec = 0 } = params || {};
  const flip = Boolean(view.flip);
  const localTeam = view.localTeam === 1 ? 1 : 0;
  const frame = Math.floor(timeSec * 4) & 1;
  const blink = Math.floor(timeSec * 3) & 1;
  const waveStep = Math.floor(timeSec * 2) & 3;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rectFill(ctx, 0, 0, cssW, cssH, VIC.GREY);
  const dx = Math.round(rect.x);
  const dy = Math.round(rect.y);
  const dw = Math.max(1, Math.round(rect.w));
  const dh = Math.max(1, Math.round(rect.h));
  drawRecessedBezel(ctx, dx, dy, dw, dh);

  const vw = Math.max(128, Math.round(rect.tilesX * TAC_TILE_PX));
  const vh = Math.max(128, Math.round(rect.tilesY * TAC_TILE_PX));
  const buf = getBuffer('tacFrame', vw, vh);
  const vctx = buf ? buf.ctx : createDirectProxy(ctx, dx, dy, dw / vw, dh / vh);

  const cam = resolveCamera(view.cameraX ?? GRID_W * 0.5, view.cameraY ?? GRID_H * 0.5);
  const vc = worldToView(cam.x, cam.y, flip);
  const vLeft = vc.x - rect.tilesX * 0.5;
  const vTop = vc.y - rect.tilesY * 0.5;
  const originX = Math.round(-vLeft * TAC_TILE_PX);
  const originY = Math.round(-vTop * TAC_TILE_PX);

  const toVirt = (wx, wy) => {
    const v = worldToView(wx, wy, flip);
    return {
      x: Math.round(originX + v.x * TAC_TILE_PX),
      y: Math.round(originY + v.y * TAC_TILE_PX),
    };
  };

  const vx0 = Math.max(0, Math.floor(vLeft) - 1);
  const vy0 = Math.max(0, Math.floor(vTop) - 1);
  const vx1 = Math.min(GRID_W - 1, Math.ceil(vLeft + rect.tilesX) + 1);
  const vy1 = Math.min(GRID_H - 1, Math.ceil(vTop + rect.tilesY) + 1);

  // 1. Flat YELLOW ground (no modern micro-grid).
  rectFill(vctx, 0, 0, vw, vh, VIC.YELLOW);

  if (map) {
    // 2. Stair-stepped 2px BROWN hill contours with ORANGE inner shadow (flat YELLOW interior).
    for (let vy = vy0; vy <= vy1; vy += 1) {
      for (let vx = vx0; vx <= vx1; vx += 1) {
        const t = getViewTile(map, vx, vy, flip);
        if (!isHill(t)) continue;
        const x = originX + vx * TAC_TILE_PX;
        const y = originY + vy * TAC_TILE_PX;
        const n = isHill(getViewTile(map, vx, vy - 1, flip));
        const e = isHill(getViewTile(map, vx + 1, vy, flip));
        const s = isHill(getViewTile(map, vx, vy + 1, flip));
        const w = isHill(getViewTile(map, vx - 1, vy, flip));
        vctx.fillStyle = VIC.ORANGE;
        if (!s) vctx.fillRect(x, y + 13, 16, 1);
        if (!e) vctx.fillRect(x + 13, y, 1, 16);
        vctx.fillStyle = VIC.BROWN;
        if (!n) vctx.fillRect(x, y, 16, 2);
        if (!s) vctx.fillRect(x, y + 14, 16, 2);
        if (!w) vctx.fillRect(x, y, 2, 16);
        if (!e) vctx.fillRect(x + 14, y, 2, 16);

        if (t === TERRAIN.HILL2) {
          const n2 = getViewTile(map, vx, vy - 1, flip) === TERRAIN.HILL2;
          const e2 = getViewTile(map, vx + 1, vy, flip) === TERRAIN.HILL2;
          const s2 = getViewTile(map, vx, vy + 1, flip) === TERRAIN.HILL2;
          const w2 = getViewTile(map, vx - 1, vy, flip) === TERRAIN.HILL2;
          vctx.fillStyle = VIC.ORANGE;
          if (!n2) vctx.fillRect(x, y + 2, 16, 2);
          if (!s2) vctx.fillRect(x, y + 12, 16, 2);
          if (!w2) vctx.fillRect(x + 2, y, 2, 16);
          if (!e2) vctx.fillRect(x + 12, y, 2, 16);
          vctx.fillStyle = VIC.BROWN;
          if (!n2) vctx.fillRect(x, y, 16, 2);
          if (!s2) vctx.fillRect(x, y + 14, 16, 2);
          if (!w2) vctx.fillRect(x, y, 2, 16);
          if (!e2) vctx.fillRect(x + 14, y, 2, 16);
          // Outward 1px x 2px BROWN hachure ticks along HILL2 edges
          for (let tk = 3; tk <= 13; tk += 4) {
            if (!n2) vctx.fillRect(x + tk, y - 2, 1, 2);
            if (!s2) vctx.fillRect(x + tk, y + 16, 1, 2);
            if (!w2) vctx.fillRect(x - 2, y + tk, 2, 1);
            if (!e2) vctx.fillRect(x + 16, y + tk, 2, 1);
          }
        }
        // Outward 1px x 2px BROWN hachure ticks along HILL1 outer contour edges
        vctx.fillStyle = VIC.BROWN;
        for (let tk = 2; tk <= 14; tk += 4) {
          if (!n) vctx.fillRect(x + tk, y - 2, 1, 2);
          if (!s) vctx.fillRect(x + tk, y + 16, 1, 2);
          if (!w) vctx.fillRect(x - 2, y + tk, 2, 1);
          if (!e) vctx.fillRect(x + 16, y + tk, 2, 1);
        }
        // Subtle deterministic 1px BROWN slope dots on hill plateaus
        const tx = flip ? GRID_W - 1 - vx : vx;
        const ty = flip ? GRID_H - 1 - vy : vy;
        const dots = t === TERRAIN.HILL2 ? 3 : 2;
        for (let dk = 0; dk < dots; dk += 1) {
          const sxDot = 3 + (hashInt(tx, ty, 311 + dk * 17) % 10);
          const syDot = 3 + (hashInt(tx, ty, 312 + dk * 17) % 10);
          vctx.fillRect(x + sxDot, y + syDot, 1, 1);
        }
      }
    }

    // 3. CYAN & LIGHT_BLUE river with BROWN bank border and quantized 4-step WHITE wave ticks.
    for (let vy = vy0; vy <= vy1; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = vx0; vx <= vx1; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const t = getTile(map, tx, ty);
        if (!isWater(t)) continue;
        const x = originX + vx * TAC_TILE_PX;
        const y = originY + vy * TAC_TILE_PX;
        rectFill(vctx, x, y, 16, 16, VIC.CYAN);

        const n = isWater(getViewTile(map, vx, vy - 1, flip));
        const e = isWater(getViewTile(map, vx + 1, vy, flip));
        const s = isWater(getViewTile(map, vx, vy + 1, flip));
        const w = isWater(getViewTile(map, vx - 1, vy, flip));
        vctx.fillStyle = VIC.LIGHT_BLUE;
        if (!n) vctx.fillRect(x, y + 1, 16, 2);
        if (!s) vctx.fillRect(x, y + 13, 16, 2);
        if (!w) vctx.fillRect(x + 1, y, 2, 16);
        if (!e) vctx.fillRect(x + 13, y, 2, 16);
        vctx.fillStyle = VIC.BROWN;
        if (!n) vctx.fillRect(x, y, 16, 1);
        if (!s) vctx.fillRect(x, y + 15, 16, 1);
        if (!w) vctx.fillRect(x, y, 1, 16);
        if (!e) vctx.fillRect(x + 15, y, 1, 16);

        if (t === TERRAIN.RIVER) {
          const shift = (waveStep * 2 + (hashInt(tx, ty, 71) & 3)) & 7;
          rectFill(vctx, x + 2 + ((shift * 2) % 10), y + 5, 2, 1, VIC.WHITE);
          rectFill(vctx, x + 3 + ((shift * 2 + 6) % 10), y + 10, 2, 1, VIC.LIGHT_BLUE);
          rectFill(vctx, x + 2 + ((shift * 2 + 4) % 10), y + 12, 2, 1, VIC.WHITE);
        }
      }
    }

    // 4. Pixel-planked bridges & blocky octagonal recycler pads.
    const recTeams = new Map();
    if (Array.isArray(map.recyclers)) {
      for (let i = 0; i < map.recyclers.length; i += 1) {
        const rec = map.recyclers[i];
        recTeams.set(`${rec.x},${rec.y}`, rec.team);
      }
    }
    for (let vy = vy0; vy <= vy1; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = vx0; vx <= vx1; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const t = getTile(map, tx, ty);
        const x = originX + vx * TAC_TILE_PX;
        const y = originY + vy * TAC_TILE_PX;
        if (t === TERRAIN.BRIDGE) {
          if (isBridgeVertical(map, tx, ty)) {
            rectFill(vctx, x + 1, y, 14, 16, VIC.BROWN);
            for (let py = 0; py < 16; py += 4) {
              rectFill(vctx, x + 3, y + py, 10, 2, VIC.ORANGE);
              rectFill(vctx, x + 1, y + py + 3, 14, 1, VIC.BLACK);
            }
            rectFill(vctx, x, y, 1, 16, VIC.BLACK);
            rectFill(vctx, x + 1, y, 2, 16, VIC.LIGHT_GREY);
            rectFill(vctx, x + 13, y, 2, 16, VIC.LIGHT_GREY);
            rectFill(vctx, x + 15, y, 1, 16, VIC.BLACK);
          } else {
            rectFill(vctx, x, y + 1, 16, 14, VIC.BROWN);
            for (let px = 0; px < 16; px += 4) {
              rectFill(vctx, x + px, y + 3, 2, 10, VIC.ORANGE);
              rectFill(vctx, x + px + 3, y + 1, 1, 14, VIC.BLACK);
            }
            rectFill(vctx, x, y, 16, 1, VIC.BLACK);
            rectFill(vctx, x, y + 1, 16, 2, VIC.LIGHT_GREY);
            rectFill(vctx, x, y + 13, 16, 2, VIC.LIGHT_GREY);
            rectFill(vctx, x, y + 15, 16, 1, VIC.BLACK);
          }
        } else if (t === TERRAIN.RECYCLER) {
          const owner = recTeams.get(`${tx},${ty}`);
          const isFriendlyRec = owner === undefined ? true : owner === localTeam;
          const glow = isFriendlyRec
            ? (frame === 0 ? VIC.LIGHT_GREEN : VIC.GREEN)
            : (frame === 0 ? VIC.LIGHT_RED : VIC.RED);
          drawPolyPx(vctx, [
            [x + 4, y + 1], [x + 11, y + 1], [x + 14, y + 4], [x + 14, y + 11],
            [x + 11, y + 14], [x + 4, y + 14], [x + 1, y + 11], [x + 1, y + 4],
          ], VIC.DARK_GREY, null, VIC.BLACK);
          drawPolyPx(vctx, [
            [x + 5, y + 3], [x + 10, y + 3], [x + 12, y + 5], [x + 12, y + 10],
            [x + 10, y + 12], [x + 5, y + 12], [x + 3, y + 10], [x + 3, y + 5],
          ], VIC.GREY);
          rectFill(vctx, x + 5, y + 4, 6, 8, VIC.BLACK);
          drawTinyText(vctx, 'R', x + 7, y + 5, glow, 'left', 1);
          if (frame === 0) {
            rectFill(vctx, x + 4, y + 2, 1, 1, glow);
            rectFill(vctx, x + 11, y + 2, 1, 1, glow);
            rectFill(vctx, x + 4, y + 13, 1, 1, glow);
            rectFill(vctx, x + 11, y + 13, 1, 1, glow);
          }
        }
      }
    }

    // 5. Authentic 2x1 multicolor-style dithered woods.
    const seed = map.seed ?? 0;
    const woodsVariants = buf ? getWoodsVariants() : null;
    for (let vy = vy0; vy <= vy1; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = vx0; vx <= vx1; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        if (getTile(map, tx, ty) !== TERRAIN.WOODS) continue;
        const x = originX + vx * TAC_TILE_PX;
        const y = originY + vy * TAC_TILE_PX;
        const vi = hashInt(tx, ty, seed ^ 131) & 7;
        if (woodsVariants) {
          vctx.drawImage(woodsVariants[vi], x, y);
        } else {
          paintWoodsTileVariant(vctx, vi, x, y);
        }
      }
    }
  }

  // 6. Dotted BLUE 25 / 50 / 75 yard lines.
  const yards = [
    [12, '75'],
    [24, '50'],
    [36, '25'],
  ];
  for (let i = 0; i < yards.length; i += 1) {
    const [vy, label] = yards[i];
    const py = originY + vy * TAC_TILE_PX;
    if (py < -8 || py > vh + 8) continue;
    vctx.fillStyle = VIC.BLUE;
    for (let px = 0; px < vw; px += 6) {
      vctx.fillRect(px, py, 3, 1);
    }
    drawTinyText(vctx, label, Math.max(0, originX) + 3, py - 6, VIC.BLUE, 'left', 1);
  }

  // 7. Pixel craters (jagged 5x5 stamps).
  if (Array.isArray(view.craters)) {
    for (let i = 0; i < view.craters.length; i += 1) {
      const c = view.craters[i];
      if ((c.alpha ?? 1) <= 0.1) continue;
      const pt = toVirt(c.x, c.y);
      if (pt.x < -8 || pt.x > vw + 8 || pt.y < -8 || pt.y > vh + 8) continue;
      rectFill(vctx, pt.x - 1, pt.y - 2, 3, 1, VIC.BROWN);
      rectFill(vctx, pt.x - 2, pt.y - 1, 5, 3, VIC.BROWN);
      rectFill(vctx, pt.x - 1, pt.y + 2, 3, 1, VIC.BROWN);
      rectFill(vctx, pt.x - 1, pt.y - 1, 3, 3, VIC.DARK_GREY);
      rectFill(vctx, pt.x, pt.y, 1, 1, VIC.BLACK);
    }
  }

  // 8. Setup-phase forbidden midline & DARK_GREY checkerboard shading.
  if (state && state.phase === PHASES.SETUP && !view.replayMode) {
    const isEnemyTop = (localTeam === 0 && !flip) || (localTeam === 1 && flip);
    const midY = originY + LINES.MIDLINE * TAC_TILE_PX;
    if (isEnemyTop) {
      const sh = clamp(midY, 0, vh);
      if (sh > 0) fillCheckerRect(vctx, 0, 0, vw, sh, VIC.DARK_GREY, 0);
    } else {
      const sy = clamp(midY, 0, vh);
      if (sy < vh) fillCheckerRect(vctx, 0, sy, vw, vh - sy, VIC.DARK_GREY, 0);
    }
    if (midY >= -2 && midY <= vh + 2) {
      for (let x = 0; x < vw; x += 6) {
        vctx.fillStyle = ((x / 6) | 0) % 2 === 0 ? VIC.BLACK : VIC.YELLOW;
        vctx.fillRect(x, midY, 6, 1);
      }
      const tag = 'SETUP LINE';
      const tw = measureC64Text(tag, 1) + 4;
      const tx = Math.round(vw * 0.5 - tw * 0.5);
      const ty = midY - 12;
      if (ty > 12 && ty < vh - 12) {
        rectFill(vctx, tx, ty, tw, 10, VIC.BLACK);
        drawC64Text(vctx, tag, vw * 0.5, ty + 2, 1, VIC.YELLOW, 'center');
      }
    }
  }

  // 9. Checkerboard pixel-dithered fog of war.
  if (fogBytes) {
    const fogPat = getCheckerPattern(vctx, VIC.GREY, 0);
    for (let vy = vy0; vy <= vy1; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      const py = originY + vy * TAC_TILE_PX;
      let runStart = -1;
      for (let vx = vx0; vx <= vx1 + 1; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const hidden = vx <= vx1 && fogBytes[ty * GRID_W + tx] === 0;
        if (hidden && runStart < 0) {
          runStart = vx;
        } else if (!hidden && runStart >= 0) {
          const rx = originX + runStart * TAC_TILE_PX;
          const rw = (vx - runStart) * TAC_TILE_PX;
          if (fogPat) {
            vctx.fillStyle = fogPat;
            vctx.fillRect(rx, py, rw, TAC_TILE_PX);
          } else {
            fillCheckerRect(vctx, rx, py, rw, TAC_TILE_PX, VIC.GREY, 0);
          }
          runStart = -1;
        }
      }
    }
  }

  // 9b. Out-of-bounds crisp BLACK/WHITE speckled pixel static border.
  const mapX0 = originX;
  const mapY0 = originY;
  const mapX1 = originX + GRID_W * TAC_TILE_PX;
  const mapY1 = originY + GRID_H * TAC_TILE_PX;
  const staticPhase = Math.floor(timeSec * 8);
  if (mapX0 > 0 || mapY0 > 0 || mapX1 < vw || mapY1 < vh) {
    if (mapY0 > 0) fillStaticNoise(vctx, 0, 0, vw, mapY0, staticPhase);
    if (mapY1 < vh) fillStaticNoise(vctx, 0, mapY1, vw, vh - mapY1, staticPhase);
    const midTop = Math.max(0, mapY0);
    const midBot = Math.min(vh, mapY1);
    if (midBot > midTop) {
      if (mapX0 > 0) fillStaticNoise(vctx, 0, midTop, mapX0, midBot - midTop, staticPhase);
      if (mapX1 < vw) fillStaticNoise(vctx, mapX1, midTop, vw - mapX1, midBot - midTop, staticPhase);
    }
    rectOutline(vctx, mapX0 - 1, mapY0 - 1, mapX1 - mapX0 + 2, mapY1 - mapY0 + 2, VIC.BLACK, 1);
  }

  // 10. Missile range preview circle.
  if (view.missileRangePreview) {
    const mp = view.missileRangePreview;
    const pt = toVirt(mp.x, mp.y);
    drawCircleOutline(vctx, pt.x, pt.y, (mp.r || MISSILE_SPEC.range) * TAC_TILE_PX, VIC.LIGHT_RED, 6, 3);
  }

  // 11. Waypoint Bresenham dotted lines & active command rubber-band line.
  const units = state && Array.isArray(state.units) ? state.units : [];
  const unitById = new Map();
  for (let i = 0; i < units.length; i += 1) unitById.set(units[i].id, units[i]);

  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    if (u.team !== localTeam || !isSelected(view.selectedIds, u.id)) continue;
    let destX = u.tx;
    let destY = u.ty;
    if (u.action === ACTIONS.ATTACK && u.targetId !== null) {
      const tgt = unitById.get(u.targetId);
      if (tgt) {
        destX = tgt.x;
        destY = tgt.y;
      }
    }
    if (destX === null || destY === null || u.action === ACTIONS.HOLD) continue;
    if (Math.hypot(destX - u.x, destY - u.y) < 0.2) continue;
    const p0 = toVirt(u.x, u.y);
    const p1 = toVirt(destX, destY);
    const col = u.action === ACTIONS.ATTACK
      ? VIC.RED
      : u.action === ACTIONS.RETREAT
        ? VIC.LIGHT_GREEN
        : VIC.WHITE;
    drawLine(vctx, p0.x, p0.y, p1.x, p1.y, col, 2, 2);
    rectFill(vctx, p1.x - 1, p1.y - 1, 3, 3, VIC.BLACK);
    rectFill(vctx, p1.x, p1.y, 1, 1, col);
  }

  const mode = view.mode || 'normal';
  if (view.hoverWorld && mode !== 'normal') {
    const hp = toVirt(view.hoverWorld.x, view.hoverWorld.y);
    let anchor = null;
    if (mode === 'missile' || mode === 'drone') {
      anchor = units.find((u) => u.team === localTeam && u.type === UNIT_TYPE.COMCEN) || null;
    } else if (view.primaryUnitId !== null && view.primaryUnitId !== undefined) {
      anchor = unitById.get(view.primaryUnitId) || null;
    }
    if (anchor) {
      const ap = toVirt(anchor.x, anchor.y);
      drawLine(vctx, ap.x, ap.y, hp.x, hp.y, mode === 'attack' || mode === 'missile' ? VIC.LIGHT_RED : VIC.WHITE, 2, 3);
    }
  }

  // 12. Units (ground first, selected second, drones on top).
  const sorted = units.slice().sort((a, b) => {
    const af = a.type === UNIT_TYPE.DRONE ? 2 : isSelected(view.selectedIds, a.id) ? 1 : 0;
    const bf = b.type === UNIT_TYPE.DRONE ? 2 : isSelected(view.selectedIds, b.id) ? 1 : 0;
    if (af !== bf) return af - bf;
    return a.y - b.y;
  });
  for (let i = 0; i < sorted.length; i += 1) {
    const u = sorted[i];
    const pt = toVirt(u.x, u.y);
    if (pt.x < -16 || pt.x > vw + 16 || pt.y < -16 || pt.y > vh + 16) continue;
    const moving = u.action !== ACTIONS.HOLD
      && u.tx !== null
      && u.ty !== null
      && Math.hypot(u.tx - u.x, u.ty - u.y) > 0.16;
    const viewAngle = flip ? (u.angle || 0) + Math.PI : (u.angle || 0);
    const isPrimary = view.primaryUnitId !== null
      && view.primaryUnitId !== undefined
      && u.id === view.primaryUnitId;
    drawTacticalUnit(
      vctx,
      { ...u, viewAngle },
      pt.x - 8,
      pt.y - 8,
      u.team === localTeam,
      isSelected(view.selectedIds, u.id),
      isPrimary,
      moving,
      frame,
      blink,
    );
  }

  // 13. Weapons (Bresenham lasers/bolts, blocky mortar shells, missiles).
  const projectiles = state && Array.isArray(state.projectiles) ? state.projectiles : [];
  for (let i = 0; i < projectiles.length; i += 1) {
    const pr = projectiles[i];
    const pCur = toVirt(pr.x, pr.y);
    const pSrc = toVirt(pr.sx, pr.sy);
    const pTgt = toVirt(pr.tx, pr.ty);
    const pdx = pTgt.x - pSrc.x;
    const pdy = pTgt.y - pSrc.y;
    const totalDist = Math.hypot(pdx, pdy);
    const ux = totalDist > 0.01 ? pdx / totalDist : 1;
    const uy = totalDist > 0.01 ? pdy / totalDist : 0;

    if (pr.kind === 'pulse' || pr.kind === 'bolt') {
      const len = pr.kind === 'pulse' ? 9 : 6;
      const x0 = Math.round(pCur.x - ux * len);
      const y0 = Math.round(pCur.y - uy * len);
      const x1 = Math.round(pCur.x + ux * 2);
      const y1 = Math.round(pCur.y + uy * 2);
      drawLine(vctx, x0, y0, x1, y1, pr.kind === 'pulse' ? VIC.CYAN : VIC.YELLOW, 0, 0, 2);
      drawLine(vctx, x0, y0, x1, y1, VIC.WHITE);
    } else if (pr.kind === 'shell') {
      const curDist = Math.hypot(pCur.x - pSrc.x, pCur.y - pSrc.y);
      const frac = clamp(totalDist > 0.01 ? curDist / totalDist : 0.5, 0, 1);
      const apex = Math.min(28, totalDist * 0.25);
      const arc = Math.round(Math.sin(frac * Math.PI) * apex);
      rectFill(vctx, pCur.x - 1, pCur.y, 2, 1, VIC.BLACK);
      rectFill(vctx, pCur.x - 1, pCur.y - arc - 1, 3, 3, VIC.BLACK);
      rectFill(vctx, pCur.x, pCur.y - arc, 1, 1, VIC.ORANGE);
      rectFill(vctx, pCur.x - 1, pCur.y - arc - 1, 1, 1, VIC.WHITE);
    } else if (pr.kind === 'missile') {
      for (let k = 1; k <= 5; k += 1) {
        const sx = Math.round(pCur.x - ux * k * 4);
        const sy = Math.round(pCur.y - 3 - uy * k * 4);
        fillCheckerRect(vctx, sx - 1, sy - 1, 2, 2, k % 2 === 0 ? VIC.GREY : VIC.DARK_GREY, k & 1);
      }
      const horiz = Math.abs(ux) >= Math.abs(uy);
      const mx = pCur.x;
      const my = pCur.y - 3;
      if (horiz) {
        const sign = ux >= 0 ? 1 : -1;
        rectFill(vctx, mx - 2, my - 1, 4, 2, VIC.WHITE);
        rectFill(vctx, sign > 0 ? mx + 2 : mx - 3, my - 1, 1, 2, VIC.RED);
        rectFill(vctx, sign > 0 ? mx - 3 : mx + 2, my - 1, 1, 2, frame === 0 ? VIC.YELLOW : VIC.LIGHT_RED);
      } else {
        const sign = uy >= 0 ? 1 : -1;
        rectFill(vctx, mx - 1, my - 2, 2, 4, VIC.WHITE);
        rectFill(vctx, mx - 1, sign > 0 ? my + 2 : my - 3, 2, 1, VIC.RED);
        rectFill(vctx, mx - 1, sign > 0 ? my - 3 : my + 2, 2, 1, frame === 0 ? VIC.YELLOW : VIC.LIGHT_RED);
      }
    }
  }

  // 14. Active effects (3-frame pixel starburst explosions & radar pings).
  if (Array.isArray(view.activeEffects)) {
    for (let i = 0; i < view.activeEffects.length; i += 1) {
      const fx = view.activeEffects[i];
      const dur = fx.duration > 0 ? fx.duration : 0.45;
      const prog = clamp((fx.age || 0) / dur, 0, 1);
      const pt = toVirt(fx.x, fx.y);
      if (fx.kind === 'hit') {
        const r = prog < 0.5 ? 3 : 5;
        drawLine(vctx, pt.x - r, pt.y, pt.x + r, pt.y, VIC.YELLOW);
        drawLine(vctx, pt.x, pt.y - r, pt.x, pt.y + r, VIC.WHITE);
      } else if (fx.kind === 'blast' || fx.kind === 'kill') {
        const maxR = Math.max(8, Math.round((fx.r || 1.0) * TAC_TILE_PX));
        const stage = prog < 0.33 ? 0 : prog < 0.66 ? 1 : 2;
        if (stage === 0) {
          drawStarburstPx(vctx, pt.x, pt.y, 7, Math.round(maxR * 0.72), Math.round(maxR * 0.32), 0, VIC.LIGHT_RED);
          drawStarburstPx(vctx, pt.x, pt.y, 6, Math.round(maxR * 0.5), Math.round(maxR * 0.22), 20, VIC.YELLOW);
          drawDisc(vctx, pt.x, pt.y, Math.max(2, Math.round(maxR * 0.22)), VIC.WHITE);
        } else if (stage === 1) {
          drawStarburstPx(vctx, pt.x, pt.y, 8, maxR, Math.round(maxR * 0.44), 15, VIC.RED);
          drawStarburstPx(vctx, pt.x, pt.y, 7, Math.round(maxR * 0.7), Math.round(maxR * 0.28), -12, VIC.LIGHT_RED);
          drawStarburstPx(vctx, pt.x, pt.y, 5, Math.round(maxR * 0.38), Math.round(maxR * 0.16), 8, VIC.YELLOW);
          drawCircleOutline(vctx, pt.x, pt.y, maxR + 2, VIC.WHITE, 4, 2);
        } else {
          drawCircleOutline(vctx, pt.x, pt.y, Math.round(maxR * 1.15), VIC.DARK_GREY, 3, 2);
          drawCircleOutline(vctx, pt.x, pt.y, Math.round(maxR * 0.75), VIC.RED, 4, 2);
          fillCheckerRect(vctx, pt.x - 4, pt.y - 4, 8, 8, VIC.DARK_GREY, 0);
        }
      } else if (fx.kind === 'ping') {
        const pr = Math.round(6 + prog * 36);
        drawCircleOutline(vctx, pt.x, pt.y, pr, fx.team === localTeam ? VIC.CYAN : VIC.LIGHT_RED, 4, 2);
      } else if (fx.kind === 'stun') {
        const maxR = Math.max(14, Math.round((fx.r || 2.6) * TAC_TILE_PX));
        const outerR = Math.max(2, Math.round(maxR * (0.2 + prog * 0.95)));
        const innerR = Math.max(1, Math.round(outerR * 0.72));
        drawCircleOutline(vctx, pt.x, pt.y, outerR, VIC.CYAN);
        drawCircleOutline(vctx, pt.x, pt.y, innerR, prog < 0.5 ? VIC.WHITE : VIC.YELLOW, 3, 2);
        if (prog < 0.45) {
          drawCircleOutline(vctx, pt.x, pt.y, Math.max(1, outerR - 1), VIC.WHITE, 4, 2);
        }
        // Tiny electric spark ticks around shockwave perimeter
        for (let k = 0; k < 8; k += 1) {
          const a = (k * Math.PI) / 4 + (frame === 0 ? 0 : 0.35);
          const sx = Math.round(pt.x + Math.cos(a) * outerR);
          const sy = Math.round(pt.y + Math.sin(a) * outerR);
          rectFill(vctx, sx, sy, 1, 1, k % 2 === 0 ? VIC.WHITE : VIC.YELLOW);
        }
      }
    }
  }

  // 15. Crisp pixel diamond targeting reticle.
  if (view.hoverWorld && mode !== 'normal') {
    const hp = toVirt(view.hoverWorld.x, view.hoverWorld.y);
    const r = frame === 0 ? 7 : 8;
    const col = mode === 'attack'
      ? VIC.RED
      : mode === 'missile'
        ? VIC.LIGHT_RED
        : mode === 'drone'
          ? VIC.LIGHT_GREEN
          : VIC.WHITE;
    const alt = mode === 'missile' || mode === 'attack' ? VIC.YELLOW : VIC.CYAN;
    if (mode === 'missile') {
      drawCircleOutline(vctx, hp.x, hp.y, Math.round(MISSILE_SPEC.splashRadius * TAC_TILE_PX), VIC.RED, 4, 2);
    }
    drawLine(vctx, hp.x, hp.y - r - 1, hp.x + r + 1, hp.y, VIC.BLACK);
    drawLine(vctx, hp.x + r + 1, hp.y, hp.x, hp.y + r + 1, VIC.BLACK);
    drawLine(vctx, hp.x, hp.y + r + 1, hp.x - r - 1, hp.y, VIC.BLACK);
    drawLine(vctx, hp.x - r - 1, hp.y, hp.x, hp.y - r - 1, VIC.BLACK);
    drawLine(vctx, hp.x, hp.y - r, hp.x + r, hp.y, col);
    drawLine(vctx, hp.x + r, hp.y, hp.x, hp.y + r, col);
    drawLine(vctx, hp.x, hp.y + r, hp.x - r, hp.y, col);
    drawLine(vctx, hp.x - r, hp.y, hp.x, hp.y - r, col);
    rectFill(vctx, hp.x - 2, hp.y, 5, 1, alt);
    rectFill(vctx, hp.x, hp.y - 2, 1, 5, alt);
  }

  // 16. Corner sector tag (e.g. SEC E-4).
  const colIdx = clamp(Math.floor((cam.x / GRID_W) * 8), 0, 7);
  const rowNum = clamp(Math.floor((cam.y / GRID_H) * 8) + 1, 1, 8);
  const secTag = `SEC ${SECTOR_COLS[colIdx]}-${rowNum}`;
  const secW = measureC64Text(secTag, 1) + 4;
  rectFill(vctx, 3, 3, secW, 11, VIC.BLACK);
  drawC64Text(vctx, secTag, 5, 5, 1, VIC.YELLOW, 'left');

  // 17. Battle Console offline static snow & warning banner.
  if (view.battleOffline === true && !view.replayMode) {
    fillStaticNoise(vctx, 0, 0, vw, vh, staticPhase + 1);
    const singleLine = vw >= 192;
    const sub = 'PRESS F4 TO REPAIR';
    const boxH = singleLine ? 30 : 40;
    const boxW = Math.min(vw - 8, singleLine ? 188 : 160);
    const bx = Math.round((vw - boxW) * 0.5);
    const by = Math.round((vh - boxH) * 0.5);
    const borderCol = blink === 0 ? VIC.RED : VIC.LIGHT_RED;
    const titleCol = blink === 0 ? VIC.YELLOW : VIC.WHITE;
    rectFill(vctx, bx, by, boxW, boxH, VIC.BLACK);
    rectOutline(vctx, bx, by, boxW, boxH, borderCol, 1);
    rectOutline(vctx, bx + 2, by + 2, boxW - 4, boxH - 4, VIC.YELLOW, 1);
    if (singleLine) {
      drawC64Text(vctx, 'BATTLE CONSOLE OFFLINE', vw * 0.5, by + 6, 1, titleCol, 'center');
      drawC64Text(vctx, sub, vw * 0.5, by + 18, 1, VIC.WHITE, 'center');
    } else {
      drawC64Text(vctx, 'BATTLE CONSOLE', vw * 0.5, by + 6, 1, titleCol, 'center');
      drawC64Text(vctx, 'OFFLINE', vw * 0.5, by + 16, 1, titleCol, 'center');
      drawC64Text(vctx, sub, vw * 0.5, by + 28, 1, VIC.WHITE, 'center');
    }
  }

  const scaleDpr = dpr || 1;
  if (buf) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      buf.canvas,
      Math.round(dx * scaleDpr),
      Math.round(dy * scaleDpr),
      Math.max(1, Math.round(dw * scaleDpr)),
      Math.max(1, Math.round(dh * scaleDpr)),
    );
    ctx.setTransform(scaleDpr, 0, 0, scaleDpr, 0, 0);
  }

  if (view.dragBox && view.dragBox.pane === 'tactical') {
    const db = view.dragBox;
    const mx = Math.min(db.x0, db.x1);
    const my = Math.min(db.y0, db.y1);
    const mw = Math.abs(db.x1 - db.x0);
    const mh = Math.abs(db.y1 - db.y0);
    if (mw >= 2 || mh >= 2) {
      drawDashedRect(ctx, mx, my, mw, mh, VIC.WHITE, VIC.BLACK, 4, 1);
    }
  }
}

// ============================================================================
// 4. TELEMETRY CRT (256-PX WIDE VIRTUAL BUFFER, FLAT ORANGE)
// ============================================================================

const BLUEPRINT_PAL = Object.freeze({
  '#': VIC.YELLOW,
  '+': VIC.WHITE,
});

export function renderC64Telemetry(ctx, size, params) {
  const { cssW, cssH, dpr } = size;
  const { map, state, view = {}, timeSec = 0, scenarioName, callsigns } = params || {};
  const localTeam = view.localTeam === 1 ? 1 : 0;
  const mode = view.mode || 'normal';
  const innerW = Math.max(1, cssW);
  const innerH = Math.max(1, cssH);
  const vh = Math.max(120, Math.min(200, Math.round(TEL_W * (innerH / innerW))));
  const blink = Math.floor(timeSec * 4) & 1;

  const isDestMode = mode === 'dest' || mode === 'attack';
  const bgCol = isDestMode ? (view.destIsGroup === true ? VIC.PURPLE : VIC.GREEN) : VIC.ORANGE;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rectFill(ctx, 0, 0, cssW, cssH, bgCol);

  const buf = getBuffer('telemetry', TEL_W, vh);
  const vctx = buf ? buf.ctx : createDirectProxy(ctx, 0, 0, cssW / TEL_W, cssH / vh);

  // Full-CRT magenta/green screen during destination/attack order mode.
  if (isDestMode) {
    rectFill(vctx, 0, 0, TEL_W, vh, bgCol);
    rectOutline(vctx, 0, 0, TEL_W, vh, VIC.BLACK, 1);
    rectOutline(vctx, 3, 3, TEL_W - 6, vh - 6, blink === 0 ? VIC.WHITE : VIC.LIGHT_GREY, 1);
    drawC64Text(vctx, 'SETTING DESTINATION', TEL_W * 0.5, Math.round(vh * 0.5 - 4), 1, VIC.WHITE, 'center');
    if (buf) {
      const pxW = ctx.canvas ? ctx.canvas.width : Math.round(cssW * (dpr || 1));
      const pxH = ctx.canvas ? ctx.canvas.height : Math.round(cssH * (dpr || 1));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(buf.canvas, 0, 0, Math.round(pxW), Math.round(pxH));
    }
    return;
  }

  // Flat solid ORANGE background & crisp 1px BLACK outer frame.
  rectFill(vctx, 0, 0, TEL_W, vh, VIC.ORANGE);
  rectOutline(vctx, 0, 0, TEL_W, vh, VIC.BLACK, 1);

  const units = state && Array.isArray(state.units) ? state.units : [];
  const selCount = countSelected(view.selectedIds);
  let primary = null;
  if (view.primaryUnitId !== null && view.primaryUnitId !== undefined) {
    primary = units.find((u) => u.id === view.primaryUnitId) || null;
  }
  if (!primary && selCount > 0) {
    primary = units.find((u) => isSelected(view.selectedIds, u.id)) || null;
  }

  const pad = Math.floor((vh - 120) / 5);
  const topShift = vh > 156 ? Math.floor((vh - 156) * 0.35) : 0;

  if (primary) {
    const spec = UNIT_SPECS[primary.type] || UNIT_SPECS[UNIT_TYPE.GRUNT];
    const isFriendly = primary.team === localTeam;
    const maxE = primary.maxEnergy > 0 ? primary.maxEnergy : 100;
    const curE = primary.energy ?? maxE;
    const prefix = curE < maxE * 0.99 || primary.stunned ? '* ' : '';
    const numStr = String(primary.num ?? 0).padStart(2, '0');
    const extra = selCount > 1 ? ` +${selCount - 1}` : '';
    const title = `${prefix}${spec.label} ${numStr}${extra}`.slice(0, 30);

    let y = 5 + Math.min(6, pad) + topShift;
    drawC64Text(vctx, title, TEL_W * 0.5, y, 1, isFriendly ? VIC.WHITE : VIC.YELLOW, 'center');
    y += 11 + Math.min(4, pad);

    const groupStr = isFriendly ? `GROUP: ${primary.group || '-'}` : 'HOSTILE';
    const tile = map ? getTile(map, Math.floor(primary.x), Math.floor(primary.y)) : TERRAIN.CLEAR;
    const terrainStr = primary.type === UNIT_TYPE.DRONE ? 'AIRBORNE' : (TERRAIN_TAGS[tile] || 'CLEAR');
    drawC64Text(vctx, groupStr, 6, y, 1, VIC.YELLOW, 'left');
    drawC64Text(vctx, terrainStr, TEL_W - 6, y, 1, VIC.YELLOW, 'right');
    y += 10 + Math.min(3, pad);

    // Horizontal YELLOW rule above 3-view blueprint strip.
    rectFill(vctx, 4, y, TEL_W - 8, 1, VIC.YELLOW);
    y += 3 + Math.min(4, pad);

    const bp = C64_BLUEPRINTS[primary.type] || C64_BLUEPRINTS[UNIT_TYPE.GRUNT];
    const centers = [48, 128, 208];
    const views = [
      ['F', bp.front],
      ['S', bp.side],
      ['T', bp.top],
    ];
    for (let i = 0; i < 3; i += 1) {
      const cx = centers[i];
      drawBitmap(vctx, views[i][1], cx - 16, y, BLUEPRINT_PAL, 0, 2);
      if (vh >= 134) {
        drawC64Text(vctx, views[i][0], cx, y + 26, 1, VIC.YELLOW, 'center');
      } else {
        drawTinyText(vctx, views[i][0], cx, y + 26, VIC.YELLOW, 'center', 1);
      }
    }
    if (primary.healing && blink === 0) {
      drawTinyText(vctx, '+RPR+', TEL_W - 6, y, VIC.LIGHT_GREEN, 'right', 1);
    }

    y += (vh >= 134 ? 35 : 33) + Math.min(4, pad);
    rectFill(vctx, 4, y, TEL_W - 8, 1, VIC.YELLOW);
    y += 4 + Math.min(5, pad);

    // ENERGY:100% + 16-cell chunky segmented block bar.
    const ratio = clamp(curE / maxE, 0, 1);
    const pct = Math.round(ratio * 100);
    drawC64Text(vctx, `ENERGY:${pct}%`, 6, y, 1, VIC.YELLOW, 'left');

    const cells = 16;
    const cellW = 8;
    const gap = 1;
    const barW = cells * cellW + (cells - 1) * gap; // 143px
    const barX = TEL_W - 6 - barW - 2;
    const barY = y - 1;
    rectFill(vctx, barX, barY, barW + 2, 9, VIC.BLACK);
    const lit = ratio > 0 ? Math.max(1, Math.round(ratio * cells)) : 0;
    const barCol = ratio > 0.55 ? VIC.YELLOW : ratio > 0.25 ? VIC.LIGHT_RED : VIC.RED;
    for (let i = 0; i < cells; i += 1) {
      rectFill(vctx, barX + 1 + i * (cellW + gap), barY + 1, cellW, 7, i < lit ? barCol : VIC.BROWN);
    }
    y += 12 + Math.min(5, pad);

    drawC64Text(vctx, `WEAPON: ${formatWeapon(primary)}`.slice(0, 30), 6, y, 1, VIC.YELLOW, 'left');
    y += 11 + Math.min(4, pad);

    const comcenSpecials = state ? (state.specials || state.comcen || null) : null;
    const hasComcenSpecials = primary.type === UNIT_TYPE.COMCEN && isFriendly && Boolean(comcenSpecials);
    const hasDroneFuel = primary.type === UNIT_TYPE.DRONE && typeof primary.fuel === 'number';
    const hasDroneTtl = !hasDroneFuel && primary.type === UNIT_TYPE.DRONE && typeof primary.ttl === 'number';
    if (hasComcenSpecials) {
      const sp = comcenSpecials;
      const mCd = sp.missileCd > 0.1 ? `(${Math.ceil(sp.missileCd)}S)` : '';
      const dCd = sp.droneCd > 0.1 ? `(${Math.ceil(sp.droneCd)}S)` : '';
      const mslStr = String(sp.missiles ?? 0).padStart(2, '0');
      drawC64Text(vctx, `MSL:${mslStr}${mCd} DRN:${sp.drones ?? 0}${dCd}`.slice(0, 30), 6, y, 1, VIC.WHITE, 'left');
      y += 11 + Math.min(4, pad);
    } else if (hasDroneFuel) {
      drawC64Text(vctx, `FUEL: ${Math.ceil(primary.fuel)}%`, 6, y, 1, VIC.WHITE, 'left');
      y += 11 + Math.min(4, pad);
    } else if (hasDroneTtl) {
      drawC64Text(vctx, `CHARGE: ${Math.ceil(primary.ttl)}S`, 6, y, 1, VIC.WHITE, 'left');
      y += 11 + Math.min(4, pad);
    }

    drawC64Text(vctx, `ACTION: ${formatAction(primary, state ? state.phase : PHASES.PLAYING)}`.slice(0, 30), 6, y, 1, VIC.YELLOW, 'left');
  } else {
    const phase = state ? state.phase : PHASES.SETUP;
    const title = String(
      scenarioName || (map && SCENARIOS[map.scenario] ? SCENARIOS[map.scenario].name : 'STANDARD SCRIMMAGE'),
    ).toUpperCase().slice(0, 30);

    let y = 6 + Math.min(6, pad) + topShift;
    drawC64Text(vctx, title, TEL_W * 0.5, y, 1, VIC.YELLOW, 'center');
    y += 12 + Math.min(5, pad);

    let sub = 'LINK ACTIVE';
    if (view.replayMode) sub = 'GAME FILM REPLAY';
    else if (phase === PHASES.SETUP) {
      const myReady = state && Array.isArray(state.ready) ? state.ready[localTeam] : false;
      sub = myReady ? 'SETUP: READY' : 'SETUP: DEPLOY FORCES';
    } else if (phase === PHASES.ENDED) {
      if (state && state.winner === localTeam) sub = 'RESULT: VICTORY!';
      else if (state && state.winner !== null) sub = 'RESULT: DEFEAT';
      else sub = 'RESULT: DRAW';
    }
    drawC64Text(vctx, sub, TEL_W * 0.5, y, 1, VIC.WHITE, 'center');
    y += 12 + Math.min(5, pad);

    // Unit tally box.
    const counts = { grunt: 0, rider: 0, boomer: 0, spy: 0, comcen: 0, drone: 0 };
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.team === localTeam && Object.prototype.hasOwnProperty.call(counts, u.type)) {
        counts[u.type] += 1;
      }
    }
    const pad2 = (n) => String(n).padStart(2, '0');
    const showSpecials = !view.replayMode && state && state.specials && counts.comcen > 0;
    const boxH = showSpecials ? 38 : 28;
    const boxX = 12;
    const boxW = TEL_W - 24;
    rectOutline(vctx, boxX, y, boxW, boxH, VIC.BROWN, 1);
    rectOutline(vctx, boxX + 1, y + 1, boxW - 2, boxH - 2, VIC.YELLOW, 1);

    const row1 = `GR:${pad2(counts.grunt)} RI:${pad2(counts.rider)} BO:${pad2(counts.boomer)}`;
    const row2 = `SP:${pad2(counts.spy)} CC:${pad2(counts.comcen)}${counts.drone > 0 ? ` DR:${pad2(counts.drone)}` : ''}`;
    drawC64Text(vctx, row1, TEL_W * 0.5, y + 5, 1, VIC.YELLOW, 'center');
    drawC64Text(vctx, row2, TEL_W * 0.5, y + 16, 1, VIC.YELLOW, 'center');
    if (showSpecials) {
      drawC64Text(vctx, `MSL:${state.specials.missiles} DRN:${state.specials.drones}`, TEL_W * 0.5, y + 27, 1, VIC.WHITE, 'center');
    }
    y += boxH + 8 + Math.min(6, pad);

    // Callsigns (up to 12 chars) & 3-digit padded scores.
    const s0 = state && Array.isArray(state.scores) ? state.scores[0] : 0;
    const s1 = state && Array.isArray(state.scores) ? state.scores[1] : 0;
    const n0 = (Array.isArray(callsigns) && callsigns[0] ? String(callsigns[0]) : 'ALPHA').slice(0, 12);
    const n1 = (Array.isArray(callsigns) && callsigns[1] ? String(callsigns[1]) : 'BRAVO').slice(0, 12);
    const leftStr = localTeam === 0 ? `${n0} ${String(s0).padStart(3, '0')}` : `${n1} ${String(s1).padStart(3, '0')}`;
    const rightStr = localTeam === 0 ? `${String(s1).padStart(3, '0')} ${n1}` : `${String(s0).padStart(3, '0')} ${n0}`;
    if (leftStr.length + rightStr.length <= 30) {
      drawC64Text(vctx, leftStr, 4, y, 1, VIC.WHITE, 'left');
      drawC64Text(vctx, rightStr, TEL_W - 4, y, 1, VIC.YELLOW, 'right');
      y += 13 + Math.min(6, pad);
    } else {
      drawC64Text(vctx, leftStr, 4, y, 1, VIC.WHITE, 'left');
      y += 9;
      drawC64Text(vctx, rightStr, TEL_W - 4, y, 1, VIC.YELLOW, 'right');
      y += 10;
    }

    const clicks = state && Number.isFinite(state.clicksLeft) ? Math.max(0, state.clicksLeft) : 0;
    drawC64Text(vctx, `CLICKS LEFT: ${clicks.toFixed(1)}`, TEL_W * 0.5, y, 1, VIC.WHITE, 'center');

    let hint = 'PRESS 1-6 OR CLICK UNIT';
    if (view.replayMode) hint = 'SPACE PLAY  1-4X SPEED';
    else if (phase === PHASES.SETUP) hint = 'RIGHT-CLICK MOVE / F1 READY';
    else if (phase === PHASES.ENDED) hint = 'REVIEW FILM OR REMATCH';
    drawC64Text(vctx, hint, TEL_W * 0.5, vh - 12, 1, VIC.YELLOW, 'center');
  }

  // Active targeting mode flash banner for non-destination modes.
  const banner = MODE_BANNERS[mode];
  if (banner) {
    const bh = 19;
    const by = Math.round(vh * 0.46 - bh * 0.5);
    const bx = 12;
    const bw = TEL_W - 24;
    rectFill(vctx, bx, by, bw, bh, banner.bg);
    rectOutline(vctx, bx, by, bw, bh, VIC.BLACK, 1);
    if (blink === 0) {
      rectOutline(vctx, bx + 1, by + 1, bw - 2, bh - 2, VIC.WHITE, 1);
    }
    drawC64Text(vctx, banner.text, TEL_W * 0.5, by + 6, 1, banner.fg, 'center');
  }

  if (buf) {
    const pxW = ctx.canvas ? ctx.canvas.width : Math.round(cssW * (dpr || 1));
    const pxH = ctx.canvas ? ctx.canvas.height : Math.round(cssH * (dpr || 1));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf.canvas, 0, 0, Math.round(pxW), Math.round(pxH));
  }
}
