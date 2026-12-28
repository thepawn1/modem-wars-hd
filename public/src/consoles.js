// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Dedicated ComCen console Canvas 2D renderers for Modem Wars HD:
// 1. Radar / Missile Defense console (monochrome 1-bit scanner + hardware rack)
// 2. Drone Pilot cockpit (manual thermal-camera viewport + compass/fuel/launch/strike)
// 3. ComCen Support / Repair wireframe schematic (blue diagnostic / red stunned)
//
// In `c64` mode, rendering strictly uses the 16 opaque VIC-II Colodore/Pepto hex
// colors via integer-pixel virtual buffers, fillRect-only raster primitives,
// 8x8 drawC64Text, imageSmoothingEnabled = false, and integer backing-store blits.
// Safely importable in Node 24 without a DOM or OffscreenCanvas.

import { drawC64Text, measureC64Text } from './c64_font.js';
import {
  DRONE_SPEC,
  GRID_H,
  GRID_W,
  RADAR_SPEC,
  TERRAIN,
  UNIT_TYPE,
} from './constants.js';
import { drawPixelText, getPalette, measurePixelText } from './palettes.js';

// Local frozen 16-color VIC-II Colodore/Pepto palette (kept local to avoid coupling with c64.js).
const VIC = Object.freeze({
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

// Console color themes for EGA, strict C64 VIC-II, and CGA Palette 1.
const THEMES = Object.freeze({
  ega: Object.freeze({
    isC64: false,
    chassisTop: '#8b95a3',
    chassisMid: '#6d7785',
    chassisBot: '#505966',
    plateTop: '#7e8896',
    plateBot: '#5b6472',
    bevelHi: '#c4cdd9',
    bevelLo: '#2b313a',
    outline: '#10141a',
    rivetHi: '#d4dce6',
    rivetLo: '#252b33',
    labelInk: '#f2f5f8',
    labelDark: '#161b22',
    labelShadow: '#1d222b',
    tickerBg: '#12161c',
    tickerText: '#e6edf5',
    tickerBorder: '#353e4b',
    crtBg: '#000000',
    radarRing: '#666666',
    radarAxis: '#383838',
    radarHill1: '#a8a8a8',
    radarHill2: '#ffffff',
    radarWoods: '#9a9a9a',
    radarRiver: '#c8c8c8',
    radarBridge: '#ffffff',
    radarSweep: '#ffffff',
    radarSweepTrail: '#707070',
    radarCross: '#ff3b30',
    radarDroneHi: '#ff6e66',
    radarBlurryA: '#ffffff',
    radarBlurryB: '#888888',
    alertOffBg: '#2e1012',
    alertOffText: '#6e3438',
    alertOnA: '#d4242a',
    alertOnB: '#ff5555',
    alertOnText: '#ffffff',
    alertOnTextAlt: '#fff4a3',
    fireBg: '#c82026',
    fireHi: '#ff6660',
    fireLo: '#660c10',
    fireDim: '#4d3a3c',
    fireDimHi: '#6b5658',
    fireDimLo: '#2d2224',
    launchBg: '#2ebd6b',
    launchHi: '#6ef0a4',
    launchLo: '#115930',
    launchDim: '#344c3f',
    launchDimHi: '#4a6657',
    launchDimLo: '#1d2b24',
    strikeBg: '#e03c32',
    strikeHi: '#ff8278',
    strikeLo: '#6e140e',
    strikePulse: '#ff6854',
    strikeText: '#ffe840',
    strikeDim: '#4d3635',
    strikeDimHi: '#694d4c',
    strikeDimLo: '#2b1d1c',
    dialBg: '#2b48d8',
    dialBgDeep: '#182b8f',
    dialRimHi: '#6c8aff',
    dialRimLo: '#0d1857',
    dialTick: '#d8e4ff',
    dialLabel: '#ffffff',
    dialNorth: '#ffe840',
    dialNeedle: '#e62e2d',
    dialNeedleHi: '#ff8a80',
    dialNeedleLo: '#6b0a0a',
    dialFuelArc: '#7ef4ff',
    dialFuelLow: '#ffe840',
    odoBg: '#0c0e12',
    odoSlot: '#181c22',
    odoText: '#ffffff',
    odoDiv: '#5a6370',
    odoBorder: '#050608',
    fuelWarnA: '#ff3b30',
    fuelWarnB: '#ffe840',
    thermBg: '#ff7362',
    thermRiver: '#a83c18',
    thermBank: '#782208',
    thermRipple: '#d45c36',
    thermHill1: '#cc4a28',
    thermHill2: '#8a260a',
    thermWoodsA: '#b83c1e',
    thermWoodsB: '#8f2910',
    thermBridge: '#63280c',
    thermPlank: '#d97a48',
    thermRec: '#4a4e56',
    thermRecGlow: '#fff066',
    thermFriend: '#1e1e24',
    thermFriendHi: '#4a4e5c',
    thermEnemy: '#000000',
    thermCoreA: '#fff066',
    thermCoreB: '#ffffff',
    thermReticle: '#000000',
    thermReticleHot: '#fff066',
    thermHint: '#7b8794',
    repBgOk: '#081ea8',
    repBgOkDeep: '#04116b',
    repBgStun: '#a80808',
    repBgStunDeep: '#6b0404',
    repWire: '#ffffff',
    repWireDim: '#9eb6ff',
    repWireStunDim: '#ffb2b2',
    repText: '#ffffff',
    repAccent: '#ffe840',
    repOk: '#7090ff',
    repDamaged: '#ff2a2a',
    repSelected: '#ffe840',
    repBarBg: '#200606',
    repBarOkBg: '#040d4a',
    repBarFill: '#ffe840',
    repBarDamaged: '#ff5252',
    repSpark: '#fff275',
  }),
  c64: Object.freeze({
    isC64: true,
    chassisTop: VIC.GREY,
    chassisMid: VIC.GREY,
    chassisBot: VIC.GREY,
    plateTop: VIC.GREY,
    plateBot: VIC.GREY,
    bevelHi: VIC.LIGHT_GREY,
    bevelLo: VIC.DARK_GREY,
    outline: VIC.BLACK,
    rivetHi: VIC.LIGHT_GREY,
    rivetLo: VIC.DARK_GREY,
    labelInk: VIC.WHITE,
    labelDark: VIC.BLACK,
    labelShadow: VIC.BLACK,
    tickerBg: VIC.BLACK,
    tickerText: VIC.LIGHT_GREY,
    tickerBorder: VIC.DARK_GREY,
    crtBg: VIC.BLACK,
    radarRing: VIC.DARK_GREY,
    radarAxis: VIC.DARK_GREY,
    radarHill1: VIC.LIGHT_GREY,
    radarHill2: VIC.WHITE,
    radarWoods: VIC.GREY,
    radarRiver: VIC.LIGHT_GREY,
    radarBridge: VIC.WHITE,
    radarSweep: VIC.WHITE,
    radarSweepTrail: VIC.GREY,
    radarCross: VIC.LIGHT_RED,
    radarCrossAlt: VIC.RED,
    radarDroneHi: VIC.LIGHT_RED,
    radarBlurryA: VIC.WHITE,
    radarBlurryB: VIC.GREY,
    alertOffBg: VIC.DARK_GREY,
    alertOffText: VIC.BLACK,
    alertOnA: VIC.RED,
    alertOnB: VIC.LIGHT_RED,
    alertOnText: VIC.WHITE,
    alertOnTextAlt: VIC.YELLOW,
    fireBg: VIC.RED,
    fireHi: VIC.LIGHT_RED,
    fireLo: VIC.BLACK,
    fireDim: VIC.DARK_GREY,
    fireDimHi: VIC.GREY,
    fireDimLo: VIC.BLACK,
    launchBg: VIC.GREEN,
    launchHi: VIC.LIGHT_GREEN,
    launchLo: VIC.BLACK,
    launchDim: VIC.DARK_GREY,
    launchDimHi: VIC.GREY,
    launchDimLo: VIC.BLACK,
    strikeBg: VIC.RED,
    strikeHi: VIC.LIGHT_RED,
    strikeLo: VIC.BLACK,
    strikePulse: VIC.LIGHT_RED,
    strikeText: VIC.YELLOW,
    strikeDim: VIC.DARK_GREY,
    strikeDimHi: VIC.GREY,
    strikeDimLo: VIC.BLACK,
    dialBg: VIC.BLUE,
    dialBgDeep: VIC.BLUE,
    dialRimHi: VIC.LIGHT_BLUE,
    dialRimLo: VIC.BLACK,
    dialTick: VIC.WHITE,
    dialLabel: VIC.WHITE,
    dialNorth: VIC.YELLOW,
    dialNeedle: VIC.RED,
    dialNeedleHi: VIC.LIGHT_RED,
    dialNeedleLo: VIC.BLACK,
    dialFuelArc: VIC.CYAN,
    dialFuelLow: VIC.YELLOW,
    odoBg: VIC.BLACK,
    odoSlot: VIC.BLACK,
    odoText: VIC.WHITE,
    odoDiv: VIC.GREY,
    odoBorder: VIC.WHITE,
    fuelWarnA: VIC.RED,
    fuelWarnB: VIC.YELLOW,
    thermBg: VIC.LIGHT_RED,
    thermRiver: VIC.ORANGE,
    thermBank: VIC.BROWN,
    thermRipple: VIC.RED,
    thermHill1: VIC.RED,
    thermHill2: VIC.BROWN,
    thermWoodsA: VIC.RED,
    thermWoodsB: VIC.ORANGE,
    thermBridge: VIC.BROWN,
    thermPlank: VIC.ORANGE,
    thermRec: VIC.DARK_GREY,
    thermRecGlow: VIC.YELLOW,
    thermFriend: VIC.DARK_GREY,
    thermFriendHi: VIC.LIGHT_GREY,
    thermEnemy: VIC.BLACK,
    thermCoreA: VIC.YELLOW,
    thermCoreB: VIC.WHITE,
    thermReticle: VIC.BLACK,
    thermReticleHot: VIC.YELLOW,
    thermHint: VIC.LIGHT_GREY,
    repBgOk: VIC.BLUE,
    repBgOkDeep: VIC.BLUE,
    repBgStun: VIC.RED,
    repBgStunDeep: VIC.RED,
    repWire: VIC.WHITE,
    repWireDim: VIC.LIGHT_BLUE,
    repWireStunDim: VIC.LIGHT_RED,
    repText: VIC.WHITE,
    repAccent: VIC.YELLOW,
    repOk: VIC.LIGHT_BLUE,
    repDamaged: VIC.LIGHT_RED,
    repSelected: VIC.YELLOW,
    repBarBg: VIC.BLACK,
    repBarOkBg: VIC.BLACK,
    repBarFill: VIC.YELLOW,
    repBarDamaged: VIC.LIGHT_RED,
    repSpark: VIC.YELLOW,
  }),
  cga: Object.freeze({
    isC64: false,
    chassisTop: '#242424',
    chassisMid: '#141414',
    chassisBot: '#080808',
    plateTop: '#1e1e1e',
    plateBot: '#0e0e0e',
    bevelHi: '#ffffff',
    bevelLo: '#555555',
    outline: '#000000',
    rivetHi: '#ffffff',
    rivetLo: '#555555',
    labelInk: '#ffffff',
    labelDark: '#000000',
    labelShadow: '#000000',
    tickerBg: '#000000',
    tickerText: '#55ffff',
    tickerBorder: '#ffffff',
    crtBg: '#000000',
    radarRing: '#555555',
    radarAxis: '#2e2e2e',
    radarHill1: '#aaaaaa',
    radarHill2: '#ffffff',
    radarWoods: '#888888',
    radarRiver: '#cccccc',
    radarBridge: '#ffffff',
    radarSweep: '#ffffff',
    radarSweepTrail: '#666666',
    radarCross: '#ff55dd',
    radarDroneHi: '#ff55dd',
    radarBlurryA: '#ffffff',
    radarBlurryB: '#888888',
    alertOffBg: '#22001c',
    alertOffText: '#66335c',
    alertOnA: '#b80088',
    alertOnB: '#ff55dd',
    alertOnText: '#ffffff',
    alertOnTextAlt: '#000000',
    fireBg: '#c80098',
    fireHi: '#ff88e8',
    fireLo: '#52003e',
    fireDim: '#331c2e',
    fireDimHi: '#55334e',
    fireDimLo: '#160a14',
    launchBg: '#00a8c0',
    launchHi: '#55ffff',
    launchLo: '#004452',
    launchDim: '#123036',
    launchDimHi: '#24525c',
    launchDimLo: '#08181c',
    strikeBg: '#c80098',
    strikeHi: '#ff88e8',
    strikeLo: '#52003e',
    strikePulse: '#ff55dd',
    strikeText: '#ffffff',
    strikeDim: '#331c2e',
    strikeDimHi: '#55334e',
    strikeDimLo: '#160a14',
    dialBg: '#004466',
    dialBgDeep: '#002236',
    dialRimHi: '#55ffff',
    dialRimLo: '#00111c',
    dialTick: '#55ffff',
    dialLabel: '#ffffff',
    dialNorth: '#ff55dd',
    dialNeedle: '#ff55dd',
    dialNeedleHi: '#ffffff',
    dialNeedleLo: '#5a0044',
    dialFuelArc: '#55ffff',
    dialFuelLow: '#ff55dd',
    odoBg: '#000000',
    odoSlot: '#0c0c0c',
    odoText: '#ffffff',
    odoDiv: '#55ffff',
    odoBorder: '#ffffff',
    fuelWarnA: '#ff55dd',
    fuelWarnB: '#55ffff',
    thermBg: '#ff55dd',
    thermRiver: '#7a045a',
    thermBank: '#420030',
    thermRipple: '#c81496',
    thermHill1: '#b8108a',
    thermHill2: '#5c0044',
    thermWoodsA: '#a80c7e',
    thermWoodsB: '#6e0450',
    thermBridge: '#380028',
    thermPlank: '#55ffff',
    thermRec: '#222222',
    thermRecGlow: '#55ffff',
    thermFriend: '#004466',
    thermFriendHi: '#55ffff',
    thermEnemy: '#000000',
    thermCoreA: '#55ffff',
    thermCoreB: '#ffffff',
    thermReticle: '#000000',
    thermReticleHot: '#55ffff',
    thermHint: '#55ffff',
    repBgOk: '#20002a',
    repBgOkDeep: '#100016',
    repBgStun: '#98107c',
    repBgStunDeep: '#560446',
    repWire: '#ffffff',
    repWireDim: '#55ffff',
    repWireStunDim: '#55ffff',
    repText: '#ffffff',
    repAccent: '#55ffff',
    repOk: '#00a8c0',
    repDamaged: '#ff55dd',
    repSelected: '#55ffff',
    repBarBg: '#160012',
    repBarOkBg: '#0a0010',
    repBarFill: '#55ffff',
    repBarDamaged: '#ff55dd',
    repSpark: '#55ffff',
  }),
});

const REPAIR_HOTSPOTS = Object.freeze([
  Object.freeze({ key: 'energy', label: 'ENG', sx: 0.255, sy: 0.575 }),
  Object.freeze({ key: 'battle', label: 'BTL', sx: 0.375, sy: 0.255 }),
  Object.freeze({ key: 'radar', label: 'RDR', sx: 0.555, sy: 0.275 }),
  Object.freeze({ key: 'drone', label: 'DRN', sx: 0.755, sy: 0.315 }),
]);

const RADAR_CAPTIONS = Object.freeze([
  'AIM WITH MOUSE OR ARROWS  /  CLICK OR SPACE TO FIRE  /  LAUNCH REVEALS COMCEN',
  'AIM: MOUSE/ARROWS  /  FIRE: CLICK/SPACE  /  LAUNCH REVEALS COMCEN',
  'MOUSE/ARROWS AIM / SPACE FIRE / REVEALS COMCEN',
  'AIM + CLICK/SPACE FIRE / REVEALS COMCEN',
  'SPACE TO FIRE / REVEALS COMCEN',
]);

const DRONE_CAPTIONS = Object.freeze([
  'WASD / ARROWS TO STEER  /  SPACE OR CLICK STRIKE TO DETONATE  /  LAUNCH REVEALS COMCEN',
  'WASD/ARROWS: STEER  /  SPACE: STRIKE  /  LAUNCH REVEALS COMCEN',
  'WASD/ARROWS STEER / SPACE STRIKE / REVEALS HQ',
  'ARROWS STEER / SPACE STRIKE',
]);

const buffers = {
  radar: null,
  drone: null,
  repair: null,
};

const layoutCache = new WeakMap();

// ============================================================================
// SHARED MATH, BUFFER, AND STRICT INTEGER-PIXEL PRIMITIVES
// ============================================================================

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function hashInt(x, y, salt) {
  let h = Math.imul((x | 0) + 374761393, 668265263)
    ^ Math.imul((y | 0) + 1274126177, 2246822519)
    ^ Math.imul((salt | 0) + 3266489917, 374761393);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function sampleTile(map, tx, ty) {
  if (!map || !map.tiles) return -1;
  const w = Number.isInteger(map.width) ? map.width : GRID_W;
  const h = Number.isInteger(map.height) ? map.height : GRID_H;
  if (tx < 0 || tx >= w || ty < 0 || ty >= h) return -1;
  return map.tiles[ty * w + tx];
}

function elevationOf(tile) {
  if (tile === TERRAIN.HILL2) return 2;
  if (tile === TERRAIN.HILL1) return 1;
  return 0;
}

function resolveComcen(state) {
  const raw = state && typeof state.comcen === 'object' && state.comcen ? state.comcen : null;
  const spec = state && typeof state.specials === 'object' && state.specials ? state.specials : null;
  const subs = raw && typeof raw.subsystems === 'object' && raw.subsystems ? raw.subsystems : {};
  const rep = raw && typeof raw.repairProgress === 'object' && raw.repairProgress ? raw.repairProgress : {};
  const maxEnergy = raw && Number.isFinite(raw.maxEnergy) && raw.maxEnergy > 0 ? raw.maxEnergy : 100;
  return {
    alive: raw ? raw.alive !== false : true,
    x: raw && Number.isFinite(raw.x) ? raw.x : GRID_W * 0.5,
    y: raw && Number.isFinite(raw.y) ? raw.y : GRID_H * 0.5,
    energy: raw && Number.isFinite(raw.energy) ? clamp(raw.energy, 0, maxEnergy) : maxEnergy,
    maxEnergy,
    stunned: Boolean(raw && raw.stunned),
    stunProgress: raw && Number.isFinite(raw.stunProgress) ? clamp(raw.stunProgress, 0, 100) : 0,
    subsystems: {
      battle: subs.battle === 'damaged' ? 'damaged' : 'ok',
      radar: subs.radar === 'damaged' ? 'damaged' : 'ok',
      drone: subs.drone === 'damaged' ? 'damaged' : 'ok',
    },
    repairProgress: {
      battle: Number.isFinite(rep.battle) ? clamp(rep.battle, 0, 100) : 0,
      radar: Number.isFinite(rep.radar) ? clamp(rep.radar, 0, 100) : 0,
      drone: Number.isFinite(rep.drone) ? clamp(rep.drone, 0, 100) : 0,
    },
    missiles: raw && Number.isFinite(raw.missiles)
      ? Math.max(0, Math.round(raw.missiles))
      : (spec && Number.isFinite(spec.missiles) ? Math.max(0, Math.round(spec.missiles)) : 0),
    drones: raw && Number.isFinite(raw.drones)
      ? Math.max(0, Math.round(raw.drones))
      : (spec && Number.isFinite(spec.drones) ? Math.max(0, Math.round(spec.drones)) : 0),
    missileCd: raw && Number.isFinite(raw.missileCd)
      ? Math.max(0, raw.missileCd)
      : (spec && Number.isFinite(spec.missileCd) ? Math.max(0, spec.missileCd) : 0),
    droneCd: raw && Number.isFinite(raw.droneCd)
      ? Math.max(0, raw.droneCd)
      : (spec && Number.isFinite(spec.droneCd) ? Math.max(0, spec.droneCd) : 0),
  };
}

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

function getC64Buffer(slot, w, h) {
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

// Direct scaled fallback proxy when running in bare Node 24 without document or OffscreenCanvas.
function createDirectProxy(targetCtx, sx, sy) {
  return {
    get fillStyle() {
      return targetCtx.fillStyle;
    },
    set fillStyle(val) {
      targetCtx.fillStyle = val;
    },
    fillRect(x, y, w, h) {
      if (w <= 0 || h <= 0) return;
      targetCtx.fillRect(
        Math.round(x * sx),
        Math.round(y * sy),
        Math.max(1, Math.ceil(w * sx)),
        Math.max(1, Math.ceil(h * sy)),
      );
    },
    clearRect(x, y, w, h) {
      if (typeof targetCtx.clearRect === 'function') {
        targetCtx.clearRect(
          Math.round(x * sx),
          Math.round(y * sy),
          Math.max(1, Math.ceil(w * sx)),
          Math.max(1, Math.ceil(h * sy)),
        );
      }
    },
  };
}

function computeC64VirtualSize(cssW, cssH, baseH, minW, maxW) {
  const aspect = clamp(cssW / Math.max(1, cssH), 0.75, 2.8);
  let vh = Math.round(baseH);
  let vw = Math.round(vh * aspect);
  if (vw < minW) {
    vw = minW;
    vh = clamp(Math.round(vw / aspect), 140, 320);
  } else if (vw > maxW) {
    vw = maxW;
    vh = clamp(Math.round(vw / aspect), 140, 280);
  }
  return { vw, vh };
}

function renderWithC64Surface(ctx, slot, cssW, cssH, dpr, vw, vh, drawFn) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const pxW = Math.max(1, Math.round(cssW * safeDpr));
  const pxH = Math.max(1, Math.round(cssH * safeDpr));
  const buf = getC64Buffer(slot, vw, vh);
  if (buf) {
    drawFn(buf.ctx, vw, vh);
    if (typeof ctx.save === 'function') ctx.save();
    if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf.canvas, 0, 0, Math.round(pxW), Math.round(pxH));
    if (typeof ctx.restore === 'function') ctx.restore();
    return;
  }
  if (typeof ctx.save === 'function') ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  drawFn(createDirectProxy(ctx, pxW / vw, pxH / vh), vw, vh);
  if (typeof ctx.restore === 'function') ctx.restore();
}

function pxRect(ctx, x, y, w, h, color) {
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return;
  if (color) ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), rw, rh);
}

function pxClipRect(ctx, x, y, w, h, clip, color) {
  let rx0 = Math.round(x);
  let ry0 = Math.round(y);
  let rx1 = Math.round(x + w);
  let ry1 = Math.round(y + h);
  const cx0 = Math.round(clip.x);
  const cy0 = Math.round(clip.y);
  const cx1 = Math.round(clip.x + clip.w);
  const cy1 = Math.round(clip.y + clip.h);
  if (rx0 < cx0) rx0 = cx0;
  if (ry0 < cy0) ry0 = cy0;
  if (rx1 > cx1) rx1 = cx1;
  if (ry1 > cy1) ry1 = cy1;
  if (rx1 <= rx0 || ry1 <= ry0) return;
  if (color) ctx.fillStyle = color;
  ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
}

function pxOutline(ctx, x, y, w, h, color, t = 1) {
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

function pxLine(ctx, x0, y0, x1, y1, color, dashOn = 0, dashOff = 0, size = 1, clip = null) {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  const s = Math.max(1, Math.round(size));
  const half = s >> 1;
  const period = dashOn > 0 && dashOff > 0 ? dashOn + dashOff : 0;
  let err = dx - dy;
  let step = 0;
  ctx.fillStyle = color;
  for (;;) {
    if (period === 0 || (step % period) < dashOn) {
      if (clip) {
        pxClipRect(ctx, ix0 - half, iy0 - half, s, s, clip, null);
      } else {
        ctx.fillRect(ix0 - half, iy0 - half, s, s);
      }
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

function pxCircle(ctx, cx, cy, r, color, dashMod = 0, dashOn = 1, clip = null) {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir <= 0) {
    if (clip) pxClipRect(ctx, icx, icy, 1, 1, clip, color);
    else pxRect(ctx, icx, icy, 1, 1, color);
    return;
  }
  ctx.fillStyle = color;
  const plot = (px, py) => {
    if (clip) {
      if (px < clip.x || py < clip.y || px >= clip.x + clip.w || py >= clip.y + clip.h) return;
    }
    ctx.fillRect(px, py, 1, 1);
  };
  let x = ir;
  let y = 0;
  let err = 1 - x;
  let step = 0;
  while (x >= y) {
    if (dashMod <= 1 || (step % dashMod) < dashOn) {
      plot(icx + x, icy + y);
      plot(icx + y, icy + x);
      plot(icx - y, icy + x);
      plot(icx - x, icy + y);
      plot(icx - x, icy - y);
      plot(icx - y, icy - x);
      plot(icx + y, icy - x);
      plot(icx + x, icy - y);
    }
    y += 1;
    step += 1;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x -= 1;
      err += 2 * (y - x + 1);
    }
  }
}

function pxFillCircle(ctx, cx, cy, r, color, clip = null) {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir <= 0) {
    if (clip) pxClipRect(ctx, icx, icy, 1, 1, clip, color);
    else pxRect(ctx, icx, icy, 1, 1, color);
    return;
  }
  ctx.fillStyle = color;
  const span = (x0, y, w) => {
    if (clip) pxClipRect(ctx, x0, y, w, 1, clip, null);
    else ctx.fillRect(x0, y, w, 1);
  };
  let x = ir;
  let y = 0;
  let err = 1 - x;
  while (x >= y) {
    span(icx - x, icy + y, x * 2 + 1);
    span(icx - x, icy - y, x * 2 + 1);
    span(icx - y, icy + x, y * 2 + 1);
    span(icx - y, icy - x, y * 2 + 1);
    y += 1;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x -= 1;
      err += 2 * (y - x + 1);
    }
  }
}

function pxFillPoly(ctx, pts, color, clip = null) {
  if (!pts || pts.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const py = pts[i][1];
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  let yStart = Math.floor(minY);
  let yEnd = Math.ceil(maxY);
  if (clip) {
    if (yStart < Math.floor(clip.y)) yStart = Math.floor(clip.y);
    if (yEnd > Math.ceil(clip.y + clip.h) - 1) yEnd = Math.ceil(clip.y + clip.h) - 1;
  }
  ctx.fillStyle = color;
  const nodes = [];
  for (let y = yStart; y <= yEnd; y += 1) {
    nodes.length = 0;
    const sy = y + 0.5;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const yi = pts[i][1];
      const yj = pts[j][1];
      if ((yi < sy && yj >= sy) || (yj < sy && yi >= sy)) {
        const xi = pts[i][0];
        const xj = pts[j][0];
        nodes.push(xi + ((sy - yi) / (yj - yi)) * (xj - xi));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const x0 = Math.round(nodes[i]);
      const x1 = Math.round(nodes[i + 1]);
      if (x1 > x0) {
        if (clip) pxClipRect(ctx, x0, y, x1 - x0, 1, clip, null);
        else ctx.fillRect(x0, y, x1 - x0, 1);
      }
    }
  }
}

function drawText(ctx, isC64, text, x, y, scale, color, align = 'left', shadowColor = null) {
  if (isC64) {
    drawC64Text(ctx, text, x, y, Math.max(1, Math.round(scale)), color, align, shadowColor);
  } else {
    drawPixelText(ctx, text, x, y, Math.max(0.5, scale), color, align, shadowColor);
  }
}

function measureText(isC64, text, scale) {
  if (isC64) return measureC64Text(text, Math.max(1, Math.round(scale)));
  return measurePixelText(text, Math.max(0.5, scale));
}

function fitTextScale(isC64, text, maxW, maxH, maxScale = 4) {
  const safeW = Math.max(8, maxW);
  const safeH = Math.max(7, maxH);
  if (isC64) {
    const unitW = Math.max(1, measureC64Text(text, 1));
    const s = Math.floor(Math.min(safeW / unitW, safeH / 7, maxScale));
    return Math.max(1, s);
  }
  const unitW = Math.max(1, measurePixelText(text, 1));
  return clamp(Math.min(safeW / unitW, safeH / 7, maxScale), 0.75, maxScale);
}

function pickCaption(isC64, candidates, maxW, maxH) {
  for (let i = 0; i < candidates.length; i += 1) {
    const text = candidates[i];
    if (isC64) {
      if (measureC64Text(text, 1) <= maxW) return { text, scale: 1 };
    } else {
      const s = Math.min(maxW / Math.max(1, measurePixelText(text, 1)), maxH / 7, 1.55);
      if (s >= 0.9 || i === candidates.length - 1) {
        return { text, scale: clamp(s, 0.7, 1.55) };
      }
    }
  }
  return { text: candidates[candidates.length - 1], scale: isC64 ? 1 : 0.75 };
}

function fillPanelSurface(ctx, theme, x, y, w, h, topCol, midCol, botCol) {
  if (theme.isC64 || typeof ctx.createLinearGradient !== 'function') {
    pxRect(ctx, x, y, w, h, midCol);
    return;
  }
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, topCol);
  grad.addColorStop(0.5, midCol);
  grad.addColorStop(1, botCol);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
}

function drawBevelPanel(ctx, theme, r, raised = true, thick = 2, customFill = null) {
  const t = Math.max(1, Math.round(thick));
  if (customFill) {
    pxRect(ctx, r.x, r.y, r.w, r.h, customFill);
  } else {
    fillPanelSurface(ctx, theme, r.x, r.y, r.w, r.h, theme.plateTop, theme.chassisMid, theme.plateBot);
  }
  const hi = raised ? theme.bevelHi : theme.bevelLo;
  const lo = raised ? theme.bevelLo : theme.bevelHi;
  const ix = Math.round(r.x);
  const iy = Math.round(r.y);
  const iw = Math.round(r.w);
  const ih = Math.round(r.h);
  pxRect(ctx, ix, iy, iw, t, hi);
  pxRect(ctx, ix, iy, t, ih, hi);
  pxRect(ctx, ix, iy + ih - t, iw, t, lo);
  pxRect(ctx, ix + iw - t, iy, t, ih, lo);
  pxOutline(ctx, ix, iy, iw, ih, theme.outline, 1);
}

function drawRivets(ctx, theme, r, inset, size) {
  const ins = Math.max(2, Math.round(inset));
  const sz = Math.max(2, Math.round(size));
  const pts = [
    [r.x + ins, r.y + ins],
    [r.x + r.w - ins - sz, r.y + ins],
    [r.x + ins, r.y + r.h - ins - sz],
    [r.x + r.w - ins - sz, r.y + r.h - ins - sz],
  ];
  for (let i = 0; i < pts.length; i += 1) {
    const rx = Math.round(pts[i][0]);
    const ry = Math.round(pts[i][1]);
    pxRect(ctx, rx, ry, sz, sz, theme.rivetLo);
    pxRect(ctx, rx, ry, Math.max(1, sz - 1), Math.max(1, sz - 1), theme.rivetHi);
  }
}

function drawOdometer(ctx, theme, x, y, w, h, text, warnColor = null) {
  const digits = String(text);
  const count = Math.max(1, digits.length);
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  const pad = Math.max(1, Math.round(Math.min(iw, ih) * 0.08));

  pxRect(ctx, ix, iy, iw, ih, theme.odoBg);
  pxOutline(ctx, ix, iy, iw, ih, warnColor || theme.bevelLo, Math.max(1, Math.round(pad)));
  pxOutline(ctx, ix + 1, iy + 1, iw - 2, ih - 2, theme.odoBorder, 1);

  const innerX = ix + pad + 1;
  const innerY = iy + pad + 1;
  const innerW = Math.max(count * 4, iw - (pad + 1) * 2);
  const innerH = Math.max(6, ih - (pad + 1) * 2);
  const slotW = innerW / count;
  const fg = warnColor || theme.odoText;

  for (let i = 0; i < count; i += 1) {
    const sx = innerX + i * slotW;
    const sw = Math.max(2, Math.floor(slotW - (i < count - 1 ? 1 : 0)));
    pxRect(ctx, sx, innerY, sw, innerH, theme.odoSlot);
    if (!theme.isC64) {
      // Subtle top and bottom drum shadow bars for mechanical wheel depth.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(sx, innerY, sw, Math.max(1, innerH * 0.16));
      ctx.fillRect(sx, innerY + innerH * 0.84, sw, Math.max(1, innerH * 0.16));
    }
    const ch = digits[i];
    const scale = fitTextScale(theme.isC64, ch, sw * 0.82, innerH * 0.78, 5);
    const tx = sx + sw * 0.5;
    const ty = innerY + innerH * 0.5 - scale * 3.5;
    drawText(ctx, theme.isC64, ch, tx, ty, scale, fg, 'center');
    if (i < count - 1) {
      pxRect(ctx, sx + sw, innerY, 1, innerH, theme.odoDiv);
    }
  }
}

function drawStaticSnow(ctx, screen, seed, blockPx, isC64) {
  const step = Math.max(isC64 ? 2 : 3, Math.round(blockPx));
  const x0 = Math.round(screen.x);
  const y0 = Math.round(screen.y);
  const x1 = Math.round(screen.x + screen.w);
  const y1 = Math.round(screen.y + screen.h);
  pxRect(ctx, x0, y0, x1 - x0, y1 - y0, '#000000');
  ctx.fillStyle = '#ffffff';
  for (let y = y0; y < y1; y += step) {
    const gy = (y / step) | 0;
    for (let x = x0; x < x1; x += step) {
      const gx = (x / step) | 0;
      const h = hashInt(gx, gy, seed);
      if ((h & 3) === 0 || (h & 7) === 1) {
        const bw = Math.min(step, x1 - x);
        const bh = Math.min(step, y1 - y);
        ctx.fillRect(x, y, bw, bh);
      }
    }
  }
  if (isC64) {
    ctx.fillStyle = VIC.GREY;
    for (let y = y0; y < y1; y += step * 2) {
      const gy = (y / step) | 0;
      for (let x = x0 + step; x < x1; x += step * 2) {
        const gx = (x / step) | 0;
        if ((hashInt(gx, gy, seed + 17) & 3) === 0) {
          ctx.fillRect(x, y, Math.min(step, x1 - x), Math.min(step, y1 - y));
        }
      }
    }
  }
}

function drawOfflineBanner(ctx, theme, screen, title, subtitle, blinkOn) {
  const isC64 = theme.isC64;
  const bw = clamp(screen.w * 0.8, 100, screen.w - 10);
  const bh = clamp(screen.h * 0.28, 30, screen.h - 10);
  const bx = Math.round(screen.x + (screen.w - bw) * 0.5);
  const by = Math.round(screen.y + (screen.h - bh) * 0.5);
  const border = Math.max(2, Math.round(Math.min(bw, bh) * 0.06));

  pxRect(ctx, bx, by, bw, bh, '#000000');
  pxOutline(ctx, bx, by, bw, bh, blinkOn ? theme.alertOnB : '#ffffff', border);
  pxOutline(ctx, bx + border, by + border, bw - border * 2, bh - border * 2, '#ffffff', 1);

  const s1 = fitTextScale(isC64, title, bw - border * 4 - 8, bh * 0.36, 3.2);
  const s2 = fitTextScale(isC64, subtitle, bw - border * 4 - 8, bh * 0.24, 2.2);
  const cx = bx + bw * 0.5;
  drawText(ctx, isC64, title, cx, by + bh * 0.33 - s1 * 3.5, s1, blinkOn ? theme.alertOnB : '#ffffff', 'center');
  drawText(ctx, isC64, subtitle, cx, by + bh * 0.7 - s2 * 3.5, s2, '#ffffff', 'center');
}

function pointInRect(px, py, r) {
  return r && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

function scaleRect(r, sx, sy) {
  return { x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy };
}

function drawCaptionBar(ctx, theme, bar, candidates) {
  pxRect(ctx, bar.x, bar.y, bar.w, bar.h, theme.tickerBg);
  pxOutline(ctx, bar.x, bar.y, bar.w, bar.h, theme.tickerBorder, 1);
  const picked = pickCaption(theme.isC64, candidates, bar.w - 10, bar.h - 4);
  drawText(
    ctx,
    theme.isC64,
    picked.text,
    bar.x + bar.w * 0.5,
    bar.y + bar.h * 0.5 - picked.scale * 3.5,
    picked.scale,
    theme.tickerText,
    'center',
  );
}

// ============================================================================
// 1. RADAR / MISSILE DEFENSE CONSOLE
// ============================================================================

function computeRadarLayout(w, h, isC64) {
  const pad = Math.max(isC64 ? 4 : 8, Math.round(Math.min(w, h) * 0.025));
  const gap = Math.max(isC64 ? 4 : 8, Math.round(Math.min(w, h) * 0.022));
  const tickerH = Math.max(isC64 ? 13 : 22, Math.round(clamp(h * 0.068, isC64 ? 13 : 20, isC64 ? 18 : 30)));
  const bodyY = pad;
  const bodyH = Math.max(60, h - pad * 2 - tickerH - gap);
  const bodyW = Math.max(120, w - pad * 2);

  const leftW = Math.round(bodyW * 0.7 - gap * 0.5);
  const rightW = Math.max(50, bodyW - leftW - gap);
  const rightX = pad + leftW + gap;

  const bezel = Math.max(isC64 ? 3 : 6, Math.round(Math.min(leftW, bodyH) * 0.028));
  const screenWell = { x: pad, y: bodyY, w: leftW, h: bodyH };
  const screen = {
    x: screenWell.x + bezel,
    y: screenWell.y + bezel,
    w: Math.max(32, screenWell.w - bezel * 2),
    h: Math.max(32, screenWell.h - bezel * 2),
  };
  const screenCx = screen.x + screen.w * 0.5;
  const screenCy = screen.y + screen.h * 0.5;
  const radiusPx = Math.max(12, Math.min(screen.w, screen.h) * 0.485);

  const modGap = gap;
  const modHAvail = Math.max(48, bodyH - modGap * 2);
  const alertH = Math.round(modHAvail * 0.27);
  const fireH = Math.round(modHAvail * 0.42);
  const odoH = Math.max(24, modHAvail - alertH - fireH);

  const alertMod = { x: rightX, y: bodyY, w: rightW, h: alertH };
  const fireMod = { x: rightX, y: bodyY + alertH + modGap, w: rightW, h: fireH };
  const odoMod = { x: rightX, y: bodyY + alertH + fireH + modGap * 2, w: rightW, h: odoH };

  const firePad = Math.max(2, Math.round(Math.min(fireMod.w, fireMod.h) * 0.06));
  const fireBtn = {
    x: fireMod.x + firePad,
    y: fireMod.y + firePad,
    w: Math.max(16, fireMod.w - firePad * 2),
    h: Math.max(16, fireMod.h - firePad * 2),
  };

  const ticker = { x: pad, y: h - pad - tickerH, w: bodyW, h: tickerH };
  return {
    pad,
    gap,
    bezel,
    screenWell,
    screen,
    screenCx,
    screenCy,
    radiusPx,
    alertMod,
    fireMod,
    fireBtn,
    odoMod,
    ticker,
  };
}

function drawRadarTerrain(ctx, theme, layout, map, comcen, flip) {
  const { screen, screenCx, screenCy, radiusPx } = layout;
  const radius = RADAR_SPEC.radius;
  const tilePx = radiusPx / radius;
  const spanX = Math.ceil((screen.w * 0.5) / tilePx) + 1;
  const spanY = Math.ceil((screen.h * 0.5) / tilePx) + 1;
  const minTx = Math.floor(comcen.x) - spanX;
  const maxTx = Math.floor(comcen.x) + spanX;
  const minTy = Math.floor(comcen.y) - spanY;
  const maxTy = Math.floor(comcen.y) + spanY;
  const sign = flip ? -1 : 1;
  const isC64 = theme.isC64;
  const dot = Math.max(1, Math.round(tilePx * 0.24));

  for (let ty = minTy; ty <= maxTy; ty += 1) {
    const vy0 = flip ? (comcen.y - (ty + 1)) : (ty - comcen.y);
    const py = screenCy + vy0 * tilePx;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const vx0 = flip ? (comcen.x - (tx + 1)) : (tx - comcen.x);
      const px = screenCx + vx0 * tilePx;
      const t = sampleTile(map, tx, ty);

      if (t < 0) {
        // Out-of-bounds dense monochrome speckle.
        const h = hashInt(tx, ty, 409);
        const step = Math.max(2, Math.round(tilePx * 0.45));
        for (let oy = 0; oy < tilePx; oy += step) {
          for (let ox = 0; ox < tilePx; ox += step) {
            const sub = hashInt(tx * 4 + ((ox / step) | 0), ty * 4 + ((oy / step) | 0), 773);
            if ((sub & 3) === 0 || ((h & 1) === 0 && (sub & 7) === 3)) {
              pxClipRect(ctx, px + ox, py + oy, Math.max(1, step >> 1), Math.max(1, step >> 1), screen, '#ffffff');
            }
          }
        }
        continue;
      }

      if (t === TERRAIN.WOODS) {
        const h = hashInt(tx, ty, 131);
        const ox1 = (h & 3) * (tilePx * 0.22);
        const oy1 = ((h >>> 2) & 3) * (tilePx * 0.22);
        pxClipRect(ctx, px + ox1, py + oy1, dot, dot, screen, theme.radarWoods);
        if ((h & 16) !== 0 && tilePx >= 5) {
          const ox2 = ((h >>> 5) & 3) * (tilePx * 0.22);
          const oy2 = ((h >>> 7) & 3) * (tilePx * 0.22);
          pxClipRect(ctx, px + ox2, py + oy2, dot, dot, screen, theme.radarWoods);
        }
      } else if (t === TERRAIN.RIVER) {
        if (((tx + ty) & 1) === 0) {
          const bh = Math.max(1, Math.round(tilePx * 0.3));
          pxClipRect(ctx, px + tilePx * 0.12, py + tilePx * 0.35, Math.max(2, tilePx * 0.72), bh, screen, theme.radarRiver);
        }
      } else if (t === TERRAIN.BRIDGE) {
        const bh = Math.max(1, Math.round(tilePx * 0.25));
        pxClipRect(ctx, px + tilePx * 0.08, py + tilePx * 0.2, Math.max(2, tilePx * 0.84), bh, screen, theme.radarBridge);
        pxClipRect(ctx, px + tilePx * 0.08, py + tilePx * 0.62, Math.max(2, tilePx * 0.84), bh, screen, theme.radarBridge);
      } else if (t === TERRAIN.RECYCLER) {
        const sz = Math.max(2, Math.round(tilePx * 0.6));
        pxClipRect(ctx, px + (tilePx - sz) * 0.5, py + (tilePx - sz) * 0.5, sz, 1, screen, '#ffffff');
        pxClipRect(ctx, px + (tilePx - sz) * 0.5, py + (tilePx + sz) * 0.5, sz, 1, screen, '#ffffff');
      } else if (t === TERRAIN.HILL1 || t === TERRAIN.HILL2) {
        const elev = elevationOf(t);
        const col = t === TERRAIN.HILL2 ? theme.radarHill2 : theme.radarHill1;
        const nE = elevationOf(sampleTile(map, tx, ty - sign));
        const sE = elevationOf(sampleTile(map, tx, ty + sign));
        const wE = elevationOf(sampleTile(map, tx - sign, ty));
        const eE = elevationOf(sampleTile(map, tx + sign, ty));
        const thick = isC64 ? 1 : Math.max(1, Math.round(tilePx * (t === TERRAIN.HILL2 ? 0.18 : 0.13)));
        const span = Math.max(2, Math.ceil(tilePx));
        if (nE < elev) pxClipRect(ctx, px, py, span, thick, screen, col);
        if (sE < elev) pxClipRect(ctx, px, py + span - thick, span, thick, screen, col);
        if (wE < elev) pxClipRect(ctx, px, py, thick, span, screen, col);
        if (eE < elev) pxClipRect(ctx, px + span - thick, py, thick, span, screen, col);
      }
    }
  }
}

function drawRadarScene(ctx, theme, w, h, params) {
  const isC64 = theme.isC64;
  const state = params && params.state ? params.state : {};
  const view = params && params.view ? params.view : {};
  const map = params ? params.map : null;
  const localTeam = view.localTeam === 1 ? 1 : 0;
  const flip = Boolean(view.flip);
  const timeSec = Number.isFinite(params && params.timeSec) ? params.timeSec : 0;
  const comcen = resolveComcen(state);
  const layout = computeRadarLayout(w, h, isC64);
  const { screen, screenWell, screenCx, screenCy, radiusPx } = layout;

  // Outer chassis
  fillPanelSurface(ctx, theme, 0, 0, w, h, theme.chassisTop, theme.chassisMid, theme.chassisBot);
  pxOutline(ctx, 0, 0, w, h, theme.outline, 1);

  // Recessed left scanner CRT well
  drawBevelPanel(ctx, theme, screenWell, false, layout.bezel);
  pxRect(ctx, screen.x, screen.y, screen.w, screen.h, theme.crtBg);

  const radarOffline = comcen.subsystems.radar === 'damaged' || comcen.stunned || !comcen.alive;
  const blinkFast = Math.floor(timeSec * 6) % 2 === 0;
  const blinkMed = Math.floor(timeSec * 3.2) % 2 === 0;

  if (radarOffline) {
    drawStaticSnow(ctx, screen, Math.floor(timeSec * 14) + 19, isC64 ? 2 : 4, isC64);
    drawOfflineBanner(ctx, theme, screen, 'RADAR OFFLINE', 'REPAIR IN F4', blinkFast);
  } else {
    const sign = flip ? -1 : 1;
    const toScreen = (wx, wy) => ({
      x: screenCx + ((wx - comcen.x) * sign / RADAR_SPEC.radius) * radiusPx,
      y: screenCy + ((wy - comcen.y) * sign / RADAR_SPEC.radius) * radiusPx,
    });

    if (map) {
      drawRadarTerrain(ctx, theme, layout, map, comcen, flip);
    }

    // Subtle range rings and cardinal hairlines
    pxCircle(ctx, screenCx, screenCy, radiusPx, theme.radarRing, isC64 ? 3 : 2, 1, screen);
    pxCircle(ctx, screenCx, screenCy, radiusPx * 0.5, theme.radarAxis, 4, 1, screen);
    pxLine(ctx, screen.x + 2, screenCy, screen.x + screen.w - 3, screenCy, theme.radarAxis, 2, 4, 1, screen);
    pxLine(ctx, screenCx, screen.y + 2, screenCx, screen.y + screen.h - 3, theme.radarAxis, 2, 4, 1, screen);

    // Sweeping vertical scanline (period = RADAR_SPEC.sweepPeriodSec)
    const period = RADAR_SPEC.sweepPeriodSec > 0 ? RADAR_SPEC.sweepPeriodSec : 3.2;
    const sweepFrac = (((timeSec % period) + period) % period) / period;
    const sweepX = Math.round(screen.x + sweepFrac * (screen.w - 1));
    pxClipRect(ctx, sweepX, screen.y, 1, screen.h, screen, theme.radarSweep);
    const trail = Math.max(2, Math.round(screen.w * 0.025));
    for (let dx = 1; dx <= trail; dx += 2) {
      const tx = sweepX - dx;
      if (tx < screen.x) break;
      const step = dx <= 2 ? 3 : 6;
      for (let sy = Math.round(screen.y) + (dx % 3); sy < screen.y + screen.h; sy += step) {
        pxClipRect(ctx, tx, sy, 1, 1, screen, theme.radarSweepTrail);
      }
    }

    // Faint center marker for player's own ComCen
    const ccSz = isC64 ? 2 : 3;
    pxOutline(ctx, screenCx - ccSz - 2, screenCy - ccSz - 2, (ccSz + 2) * 2 + 1, (ccSz + 2) * 2 + 1, '#ffffff', 1);
    pxRect(ctx, screenCx - 1, screenCy - 1, 3, 3, '#ffffff');

    // Radar contacts
    const contacts = Array.isArray(state.radarContacts) ? state.radarContacts : [];
    const pulse = Math.floor(timeSec * 4) % 2 === 0;
    const blurPhase = Math.floor(timeSec * 10);
    for (let i = 0; i < contacts.length; i += 1) {
      const c = contacts[i];
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      const pt = toScreen(c.x, c.y);
      const cx = Math.round(pt.x);
      const cy = Math.round(pt.y);
      if (cx < screen.x - 6 || cx > screen.x + screen.w + 6 || cy < screen.y - 6 || cy > screen.y + screen.h + 6) {
        continue;
      }
      const isFriendly = c.team === localTeam;

      if (c.blurry || (!isFriendly && c.kind === 'spy')) {
        // Flickering blurry 5x5 / 7x7 stippled white/grey stealth dot cloud.
        const half = isC64 ? 3 : 4;
        const step = isC64 ? 1 : 2;
        for (let oy = -half; oy <= half; oy += step) {
          for (let ox = -half; ox <= half; ox += step) {
            if (Math.abs(ox) + Math.abs(oy) > half + 1) continue;
            const h = hashInt(ox + i * 13, oy + blurPhase * 7, 911);
            if ((h & 3) === 0) {
              pxClipRect(ctx, cx + ox, cy + oy, step, step, screen, (h & 4) ? theme.radarBlurryA : theme.radarBlurryB);
            }
          }
        }
        continue;
      }

      if (isFriendly) {
        if (c.kind === 'comcen') {
          const ringSpan = (ccSz + 2) * 2 + 1;
          const rx = cx - ccSz - 2;
          const ry = cy - ccSz - 2;
          pxClipRect(ctx, rx, ry, ringSpan, 1, screen, '#ffffff');
          pxClipRect(ctx, rx, ry + ringSpan - 1, ringSpan, 1, screen, '#ffffff');
          pxClipRect(ctx, rx, ry, 1, ringSpan, screen, '#ffffff');
          pxClipRect(ctx, rx + ringSpan - 1, ry, 1, ringSpan, screen, '#ffffff');
          pxClipRect(ctx, cx - 1, cy - 1, 3, 3, screen, '#ffffff');
        } else {
          const s = isC64 ? 2 : 3;
          const half = s >> 1;
          pxClipRect(ctx, cx - half - 1, cy - half - 1, s + 2, s + 2, screen, '#000000');
          pxClipRect(ctx, cx - half, cy - half, s, s, screen, '#ffffff');
        }
      } else if (c.kind === 'drone') {
        // Crisp blinking white/light-red V-chevron icon.
        const col = blinkFast ? '#ffffff' : theme.radarDroneHi;
        const arm = isC64 ? 4 : 6;
        pxLine(ctx, cx - arm, cy - Math.round(arm * 0.5), cx, cy + Math.round(arm * 0.7), col, 0, 0, isC64 ? 1 : 2, screen);
        pxLine(ctx, cx + arm, cy - Math.round(arm * 0.5), cx, cy + Math.round(arm * 0.7), col, 0, 0, isC64 ? 1 : 2, screen);
        pxClipRect(ctx, cx - 1, cy - 1, 2, 2, screen, '#ffffff');
      } else if (c.kind === 'comcen') {
        const r = (isC64 ? 3 : 5) + (pulse ? 1 : 0);
        pxLine(ctx, cx, cy - r, cx + r, cy, '#ffffff', 0, 0, 1, screen);
        pxLine(ctx, cx + r, cy, cx, cy + r, '#ffffff', 0, 0, 1, screen);
        pxLine(ctx, cx, cy + r, cx - r, cy, '#ffffff', 0, 0, 1, screen);
        pxLine(ctx, cx - r, cy, cx, cy - r, '#ffffff', 0, 0, 1, screen);
        pxClipRect(ctx, cx - 1, cy - 1, 3, 3, screen, pulse ? theme.radarDroneHi : '#ffffff');
      } else {
        // Enemy ground unit: bright white diamond with slight pulse.
        const r = (isC64 ? 1 : 2) + (pulse ? 1 : 0);
        pxClipRect(ctx, cx - r, cy - 1, r * 2 + 1, 3, screen, '#000000');
        pxClipRect(ctx, cx - 1, cy - r, 3, r * 2 + 1, screen, '#000000');
        pxClipRect(ctx, cx - r, cy, r * 2 + 1, 1, screen, '#ffffff');
        pxClipRect(ctx, cx, cy - r, 1, r * 2 + 1, screen, '#ffffff');
        pxClipRect(ctx, cx - 1, cy - 1, 3, 3, screen, '#ffffff');
      }
    }

    // Active missile streaks
    const projectiles = Array.isArray(state.projectiles) ? state.projectiles : [];
    for (let i = 0; i < projectiles.length; i += 1) {
      const pr = projectiles[i];
      if (!pr || pr.kind !== 'missile') continue;
      const ps = toScreen(Number.isFinite(pr.sx) ? pr.sx : comcen.x, Number.isFinite(pr.sy) ? pr.sy : comcen.y);
      const pe = toScreen(pr.x, pr.y);
      pxLine(ctx, ps.x, ps.y, pe.x, pe.y, theme.radarSweepTrail, 2, 2, 1, screen);
      pxLine(
        ctx,
        ps.x + (pe.x - ps.x) * 0.55,
        ps.y + (pe.y - ps.y) * 0.55,
        pe.x,
        pe.y,
        '#ffffff',
        0,
        0,
        isC64 ? 1 : 2,
        screen,
      );
      pxClipRect(ctx, pe.x - 1, pe.y - 1, 3, 3, screen, '#ffffff');
      if (Number.isFinite(pr.tx) && Number.isFinite(pr.ty)) {
        const pt = toScreen(pr.tx, pr.ty);
        pxClipRect(ctx, pt.x - 1, pt.y - 1, 3, 3, screen, theme.radarCross);
      }
    }

    // Active effects (expanding white rings / starbursts)
    const effects = Array.isArray(view.activeEffects) ? view.activeEffects : [];
    for (let i = 0; i < effects.length; i += 1) {
      const fx = effects[i];
      if (!fx || !Number.isFinite(fx.x) || !Number.isFinite(fx.y)) continue;
      if (fx.kind !== 'blast' && fx.kind !== 'stun' && fx.kind !== 'kill' && fx.kind !== 'ping') continue;
      const dur = fx.duration > 0 ? fx.duration : 0.45;
      const prog = clamp((Number.isFinite(fx.age) ? fx.age : 0.1) / dur, 0, 1);
      const pt = toScreen(fx.x, fx.y);
      const baseR = (Number.isFinite(fx.r) ? fx.r : 1.5) * (radiusPx / RADAR_SPEC.radius);
      const rad = Math.max(2, Math.round(baseR * (0.45 + prog * 1.15)));
      if (fx.kind === 'ping') {
        pxCircle(ctx, pt.x, pt.y, Math.max(3, rad * 1.6), '#ffffff', 3, 1, screen);
      } else {
        pxCircle(ctx, pt.x, pt.y, rad, '#ffffff', prog > 0.6 ? 2 : 0, 1, screen);
        if (prog < 0.55) {
          const ray = Math.max(2, Math.round(rad * 0.9));
          pxLine(ctx, pt.x - ray, pt.y, pt.x + ray, pt.y, '#ffffff', 0, 0, 1, screen);
          pxLine(ctx, pt.x, pt.y - ray, pt.x, pt.y + ray, '#ffffff', 0, 0, 1, screen);
        }
      }
    }

    // Aiming red '+' crosshair clamped radially to RADAR_SPEC.radius
    const aim = view.crosshairWorld && Number.isFinite(view.crosshairWorld.x) && Number.isFinite(view.crosshairWorld.y)
      ? view.crosshairWorld
      : { x: comcen.x, y: comcen.y };
    let adx = aim.x - comcen.x;
    let ady = aim.y - comcen.y;
    const adist = Math.hypot(adx, ady);
    if (adist > RADAR_SPEC.radius && adist > 0) {
      adx = (adx / adist) * RADAR_SPEC.radius;
      ady = (ady / adist) * RADAR_SPEC.radius;
    }
    const ap = toScreen(comcen.x + adx, comcen.y + ady);
    const arm = isC64 ? 6 : 11;
    const gap = isC64 ? 2 : 3;
    const thick = isC64 ? 1 : 2;
    const crossCol = isC64 && !blinkMed ? theme.radarCrossAlt : theme.radarCross;
    pxClipRect(ctx, ap.x - arm - 1, ap.y - thick, (arm + 1) * 2, thick * 2 + 1, screen, '#000000');
    pxClipRect(ctx, ap.x - thick, ap.y - arm - 1, thick * 2 + 1, (arm + 1) * 2, screen, '#000000');
    pxClipRect(ctx, ap.x - arm, ap.y - (thick >> 1), arm - gap, thick, screen, crossCol);
    pxClipRect(ctx, ap.x + gap + 1, ap.y - (thick >> 1), arm - gap, thick, screen, crossCol);
    pxClipRect(ctx, ap.x - (thick >> 1), ap.y - arm, thick, arm - gap, screen, crossCol);
    pxClipRect(ctx, ap.x - (thick >> 1), ap.y + gap + 1, thick, arm - gap, screen, crossCol);
    pxClipRect(ctx, ap.x, ap.y, 1, 1, screen, '#ffffff');
  }

  // Right hardware stack (3 riveted metallic modules)
  const rivetIns = isC64 ? 3 : 6;
  const rivetSz = isC64 ? 2 : 3;

  // Top: DRONE ALERT lamp plate
  drawBevelPanel(ctx, theme, layout.alertMod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, layout.alertMod, rivetIns, rivetSz);
  const lampPadX = Math.max(isC64 ? 6 : 12, Math.round(layout.alertMod.w * 0.1));
  const lampPadY = Math.max(isC64 ? 6 : 12, Math.round(layout.alertMod.h * 0.18));
  const lamp = {
    x: layout.alertMod.x + lampPadX,
    y: layout.alertMod.y + lampPadY,
    w: Math.max(20, layout.alertMod.w - lampPadX * 2),
    h: Math.max(16, layout.alertMod.h - lampPadY * 2),
  };
  const droneAlert = Boolean(state.droneAlert) && !radarOffline;
  const lampBg = droneAlert ? (blinkFast ? theme.alertOnB : theme.alertOnA) : theme.alertOffBg;
  if (!isC64 && droneAlert) {
    ctx.save();
    ctx.shadowColor = theme.alertOnB;
    ctx.shadowBlur = blinkFast ? 18 : 10;
    pxRect(ctx, lamp.x, lamp.y, lamp.w, lamp.h, lampBg);
    ctx.restore();
  } else {
    pxRect(ctx, lamp.x, lamp.y, lamp.w, lamp.h, lampBg);
  }
  drawBevelPanel(ctx, theme, lamp, false, isC64 ? 1 : 2, lampBg);
  const lampFg = droneAlert ? (blinkFast ? theme.alertOnTextAlt : theme.alertOnText) : theme.alertOffText;
  const alertTwoLine = lamp.h > (isC64 ? 20 : 32) && measureText(isC64, 'DRONE ALERT', 1.1) > lamp.w * 0.85;
  if (alertTwoLine) {
    const s = fitTextScale(isC64, 'DRONE', lamp.w - 8, lamp.h * 0.34, 2.2);
    drawText(ctx, isC64, 'DRONE', lamp.x + lamp.w * 0.5, lamp.y + lamp.h * 0.3 - s * 3.5, s, lampFg, 'center');
    drawText(ctx, isC64, 'ALERT', lamp.x + lamp.w * 0.5, lamp.y + lamp.h * 0.7 - s * 3.5, s, lampFg, 'center');
  } else {
    const s = fitTextScale(isC64, 'DRONE ALERT', lamp.w - 8, lamp.h * 0.48, 2.2);
    drawText(ctx, isC64, 'DRONE ALERT', lamp.x + lamp.w * 0.5, lamp.y + lamp.h * 0.5 - s * 3.5, s, lampFg, 'center');
  }

  // Middle: FIRE button plate with glowing square red cap
  drawBevelPanel(ctx, theme, layout.fireMod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, layout.fireMod, rivetIns, rivetSz);
  const canFire = !radarOffline && comcen.missiles > 0 && comcen.missileCd <= 0.001;
  const fireLblScale = fitTextScale(isC64, 'FIRE', layout.fireMod.w - 14, layout.fireMod.h * 0.18, 2.4);
  const fireLblY = layout.fireMod.y + Math.max(isC64 ? 6 : 12, layout.fireMod.h * 0.11);
  drawText(
    ctx,
    isC64,
    'FIRE',
    layout.fireMod.x + layout.fireMod.w * 0.5,
    fireLblY,
    fireLblScale,
    canFire ? theme.labelInk : theme.bevelLo,
    'center',
    isC64 ? VIC.BLACK : theme.labelShadow,
  );
  const capAvailH = layout.fireMod.y + layout.fireMod.h - (fireLblY + fireLblScale * 7) - (isC64 ? 10 : 18);
  const capSize = Math.max(14, Math.round(Math.min(layout.fireMod.w * 0.54, capAvailH)));
  const cap = {
    x: Math.round(layout.fireMod.x + (layout.fireMod.w - capSize) * 0.5),
    y: Math.round(fireLblY + fireLblScale * 7 + Math.max(3, (capAvailH - capSize) * 0.5 + (isC64 ? 2 : 4))),
    w: capSize,
    h: capSize,
  };
  const capBg = canFire ? theme.fireBg : theme.fireDim;
  const capHi = canFire ? theme.fireHi : theme.fireDimHi;
  const capLo = canFire ? theme.fireLo : theme.fireDimLo;
  if (!isC64 && canFire) {
    ctx.save();
    ctx.shadowColor = theme.fireHi;
    ctx.shadowBlur = 16;
    pxRect(ctx, cap.x, cap.y, cap.w, cap.h, capBg);
    ctx.restore();
  } else {
    pxRect(ctx, cap.x, cap.y, cap.w, cap.h, capBg);
  }
  const ct = Math.max(2, Math.round(capSize * 0.12));
  pxRect(ctx, cap.x, cap.y, cap.w, ct, capHi);
  pxRect(ctx, cap.x, cap.y, ct, cap.h, capHi);
  pxRect(ctx, cap.x, cap.y + cap.h - ct, cap.w, ct, capLo);
  pxRect(ctx, cap.x + cap.w - ct, cap.y, ct, cap.h, capLo);
  pxOutline(ctx, cap.x, cap.y, cap.w, cap.h, theme.outline, 1);

  // Bottom: MISSILES mechanical 2-digit odometer
  drawBevelPanel(ctx, theme, layout.odoMod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, layout.odoMod, rivetIns, rivetSz);
  const mLblScale = fitTextScale(isC64, 'MISSILES', layout.odoMod.w - 14, layout.odoMod.h * 0.24, 1.9);
  const mLblY = layout.odoMod.y + Math.max(isC64 ? 6 : 12, layout.odoMod.h * 0.16);
  drawText(
    ctx,
    isC64,
    'MISSILES',
    layout.odoMod.x + layout.odoMod.w * 0.5,
    mLblY,
    mLblScale,
    theme.labelInk,
    'center',
    isC64 ? VIC.BLACK : theme.labelShadow,
  );
  const odoW = Math.max(28, Math.round(Math.min(layout.odoMod.w * 0.58, isC64 ? 52 : 110)));
  const odoH = Math.max(16, Math.round(Math.min(layout.odoMod.h * 0.42, odoW * 0.62)));
  const odoX = layout.odoMod.x + (layout.odoMod.w - odoW) * 0.5;
  const odoY = mLblY + mLblScale * 7 + Math.max(3, (layout.odoMod.y + layout.odoMod.h - (mLblY + mLblScale * 7) - odoH) * 0.45);
  const missileStr = String(clamp(comcen.missiles, 0, 99)).padStart(2, '0');
  drawOdometer(ctx, theme, odoX, odoY, odoW, odoH, missileStr);

  // Bottom ticker caption
  drawCaptionBar(ctx, theme, layout.ticker, RADAR_CAPTIONS);
  return layout;
}

export function drawRadarConsole(ctx, cssW, cssH, dpr, params) {
  if (!ctx || !(cssW > 0) || !(cssH > 0)) return;
  const pal = getPalette(params && params.paletteId);
  const theme = THEMES[pal.id] || THEMES.ega;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

  if (theme.isC64) {
    const { vw, vh } = computeC64VirtualSize(cssW, cssH, 220, 300, 440);
    let vLayout = null;
    renderWithC64Surface(ctx, 'radar', cssW, cssH, safeDpr, vw, vh, (vctx) => {
      vLayout = drawRadarScene(vctx, theme, vw, vh, params);
    });
    if (ctx.canvas && vLayout) {
      const sx = cssW / vw;
      const sy = cssH / vh;
      layoutCache.set(ctx.canvas, {
        kind: 'radar',
        cw: cssW,
        ch: cssH,
        screen: scaleRect(vLayout.screen, sx, sy),
        screenCx: vLayout.screenCx * sx,
        screenCy: vLayout.screenCy * sy,
        radiusPx: vLayout.radiusPx * Math.min(sx, sy),
        fireBtn: scaleRect(vLayout.fireBtn, sx, sy),
      });
    }
    return;
  }

  if (typeof ctx.save === 'function') ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  const layout = drawRadarScene(ctx, theme, cssW, cssH, params);
  if (typeof ctx.restore === 'function') ctx.restore();
  if (ctx.canvas) {
    layoutCache.set(ctx.canvas, {
      kind: 'radar',
      cw: cssW,
      ch: cssH,
      screen: layout.screen,
      screenCx: layout.screenCx,
      screenCy: layout.screenCy,
      radiusPx: layout.radiusPx,
      fireBtn: layout.fireBtn,
    });
  }
}

export function radarHitTest(canvas, clientX, clientY) {
  if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return null;
  const bounds = canvas.getBoundingClientRect();
  if (!(bounds.width > 0) || !(bounds.height > 0)) return null;
  const cached = layoutCache.get(canvas);
  const info = cached && cached.kind === 'radar'
    && Math.abs(cached.cw - bounds.width) < 1.5
    && Math.abs(cached.ch - bounds.height) < 1.5
    ? cached
    : computeRadarLayout(bounds.width, bounds.height, false);
  const lx = clientX - bounds.left;
  const ly = clientY - bounds.top;
  if (pointInRect(lx, ly, info.fireBtn)) return { kind: 'fire' };
  if (pointInRect(lx, ly, info.screen)) {
    const r = Math.max(1, info.radiusPx);
    return {
      kind: 'screen',
      normX: clamp((lx - info.screenCx) / r, -1, 1),
      normY: clamp((ly - info.screenCy) / r, -1, 1),
    };
  }
  return null;
}

export function radarScreenToWorld(canvas, clientX, clientY, comcenX, comcenY, flip) {
  const hit = radarHitTest(canvas, clientX, clientY);
  if (!hit || hit.kind !== 'screen') return null;
  const ccx = Number.isFinite(comcenX) ? comcenX : GRID_W * 0.5;
  const ccy = Number.isFinite(comcenY) ? comcenY : GRID_H * 0.5;
  let dx = hit.normX * RADAR_SPEC.radius;
  let dy = hit.normY * RADAR_SPEC.radius;
  const dist = Math.hypot(dx, dy);
  if (dist > RADAR_SPEC.radius && dist > 0) {
    dx = (dx / dist) * RADAR_SPEC.radius;
    dy = (dy / dist) * RADAR_SPEC.radius;
  }
  const sign = flip ? -1 : 1;
  return {
    x: clamp(ccx + dx * sign, 0.5, GRID_W - 0.5),
    y: clamp(ccy + dy * sign, 0.5, GRID_H - 0.5),
  };
}

// ============================================================================
// 2. DRONE PILOT CONSOLE (THERMAL CAMERA COCKPIT)
// ============================================================================

function computeDroneLayout(w, h, isC64) {
  const pad = Math.max(isC64 ? 4 : 8, Math.round(Math.min(w, h) * 0.025));
  const gap = Math.max(isC64 ? 4 : 8, Math.round(Math.min(w, h) * 0.022));
  const tickerH = Math.max(isC64 ? 13 : 22, Math.round(clamp(h * 0.068, isC64 ? 13 : 20, isC64 ? 18 : 30)));
  const bodyY = pad;
  const bodyH = Math.max(60, h - pad * 2 - tickerH - gap);
  const bodyW = Math.max(140, w - pad * 2);

  const leftW = Math.max(48, Math.round(bodyW * 0.24));
  const rightW = Math.max(48, Math.round(bodyW * 0.24));
  const centerW = Math.max(52, bodyW - leftW - rightW - gap * 2);
  const centerX = pad + leftW + gap;
  const rightX = centerX + centerW + gap;

  const halfH = Math.round((bodyH - gap) * 0.5);
  const compassMod = { x: pad, y: bodyY, w: leftW, h: halfH };
  const fuelMod = { x: pad, y: bodyY + halfH + gap, w: leftW, h: bodyH - halfH - gap };

  const bezel = Math.max(isC64 ? 3 : 6, Math.round(Math.min(centerW, bodyH) * 0.03));
  const camWell = { x: centerX, y: bodyY, w: centerW, h: bodyH };
  const camSize = Math.max(32, Math.min(camWell.w - bezel * 2, camWell.h - bezel * 2));
  const camera = {
    x: Math.round(camWell.x + (camWell.w - camSize) * 0.5),
    y: Math.round(camWell.y + (camWell.h - camSize) * 0.5),
    w: camSize,
    h: camSize,
  };

  const countH = Math.round((bodyH - gap) * 0.36);
  const countMod = { x: rightX, y: bodyY, w: rightW, h: countH };
  const actionMod = { x: rightX, y: bodyY + countH + gap, w: rightW, h: bodyH - countH - gap };

  const actPad = Math.max(isC64 ? 5 : 10, Math.round(actionMod.w * 0.1));
  const actGap = Math.max(isC64 ? 4 : 8, Math.round(actionMod.h * 0.06));
  const btnH = Math.max(16, Math.round((actionMod.h - actPad * 2 - actGap) * 0.5));
  const launchBtn = { x: actionMod.x + actPad, y: actionMod.y + actPad, w: Math.max(18, actionMod.w - actPad * 2), h: btnH };
  const strikeBtn = { x: actionMod.x + actPad, y: actionMod.y + actPad + btnH + actGap, w: Math.max(18, actionMod.w - actPad * 2), h: btnH };

  const ticker = { x: pad, y: h - pad - tickerH, w: bodyW, h: tickerH };
  return {
    bezel,
    compassMod,
    fuelMod,
    camWell,
    camera,
    countMod,
    actionMod,
    launchBtn,
    strikeBtn,
    ticker,
  };
}

function localToScreenPts(cx, cy, angle, scale, pts) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 1) {
    const fx = pts[i][0] * scale;
    const ry = pts[i][1] * scale;
    out[i] = [cx + fx * ca - ry * sa, cy + fx * sa + ry * ca];
  }
  return out;
}

function fillPolygon(ctx, isC64, pts, color, clip = null) {
  if (isC64) {
    pxFillPoly(ctx, pts, color, clip);
    return;
  }
  if (!pts || pts.length < 3) return;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  ctx.fill();
}

function drawThermalTerrain(ctx, theme, camera, map, drone, flip, timeSec) {
  const tilesAcross = DRONE_SPEC.cameraTiles;
  const tilePx = camera.w / tilesAcross;
  const camCx = camera.x + camera.w * 0.5;
  const camCy = camera.y + camera.h * 0.5;
  const sign = flip ? -1 : 1;
  const isC64 = theme.isC64;
  const span = Math.ceil(tilesAcross * 0.5) + 1;
  const minTx = Math.floor(drone.x) - span;
  const maxTx = Math.floor(drone.x) + span;
  const minTy = Math.floor(drone.y) - span;
  const maxTy = Math.floor(drone.y) + span;
  const rippleTick = Math.floor(timeSec * 3);

  pxRect(ctx, camera.x, camera.y, camera.w, camera.h, theme.thermBg);

  for (let ty = minTy; ty <= maxTy; ty += 1) {
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      // Compute top-left screen pixel of world tile [tx, tx+1] x [ty, ty+1]
      const vx0 = flip ? (drone.x - (tx + 1)) : (tx - drone.x);
      const vy0 = flip ? (drone.y - (ty + 1)) : (ty - drone.y);
      const px = camCx + vx0 * tilePx;
      const py = camCy + vy0 * tilePx;
      const tw = Math.ceil(tilePx) + 1;
      const th = Math.ceil(tilePx) + 1;
      if (px + tw < camera.x || px > camera.x + camera.w || py + th < camera.y || py > camera.y + camera.h) {
        continue;
      }

      const t = sampleTile(map, tx, ty);
      if (t < 0) {
        // Out-of-bounds static speckle.
        pxClipRect(ctx, px, py, tw, th, camera, '#000000');
        const step = Math.max(isC64 ? 2 : 3, Math.round(tilePx * 0.16));
        for (let oy = 0; oy < tilePx; oy += step) {
          for (let ox = 0; ox < tilePx; ox += step) {
            if ((hashInt(tx * 11 + ((ox / step) | 0), ty * 11 + ((oy / step) | 0), 503) & 3) === 0) {
              pxClipRect(ctx, px + ox, py + oy, step, step, camera, '#ffffff');
            }
          }
        }
        continue;
      }

      if (t === TERRAIN.RIVER) {
        pxClipRect(ctx, px, py, tw, th, camera, theme.thermRiver);
        const bank = Math.max(1, Math.round(tilePx * 0.12));
        if (sampleTile(map, tx, ty - sign) !== TERRAIN.RIVER) pxClipRect(ctx, px, py, tw, bank, camera, theme.thermBank);
        if (sampleTile(map, tx, ty + sign) !== TERRAIN.RIVER) pxClipRect(ctx, px, py + th - bank, tw, bank, camera, theme.thermBank);
        if (sampleTile(map, tx - sign, ty) !== TERRAIN.RIVER) pxClipRect(ctx, px, py, bank, th, camera, theme.thermBank);
        if (sampleTile(map, tx + sign, ty) !== TERRAIN.RIVER) pxClipRect(ctx, px + tw - bank, py, bank, th, camera, theme.thermBank);
        const rx = px + ((tx * 7 + rippleTick * 3) % Math.max(4, Math.floor(tilePx * 0.6)));
        const ry = py + tilePx * 0.42;
        pxClipRect(ctx, rx, ry, Math.max(3, tilePx * 0.35), Math.max(1, tilePx * 0.1), camera, theme.thermRipple);
      } else if (t === TERRAIN.BRIDGE) {
        pxClipRect(ctx, px, py, tw, th, camera, theme.thermRiver);
        const inset = Math.round(tilePx * 0.14);
        pxClipRect(ctx, px + inset, py, tw - inset * 2, th, camera, theme.thermBridge);
        const plankStep = Math.max(3, Math.round(tilePx * 0.24));
        for (let oy = 1; oy < tilePx - 1; oy += plankStep) {
          pxClipRect(ctx, px + inset + 1, py + oy, tw - inset * 2 - 2, Math.max(1, plankStep - 2), camera, theme.thermPlank);
        }
        pxClipRect(ctx, px + inset, py, Math.max(1, tilePx * 0.08), th, camera, '#000000');
        pxClipRect(ctx, px + tw - inset - Math.max(1, tilePx * 0.08), py, Math.max(1, tilePx * 0.08), th, camera, '#000000');
      } else if (t === TERRAIN.WOODS) {
        const count = isC64 ? 5 : 7;
        for (let k = 0; k < count; k += 1) {
          const h = hashInt(tx, ty, 211 + k * 29);
          const cx = px + ((h & 255) / 255) * tilePx * 0.8 + tilePx * 0.1;
          const cy = py + (((h >>> 8) & 255) / 255) * tilePx * 0.8 + tilePx * 0.1;
          const r = Math.max(2, Math.round(tilePx * (0.14 + ((h >>> 16) & 3) * 0.04)));
          pxFillCircle(ctx, cx, cy, r, (k & 1) === 0 ? theme.thermWoodsA : theme.thermWoodsB, camera);
        }
      } else if (t === TERRAIN.HILL1 || t === TERRAIN.HILL2) {
        const elev = elevationOf(t);
        const col = t === TERRAIN.HILL2 ? theme.thermHill2 : theme.thermHill1;
        const thick = Math.max(1, Math.round(tilePx * 0.12));
        const tickLen = Math.max(2, Math.round(tilePx * 0.18));
        const tickStep = Math.max(4, Math.round(tilePx * 0.34));
        if (elevationOf(sampleTile(map, tx, ty - sign)) < elev) {
          pxClipRect(ctx, px, py, tw, thick, camera, col);
          for (let ox = 2; ox < tilePx - 1; ox += tickStep) pxClipRect(ctx, px + ox, py + thick, 1, tickLen, camera, col);
        }
        if (elevationOf(sampleTile(map, tx, ty + sign)) < elev) {
          pxClipRect(ctx, px, py + th - thick, tw, thick, camera, col);
          for (let ox = 2; ox < tilePx - 1; ox += tickStep) pxClipRect(ctx, px + ox, py + th - thick - tickLen, 1, tickLen, camera, col);
        }
        if (elevationOf(sampleTile(map, tx - sign, ty)) < elev) {
          pxClipRect(ctx, px, py, thick, th, camera, col);
          for (let oy = 2; oy < tilePx - 1; oy += tickStep) pxClipRect(ctx, px + thick, py + oy, tickLen, 1, camera, col);
        }
        if (elevationOf(sampleTile(map, tx + sign, ty)) < elev) {
          pxClipRect(ctx, px + tw - thick, py, thick, th, camera, col);
          for (let oy = 2; oy < tilePx - 1; oy += tickStep) pxClipRect(ctx, px + tw - thick - tickLen, py + oy, tickLen, 1, camera, col);
        }
      } else if (t === TERRAIN.RECYCLER) {
        const r = Math.max(3, Math.round(tilePx * 0.38));
        pxFillCircle(ctx, px + tilePx * 0.5, py + tilePx * 0.5, r, theme.thermRec, camera);
        pxCircle(ctx, px + tilePx * 0.5, py + tilePx * 0.5, Math.max(2, r - 2), theme.thermRecGlow, 0, 1, camera);
        if (rippleTick % 2 === 0) {
          pxFillCircle(ctx, px + tilePx * 0.5, py + tilePx * 0.5, Math.max(1, Math.round(r * 0.32)), theme.thermCoreB, camera);
        }
      }
    }
  }
}

function drawThermalUnit(ctx, theme, camera, u, px, py, tilePx, flip, isFriendly, pulse) {
  const isC64 = theme.isC64;
  const ang = (Number.isFinite(u.angle) ? u.angle : -Math.PI * 0.5) + (flip ? Math.PI : 0);
  const body = isFriendly ? theme.thermFriend : theme.thermEnemy;
  const accent = isFriendly ? theme.thermFriendHi : (pulse ? theme.thermCoreB : theme.thermCoreA);
  const r = Math.max(3, tilePx * (u.type === UNIT_TYPE.COMCEN ? 0.44 : 0.28));

  if (u.type === UNIT_TYPE.GRUNT) {
    // Round domed chassis + single straight protruding forward cannon barrel.
    pxFillCircle(ctx, px, py, Math.round(r * 0.85), body, camera);
    const bx = px + Math.cos(ang) * r * 1.45;
    const by = py + Math.sin(ang) * r * 1.45;
    pxLine(ctx, px, py, bx, by, body, 0, 0, Math.max(2, Math.round(r * 0.42)), camera);
  } else if (u.type === UNIT_TYPE.RIDER) {
    // 4-legged X-shaped spider-walker radiating from central armored pod.
    const legThick = Math.max(1, Math.round(r * 0.34));
    const offsets = [0.65, -0.65, Math.PI - 0.65, -Math.PI + 0.65];
    for (let i = 0; i < offsets.length; i += 1) {
      const la = ang + offsets[i];
      pxLine(ctx, px, py, px + Math.cos(la) * r * 1.25, py + Math.sin(la) * r * 1.25, body, 0, 0, legThick, camera);
    }
    const pod = localToScreenPts(px, py, ang, r * 0.72, [[1, 0], [0, 0.78], [-1, 0], [0, -0.78]]);
    fillPolygon(ctx, isC64, pod, body, camera);
  } else if (u.type === UNIT_TYPE.BOOMER) {
    // Wide rectangular twin-tread chassis + heavy centered artillery cannon.
    const hull = localToScreenPts(px, py, ang, r, [[0.85, -0.95], [0.85, 0.95], [-0.95, 0.95], [-0.95, -0.95]]);
    fillPolygon(ctx, isC64, hull, body, camera);
    const bx = px + Math.cos(ang) * r * 1.65;
    const by = py + Math.sin(ang) * r * 1.65;
    pxLine(ctx, px, py, bx, by, body, 0, 0, Math.max(2, Math.round(r * 0.52)), camera);
  } else if (u.type === UNIT_TYPE.SPY) {
    // Y-shaped forked recon tripod with tip nodes.
    const thick = Math.max(1, Math.round(r * 0.32));
    const arms = [0, 2.2, -2.2];
    for (let i = 0; i < arms.length; i += 1) {
      const la = ang + arms[i];
      const tx = px + Math.cos(la) * r * 1.05;
      const ty = py + Math.sin(la) * r * 1.05;
      pxLine(ctx, px, py, tx, ty, body, 0, 0, thick, camera);
      pxFillCircle(ctx, tx, ty, Math.max(1, Math.round(r * 0.28)), body, camera);
    }
  } else if (u.type === UNIT_TYPE.COMCEN) {
    // Large tracked armored mobile HQ rig with rear antenna and angled nose.
    const hull = localToScreenPts(px, py, ang, r, [
      [1.15, -0.58], [1.15, 0.58], [0.65, 0.92], [-1.05, 0.92], [-1.05, -0.92], [0.65, -0.92],
    ]);
    fillPolygon(ctx, isC64, hull, body, camera);
    pxCircle(ctx, px - Math.cos(ang) * r * 0.2, py - Math.sin(ang) * r * 0.2, Math.max(2, Math.round(r * 0.42)), accent, 0, 1, camera);
  } else {
    // Nimble 4-wing quad/delta UAV.
    const wing = localToScreenPts(px, py, ang, r, [[1.1, 0], [-0.4, 1.05], [-0.85, 0], [-0.4, -1.05]]);
    fillPolygon(ctx, isC64, wing, body, camera);
  }

  // Heat core for enemies (unmistakable bright yellow/white) or subtle dim core for friendlies.
  if (!isFriendly) {
    const coreR = Math.max(1, Math.round(r * (u.type === UNIT_TYPE.COMCEN ? 0.36 : 0.28)));
    pxFillCircle(ctx, px, py, coreR, accent, camera);
    if (u.type === UNIT_TYPE.COMCEN) {
      pxClipRect(ctx, px, py, 1, 1, camera, theme.thermCoreB);
    }
  } else if (r >= 5) {
    pxClipRect(ctx, px - 1, py - 1, 2, 2, camera, accent);
  }
}

function drawCompassDial(ctx, theme, mod, activeDrone, flip) {
  const isC64 = theme.isC64;
  drawBevelPanel(ctx, theme, mod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, mod, isC64 ? 3 : 6, isC64 ? 2 : 3);

  const cx = Math.round(mod.x + mod.w * 0.5);
  const cy = Math.round(mod.y + mod.h * 0.5);
  const outerR = Math.max(16, Math.round(Math.min(mod.w, mod.h) * 0.41));
  const rim = Math.max(2, Math.round(outerR * 0.1));
  const innerR = Math.max(10, outerR - rim);

  pxFillCircle(ctx, cx, cy, outerR + 1, theme.outline);
  pxFillCircle(ctx, cx, cy, outerR, theme.dialRimHi);
  pxFillCircle(ctx, cx, cy, innerR + 1, theme.dialRimLo);
  pxFillCircle(ctx, cx, cy, innerR, theme.dialBg);

  // 8 directional ticks
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const isCard = (i % 2) === 0;
    const r0 = innerR - (isCard ? Math.max(3, innerR * 0.18) : Math.max(2, innerR * 0.1));
    pxLine(ctx, cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * (innerR - 1), cy + Math.sin(a) * (innerR - 1), theme.dialTick);
  }

  // N / E / S / W labels
  const lblScale = isC64 ? 1 : clamp(innerR / 38, 0.85, 1.8);
  const lblOff = Math.max(6, innerR - (isC64 ? 7 : Math.round(lblScale * 6.5 + 3)));
  drawText(ctx, isC64, 'N', cx, cy - lblOff - lblScale * 3.5, lblScale, theme.dialNorth, 'center');
  drawText(ctx, isC64, 'S', cx, cy + lblOff - lblScale * 3.5, lblScale, theme.dialLabel, 'center');
  drawText(ctx, isC64, 'E', cx + lblOff, cy - lblScale * 3.5, lblScale, theme.dialLabel, 'center');
  drawText(ctx, isC64, 'W', cx - lblOff, cy - lblScale * 3.5, lblScale, theme.dialLabel, 'center');

  // Rotating red miniature airplane/drone heading pointer (North = -PI/2 when idle).
  const visAngle = activeDrone && Number.isFinite(activeDrone.angle)
    ? activeDrone.angle + (flip ? Math.PI : 0)
    : -Math.PI * 0.5;
  const pScale = Math.max(6, innerR * 0.52);
  const planePts = localToScreenPts(cx, cy, visAngle, pScale, [
    [1.05, 0],
    [0.32, 0.18],
    [0.05, 0.98],
    [-0.22, 0.92],
    [-0.12, 0.18],
    [-0.72, 0.15],
    [-0.95, 0.52],
    [-1.08, 0.44],
    [-0.92, 0],
    [-1.08, -0.44],
    [-0.95, -0.52],
    [-0.72, -0.15],
    [-0.12, -0.18],
    [-0.22, -0.92],
    [0.05, -0.98],
    [0.32, -0.18],
  ]);
  fillPolygon(ctx, isC64, planePts, theme.dialNeedle);
  pxFillCircle(ctx, cx, cy, Math.max(1, Math.round(pScale * 0.14)), theme.dialNeedleHi);
}

function drawFuelDial(ctx, theme, mod, activeDrone, fuel, blinkFast) {
  const isC64 = theme.isC64;
  drawBevelPanel(ctx, theme, mod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, mod, isC64 ? 3 : 6, isC64 ? 2 : 3);

  const cx = Math.round(mod.x + mod.w * 0.5);
  const cy = Math.round(mod.y + mod.h * 0.5);
  const outerR = Math.max(16, Math.round(Math.min(mod.w, mod.h) * 0.41));
  const rim = Math.max(2, Math.round(outerR * 0.1));
  const innerR = Math.max(10, outerR - rim);

  const lowFuel = Boolean(activeDrone) && fuel < 20;
  const warnCol = lowFuel ? (blinkFast ? theme.fuelWarnB : theme.fuelWarnA) : null;

  pxFillCircle(ctx, cx, cy, outerR + 1, theme.outline);
  pxFillCircle(ctx, cx, cy, outerR, warnCol || theme.dialRimHi);
  pxFillCircle(ctx, cx, cy, innerR + 1, theme.dialRimLo);
  pxFillCircle(ctx, cx, cy, innerR, theme.dialBg);

  // Subtle top fuel gauge arc ticks (12 segments across the upper semicircle)
  const frac = activeDrone ? clamp(fuel / DRONE_SPEC.maxFuel, 0, 1) : 0;
  const segs = 12;
  const lit = Math.round(frac * segs);
  for (let i = 0; i < segs; i += 1) {
    const a = Math.PI + ((i + 0.5) / segs) * Math.PI;
    const col = i < lit ? (lowFuel ? (warnCol || theme.dialFuelLow) : theme.dialFuelArc) : theme.dialRimLo;
    pxLine(
      ctx,
      cx + Math.cos(a) * (innerR - Math.max(3, innerR * 0.18)),
      cy + Math.sin(a) * (innerR - Math.max(3, innerR * 0.18)),
      cx + Math.cos(a) * (innerR - 1),
      cy + Math.sin(a) * (innerR - 1),
      col,
    );
  }

  const lblScale = fitTextScale(isC64, 'FUEL', innerR * 1.4, innerR * 0.4, 2.0);
  drawText(
    ctx,
    isC64,
    'FUEL',
    cx,
    cy - innerR * 0.42 - lblScale * 3.5,
    lblScale,
    warnCol || theme.dialLabel,
    'center',
  );

  const odoW = Math.max(isC64 ? 30 : 48, Math.round(innerR * 1.48));
  const odoH = Math.max(isC64 ? 12 : 20, Math.round(innerR * 0.58));
  const fuelStr = String(activeDrone ? Math.round(clamp(fuel, 0, 100)) : 0).padStart(3, '0');
  drawOdometer(ctx, theme, cx - odoW * 0.5, cy + innerR * 0.04, odoW, odoH, fuelStr, warnCol);
}

function drawDroneActionButton(ctx, theme, btn, label, active, bg, hi, lo, textColor, glow) {
  const isC64 = theme.isC64;
  if (!isC64 && glow) {
    ctx.save();
    ctx.shadowColor = hi;
    ctx.shadowBlur = 14;
    pxRect(ctx, btn.x, btn.y, btn.w, btn.h, bg);
    ctx.restore();
  } else {
    pxRect(ctx, btn.x, btn.y, btn.w, btn.h, bg);
  }
  const t = Math.max(2, Math.round(Math.min(btn.w, btn.h) * 0.1));
  const ix = Math.round(btn.x);
  const iy = Math.round(btn.y);
  const iw = Math.round(btn.w);
  const ih = Math.round(btn.h);
  pxRect(ctx, ix, iy, iw, t, active ? hi : lo);
  pxRect(ctx, ix, iy, t, ih, active ? hi : lo);
  pxRect(ctx, ix, iy + ih - t, iw, t, lo);
  pxRect(ctx, ix + iw - t, iy, t, ih, lo);
  pxOutline(ctx, ix, iy, iw, ih, theme.outline, 1);

  const scale = fitTextScale(isC64, label, iw - t * 2 - 4, ih - t * 2 - 4, 2.2);
  drawText(
    ctx,
    isC64,
    label,
    ix + iw * 0.5,
    iy + ih * 0.5 - scale * 3.5,
    scale,
    textColor,
    'center',
    isC64 ? VIC.BLACK : theme.labelShadow,
  );
}

function drawDroneScene(ctx, theme, w, h, params) {
  const isC64 = theme.isC64;
  const state = params && params.state ? params.state : {};
  const view = params && params.view ? params.view : {};
  const map = params ? params.map : null;
  const localTeam = view.localTeam === 1 ? 1 : 0;
  const flip = Boolean(view.flip);
  const timeSec = Number.isFinite(params && params.timeSec) ? params.timeSec : 0;
  const comcen = resolveComcen(state);
  const layout = computeDroneLayout(w, h, isC64);
  const { camera, camWell } = layout;

  const droneOffline = comcen.subsystems.drone === 'damaged' || comcen.stunned || !comcen.alive;
  const rawDrone = state.activeDrone && Number.isFinite(state.activeDrone.x) && Number.isFinite(state.activeDrone.y)
    ? state.activeDrone
    : null;
  const activeDrone = !droneOffline ? rawDrone : null;
  const fuel = activeDrone && Number.isFinite(activeDrone.fuel) ? clamp(activeDrone.fuel, 0, DRONE_SPEC.maxFuel) : 0;
  const blinkFast = Math.floor(timeSec * 6) % 2 === 0;
  const blinkMed = Math.floor(timeSec * 3) % 2 === 0;

  // Check if any enemy ground/ComCen unit lies inside EMP strike radius
  let enemyInBlast = false;
  if (activeDrone && Array.isArray(state.units)) {
    const r2 = DRONE_SPEC.strikeRadius * DRONE_SPEC.strikeRadius;
    for (let i = 0; i < state.units.length; i += 1) {
      const u = state.units[i];
      if (!u || u.team === localTeam || u.type === UNIT_TYPE.DRONE) continue;
      const dx = u.x - activeDrone.x;
      const dy = u.y - activeDrone.y;
      if (dx * dx + dy * dy <= r2) {
        enemyInBlast = true;
        break;
      }
    }
  }

  // Outer chassis
  fillPanelSurface(ctx, theme, 0, 0, w, h, theme.chassisTop, theme.chassisMid, theme.chassisBot);
  pxOutline(ctx, 0, 0, w, h, theme.outline, 1);

  // Left: Compass + Fuel dials
  drawCompassDial(ctx, theme, layout.compassMod, activeDrone, flip);
  drawFuelDial(ctx, theme, layout.fuelMod, activeDrone, fuel, blinkFast);

  // Center: Recessed square thermal viewport
  drawBevelPanel(ctx, theme, camWell, false, layout.bezel, isC64 ? VIC.DARK_GREY : theme.bevelLo);
  pxOutline(ctx, camera.x - 1, camera.y - 1, camera.w + 2, camera.h + 2, theme.outline, 1);

  if (droneOffline) {
    drawStaticSnow(ctx, camera, Math.floor(timeSec * 14) + 71, isC64 ? 2 : 4, isC64);
    drawOfflineBanner(ctx, theme, camera, 'DRONE SYSTEM OFFLINE', 'REPAIR IN F4', blinkFast);
  } else if (!activeDrone) {
    pxRect(ctx, camera.x, camera.y, camera.w, camera.h, theme.crtBg);
    const hint = 'NO SIGNAL - PRESS LAUNCH';
    const altHint = 'NO SIGNAL';
    const s = isC64 && measureC64Text(hint, 1) > camera.w - 10
      ? 1
      : fitTextScale(isC64, hint, camera.w - 14, camera.h * 0.14, 1.8);
    if (isC64 && measureC64Text(hint, 1) > camera.w - 10) {
      drawText(ctx, true, altHint, camera.x + camera.w * 0.5, camera.y + camera.h * 0.44 - 4, 1, theme.thermHint, 'center');
      drawText(ctx, true, 'PRESS LAUNCH', camera.x + camera.w * 0.5, camera.y + camera.h * 0.56 - 4, 1, theme.thermHint, 'center');
    } else {
      drawText(ctx, isC64, hint, camera.x + camera.w * 0.5, camera.y + camera.h * 0.5 - s * 3.5, s, theme.thermHint, 'center');
    }
  } else {
    const useClip = !isC64 && typeof ctx.clip === 'function';
    if (useClip) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(camera.x, camera.y, camera.w, camera.h);
      ctx.clip();
    }

    drawThermalTerrain(ctx, theme, camera, map, activeDrone, flip, timeSec);

    const tilePx = camera.w / DRONE_SPEC.cameraTiles;
    const camCx = camera.x + camera.w * 0.5;
    const camCy = camera.y + camera.h * 0.5;
    const sign = flip ? -1 : 1;

    // Units within thermal view (excluding camera drone itself)
    const units = Array.isArray(state.units) ? state.units : [];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (!u || !Number.isFinite(u.x) || !Number.isFinite(u.y)) continue;
      if (activeDrone.id !== undefined && u.id === activeDrone.id) continue;
      const ux = camCx + (u.x - activeDrone.x) * sign * tilePx;
      const uy = camCy + (u.y - activeDrone.y) * sign * tilePx;
      if (ux < camera.x - tilePx || ux > camera.x + camera.w + tilePx || uy < camera.y - tilePx || uy > camera.y + camera.h + tilePx) {
        continue;
      }
      drawThermalUnit(ctx, theme, camera, u, ux, uy, tilePx, flip, u.team === localTeam, blinkMed);
    }

    // Active effects inside thermal camera
    const effects = Array.isArray(view.activeEffects) ? view.activeEffects : [];
    for (let i = 0; i < effects.length; i += 1) {
      const fx = effects[i];
      if (!fx || !Number.isFinite(fx.x) || !Number.isFinite(fx.y)) continue;
      const dur = fx.duration > 0 ? fx.duration : 0.45;
      const prog = clamp((Number.isFinite(fx.age) ? fx.age : 0.1) / dur, 0, 1);
      const ex = camCx + (fx.x - activeDrone.x) * sign * tilePx;
      const ey = camCy + (fx.y - activeDrone.y) * sign * tilePx;
      const rad = Math.max(2, Math.round((Number.isFinite(fx.r) ? fx.r : 1.4) * tilePx * (0.35 + prog * 1.1)));
      pxCircle(ctx, ex, ey, rad, prog < 0.4 ? '#ffffff' : theme.thermCoreA, prog > 0.65 ? 2 : 0, 1, camera);
    }

    // Subtle dashed EMP blast radius preview
    const blastR = Math.round(DRONE_SPEC.strikeRadius * tilePx);
    const ringCol = enemyInBlast && blinkFast ? theme.thermReticleHot : theme.thermReticle;
    pxCircle(ctx, camCx, camCy, blastR, ringCol, 4, 2, camera);

    // Center crisp black square [ + ] targeting reticle with corner brackets
    const box = Math.max(isC64 ? 12 : 22, Math.round(tilePx * 0.95));
    const corn = Math.max(3, Math.round(box * 0.34));
    const t = isC64 ? 1 : 2;
    const rc = enemyInBlast && blinkFast ? theme.thermReticleHot : theme.thermReticle;
    const x0 = Math.round(camCx - box);
    const y0 = Math.round(camCy - box);
    const x1 = Math.round(camCx + box);
    const y1 = Math.round(camCy + box);
    pxClipRect(ctx, x0, y0, corn, t, camera, rc);
    pxClipRect(ctx, x0, y0, t, corn, camera, rc);
    pxClipRect(ctx, x1 - corn, y0, corn, t, camera, rc);
    pxClipRect(ctx, x1 - t, y0, t, corn, camera, rc);
    pxClipRect(ctx, x0, y1 - t, corn, t, camera, rc);
    pxClipRect(ctx, x0, y1 - corn, t, corn, camera, rc);
    pxClipRect(ctx, x1 - corn, y1 - t, corn, t, camera, rc);
    pxClipRect(ctx, x1 - t, y1 - corn, t, corn, camera, rc);
    const plus = Math.max(3, Math.round(box * 0.28));
    pxClipRect(ctx, camCx - plus, camCy - (t >> 1), plus * 2 + 1, t, camera, rc);
    pxClipRect(ctx, camCx - (t >> 1), camCy - plus, t, plus * 2 + 1, camera, rc);

    if (useClip) ctx.restore();
  }

  // Right: DRONE counter + LAUNCH/STRIKE button plate
  const rivetIns = isC64 ? 3 : 6;
  const rivetSz = isC64 ? 2 : 3;
  drawBevelPanel(ctx, theme, layout.countMod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, layout.countMod, rivetIns, rivetSz);
  const dLblScale = fitTextScale(isC64, 'DRONE', layout.countMod.w - 14, layout.countMod.h * 0.22, 2.0);
  const dLblY = layout.countMod.y + Math.max(isC64 ? 6 : 12, layout.countMod.h * 0.16);
  drawText(
    ctx,
    isC64,
    'DRONE',
    layout.countMod.x + layout.countMod.w * 0.5,
    dLblY,
    dLblScale,
    theme.labelInk,
    'center',
    isC64 ? VIC.BLACK : theme.labelShadow,
  );
  const cntStr = String(clamp(comcen.drones, 0, 99));
  const odoW = Math.max(isC64 ? 24 : 42, Math.round(layout.countMod.w * (cntStr.length > 1 ? 0.52 : 0.42)));
  const odoH = Math.max(isC64 ? 18 : 30, Math.round(Math.min(layout.countMod.h * 0.46, odoW * 1.05)));
  const odoX = layout.countMod.x + (layout.countMod.w - odoW) * 0.5;
  const odoY = dLblY + dLblScale * 7 + Math.max(3, (layout.countMod.y + layout.countMod.h - (dLblY + dLblScale * 7) - odoH) * 0.42);
  drawOdometer(ctx, theme, odoX, odoY, odoW, odoH, cntStr);

  drawBevelPanel(ctx, theme, layout.actionMod, true, isC64 ? 2 : 3);
  drawRivets(ctx, theme, layout.actionMod, rivetIns, rivetSz);
  const canLaunch = !droneOffline && !activeDrone && comcen.drones > 0 && comcen.droneCd <= 0.001;
  drawDroneActionButton(
    ctx,
    theme,
    layout.launchBtn,
    'LAUNCH',
    canLaunch,
    canLaunch ? theme.launchBg : theme.launchDim,
    canLaunch ? theme.launchHi : theme.launchDimHi,
    canLaunch ? theme.launchLo : theme.launchDimLo,
    canLaunch ? '#ffffff' : theme.bevelLo,
    canLaunch,
  );

  const canStrike = !droneOffline && Boolean(activeDrone);
  const strikePulse = canStrike && enemyInBlast && blinkFast;
  drawDroneActionButton(
    ctx,
    theme,
    layout.strikeBtn,
    'STRIKE',
    canStrike,
    canStrike ? (strikePulse ? theme.strikePulse : theme.strikeBg) : theme.strikeDim,
    canStrike ? (strikePulse ? '#ffffff' : theme.strikeHi) : theme.strikeDimHi,
    canStrike ? theme.strikeLo : theme.strikeDimLo,
    canStrike ? (strikePulse ? '#ffffff' : theme.strikeText) : theme.bevelLo,
    canStrike,
  );

  drawCaptionBar(ctx, theme, layout.ticker, DRONE_CAPTIONS);
  return layout;
}

export function drawDroneConsole(ctx, cssW, cssH, dpr, params) {
  if (!ctx || !(cssW > 0) || !(cssH > 0)) return;
  const pal = getPalette(params && params.paletteId);
  const theme = THEMES[pal.id] || THEMES.ega;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

  if (theme.isC64) {
    const { vw, vh } = computeC64VirtualSize(cssW, cssH, 220, 320, 440);
    let vLayout = null;
    renderWithC64Surface(ctx, 'drone', cssW, cssH, safeDpr, vw, vh, (vctx) => {
      vLayout = drawDroneScene(vctx, theme, vw, vh, params);
    });
    if (ctx.canvas && vLayout) {
      const sx = cssW / vw;
      const sy = cssH / vh;
      layoutCache.set(ctx.canvas, {
        kind: 'drone',
        cw: cssW,
        ch: cssH,
        launchBtn: scaleRect(vLayout.launchBtn, sx, sy),
        strikeBtn: scaleRect(vLayout.strikeBtn, sx, sy),
      });
    }
    return;
  }

  if (typeof ctx.save === 'function') ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  const layout = drawDroneScene(ctx, theme, cssW, cssH, params);
  if (typeof ctx.restore === 'function') ctx.restore();
  if (ctx.canvas) {
    layoutCache.set(ctx.canvas, {
      kind: 'drone',
      cw: cssW,
      ch: cssH,
      launchBtn: layout.launchBtn,
      strikeBtn: layout.strikeBtn,
    });
  }
}

export function droneHitTest(canvas, clientX, clientY) {
  if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return null;
  const bounds = canvas.getBoundingClientRect();
  if (!(bounds.width > 0) || !(bounds.height > 0)) return null;
  const cached = layoutCache.get(canvas);
  const info = cached && cached.kind === 'drone'
    && Math.abs(cached.cw - bounds.width) < 1.5
    && Math.abs(cached.ch - bounds.height) < 1.5
    ? cached
    : computeDroneLayout(bounds.width, bounds.height, false);
  const lx = clientX - bounds.left;
  const ly = clientY - bounds.top;
  if (pointInRect(lx, ly, info.launchBtn)) return 'launch';
  if (pointInRect(lx, ly, info.strikeBtn)) return 'strike';
  return null;
}

// ============================================================================
// 3. COMCEN SUPPORT / REPAIR WIREFRAME SCHEMATIC
// ============================================================================

function computeRepairLayout(w, h, isC64) {
  const pad = Math.max(isC64 ? 6 : 12, Math.round(Math.min(w, h) * 0.04));
  const headerH = Math.max(isC64 ? 14 : 26, Math.round(h * 0.13));
  const footerH = Math.max(isC64 ? 32 : 52, Math.round(h * 0.22));
  const bodyY = pad + headerH;
  const bodyH = Math.max(48, h - pad * 2 - headerH - footerH);
  const bodyW = Math.max(80, w - pad * 2);

  // Maintain 2.05:1 aspect ratio for the side-view ComCen wireframe.
  const targetAspect = 2.05;
  let sw = bodyW;
  let sh = sw / targetAspect;
  if (sh > bodyH) {
    sh = bodyH;
    sw = sh * targetAspect;
  }
  const schem = {
    x: Math.round(pad + (bodyW - sw) * 0.5),
    y: Math.round(bodyY + (bodyH - sh) * 0.5),
    w: Math.round(sw),
    h: Math.round(sh),
  };

  const hitR = Math.max(isC64 ? 14 : 22, Math.round(Math.min(schem.w * 0.095, schem.h * 0.19)));
  const hotspots = REPAIR_HOTSPOTS.map((hs) => {
    const cx = Math.round(schem.x + hs.sx * schem.w);
    const cy = Math.round(schem.y + hs.sy * schem.h);
    return {
      key: hs.key,
      label: hs.label,
      cx,
      cy,
      rect: { x: cx - hitR, y: cy - hitR, w: hitR * 2, h: hitR * 2 },
    };
  });

  const footer = {
    x: pad,
    y: h - pad - footerH,
    w: bodyW,
    h: footerH,
  };
  return { pad, headerH, schem, hotspots, footer };
}

function drawComcenWireframe(ctx, theme, schem, comcen, timeSec) {
  const isC64 = theme.isC64;
  const wire = theme.repWire;
  const dim = comcen.stunned ? theme.repWireStunDim : theme.repWireDim;
  const lineW = isC64 ? 1 : Math.max(1.6, Math.round(schem.h * 0.018));
  const thinW = isC64 ? 1 : Math.max(1, lineW - 1);
  const px = (nx) => schem.x + nx * schem.w;
  const py = (ny) => schem.y + ny * schem.h;
  const seg = (x0, y0, x1, y1, col = wire, thick = lineW) => {
    if (isC64) {
      pxLine(ctx, px(x0), py(y0), px(x1), py(y1), col, 0, 0, thick);
    } else {
      ctx.strokeStyle = col;
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.moveTo(px(x0), py(y0));
      ctx.lineTo(px(x1), py(y1));
      ctx.stroke();
    }
  };
  const poly = (pts, col = wire, thick = lineW, closed = true) => {
    for (let i = 0; i < pts.length - 1; i += 1) {
      seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], col, thick);
    }
    if (closed && pts.length > 2) {
      const last = pts[pts.length - 1];
      seg(last[0], last[1], pts[0][0], pts[0][1], col, thick);
    }
  };
  const ring = (nx, ny, nr, col = wire) => {
    const r = Math.max(2, Math.round(nr * schem.h));
    if (isC64) {
      pxCircle(ctx, px(nx), py(ny), r, col);
    } else {
      ctx.strokeStyle = col;
      ctx.lineWidth = thinW;
      ctx.beginPath();
      ctx.arc(px(nx), py(ny), r, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  // 1. Caterpillar tread assembly (outer beveled loop + inner track)
  poly([
    [0.14, 0.78], [0.19, 0.70], [0.81, 0.70], [0.86, 0.78],
    [0.82, 0.89], [0.18, 0.89],
  ]);
  poly([
    [0.18, 0.79], [0.21, 0.73], [0.79, 0.73], [0.82, 0.79],
    [0.79, 0.86], [0.21, 0.86],
  ], dim, thinW);
  // Tread cleats along top and bottom runs
  for (let i = 0; i <= 10; i += 1) {
    const tx = 0.21 + i * 0.058;
    seg(tx, 0.69, tx, 0.715, dim, thinW);
    seg(tx, 0.875, tx, 0.905, dim, thinW);
  }
  // Drive sprocket (rear), idler (front), and 5 road wheels with axle hubs
  const wheels = [0.215, 0.31, 0.405, 0.50, 0.595, 0.69, 0.785];
  for (let i = 0; i < wheels.length; i += 1) {
    const r = (i === 0 || i === wheels.length - 1) ? 0.052 : 0.048;
    ring(wheels[i], 0.80, r);
    ring(wheels[i], 0.80, 0.015, dim);
  }

  // 2. Main angled armored hull and side fender skirt
  poly([
    [0.12, 0.68], [0.14, 0.48], [0.20, 0.44], [0.64, 0.44],
    [0.70, 0.47], [0.82, 0.50], [0.87, 0.58], [0.88, 0.68],
  ]);
  seg(0.12, 0.64, 0.88, 0.64, dim, thinW);
  // Internal bulkhead seams
  seg(0.36, 0.44, 0.36, 0.68, dim, thinW);
  seg(0.62, 0.44, 0.62, 0.68, dim, thinW);
  // Command cabin forward viewport slit and hatch
  poly([[0.71, 0.51], [0.81, 0.53], [0.83, 0.57], [0.71, 0.57]], wire, thinW);
  poly([[0.43, 0.50], [0.56, 0.50], [0.56, 0.61], [0.43, 0.61]], dim, thinW);

  // 3. Rear armored engine housing (louvers + exhaust stack)
  poly([[0.15, 0.49], [0.34, 0.49], [0.34, 0.63], [0.15, 0.63]], dim, thinW);
  for (let i = 0; i < 4; i += 1) {
    const ly = 0.52 + i * 0.028;
    seg(0.18, ly, 0.31, ly, wire, thinW);
  }
  poly([[0.17, 0.38], [0.20, 0.38], [0.20, 0.44], [0.17, 0.44]], wire, thinW);

  // 4. Tall Yagi antenna / combat relay mast (center-left)
  poly([[0.34, 0.39], [0.41, 0.39], [0.41, 0.44], [0.34, 0.44]], wire, thinW);
  seg(0.36, 0.39, 0.375, 0.08);
  seg(0.39, 0.39, 0.375, 0.08, dim, thinW);
  seg(0.375, 0.08, 0.375, 0.39, wire, thinW);
  // Yagi horizontal dipole bars
  seg(0.32, 0.12, 0.43, 0.12, wire, thinW);
  seg(0.30, 0.17, 0.45, 0.17, wire, thinW);
  seg(0.31, 0.22, 0.44, 0.22, wire, thinW);
  seg(0.33, 0.27, 0.42, 0.27, wire, thinW);
  if (!comcen.stunned && comcen.subsystems.battle === 'ok' && Math.floor(timeSec * 3) % 2 === 0) {
    ring(0.375, 0.075, 0.025, theme.repAccent);
  }

  // 5. Rotating parabolic radar dish (center)
  poly([[0.50, 0.38], [0.60, 0.38], [0.62, 0.44], [0.48, 0.44]], wire, thinW);
  seg(0.55, 0.38, 0.55, 0.31);
  const dishOk = !comcen.stunned && comcen.subsystems.radar === 'ok';
  const tilt = dishOk ? Math.sin(timeSec * 1.8) * 0.025 : 0.05;
  poly([
    [0.49 + tilt, 0.18],
    [0.51 + tilt * 0.5, 0.25],
    [0.55, 0.31],
    [0.61 - tilt * 0.5, 0.33],
    [0.65 - tilt, 0.31],
  ], wire, lineW, false);
  // Feedhorn tripod strut
  seg(0.55, 0.31, 0.61 + tilt * 0.4, 0.21, dim, thinW);
  seg(0.50 + tilt * 0.7, 0.22, 0.61 + tilt * 0.4, 0.21, dim, thinW);
  ring(0.61 + tilt * 0.4, 0.21, 0.016, wire);

  // 6. Top dorsal drone launch rail with miniature drone (top-right)
  seg(0.68, 0.45, 0.70, 0.35, wire, thinW);
  seg(0.77, 0.48, 0.79, 0.31, wire, thinW);
  seg(0.65, 0.37, 0.85, 0.27);
  seg(0.66, 0.40, 0.86, 0.30, dim, thinW);
  if (comcen.drones > 0) {
    poly([
      [0.70, 0.33], [0.83, 0.265], [0.76, 0.245], [0.69, 0.30],
    ], wire, thinW);
    seg(0.72, 0.315, 0.70, 0.265, dim, thinW);
  }

  // 7. Forward rocket pods / countermeasure bumper
  poly([[0.85, 0.52], [0.91, 0.54], [0.91, 0.65], [0.87, 0.66]], wire, thinW);
  ring(0.885, 0.565, 0.018, dim);
  ring(0.885, 0.615, 0.018, dim);
  seg(0.86, 0.68, 0.90, 0.73, wire, thinW);

  // Electric stun spark jolts when ComCen is stunned
  if (comcen.stunned) {
    const phase = Math.floor(timeSec * 12);
    const anchors = [[0.25, 0.52], [0.54, 0.24], [0.76, 0.34], [0.46, 0.64]];
    for (let i = 0; i < anchors.length; i += 1) {
      if (((phase + i) % 3) !== 0) continue;
      const ax = anchors[i][0];
      const ay = anchors[i][1];
      const dir = (i % 2 === 0) ? 1 : -1;
      seg(ax, ay, ax + 0.03 * dir, ay - 0.05, theme.repSpark, thinW);
      seg(ax + 0.03 * dir, ay - 0.05, ax - 0.01 * dir, ay - 0.08, theme.repSpark, thinW);
      seg(ax - 0.01 * dir, ay - 0.08, ax + 0.04 * dir, ay - 0.12, theme.repSpark, thinW);
    }
  }
}

function drawRepairHotspot(ctx, theme, hs, isDamaged, isSelected, progress, pulseOn) {
  const isC64 = theme.isC64;
  const cx = hs.cx;
  const cy = hs.cy;
  let col = theme.repOk;
  if (isDamaged) col = theme.repDamaged;
  if (isSelected) col = theme.repSelected;

  const baseArm = isC64 ? (isSelected ? 6 : 5) : (isSelected ? 11 : 9);
  const arm = isSelected && pulseOn ? baseArm + (isC64 ? 1 : 2) : baseArm;
  const thick = isC64 ? (isSelected ? 2 : 1) : (isSelected ? 4 : 3);
  const halfT = thick >> 1;

  // Contrasting dark back-cross so the marker pops sharply over white wireframe lines
  pxRect(ctx, cx - arm - 1, cy - halfT - 1, arm * 2 + 3, thick + 2, '#000000');
  pxRect(ctx, cx - halfT - 1, cy - arm - 1, thick + 2, arm * 2 + 3, '#000000');

  // Bold '+' marker
  pxRect(ctx, cx - arm, cy - halfT, arm * 2 + 1, thick, col);
  pxRect(ctx, cx - halfT, cy - arm, thick, arm * 2 + 1, col);
  if (isSelected && pulseOn) {
    pxRect(ctx, cx - halfT, cy - halfT, thick, thick, '#ffffff');
  }

  // Selection corner ticks (red corners if damaged and selected)
  if (isSelected) {
    const cr = arm + (isC64 ? 3 : 5);
    const cl = isC64 ? 2 : 4;
    const cc = isDamaged ? theme.repDamaged : (pulseOn ? '#ffffff' : theme.repSelected);
    pxRect(ctx, cx - cr, cy - cr, cl, 1, cc);
    pxRect(ctx, cx - cr, cy - cr, 1, cl, cc);
    pxRect(ctx, cx + cr - cl + 1, cy - cr, cl, 1, cc);
    pxRect(ctx, cx + cr, cy - cr, 1, cl, cc);
    pxRect(ctx, cx - cr, cy + cr, cl, 1, cc);
    pxRect(ctx, cx - cr, cy + cr - cl + 1, 1, cl, cc);
    pxRect(ctx, cx + cr - cl + 1, cy + cr, cl, 1, cc);
    pxRect(ctx, cx + cr, cy + cr - cl + 1, 1, cl, cc);
  }

  // Subtle repair progress tick bar below the '+' when actively repairing or damaged + selected
  if ((isDamaged || (isSelected && progress > 0)) && progress > 0 && progress < 100) {
    const bw = isC64 ? 18 : 34;
    const bh = isC64 ? 3 : 5;
    const bx = Math.round(cx - bw * 0.5);
    const by = Math.round(cy + arm + (isC64 ? 4 : 7));
    pxRect(ctx, bx, by, bw, bh, theme.repBarOkBg);
    pxOutline(ctx, bx, by, bw, bh, '#ffffff', 1);
    const fw = Math.round(((bw - 2) * clamp(progress, 0, 100)) / 100);
    if (fw > 0) pxRect(ctx, bx + 1, by + 1, fw, Math.max(1, bh - 2), isSelected ? theme.repSelected : theme.repDamaged);
  }
}

function drawRepairScene(ctx, theme, w, h, params) {
  const isC64 = theme.isC64;
  const rawComcen = params && params.comcen ? params.comcen : null;
  const comcen = resolveComcen(rawComcen ? { comcen: rawComcen } : {});
  const selected = params && typeof params.selectedTarget === 'string' ? params.selectedTarget : '';
  const timeSec = Number.isFinite(params && params.timeSec) ? params.timeSec : 0;
  const layout = computeRepairLayout(w, h, isC64);
  const pulseFast = Math.floor(timeSec * 5) % 2 === 0;
  const pulseMed = Math.floor(timeSec * 2.5) % 2 === 0;

  // Solid red (stunned) or solid blue (operational/damaged) CRT background
  if (comcen.stunned) {
    fillPanelSurface(ctx, theme, 0, 0, w, h, theme.repBgStun, theme.repBgStun, theme.repBgStunDeep);
  } else {
    fillPanelSurface(ctx, theme, 0, 0, w, h, theme.repBgOk, theme.repBgOk, theme.repBgOkDeep);
  }
  pxOutline(ctx, 1, 1, w - 2, h - 2, theme.repWire, 1);

  const energyDamaged = comcen.energy < comcen.maxEnergy * 0.999;
  const anyDamaged = energyDamaged
    || comcen.subsystems.battle === 'damaged'
    || comcen.subsystems.radar === 'damaged'
    || comcen.subsystems.drone === 'damaged';

  // Header status + ENERGY XX
  const statusText = comcen.stunned ? 'COMCEN STUNNED!' : (anyDamaged ? 'DAMAGED!' : 'ALL SYSTEMS OK');
  const energyVal = String(Math.round(comcen.energy)).padStart(2, '0');
  const energyText = `ENERGY ${energyVal}`;
  const hdrY = layout.pad + layout.headerH * 0.5;
  const sHdr = fitTextScale(isC64, `${statusText}  ${energyText}`, w - layout.pad * 2 - 6, layout.headerH * 0.65, 2.5);
  const hdrCol = comcen.stunned
    ? (pulseFast ? theme.repAccent : theme.repText)
    : (anyDamaged ? (pulseMed ? theme.repAccent : theme.repText) : theme.repText);
  drawText(ctx, isC64, statusText, layout.pad + 2, hdrY - sHdr * 3.5, sHdr, hdrCol, 'left');
  const eTextShort = isC64 && measureC64Text(statusText, sHdr) + measureC64Text(energyText, sHdr) + 8 > w - layout.pad * 2
    ? `ENG ${energyVal}`
    : energyText;
  drawText(ctx, isC64, eTextShort, w - layout.pad - 2, hdrY - sHdr * 3.5, sHdr, theme.repText, 'right');

  // Tracked ComCen wireframe side-schematic
  drawComcenWireframe(ctx, theme, layout.schem, comcen, timeSec);

  if (comcen.stunned) {
    // Bottom flashing repair progress zone
    const f = layout.footer;
    const cx = f.x + f.w * 0.5;
    const line1 = 'ATTEMPTING REPAIR...';
    const line2 = 'PRESS SPACE OR CLICK REPAIR';
    const s1 = fitTextScale(isC64, line1, f.w - 8, f.h * 0.28, 2.1);
    const s2 = fitTextScale(isC64, line2, f.w - 8, f.h * 0.22, 1.6);
    drawText(ctx, isC64, line1, cx, f.y + f.h * 0.14 - s1 * 3.5, s1, pulseFast ? theme.repAccent : theme.repText, 'center');
    drawText(ctx, isC64, line2, cx, f.y + f.h * 0.44 - s2 * 3.5, s2, theme.repText, 'center');

    const barW = Math.max(60, Math.round(f.w * 0.82));
    const barH = Math.max(isC64 ? 8 : 14, Math.round(f.h * 0.28));
    const barX = Math.round(cx - barW * 0.5);
    const barY = Math.round(f.y + f.h * 0.64);
    pxRect(ctx, barX, barY, barW, barH, theme.repBarBg);
    pxOutline(ctx, barX, barY, barW, barH, theme.repWire, 1);
    const fillW = Math.round(((barW - 4) * comcen.stunProgress) / 100);
    if (fillW > 0) {
      pxRect(ctx, barX + 2, barY + 2, fillW, Math.max(1, barH - 4), pulseMed ? theme.repBarFill : theme.repText);
    }
  } else {
    // 4 diagnostic '+' cross markers
    for (let i = 0; i < layout.hotspots.length; i += 1) {
      const hs = layout.hotspots[i];
      const isDamaged = hs.key === 'energy'
        ? energyDamaged
        : comcen.subsystems[hs.key] === 'damaged';
      const isSelected = selected === hs.key;
      const prog = hs.key === 'energy'
        ? (energyDamaged ? (comcen.energy / comcen.maxEnergy) * 100 : 0)
        : (isDamaged ? comcen.repairProgress[hs.key] : 0);
      drawRepairHotspot(ctx, theme, hs, isDamaged, isSelected, prog, pulseFast);
    }

    // Compact legend row along the bottom
    const f = layout.footer;
    const activeLabel = selected ? selected.toUpperCase() : 'NONE';
    const note = anyDamaged
      ? `SELECT + TO REPAIR  /  ACTIVE: ${activeLabel}`
      : 'CLICK MARKER OR MENU TO INSPECT SYSTEMS';
    const sNote = fitTextScale(isC64, note, f.w - 8, f.h * 0.3, 1.5);
    const showText = isC64 && measureC64Text(note, 1) > f.w - 8
      ? (anyDamaged ? `TARGET: ${activeLabel}` : 'SYSTEMS NOMINAL')
      : note;
    drawText(ctx, isC64, showText, f.x + f.w * 0.5, f.y + f.h * 0.55 - sNote * 3.5, sNote, theme.repWireDim, 'center');
  }

  return { layout, stunned: comcen.stunned };
}

export function drawRepairSchematic(ctx, cssW, cssH, dpr, params) {
  if (!ctx || !(cssW > 0) || !(cssH > 0)) return;
  const pal = getPalette(params && params.paletteId);
  const theme = THEMES[pal.id] || THEMES.ega;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

  if (theme.isC64) {
    const { vw, vh } = computeC64VirtualSize(cssW, cssH, 196, 240, 380);
    let result = null;
    renderWithC64Surface(ctx, 'repair', cssW, cssH, safeDpr, vw, vh, (vctx) => {
      result = drawRepairScene(vctx, theme, vw, vh, params);
    });
    if (ctx.canvas && result) {
      const sx = cssW / vw;
      const sy = cssH / vh;
      layoutCache.set(ctx.canvas, {
        kind: 'repair',
        cw: cssW,
        ch: cssH,
        stunned: result.stunned,
        schem: scaleRect(result.layout.schem, sx, sy),
        footer: scaleRect(result.layout.footer, sx, sy),
        hotspots: result.layout.hotspots.map((hs) => ({
          key: hs.key,
          rect: scaleRect(hs.rect, sx, sy),
        })),
      });
    }
    return;
  }

  if (typeof ctx.save === 'function') ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  const result = drawRepairScene(ctx, theme, cssW, cssH, params);
  if (typeof ctx.restore === 'function') ctx.restore();
  if (ctx.canvas && result) {
    layoutCache.set(ctx.canvas, {
      kind: 'repair',
      cw: cssW,
      ch: cssH,
      stunned: result.stunned,
      schem: result.layout.schem,
      footer: result.layout.footer,
      hotspots: result.layout.hotspots.map((hs) => ({ key: hs.key, rect: hs.rect })),
    });
  }
}

export function repairHitTest(canvas, clientX, clientY) {
  if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return null;
  const bounds = canvas.getBoundingClientRect();
  if (!(bounds.width > 0) || !(bounds.height > 0)) return null;
  const cached = layoutCache.get(canvas);
  const hasCached = cached && cached.kind === 'repair'
    && Math.abs(cached.cw - bounds.width) < 1.5
    && Math.abs(cached.ch - bounds.height) < 1.5;
  const info = hasCached ? cached : computeRepairLayout(bounds.width, bounds.height, false);
  const lx = clientX - bounds.left;
  const ly = clientY - bounds.top;

  if (hasCached && info.stunned) {
    if (pointInRect(lx, ly, info.footer) || pointInRect(lx, ly, info.schem)) {
      return 'unstun';
    }
    return null;
  }

  for (let i = 0; i < info.hotspots.length; i += 1) {
    if (pointInRect(lx, ly, info.hotspots[i].rect)) {
      return info.hotspots[i].key;
    }
  }
  if (pointInRect(lx, ly, info.footer)) return 'unstun';
  return null;
}
