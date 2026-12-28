// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// High-DPI 3-pane Canvas 2D renderer for Modem Wars HD
// (Strategic Full Map, Tactical 11x11 Close-Up Viewport, Telemetry CRT Sub-Panel).

import {
  ACTIONS,
  GRID_H,
  GRID_W,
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
import {
  invalidateC64Cache,
  renderC64Strategic,
  renderC64Tactical,
  renderC64Telemetry,
} from './c64.js';
import { drawPixelText, getPalette, measurePixelText } from './palettes.js';
import { drawUnitBlueprint, drawUnitSprite } from './sprites.js';

const TOTAL_TILES = GRID_W * GRID_H;
const drawnRectCache = new WeakMap();

const TERRAIN_LABELS = Object.freeze({
  [TERRAIN.CLEAR]: 'CLEAR',
  [TERRAIN.WOODS]: 'WOODS',
  [TERRAIN.HILL1]: 'HILL 1',
  [TERRAIN.HILL2]: 'HILL 2',
  [TERRAIN.RIVER]: 'RIVER',
  [TERRAIN.BRIDGE]: 'BRIDGE',
  [TERRAIN.RECYCLER]: 'RECYCLER',
});

const MODE_BANNERS = Object.freeze({
  dest: Object.freeze({ text: 'SETTING DESTINATION', danger: false }),
  attack: Object.freeze({ text: 'TARGET ATTACK', danger: true }),
  missile: Object.freeze({ text: 'AIMING MISSILE', danger: true }),
  drone: Object.freeze({ text: 'DEPLOY DRONE', danger: false }),
  setup_place: Object.freeze({ text: 'PLACE FORMATION', danger: false }),
});

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function tileHash(tx, ty, salt = 0) {
  let h = Math.imul(tx + 374761393, 668265263)
    ^ Math.imul(ty + 1274126177, 2246822519)
    ^ Math.imul(salt + 3266489917, 374761393);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function resolveCamera(cameraX, cameraY) {
  return {
    x: clamp(cameraX, 0, GRID_W),
    y: clamp(cameraY, 0, GRID_H),
  };
}

function computeSquareRect(width, height) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const pad = Math.min(4, Math.floor(Math.min(w, h) * 0.008));
  const size = Math.max(1, Math.min(w, h) - pad * 2);
  return {
    x: (w - size) * 0.5,
    y: (h - size) * 0.5,
    w: size,
    h: size,
    size,
  };
}

function computeTacticalLayout(width, height) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const pad = Math.min(4, Math.floor(Math.min(w, h) * 0.008));
  const innerW = Math.max(1, w - pad * 2);
  const innerH = Math.max(1, h - pad * 2);
  let tilesX;
  let tilesY;
  if (innerW >= innerH) {
    tilesY = TACTICAL_VIEW_TILES;
    tilesX = Math.min(GRID_W, TACTICAL_VIEW_TILES * (innerW / innerH));
  } else {
    tilesX = TACTICAL_VIEW_TILES;
    tilesY = Math.min(GRID_H, TACTICAL_VIEW_TILES * (innerH / innerW));
  }
  const tilePx = Math.min(innerW / tilesX, innerH / tilesY);
  const drawW = tilesX * tilePx;
  const drawH = tilesY * tilePx;
  return {
    x: (w - drawW) * 0.5,
    y: (h - drawH) * 0.5,
    w: drawW,
    h: drawH,
    size: Math.min(drawW, drawH),
    tilesX,
    tilesY,
    tilePx,
  };
}

function resolveCanvasRect(canvas, isTactical = false) {
  if (!canvas || typeof canvas.getBoundingClientRect !== 'function') {
    const fallback = isTactical ? computeTacticalLayout(1, 1) : { x: 0, y: 0, w: 1, h: 1, size: 1 };
    return { bounds: { left: 0, top: 0, width: 0, height: 0 }, view: fallback };
  }
  const bounds = canvas.getBoundingClientRect();
  const cached = drawnRectCache.get(canvas);
  if (
    cached
    && Boolean(cached.isTactical) === isTactical
    && Math.abs(cached.cw - bounds.width) < 1.5
    && Math.abs(cached.ch - bounds.height) < 1.5
  ) {
    return { bounds, view: cached.view };
  }
  const view = isTactical
    ? computeTacticalLayout(bounds.width, bounds.height)
    : computeSquareRect(bounds.width, bounds.height);
  return { bounds, view };
}

export function worldToView(wx, wy, flip) {
  return {
    x: flip ? GRID_W - wx : wx,
    y: flip ? GRID_H - wy : wy,
  };
}

export function viewToWorld(vx, vy, flip) {
  return {
    x: flip ? GRID_W - vx : vx,
    y: flip ? GRID_H - vy : vy,
  };
}

export function screenToStrategicWorld(canvas, clientX, clientY, flip) {
  const { bounds, view } = resolveCanvasRect(canvas);
  if (bounds.width <= 0 || bounds.height <= 0) return { x: GRID_W * 0.5, y: GRID_H * 0.5 };
  const lx = clientX - bounds.left;
  const ly = clientY - bounds.top;
  const vx = ((lx - view.x) / view.size) * GRID_W;
  const vy = ((ly - view.y) / view.size) * GRID_H;
  const world = viewToWorld(vx, vy, Boolean(flip));
  return {
    x: clamp(world.x, 0, GRID_W),
    y: clamp(world.y, 0, GRID_H),
  };
}

export function screenToTacticalWorld(canvas, clientX, clientY, cameraX, cameraY, flip) {
  const { bounds, view } = resolveCanvasRect(canvas, true);
  if (bounds.width <= 0 || bounds.height <= 0) {
    return resolveCamera(cameraX, cameraY);
  }
  const cam = resolveCamera(cameraX, cameraY, view.tilesX, view.tilesY);
  const vc = worldToView(cam.x, cam.y, Boolean(flip));
  const vLeft = vc.x - view.tilesX * 0.5;
  const vTop = vc.y - view.tilesY * 0.5;
  const lx = clientX - bounds.left;
  const ly = clientY - bounds.top;
  const vx = vLeft + (lx - view.x) / view.tilePx;
  const vy = vTop + (ly - view.y) / view.tilePx;
  const world = viewToWorld(vx, vy, Boolean(flip));
  return {
    x: clamp(world.x, 0, GRID_W),
    y: clamp(world.y, 0, GRID_H),
  };
}

export function decodeFogBits(base64Str) {
  const out = new Uint8Array(TOTAL_TILES);
  if (typeof base64Str !== 'string' || base64Str.length === 0) {
    return out;
  }
  try {
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(base64Str);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i) & 0xff;
      }
    } else if (typeof Buffer !== 'undefined') {
      bytes = Buffer.from(base64Str, 'base64');
    } else {
      return out;
    }
    const maxBits = Math.min(TOTAL_TILES, bytes.length * 8);
    for (let i = 0; i < maxBits; i += 1) {
      out[i] = (bytes[i >> 3] & (1 << (i & 7))) !== 0 ? 1 : 0;
    }
  } catch {
    out.fill(0);
  }
  return out;
}

// ============================================================================
// SHARED TERRAIN HELPERS
// ============================================================================

function getTile(map, tx, ty) {
  if (!map || !map.tiles || tx < 0 || ty < 0 || tx >= GRID_W || ty >= GRID_H) {
    return TERRAIN.CLEAR;
  }
  return map.tiles[ty * GRID_W + tx];
}

function getViewTile(map, vx, vy, flip) {
  const tx = flip ? GRID_W - 1 - vx : vx;
  const ty = flip ? GRID_H - 1 - vy : vy;
  return getTile(map, tx, ty);
}

function isWaterTile(t) {
  return t === TERRAIN.RIVER || t === TERRAIN.BRIDGE;
}

function roundedTilePath(ctx, x, y, w, h, rNW, rNE, rSE, rSW) {
  ctx.beginPath();
  ctx.moveTo(x + rNW, y);
  ctx.lineTo(x + w - rNE, y);
  if (rNE > 0) ctx.arcTo(x + w, y, x + w, y + rNE, rNE);
  ctx.lineTo(x + w, y + h - rSE);
  if (rSE > 0) ctx.arcTo(x + w, y + h, x + w - rSE, y + h, rSE);
  ctx.lineTo(x + rSW, y + h);
  if (rSW > 0) ctx.arcTo(x, y + h, x, y + h - rSW, rSW);
  ctx.lineTo(x, y + rNW);
  if (rNW > 0) ctx.arcTo(x, y, x + rNW, y, rNW);
  ctx.closePath();
}

function drawConnectedLayer(
  ctx,
  map,
  flip,
  vx0,
  vy0,
  vx1,
  vy1,
  originX,
  originY,
  tilePx,
  matchFn,
  opts,
) {
  const {
    fill,
    stroke = null,
    strokeWidth = 1.5,
    highlight = null,
    shade = null,
    cornerRatio = 0.36,
    expand = 0,
  } = opts;
  const rad = tilePx * cornerRatio;
  const overlap = 0.45;

  const tileBox = (vx, vy, n, e, s, w) => {
    const x0 = originX + vx * tilePx - (w ? 0 : expand);
    const y0 = originY + vy * tilePx - (n ? 0 : expand);
    const x1 = originX + (vx + 1) * tilePx + (e ? 0 : expand);
    const y1 = originY + (vy + 1) * tilePx + (s ? 0 : expand);
    return { x0, y0, x1, y1, wPx: Math.max(0.5, x1 - x0), hPx: Math.max(0.5, y1 - y0) };
  };

  // Optional subtle lower-right elevation shadow
  if (shade) {
    const shOff = Math.max(1, tilePx * 0.08);
    ctx.fillStyle = shade;
    for (let vy = vy0; vy <= vy1; vy += 1) {
      for (let vx = vx0; vx <= vx1; vx += 1) {
        if (!matchFn(getViewTile(map, vx, vy, flip))) continue;
        const n = matchFn(getViewTile(map, vx, vy - 1, flip));
        const e = matchFn(getViewTile(map, vx + 1, vy, flip));
        const s = matchFn(getViewTile(map, vx, vy + 1, flip));
        const w = matchFn(getViewTile(map, vx - 1, vy, flip));
        if (s && e) continue;
        const b = tileBox(vx, vy, n, e, s, w);
        const bw = b.wPx + (e ? overlap : 0);
        const bh = b.hPx + (s ? overlap : 0);
        const cr = Math.min(rad, bw * 0.49, bh * 0.49);
        roundedTilePath(
          ctx,
          b.x0 + shOff,
          b.y0 + shOff,
          bw,
          bh,
          !n && !w ? cr : 0,
          !n && !e ? cr : 0,
          !s && !e ? cr : 0,
          !s && !w ? cr : 0,
        );
        ctx.fill();
      }
    }
  }

  // Seamless fill pass
  if (fill) {
    ctx.fillStyle = fill;
    for (let vy = vy0; vy <= vy1; vy += 1) {
      for (let vx = vx0; vx <= vx1; vx += 1) {
        if (!matchFn(getViewTile(map, vx, vy, flip))) continue;
        const n = matchFn(getViewTile(map, vx, vy - 1, flip));
        const e = matchFn(getViewTile(map, vx + 1, vy, flip));
        const s = matchFn(getViewTile(map, vx, vy + 1, flip));
        const w = matchFn(getViewTile(map, vx - 1, vy, flip));
        const b = tileBox(vx, vy, n, e, s, w);
        const bw = b.wPx + (e ? overlap : 0);
        const bh = b.hPx + (s ? overlap : 0);
        const cr = Math.min(rad, bw * 0.49, bh * 0.49);
        roundedTilePath(
          ctx,
          b.x0,
          b.y0,
          bw,
          bh,
          !n && !w ? cr : 0,
          !n && !e ? cr : 0,
          !s && !e ? cr : 0,
          !s && !w ? cr : 0,
        );
        ctx.fill();
      }
    }
  }

  // Exposed contour stroke + optional upper-left rim highlight
  if (!stroke && !highlight) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let vy = vy0; vy <= vy1; vy += 1) {
    for (let vx = vx0; vx <= vx1; vx += 1) {
      if (!matchFn(getViewTile(map, vx, vy, flip))) continue;
      const n = matchFn(getViewTile(map, vx, vy - 1, flip));
      const e = matchFn(getViewTile(map, vx + 1, vy, flip));
      const s = matchFn(getViewTile(map, vx, vy + 1, flip));
      const w = matchFn(getViewTile(map, vx - 1, vy, flip));
      if (n && e && s && w) continue;

      const { x0, y0, x1, y1, wPx, hPx } = tileBox(vx, vy, n, e, s, w);
      const cr = Math.min(rad, wPx * 0.49, hPx * 0.49);
      const rNW = !n && !w ? cr : 0;
      const rNE = !n && !e ? cr : 0;
      const rSE = !s && !e ? cr : 0;
      const rSW = !s && !w ? cr : 0;

      if (highlight && (!n || !w)) {
        const inset = strokeWidth * 0.9;
        ctx.strokeStyle = highlight;
        ctx.lineWidth = Math.max(1, strokeWidth * 0.72);
        ctx.beginPath();
        if (!n) {
          ctx.moveTo(x0 + Math.max(inset, rNW), y0 + inset);
          ctx.lineTo(x1 - Math.max(inset, rNE), y0 + inset);
        }
        if (!w) {
          ctx.moveTo(x0 + inset, y0 + Math.max(inset, rNW));
          ctx.lineTo(x0 + inset, y1 - Math.max(inset, rSW));
        }
        ctx.stroke();
      }

      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = strokeWidth;
        ctx.beginPath();
        if (!n) {
          ctx.moveTo(x0 + rNW, y0);
          ctx.lineTo(x1 - rNE, y0);
        }
        if (!e) {
          ctx.moveTo(x1, y0 + rNE);
          ctx.lineTo(x1, y1 - rSE);
        }
        if (!s) {
          ctx.moveTo(x1 - rSE, y1);
          ctx.lineTo(x0 + rSW, y1);
        }
        if (!w) {
          ctx.moveTo(x0, y1 - rSW);
          ctx.lineTo(x0, y0 + rNW);
        }
        if (rNW > 0) {
          ctx.moveTo(x0, y0 + rNW);
          ctx.arcTo(x0, y0, x0 + rNW, y0, rNW);
        }
        if (rNE > 0) {
          ctx.moveTo(x1 - rNE, y0);
          ctx.arcTo(x1, y0, x1, y0 + rNE, rNE);
        }
        if (rSE > 0) {
          ctx.moveTo(x1, y1 - rSE);
          ctx.arcTo(x1, y1, x1 - rSE, y1, rSE);
        }
        if (rSW > 0) {
          ctx.moveTo(x0 + rSW, y1);
          ctx.arcTo(x0, y1, x0, y1 - rSW, rSW);
        }
        ctx.stroke();
      }
    }
  }
}

function isBridgeVertical(map, tx, ty) {
  let vertLand = 0;
  let horizLand = 0;
  for (let d = 1; d <= 2; d += 1) {
    if (!isWaterTile(getTile(map, tx, ty - d))) vertLand += 1;
    if (!isWaterTile(getTile(map, tx, ty + d))) vertLand += 1;
    if (!isWaterTile(getTile(map, tx - d, ty))) horizLand += 1;
    if (!isWaterTile(getTile(map, tx + d, ty))) horizLand += 1;
  }
  return vertLand >= horizLand;
}

function drawBridgeTile(ctx, map, tx, ty, x, y, tilePx, p, detailed) {
  const vertical = isBridgeVertical(map, tx, ty);
  const railW = Math.max(1.5, tilePx * (detailed ? 0.10 : 0.16));
  ctx.save();
  if (vertical) {
    const padX = tilePx * 0.04;
    const deckW = tilePx - padX * 2;
    if (detailed) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fillRect(x + padX + 3, y + 3, deckW, tilePx);
    }
    ctx.fillStyle = p.bridgeWood;
    ctx.fillRect(x + padX, y - 0.5, deckW, tilePx + 1);
    const planks = detailed ? 5 : 3;
    const step = tilePx / planks;
    for (let i = 0; i < planks; i += 1) {
      const py = y + i * step;
      ctx.fillStyle = i % 2 === 0 ? p.bridgeHi : p.bridgeWood;
      ctx.fillRect(x + padX + railW, py + 0.5, deckW - railW * 2, Math.max(1, step - 1.5));
      ctx.fillStyle = p.bridgePlank;
      ctx.fillRect(x + padX, py, deckW, Math.max(1, step * 0.22));
    }
    ctx.fillStyle = p.bridgeRail;
    ctx.fillRect(x + padX, y - 0.5, railW, tilePx + 1);
    ctx.fillRect(x + padX + deckW - railW, y - 0.5, railW, tilePx + 1);
  } else {
    const padY = tilePx * 0.04;
    const deckH = tilePx - padY * 2;
    if (detailed) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fillRect(x + 3, y + padY + 3, tilePx, deckH);
    }
    ctx.fillStyle = p.bridgeWood;
    ctx.fillRect(x - 0.5, y + padY, tilePx + 1, deckH);
    const planks = detailed ? 5 : 3;
    const step = tilePx / planks;
    for (let i = 0; i < planks; i += 1) {
      const px = x + i * step;
      ctx.fillStyle = i % 2 === 0 ? p.bridgeHi : p.bridgeWood;
      ctx.fillRect(px + 0.5, y + padY + railW, Math.max(1, step - 1.5), deckH - railW * 2);
      ctx.fillStyle = p.bridgePlank;
      ctx.fillRect(px, y + padY, Math.max(1, step * 0.22), deckH);
    }
    ctx.fillStyle = p.bridgeRail;
    ctx.fillRect(x - 0.5, y + padY, tilePx + 1, railW);
    ctx.fillRect(x - 0.5, y + padY + deckH - railW, tilePx + 1, railW);
  }
  ctx.restore();
}

function drawOctagon(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawRecyclerTactical(ctx, cx, cy, tilePx, isFriendly, p, t) {
  const pulse = 0.55 + 0.45 * Math.sin(t * 4.5);
  const r = tilePx * 0.56;
  const glow = isFriendly ? p.recGlow : p.recGlowEnemy;

  ctx.save();
  // Soft pulsing aura
  ctx.strokeStyle = glow;
  ctx.globalAlpha = 0.25 + pulse * 0.35;
  ctx.lineWidth = Math.max(2, tilePx * 0.06);
  drawOctagon(ctx, cx, cy, r * (1.06 + pulse * 0.08));
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Outer dark bevel
  drawOctagon(ctx, cx, cy, r);
  ctx.fillStyle = p.recDark;
  ctx.fill();

  // Metallic plate
  drawOctagon(ctx, cx, cy, r * 0.86);
  ctx.fillStyle = p.recPlate;
  ctx.fill();

  // Inner dark ring
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
  ctx.fillStyle = p.recBase;
  ctx.fill();

  // Glowing segmented ring
  ctx.strokeStyle = glow;
  ctx.globalAlpha = 0.65 + pulse * 0.35;
  ctx.lineWidth = Math.max(2, tilePx * 0.055);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.66, 0, Math.PI * 2);
  ctx.stroke();

  // Pulsing inward corner chevrons
  const chevDist = r * (0.86 - pulse * 0.08);
  ctx.lineWidth = Math.max(1.5, tilePx * 0.04);
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * chevDist, cy + Math.sin(a) * chevDist);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(tilePx * 0.06, -tilePx * 0.06);
    ctx.lineTo(-tilePx * 0.03, 0);
    ctx.lineTo(tilePx * 0.06, tilePx * 0.06);
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // Crisp centered 'R'
  const rs = clamp(Math.round(tilePx * 0.062), 1, 5);
  drawPixelText(ctx, 'R', cx, cy - 3.5 * rs, rs, glow, 'center', p.recText);
  ctx.restore();
}

function drawWoodsTactical(ctx, tx, ty, x, y, tilePx, p) {
  const count = 4 + Math.floor(tileHash(tx, ty, 1) * 3);
  const trees = [];
  for (let i = 0; i < count; i += 1) {
    const ox = 0.14 + tileHash(tx, ty, 10 + i * 3) * 0.72;
    const oy = 0.14 + tileHash(tx, ty, 11 + i * 3) * 0.72;
    const rad = 0.25 + tileHash(tx, ty, 12 + i * 3) * 0.17;
    trees.push({ cx: x + ox * tilePx, cy: y + oy * tilePx, r: rad * tilePx });
  }
  trees.sort((a, b) => a.cy - b.cy);

  // Soft ground shadows
  ctx.fillStyle = p.woodsShadow;
  for (const tr of trees) {
    ctx.beginPath();
    ctx.arc(tr.cx + tilePx * 0.08, tr.cy + tilePx * 0.11, tr.r * 1.04, 0, Math.PI * 2);
    ctx.fill();
  }

  // Stylized multi-shade circular canopies
  for (const tr of trees) {
    ctx.beginPath();
    ctx.arc(tr.cx, tr.cy, tr.r, 0, Math.PI * 2);
    ctx.fillStyle = p.woodsDark;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tr.cx - tr.r * 0.08, tr.cy - tr.r * 0.10, tr.r * 0.84, 0, Math.PI * 2);
    ctx.fillStyle = p.woodsMid;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tr.cx - tr.r * 0.22, tr.cy - tr.r * 0.24, tr.r * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = p.woodsLight;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tr.cx - tr.r * 0.32, tr.cy - tr.r * 0.34, tr.r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = p.woodsRim;
    ctx.fill();
  }
}

function drawBezelFrame(ctx, view, p) {
  const x = Math.floor(view.x);
  const y = Math.floor(view.y);
  const w = Math.ceil(view.w ?? view.size);
  const h = Math.ceil(view.h ?? view.size);
  ctx.strokeStyle = p.bezelDark;
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
  ctx.strokeStyle = p.bezelLight;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x - 2, y + h + 2);
  ctx.lineTo(x + w + 2, y + h + 2);
  ctx.lineTo(x + w + 2, y - 2);
  ctx.stroke();
}

function drawDragBox(ctx, dragBox) {
  const x = Math.min(dragBox.x0, dragBox.x1);
  const y = Math.min(dragBox.y0, dragBox.y1);
  const w = Math.abs(dragBox.x1 - dragBox.x0);
  const h = Math.abs(dragBox.y1 - dragBox.y0);
  if (w < 2 && h < 2) return;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  ctx.setLineDash([]);
  ctx.restore();
}

function drawSetupOverlay(ctx, toScreen, viewRect, localTeam, flip, p, t, showLabel) {
  // Forbidden half: Team 0 cannot enter canonical y < 24; Team 1 cannot enter canonical y > 24.
  const isEnemyTop = (localTeam === 0 && !flip) || (localTeam === 1 && flip);
  const midPt = toScreen(GRID_W * 0.5, LINES.MIDLINE);
  const midY = midPt.y;
  const rw = viewRect.w ?? viewRect.size;
  const rh = viewRect.h ?? viewRect.size;

  ctx.save();
  ctx.fillStyle = p.setupShade;
  if (isEnemyTop) {
    const shadeH = clamp(midY - viewRect.y, 0, rh);
    if (shadeH > 0) ctx.fillRect(viewRect.x, viewRect.y, rw, shadeH);
  } else {
    const startY = clamp(midY, viewRect.y, viewRect.y + rh);
    const shadeH = viewRect.y + rh - startY;
    if (shadeH > 0) ctx.fillRect(viewRect.x, startY, rw, shadeH);
  }

  if (midY >= viewRect.y - 4 && midY <= viewRect.y + rh + 4) {
    const pulse = 0.65 + 0.35 * Math.sin(t * 5);
    ctx.strokeStyle = p.setupLine;
    ctx.globalAlpha = pulse;
    ctx.lineWidth = showLabel ? 2.5 : 2;
    ctx.setLineDash(showLabel ? [10, 6] : [6, 4]);
    ctx.beginPath();
    ctx.moveTo(viewRect.x, midY);
    ctx.lineTo(viewRect.x + rw, midY);
    ctx.stroke();
    ctx.setLineDash([]);
    if (showLabel) {
      drawPixelText(ctx, 'SETUP LINE', viewRect.x + rw * 0.5, midY - 12, 1.4, p.setupLine, 'center', 'rgba(0,0,0,0.85)');
    }
  }
  ctx.restore();
}

function drawReticle(ctx, sx, sy, mode, tilePx, p, t) {
  const pulse = 0.86 + 0.16 * Math.sin(t * 8.5);
  const r = tilePx * 0.42 * pulse;
  let color = p.reticleMove;
  let alt = p.reticleMoveAlt;
  if (mode === 'attack') {
    color = p.reticleAttack;
    alt = '#ffffff';
  } else if (mode === 'missile') {
    color = p.reticleMissile;
    alt = p.reticleAttack;
  } else if (mode === 'drone') {
    color = p.reticleDrone;
    alt = '#ffffff';
  }

  ctx.save();
  // Blast radius preview for missile targeting
  if (mode === 'missile') {
    ctx.strokeStyle = p.reticleAttack;
    ctx.fillStyle = 'rgba(255, 68, 32, 0.12)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(sx, sy, MISSILE_SPEC.splashRadius * tilePx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Outer glowing diamond
  ctx.beginPath();
  ctx.moveTo(sx, sy - r);
  ctx.lineTo(sx + r, sy);
  ctx.lineTo(sx, sy + r);
  ctx.lineTo(sx - r, sy);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner sharp crosshair
  const ir = r * 0.45;
  ctx.strokeStyle = alt;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sx - ir, sy); ctx.lineTo(sx + ir, sy);
  ctx.moveTo(sx, sy - ir); ctx.lineTo(sx, sy + ir);
  ctx.stroke();
  ctx.restore();
}

function drawStarPolygon(ctx, cx, cy, spikes, outerR, innerR, rot) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i += 1) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / spikes;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawHillHachures(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx, matchFn, strokeColor, tier) {
  const tickLen = Math.max(3, tilePx * (tier === 2 ? 0.14 : 0.12));
  const tickW = Math.max(1.2, tilePx * 0.042);
  const dotSz = Math.max(1.3, tilePx * 0.038);
  const offsets = [0.22, 0.5, 0.78];

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = tickW;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (let vy = vy0; vy <= vy1; vy += 1) {
    for (let vx = vx0; vx <= vx1; vx += 1) {
      if (!matchFn(getViewTile(map, vx, vy, flip))) continue;
      const n = matchFn(getViewTile(map, vx, vy - 1, flip));
      const e = matchFn(getViewTile(map, vx + 1, vy, flip));
      const s = matchFn(getViewTile(map, vx, vy + 1, flip));
      const w = matchFn(getViewTile(map, vx - 1, vy, flip));
      const x0 = originX + vx * tilePx;
      const y0 = originY + vy * tilePx;
      const x1 = x0 + tilePx;
      const y1 = y0 + tilePx;
      for (let k = 0; k < offsets.length; k += 1) {
        const f = offsets[k];
        if (!n && !((!w && f < 0.34) || (!e && f > 0.66))) {
          ctx.moveTo(x0 + f * tilePx, y0);
          ctx.lineTo(x0 + f * tilePx, y0 - tickLen);
        }
        if (!s && !((!w && f < 0.34) || (!e && f > 0.66))) {
          ctx.moveTo(x0 + f * tilePx, y1);
          ctx.lineTo(x0 + f * tilePx, y1 + tickLen);
        }
        if (!w && !((!n && f < 0.34) || (!s && f > 0.66))) {
          ctx.moveTo(x0, y0 + f * tilePx);
          ctx.lineTo(x0 - tickLen, y0 + f * tilePx);
        }
        if (!e && !((!n && f < 0.34) || (!s && f > 0.66))) {
          ctx.moveTo(x1, y0 + f * tilePx);
          ctx.lineTo(x1 + tickLen, y0 + f * tilePx);
        }
      }
    }
  }
  ctx.stroke();

  // Subtle scattered deterministic slope dots on hill plateaus
  ctx.fillStyle = strokeColor;
  ctx.globalAlpha = tier === 2 ? 0.42 : 0.32;
  const dotCount = tier === 2 ? 4 : 3;
  for (let vy = vy0; vy <= vy1; vy += 1) {
    const ty = flip ? GRID_H - 1 - vy : vy;
    for (let vx = vx0; vx <= vx1; vx += 1) {
      const tx = flip ? GRID_W - 1 - vx : vx;
      if (!matchFn(getTile(map, tx, ty))) continue;
      const x0 = originX + vx * tilePx;
      const y0 = originY + vy * tilePx;
      for (let k = 0; k < dotCount; k += 1) {
        const dx = (0.16 + tileHash(tx, ty, 200 + tier * 31 + k * 2) * 0.68) * tilePx;
        const dy = (0.16 + tileHash(tx, ty, 201 + tier * 31 + k * 2) * 0.68) * tilePx;
        ctx.fillRect(x0 + dx, y0 + dy, dotSz, dotSz);
      }
    }
  }
  ctx.restore();
}

const staticTileCache = [];

function getStaticTileCanvas(phase) {
  const idx = phase & 3;
  if (staticTileCache[idx]) return staticTileCache[idx];
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const cctx = c.getContext('2d');
  if (!cctx) return null;
  cctx.fillStyle = '#000000';
  cctx.fillRect(0, 0, 64, 64);
  cctx.fillStyle = '#ffffff';
  for (let y = 0; y < 64; y += 2) {
    for (let x = 0; x < 64; x += 2) {
      if (tileHash(x, y, 701 + idx * 173) > 0.5) {
        cctx.fillRect(x, y, 2, 2);
      }
    }
  }
  staticTileCache[idx] = c;
  return c;
}

function drawStaticNoiseRect(ctx, x, y, w, h, phase, alpha = 1) {
  if (w <= 0 || h <= 0) return;
  const rx = Math.floor(x);
  const ry = Math.floor(y);
  const rw = Math.ceil(w);
  const rh = Math.ceil(h);
  ctx.save();
  ctx.globalAlpha = alpha;
  const tile = getStaticTileCanvas(phase);
  if (tile && typeof ctx.createPattern === 'function') {
    const pat = ctx.createPattern(tile, 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.restore();
      return;
    }
  }
  ctx.fillStyle = '#000000';
  ctx.fillRect(rx, ry, rw, rh);
  ctx.fillStyle = '#ffffff';
  const cell = 3;
  const maxCols = Math.min(200, Math.ceil(rw / cell));
  const maxRows = Math.min(200, Math.ceil(rh / cell));
  for (let r = 0; r < maxRows; r += 1) {
    for (let c = 0; c < maxCols; c += 1) {
      if (tileHash(rx + c, ry + r, 701 + (phase & 3) * 173) > 0.5) {
        ctx.fillRect(rx + c * cell, ry + r * cell, cell, cell);
      }
    }
  }
  ctx.restore();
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

function fitPixelTextScale(text, maxWidth, maxScale, minScale = 1) {
  const str = String(text ?? '');
  if (!str.length) return minScale;
  const raw = maxWidth / (str.length * 6 - 1);
  return clamp(Math.floor(raw * 2) * 0.5, minScale, maxScale);
}

// ============================================================================
// CREATE RENDERER
// ============================================================================

export function createRenderer({ strategicCanvas, tacticalCanvas, telemetryCanvas } = {}) {
  const contexts = new WeakMap();

  const terrainCache = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  let terrainCacheKey = '';
  let terrainCacheMap = null;

  const fogCache = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (fogCache) {
    fogCache.width = GRID_W;
    fogCache.height = GRID_H;
  }
  let lastFogStr = null;
  let lastFogBytes = null;
  let lastFogPaletteId = '';

  function getDpr() {
    if (typeof window === 'undefined' || !window.devicePixelRatio) return 1;
    return clamp(window.devicePixelRatio, 1, 2.5);
  }

  function getCtx(canvas) {
    if (!canvas) return null;
    let ctx = contexts.get(canvas);
    if (!ctx && typeof canvas.getContext === 'function') {
      ctx = canvas.getContext('2d');
      if (ctx) contexts.set(canvas, ctx);
    }
    return ctx || null;
  }

  function syncCanvasSize(canvas) {
    if (!canvas) return { cssW: 0, cssH: 0, dpr: 1 };
    const dpr = getDpr();
    let cssW = 0;
    let cssH = 0;
    if (typeof canvas.getBoundingClientRect === 'function') {
      const r = canvas.getBoundingClientRect();
      cssW = r.width || 0;
      cssH = r.height || 0;
    }
    if (cssW <= 0 || cssH <= 0) {
      cssW = canvas.clientWidth || 0;
      cssH = canvas.clientHeight || 0;
    }
    if (cssW <= 0 || cssH <= 0) {
      return { cssW: 0, cssH: 0, dpr };
    }
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { cssW, cssH, dpr };
  }

  function resize() {
    syncCanvasSize(strategicCanvas);
    syncCanvasSize(tacticalCanvas);
    syncCanvasSize(telemetryCanvas);
  }

  function invalidateCache() {
    terrainCacheKey = '';
    terrainCacheMap = null;
    lastFogStr = null;
    lastFogBytes = null;
    lastFogPaletteId = '';
    invalidateC64Cache();
  }

  function ensureStrategicTerrain(map, flip, palette, pixelSize) {
    if (!terrainCache || !map) return null;
    const cacheSize = clamp(Math.ceil(pixelSize), 384, 1024);
    const key = `${map.scenario || ''}:${map.seed ?? 0}:${map.bridgesEnabled ? 1 : 0}:${map.recyclersEnabled ? 1 : 0}:${palette.id}:${flip ? 1 : 0}:${cacheSize}`;
    if (map === terrainCacheMap && key === terrainCacheKey) return terrainCache;

    if (terrainCache.width !== cacheSize || terrainCache.height !== cacheSize) {
      terrainCache.width = cacheSize;
      terrainCache.height = cacheSize;
    }
    const ctx = terrainCache.getContext('2d');
    if (!ctx) return null;

    const tilePx = cacheSize / GRID_W;
    const seed = map.seed ?? 0;

    // 1. Warm sand plains
    ctx.fillStyle = palette.ground;
    ctx.fillRect(0, 0, cacheSize, cacheSize);

    // Subtle deterministic ground variation
    for (let vy = 0; vy < GRID_H; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = 0; vx < GRID_W; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const h = tileHash(tx, ty, seed ^ 101);
        if (h > 0.72) {
          ctx.fillStyle = palette.groundAlt;
          ctx.fillRect(vx * tilePx, vy * tilePx, tilePx + 0.4, tilePx + 0.4);
        } else if (h < 0.14) {
          ctx.fillStyle = palette.groundGrain;
          ctx.fillRect(
            (vx + tileHash(tx, ty, 3)) * tilePx,
            (vy + tileHash(tx, ty, 4)) * tilePx,
            Math.max(1, tilePx * 0.22),
            Math.max(1, tilePx * 0.22),
          );
        }
      }
    }

    // 2. Terraced 2-tier contour hills
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      (t) => t === TERRAIN.HILL1 || t === TERRAIN.HILL2, {
        fill: palette.hill1,
        stroke: palette.hill1Stroke,
        strokeWidth: Math.max(1.2, tilePx * 0.20),
        highlight: palette.hill1Highlight,
        shade: palette.hill1Shade,
        cornerRatio: 0.42,
      });
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      (t) => t === TERRAIN.HILL2, {
        fill: palette.hill2,
        stroke: palette.hill2Stroke,
        strokeWidth: Math.max(1.2, tilePx * 0.22),
        highlight: palette.hill2Highlight,
        shade: palette.hill2Shade,
        cornerRatio: 0.42,
      });

    // 3. Winding river & soft banks
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      isWaterTile, {
        fill: palette.riverBank,
        cornerRatio: 0.44,
        expand: tilePx * 0.16,
      });
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      isWaterTile, {
        fill: palette.river,
        stroke: palette.riverDeep,
        strokeWidth: Math.max(1, tilePx * 0.14),
        cornerRatio: 0.38,
      });
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      isWaterTile, {
        fill: palette.riverDeep,
        cornerRatio: 0.34,
        expand: -tilePx * 0.24,
      });

    // 4. Bridges
    for (let vy = 0; vy < GRID_H; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = 0; vx < GRID_W; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        if (getTile(map, tx, ty) === TERRAIN.BRIDGE) {
          drawBridgeTile(ctx, map, tx, ty, vx * tilePx, vy * tilePx, tilePx, palette, false);
        }
      }
    }

    // 5. Organic woods patches
    drawConnectedLayer(ctx, map, flip, 0, 0, GRID_W - 1, GRID_H - 1, 0, 0, tilePx,
      (t) => t === TERRAIN.WOODS, {
        fill: palette.woodsDark,
        cornerRatio: 0.48,
        expand: tilePx * 0.08,
      });
    for (let vy = 0; vy < GRID_H; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = 0; vx < GRID_W; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        if (getTile(map, tx, ty) !== TERRAIN.WOODS) continue;
        const cx = (vx + 0.5) * tilePx;
        const cy = (vy + 0.5) * tilePx;
        ctx.fillStyle = palette.woodsStrategic;
        ctx.beginPath();
        ctx.arc(cx, cy, tilePx * 0.54, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.woodsStrategicHi;
        const hx = cx + (tileHash(tx, ty, 5) - 0.65) * tilePx * 0.34;
        const hy = cy + (tileHash(tx, ty, 6) - 0.65) * tilePx * 0.34;
        ctx.beginPath();
        ctx.arc(hx, hy, tilePx * (0.24 + tileHash(tx, ty, 7) * 0.14), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. Static recycler pad base
    for (let vy = 0; vy < GRID_H; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = 0; vx < GRID_W; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        if (getTile(map, tx, ty) !== TERRAIN.RECYCLER) continue;
        const cx = (vx + 0.5) * tilePx;
        const cy = (vy + 0.5) * tilePx;
        drawOctagon(ctx, cx, cy, tilePx * 0.68);
        ctx.fillStyle = palette.recDark;
        ctx.fill();
        drawOctagon(ctx, cx, cy, tilePx * 0.50);
        ctx.fillStyle = palette.recPlate;
        ctx.fill();
      }
    }

    // 7. Dotted horizontal yard lines (25 / 50 / 75 from friendly end upward)
    const yardLines = [
      { vy: 12, label: '75', mid: false },
      { vy: 24, label: '50', mid: true },
      { vy: 36, label: '25', mid: false },
    ];
    for (const yl of yardLines) {
      const py = yl.vy * tilePx;
      ctx.strokeStyle = yl.mid ? palette.midLine : palette.yardLine;
      ctx.lineWidth = Math.max(1, tilePx * (yl.mid ? 0.14 : 0.10));
      ctx.setLineDash([Math.max(2, tilePx * 0.35), Math.max(2, tilePx * 0.42)]);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(cacheSize, py);
      ctx.stroke();
      ctx.setLineDash([]);

      const ls = Math.max(1, Math.round(tilePx * 0.11));
      drawPixelText(ctx, yl.label, tilePx * 0.45, py - 7 * ls - 2, ls, palette.yardLabel, 'left');
      drawPixelText(ctx, yl.label, cacheSize - tilePx * 0.45, py - 7 * ls - 2, ls, palette.yardLabel, 'right');
    }

    terrainCacheKey = key;
    terrainCacheMap = map;
    return terrainCache;
  }

  function ensureFogBytes(fogStr, fogEnabled) {
    if (!fogEnabled || !fogStr) return null;
    if (fogStr !== lastFogStr) {
      lastFogStr = fogStr;
      lastFogBytes = decodeFogBits(fogStr);
      lastFogPaletteId = '';
    }
    return lastFogBytes;
  }

  function ensureFogCanvas(fogBytes, palette) {
    if (!fogCache || !fogBytes) return null;
    if (lastFogPaletteId === palette.id) return fogCache;
    const ctx = fogCache.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, GRID_W, GRID_H);
    ctx.fillStyle = palette.fogStrategic;
    for (let ty = 0; ty < GRID_H; ty += 1) {
      for (let tx = 0; tx < GRID_W; tx += 1) {
        if (fogBytes[ty * GRID_W + tx] === 0) {
          ctx.fillRect(tx, ty, 1, 1);
        }
      }
    }
    lastFogPaletteId = palette.id;
    return fogCache;
  }

  function renderStrategic(params, palette, fogBytes, tacTilesX, tacTilesY) {
    const ctx = getCtx(strategicCanvas);
    if (!ctx) return;
    const { cssW, cssH, dpr } = syncCanvasSize(strategicCanvas);
    if (cssW <= 0 || cssH <= 0) return;

    const { map, state, view = {}, timeSec = 0 } = params;
    const flip = Boolean(view.flip);
    const localTeam = view.localTeam === 1 ? 1 : 0;
    const rect = computeSquareRect(cssW, cssH);
    drawnRectCache.set(strategicCanvas, { cw: cssW, ch: cssH, view: rect });
    if (palette.id === 'c64') {
      renderC64Strategic(ctx, { cssW, cssH, dpr }, rect, params, fogBytes, tacTilesX, tacTilesY);
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = palette.paneVoid;
    ctx.fillRect(0, 0, cssW, cssH);

    drawBezelFrame(ctx, rect, palette);

    const tilePx = rect.size / GRID_W;
    const toScreen = (wx, wy) => {
      const v = worldToView(wx, wy, flip);
      return { x: rect.x + v.x * tilePx, y: rect.y + v.y * tilePx };
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.size, rect.size);
    ctx.clip();

    // Cached static terrain
    const cached = ensureStrategicTerrain(map, flip, palette, rect.size * dpr);
    if (cached) {
      ctx.drawImage(cached, rect.x, rect.y, rect.size, rect.size);
    } else {
      ctx.fillStyle = palette.ground;
      ctx.fillRect(rect.x, rect.y, rect.size, rect.size);
    }

    // Pulsing recycler beacons
    if (map && Array.isArray(map.recyclers)) {
      const pulse = 0.55 + 0.45 * Math.sin(timeSec * 4.5);
      for (const rec of map.recyclers) {
        const pt = toScreen(rec.x + 0.5, rec.y + 0.5);
        ctx.strokeStyle = rec.team === localTeam ? palette.recGlow : palette.recGlowEnemy;
        ctx.globalAlpha = 0.5 + pulse * 0.45;
        ctx.lineWidth = Math.max(1.2, tilePx * 0.16);
        drawOctagon(ctx, pt.x, pt.y, tilePx * (0.62 + pulse * 0.18));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Craters
    if (Array.isArray(view.craters)) {
      for (const c of view.craters) {
        const pt = toScreen(c.x, c.y);
        ctx.fillStyle = palette.crater;
        ctx.globalAlpha = clamp(c.alpha ?? 0.65, 0, 1) * 0.7;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(1.6, (c.r || 0.7) * tilePx * 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Fog of war veil (keeps terrain clearly readable!)
    if (fogBytes) {
      const fc = ensureFogCanvas(fogBytes, palette);
      if (fc) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if (flip) {
          ctx.translate(rect.x + rect.size, rect.y + rect.size);
          ctx.scale(-1, -1);
          ctx.drawImage(fc, 0, 0, rect.size, rect.size);
        } else {
          ctx.drawImage(fc, rect.x, rect.y, rect.size, rect.size);
        }
        ctx.restore();
      }
    }

    // Setup boundary shading
    if (state && state.phase === PHASES.SETUP && !view.replayMode) {
      drawSetupOverlay(ctx, toScreen, rect, localTeam, flip, palette, timeSec, false);
    }

    // Missile range preview circle
    if (view.missileRangePreview) {
      const mp = view.missileRangePreview;
      const pt = toScreen(mp.x, mp.y);
      ctx.save();
      ctx.strokeStyle = palette.reticleMissile;
      ctx.fillStyle = 'rgba(255, 176, 32, 0.08)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (mp.r || MISSILE_SPEC.range) * tilePx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    const units = state && Array.isArray(state.units) ? state.units : [];

    // Selected unit destination lines
    for (const u of units) {
      if (u.team !== localTeam || !isSelected(view.selectedIds, u.id)) continue;
      if (u.tx === null || u.ty === null || u.action === ACTIONS.HOLD) continue;
      const p0 = toScreen(u.x, u.y);
      const p1 = toScreen(u.tx, u.ty);
      ctx.strokeStyle = u.action === ACTIONS.ATTACK ? palette.orderAttackLine : palette.orderLine;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fillRect(p1.x - 1.5, p1.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;

    // Projectiles
    const projectiles = state && Array.isArray(state.projectiles) ? state.projectiles : [];
    for (const pr of projectiles) {
      const pt = toScreen(pr.x, pr.y);
      if (pr.kind === 'missile') {
        const ps = toScreen(pr.sx, pr.sy);
        ctx.strokeStyle = palette.smoke;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ps.x, ps.y);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
        ctx.fillStyle = palette.missileFlame;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(2.6, tilePx * 0.36), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
      } else {
        ctx.fillStyle = pr.kind === 'shell' ? palette.shellArc : palette.pulseCore;
        ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
      }
    }

    // Active effects (blasts & radar pings)
    if (Array.isArray(view.activeEffects)) {
      for (const fx of view.activeEffects) {
        const dur = fx.duration > 0 ? fx.duration : 0.45;
        const prog = clamp((fx.age || 0) / dur, 0, 1);
        const pt = toScreen(fx.x, fx.y);
        const alpha = 1 - prog;
        if (fx.kind === 'ping') {
          ctx.strokeStyle = fx.team === localTeam ? palette.reticleMoveAlt : palette.reticleAttack;
          ctx.globalAlpha = alpha * 0.9;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (0.6 + prog * 3.8) * tilePx, 0, Math.PI * 2);
          ctx.stroke();
        } else if (fx.kind === 'blast' || fx.kind === 'kill') {
          const rad = Math.max(3, (fx.r || 1.4) * tilePx * (0.4 + prog * 1.1));
          ctx.fillStyle = prog < 0.35 ? palette.blastCore : palette.blastOuter;
          ctx.globalAlpha = alpha * 0.85;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
          ctx.fill();
        } else if (fx.kind === 'stun') {
          ctx.strokeStyle = prog < 0.45 ? '#ffffff' : palette.stun;
          ctx.globalAlpha = alpha * 0.92;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (0.5 + prog * Math.max(2.2, fx.r || 2.6)) * tilePx, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // Chunky crisp retro unit pips
    for (const u of units) {
      const pt = toScreen(u.x, u.y);
      const isFriendly = u.team === localTeam;
      const sel = isSelected(view.selectedIds, u.id);
      const pip = isFriendly ? palette.friendlyPip : palette.enemyPip;
      const hi = isFriendly ? palette.friendlyPipHi : palette.enemyPipHi;

      if (u.type === UNIT_TYPE.DRONE) {
        const dr = Math.max(2.6, tilePx * 0.40);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - dr);
        ctx.lineTo(pt.x + dr, pt.y);
        ctx.lineTo(pt.x, pt.y + dr);
        ctx.lineTo(pt.x - dr, pt.y);
        ctx.closePath();
        ctx.fillStyle = pip;
        ctx.fill();
        ctx.strokeStyle = sel ? palette.selectInner : palette.unitOutline;
        ctx.lineWidth = sel ? 1.8 : 1.1;
        ctx.stroke();
      } else if (u.type === UNIT_TYPE.COMCEN) {
        const sz = Math.max(7, Math.round(tilePx * 0.96));
        const half = sz * 0.5;
        if (sel) {
          ctx.strokeStyle = palette.selectInner;
          ctx.lineWidth = 2;
          ctx.strokeRect(pt.x - half - 2, pt.y - half - 2, sz + 4, sz + 4);
        }
        ctx.fillStyle = palette.unitOutline;
        ctx.fillRect(pt.x - half - 1, pt.y - half - 1, sz + 2, sz + 2);
        ctx.fillStyle = pip;
        ctx.fillRect(pt.x - half, pt.y - half, sz, sz);
        ctx.strokeStyle = hi;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(pt.x - half + 1, pt.y - half + 1, sz - 2, sz - 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
      } else {
        const sz = Math.max(4, Math.round(tilePx * 0.62));
        const half = Math.floor(sz * 0.5);
        const px = Math.round(pt.x) - half;
        const py = Math.round(pt.y) - half;
        if (sel) {
          ctx.fillStyle = palette.selectInner;
          ctx.fillRect(px - 2, py - 2, sz + 4, sz + 4);
        }
        ctx.fillStyle = palette.unitOutline;
        ctx.fillRect(px - 1, py - 1, sz + 2, sz + 2);
        if (isFriendly && u.cloaked) {
          const stripeH = Math.max(1, Math.floor(sz / 4));
          for (let sy = 0; sy < sz; sy += stripeH) {
            ctx.fillStyle = Math.floor(sy / stripeH) % 2 === 0 ? pip : '#ffffff';
            ctx.fillRect(px, py + sy, sz, Math.min(stripeH, sz - sy));
          }
        } else {
          ctx.fillStyle = pip;
          ctx.fillRect(px, py, sz, sz);
          ctx.fillStyle = hi;
          ctx.fillRect(px, py, Math.max(1, sz - 1), 1);
        }
      }
    }

    // Hover targeting reticle on strategic map during active command mode
    const mode = view.mode || 'normal';
    if (view.hoverWorld && mode !== 'normal') {
      const hp = toScreen(view.hoverWorld.x, view.hoverWorld.y);
      drawReticle(ctx, hp.x, hp.y, mode, Math.max(14, tilePx * 1.4), palette, timeSec);
    }

    // Sharp white/black Tactical Viewport highlight rectangle
    const cam = resolveCamera(view.cameraX ?? GRID_W * 0.5, view.cameraY ?? GRID_H * 0.5);
    const camV = worldToView(cam.x, cam.y, flip);
    const rawX0 = rect.x + (camV.x - tacTilesX * 0.5) * tilePx;
    const rawY0 = rect.y + (camV.y - tacTilesY * 0.5) * tilePx;
    const bx = Math.round(clamp(rawX0, rect.x, rect.x + rect.size));
    const by = Math.round(clamp(rawY0, rect.y, rect.y + rect.size));
    const bw = Math.max(2, Math.round(clamp(rawX0 + tacTilesX * tilePx, rect.x, rect.x + rect.size) - bx));
    const bh = Math.max(2, Math.round(clamp(rawY0 + tacTilesY * tilePx, rect.y, rect.y + rect.size) - by));

    ctx.strokeStyle = palette.viewportOuter;
    ctx.lineWidth = 4;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.strokeStyle = palette.viewportInner;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

    // Optional perspective / replay tag
    if (view.perspectiveLabel) {
      const lbl = String(view.perspectiveLabel).toUpperCase();
      const ls = 1.4;
      const lw = measurePixelText(lbl, ls);
      ctx.fillStyle = 'rgba(10, 12, 16, 0.78)';
      ctx.fillRect(rect.x + 6, rect.y + 6, lw + 10, 7 * ls + 6);
      drawPixelText(ctx, lbl, rect.x + 11, rect.y + 9, ls, '#ffffff', 'left');
    }

    ctx.restore();

    if (view.dragBox && view.dragBox.pane === 'strategic') {
      drawDragBox(ctx, view.dragBox);
    }
  }

  function renderTactical(params, palette, fogBytes, tacSize, rect) {
    const ctx = getCtx(tacticalCanvas);
    if (!ctx || !tacSize || tacSize.cssW <= 0 || tacSize.cssH <= 0) return;
    const { cssW, cssH, dpr } = tacSize;

    const { map, state, view = {}, timeSec = 0 } = params;
    const flip = Boolean(view.flip);
    const localTeam = view.localTeam === 1 ? 1 : 0;
    drawnRectCache.set(tacticalCanvas, { cw: cssW, ch: cssH, view: rect, isTactical: true });
    if (palette.id === 'c64') {
      renderC64Tactical(ctx, tacSize, rect, params, fogBytes);
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = palette.paneVoid;
    ctx.fillRect(0, 0, cssW, cssH);

    drawBezelFrame(ctx, rect, palette);

    const tilePx = rect.tilePx;
    const cam = resolveCamera(view.cameraX ?? GRID_W * 0.5, view.cameraY ?? GRID_H * 0.5, rect.tilesX, rect.tilesY);
    const vc = worldToView(cam.x, cam.y, flip);
    const vLeft = vc.x - rect.tilesX * 0.5;
    const vTop = vc.y - rect.tilesY * 0.5;
    const originX = rect.x - vLeft * tilePx;
    const originY = rect.y - vTop * tilePx;

    const toScreen = (wx, wy) => {
      const v = worldToView(wx, wy, flip);
      return { x: originX + v.x * tilePx, y: originY + v.y * tilePx };
    };

    const vx0 = Math.max(0, Math.floor(vLeft) - 1);
    const vy0 = Math.max(0, Math.floor(vTop) - 1);
    const vx1 = Math.min(GRID_W - 1, Math.ceil(vLeft + rect.tilesX) + 1);
    const vy1 = Math.min(GRID_H - 1, Math.ceil(vTop + rect.tilesY) + 1);

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    // 1. Fine-grained sand base
    ctx.fillStyle = palette.ground;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    const seed = map ? (map.seed ?? 0) : 0;
    for (let vy = vy0; vy <= vy1; vy += 1) {
      const ty = flip ? GRID_H - 1 - vy : vy;
      for (let vx = vx0; vx <= vx1; vx += 1) {
        const tx = flip ? GRID_W - 1 - vx : vx;
        const x = originX + vx * tilePx;
        const y = originY + vy * tilePx;
        if (tileHash(tx, ty, seed ^ 19) > 0.68) {
          ctx.fillStyle = palette.groundAlt;
          ctx.fillRect(x, y, tilePx + 0.5, tilePx + 0.5);
        }
        // Subtle deterministic sand grain speckles
        const dots = 4;
        for (let k = 0; k < dots; k += 1) {
          const dx = tileHash(tx, ty, 30 + k * 2) * tilePx;
          const dy = tileHash(tx, ty, 31 + k * 2) * tilePx;
          const sz = k === 0 ? Math.max(1.5, tilePx * 0.055) : Math.max(1, tilePx * 0.032);
          ctx.fillStyle = k % 2 === 0 ? palette.groundGrain : palette.groundLight;
          ctx.fillRect(x + dx, y + dy, sz, sz);
        }
      }
    }

    // Ultra-light tile grid lines
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let vx = vx0; vx <= vx1 + 1; vx += 1) {
      const gx = Math.round(originX + vx * tilePx) + 0.5;
      ctx.moveTo(gx, rect.y);
      ctx.lineTo(gx, rect.y + rect.h);
    }
    for (let vy = vy0; vy <= vy1 + 1; vy += 1) {
      const gy = Math.round(originY + vy * tilePx) + 0.5;
      ctx.moveTo(rect.x, gy);
      ctx.lineTo(rect.x + rect.w, gy);
    }
    ctx.stroke();

    // 2. Stepped terraced contour hills (HILL1 then HILL2)
    if (map) {
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        (t) => t === TERRAIN.HILL1 || t === TERRAIN.HILL2, {
          fill: palette.hill1,
          stroke: palette.hill1Stroke,
          strokeWidth: Math.max(2, tilePx * 0.075),
          highlight: palette.hill1Highlight,
          shade: palette.hill1Shade,
          cornerRatio: 0.38,
        });
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        (t) => t === TERRAIN.HILL2, {
          fill: palette.hill2,
          stroke: palette.hill2Stroke,
          strokeWidth: Math.max(2.2, tilePx * 0.085),
          highlight: palette.hill2Highlight,
          shade: palette.hill2Shade,
          cornerRatio: 0.38,
        });

      // Faint inner plateau topo contour ring on HILL2
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        (t) => t === TERRAIN.HILL2, {
          fill: null,
          stroke: palette.hill2Highlight,
          strokeWidth: Math.max(1, tilePx * 0.025),
          cornerRatio: 0.32,
          expand: -tilePx * 0.24,
        });

      // Radiating slope hachure tick marks & scattered plateau dots
      drawHillHachures(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        (t) => t === TERRAIN.HILL1 || t === TERRAIN.HILL2, palette.hill1Stroke, 1);
      drawHillHachures(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        (t) => t === TERRAIN.HILL2, palette.hill2Stroke, 2);

      // 3. Winding river with soft sandy banks & animated ripples
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        isWaterTile, {
          fill: palette.riverBank,
          cornerRatio: 0.42,
          expand: tilePx * 0.14,
        });
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        isWaterTile, {
          fill: palette.riverBankWet,
          cornerRatio: 0.40,
          expand: tilePx * 0.05,
        });
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        isWaterTile, {
          fill: palette.river,
          stroke: palette.riverDeep,
          strokeWidth: Math.max(1.5, tilePx * 0.05),
          cornerRatio: 0.36,
        });
      drawConnectedLayer(ctx, map, flip, vx0, vy0, vx1, vy1, originX, originY, tilePx,
        isWaterTile, {
          fill: palette.riverDeep,
          cornerRatio: 0.32,
          expand: -tilePx * 0.22,
        });

      // Animated shimmering river ripples
      ctx.lineCap = 'round';
      for (let vy = vy0; vy <= vy1; vy += 1) {
        const ty = flip ? GRID_H - 1 - vy : vy;
        for (let vx = vx0; vx <= vx1; vx += 1) {
          const tx = flip ? GRID_W - 1 - vx : vx;
          if (getTile(map, tx, ty) !== TERRAIN.RIVER) continue;
          const x = originX + vx * tilePx;
          const y = originY + vy * tilePx;
          for (let r = 0; r < 3; r += 1) {
            const ph = (timeSec * (0.42 + r * 0.11) + tileHash(tx, ty, 50 + r)) % 1;
            const rx = x + (0.12 + ph * 0.68) * tilePx;
            const ry = y + (0.24 + r * 0.26 + Math.sin(timeSec * 2 + r + tx) * 0.03) * tilePx;
            const len = tilePx * (0.18 + Math.sin(ph * Math.PI) * 0.14);
            ctx.strokeStyle = r === 1 ? palette.riverFoam : palette.riverLight;
            ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.68;
            ctx.lineWidth = Math.max(1.2, tilePx * 0.038);
            ctx.beginPath();
            ctx.moveTo(rx - len * 0.5, ry);
            ctx.quadraticCurveTo(rx, ry - tilePx * 0.035, rx + len * 0.5, ry);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;

      // 4. Bridges & recyclers
      const recyclerTeams = new Map();
      if (Array.isArray(map.recyclers)) {
        for (const rec of map.recyclers) {
          recyclerTeams.set(`${rec.x},${rec.y}`, rec.team);
        }
      }
      for (let vy = vy0; vy <= vy1; vy += 1) {
        const ty = flip ? GRID_H - 1 - vy : vy;
        for (let vx = vx0; vx <= vx1; vx += 1) {
          const tx = flip ? GRID_W - 1 - vx : vx;
          const tile = getTile(map, tx, ty);
          const x = originX + vx * tilePx;
          const y = originY + vy * tilePx;
          if (tile === TERRAIN.BRIDGE) {
            drawBridgeTile(ctx, map, tx, ty, x, y, tilePx, palette, true);
          } else if (tile === TERRAIN.RECYCLER) {
            const owner = recyclerTeams.get(`${tx},${ty}`);
            const isFriendlyRec = owner === undefined ? true : owner === localTeam;
            drawRecyclerTactical(ctx, x + tilePx * 0.5, y + tilePx * 0.5, tilePx, isFriendlyRec, palette, timeSec);
          }
        }
      }
    }

    // Yard lines in tactical view
    const yardLines = [
      { vy: 12, label: '75', mid: false },
      { vy: 24, label: '50', mid: true },
      { vy: 36, label: '25', mid: false },
    ];
    for (const yl of yardLines) {
      const py = originY + yl.vy * tilePx;
      if (py < rect.y - 14 || py > rect.y + rect.h + 14) continue;
      ctx.strokeStyle = yl.mid ? palette.midLine : palette.yardLine;
      ctx.lineWidth = yl.mid ? 2 : 1.5;
      ctx.setLineDash([6, 7]);
      ctx.beginPath();
      ctx.moveTo(rect.x, py);
      ctx.lineTo(rect.x + rect.w, py);
      ctx.stroke();
      ctx.setLineDash([]);
      drawPixelText(ctx, yl.label, Math.max(rect.x, originX) + 8, py - 12, 1.3, palette.yardLabel, 'left');
    }

    // 5. Blast craters
    if (Array.isArray(view.craters)) {
      for (const c of view.craters) {
        const pt = toScreen(c.x, c.y);
        const cr = (c.r || 0.75) * tilePx;
        if (pt.x < rect.x - cr || pt.x > rect.x + rect.w + cr || pt.y < rect.y - cr || pt.y > rect.y + rect.h + cr) {
          continue;
        }
        ctx.save();
        ctx.globalAlpha = clamp(c.alpha ?? 0.75, 0, 1);
        ctx.fillStyle = palette.craterRim;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y, cr, cr * 0.82, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.crater;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y, cr * 0.68, cr * 0.56, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 6. Woods canopies (layered circular multi-shade tree clusters, deterministic per tile)
    if (map) {
      for (let vy = vy0; vy <= vy1; vy += 1) {
        const ty = flip ? GRID_H - 1 - vy : vy;
        for (let vx = vx0; vx <= vx1; vx += 1) {
          const tx = flip ? GRID_W - 1 - vx : vx;
          if (getTile(map, tx, ty) === TERRAIN.WOODS) {
            drawWoodsTactical(ctx, tx, ty, originX + vx * tilePx, originY + vy * tilePx, tilePx, palette);
          }
        }
      }
    }

    // 7. Setup boundary shading
    if (state && state.phase === PHASES.SETUP && !view.replayMode) {
      drawSetupOverlay(ctx, toScreen, rect, localTeam, flip, palette, timeSec, true);
    }

    // 8. Fog of war veil (keeps terrain clearly readable underneath!)
    if (fogBytes) {
      ctx.save();
      ctx.fillStyle = palette.fogTactical;
      for (let vy = vy0; vy <= vy1; vy += 1) {
        const ty = flip ? GRID_H - 1 - vy : vy;
        for (let vx = vx0; vx <= vx1; vx += 1) {
          const tx = flip ? GRID_W - 1 - vx : vx;
          if (fogBytes[ty * GRID_W + tx] === 0) {
            const x = originX + vx * tilePx;
            const y = originY + vy * tilePx;
            ctx.fillRect(x - 0.3, y - 0.3, tilePx + 0.6, tilePx + 0.6);
          }
        }
      }
      // Subtle crisp fog-edge stipple border
      ctx.strokeStyle = palette.fogHatch;
      ctx.lineWidth = Math.max(1.5, tilePx * 0.045);
      for (let vy = vy0; vy <= vy1; vy += 1) {
        const ty = flip ? GRID_H - 1 - vy : vy;
        for (let vx = vx0; vx <= vx1; vx += 1) {
          const tx = flip ? GRID_W - 1 - vx : vx;
          if (fogBytes[ty * GRID_W + tx] !== 0) continue;
          const x = originX + vx * tilePx;
          const y = originY + vy * tilePx;
          ctx.beginPath();
          ctx.moveTo(x + tilePx * 0.25, y + tilePx * 0.75);
          ctx.lineTo(x + tilePx * 0.75, y + tilePx * 0.25);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 8b. Out-of-bounds crisp black-and-white speckled pixel static border
    const mapX0 = originX;
    const mapY0 = originY;
    const mapX1 = originX + GRID_W * tilePx;
    const mapY1 = originY + GRID_H * tilePx;
    const staticPhase = Math.floor(timeSec * 8);
    const hasOob = mapX0 > rect.x || mapY0 > rect.y || mapX1 < rect.x + rect.w || mapY1 < rect.y + rect.h;
    if (hasOob) {
      if (mapY0 > rect.y) drawStaticNoiseRect(ctx, rect.x, rect.y, rect.w, mapY0 - rect.y, staticPhase);
      if (mapY1 < rect.y + rect.h) drawStaticNoiseRect(ctx, rect.x, mapY1, rect.w, rect.y + rect.h - mapY1, staticPhase);
      const midTop = Math.max(rect.y, mapY0);
      const midBot = Math.min(rect.y + rect.h, mapY1);
      if (midBot > midTop) {
        if (mapX0 > rect.x) drawStaticNoiseRect(ctx, rect.x, midTop, mapX0 - rect.x, midBot - midTop, staticPhase);
        if (mapX1 < rect.x + rect.w) drawStaticNoiseRect(ctx, mapX1, midTop, rect.x + rect.w - mapX1, midBot - midTop, staticPhase);
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(mapX0 - 1, mapY0 - 1, mapX1 - mapX0 + 2, mapY1 - mapY0 + 2);
    }

    // 9. Missile range preview circle
    if (view.missileRangePreview) {
      const mp = view.missileRangePreview;
      const pt = toScreen(mp.x, mp.y);
      ctx.save();
      ctx.strokeStyle = palette.reticleMissile;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (mp.r || MISSILE_SPEC.range) * tilePx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    const units = state && Array.isArray(state.units) ? state.units : [];
    const unitById = new Map();
    for (const u of units) unitById.set(u.id, u);

    // 10. Order lines & waypoint diamonds for selected units
    for (const u of units) {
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

      const p0 = toScreen(u.x, u.y);
      const p1 = toScreen(destX, destY);
      const lineColor = u.action === ACTIONS.ATTACK
        ? palette.orderAttackLine
        : u.action === ACTIONS.RETREAT
          ? palette.orderRetreatLine
          : palette.orderLine;

      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const dr = Math.max(4, tilePx * 0.13);
      ctx.fillStyle = lineColor;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y - dr);
      ctx.lineTo(p1.x + dr, p1.y);
      ctx.lineTo(p1.x, p1.y + dr);
      ctx.lineTo(p1.x - dr, p1.y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 11. Active command rubber-band line & glowing diamond destination reticle
    const mode = view.mode || 'normal';
    if (view.hoverWorld && mode !== 'normal') {
      const hp = toScreen(view.hoverWorld.x, view.hoverWorld.y);
      let anchor = null;
      if (mode === 'missile' || mode === 'drone') {
        anchor = units.find((u) => u.team === localTeam && u.type === UNIT_TYPE.COMCEN) || null;
      } else if (view.primaryUnitId !== null && view.primaryUnitId !== undefined) {
        anchor = unitById.get(view.primaryUnitId) || null;
      }
      if (anchor) {
        const ap = toScreen(anchor.x, anchor.y);
        ctx.save();
        ctx.strokeStyle = mode === 'attack' || mode === 'missile' ? palette.reticleAttack : palette.reticleMove;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(ap.x, ap.y);
        ctx.lineTo(hp.x, hp.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      drawReticle(ctx, hp.x, hp.y, mode, tilePx, palette, timeSec);
    }

    // 12. Units (ground first, selected higher, drones on top)
    const sortedUnits = units.slice().sort((a, b) => {
      const af = a.type === UNIT_TYPE.DRONE ? 2 : isSelected(view.selectedIds, a.id) ? 1 : 0;
      const bf = b.type === UNIT_TYPE.DRONE ? 2 : isSelected(view.selectedIds, b.id) ? 1 : 0;
      if (af !== bf) return af - bf;
      return a.y - b.y;
    });

    for (const u of sortedUnits) {
      const pt = toScreen(u.x, u.y);
      const margin = tilePx * 1.4;
      if (
        pt.x < rect.x - margin || pt.x > rect.x + rect.w + margin
        || pt.y < rect.y - margin || pt.y > rect.y + rect.h + margin
      ) {
        continue;
      }
      const isFriendly = u.team === localTeam;
      const sel = isSelected(view.selectedIds, u.id);
      const moving = u.action !== ACTIONS.HOLD
        && u.tx !== null
        && u.ty !== null
        && Math.hypot(u.tx - u.x, u.ty - u.y) > 0.16;
      const sizePx = tilePx * (u.type === UNIT_TYPE.COMCEN ? 1.12 : 0.90);
      const viewAngle = flip ? (u.angle || 0) + Math.PI : (u.angle || 0);

      // Subtle cover base halo when sheltered inside woods
      if (map && u.type !== UNIT_TYPE.DRONE && getTile(map, Math.floor(u.x), Math.floor(u.y)) === TERRAIN.WOODS) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, sizePx * 0.48, 0, Math.PI * 2);
        ctx.fill();
      }

      const isPrimary = view.primaryUnitId !== null
        && view.primaryUnitId !== undefined
        && u.id === view.primaryUnitId;
      drawUnitSprite(
        ctx,
        { ...u, viewAngle },
        pt.x,
        pt.y,
        sizePx,
        palette,
        isFriendly,
        timeSec,
        { selected: sel, primary: isPrimary, showGroup: true, isMoving: moving },
      );
    }

    // 13. Projectiles (pulse beams, bolts, arcing mortar shells, smoking missiles)
    const projectiles = state && Array.isArray(state.projectiles) ? state.projectiles : [];
    for (const pr of projectiles) {
      const pCur = toScreen(pr.x, pr.y);
      const pSrc = toScreen(pr.sx, pr.sy);
      const pTgt = toScreen(pr.tx, pr.ty);
      const dx = pTgt.x - pSrc.x;
      const dy = pTgt.y - pSrc.y;
      const totalDist = Math.hypot(dx, dy);
      const ux = totalDist > 0.01 ? dx / totalDist : 1;
      const uy = totalDist > 0.01 ? dy / totalDist : 0;

      if (pr.kind === 'pulse' || pr.kind === 'bolt') {
        const len = tilePx * (pr.kind === 'pulse' ? 0.65 : 0.46);
        const col = pr.kind === 'pulse' ? palette.pulse : palette.bolt;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(4, tilePx * 0.14);
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(pCur.x - ux * len, pCur.y - uy * len);
        ctx.lineTo(pCur.x + ux * len * 0.25, pCur.y + uy * len * 0.25);
        ctx.stroke();

        ctx.strokeStyle = palette.pulseCore;
        ctx.lineWidth = Math.max(2, tilePx * 0.065);
        ctx.globalAlpha = 1;
        ctx.stroke();
        ctx.restore();
      } else if (pr.kind === 'shell') {
        const curDist = Math.hypot(pCur.x - pSrc.x, pCur.y - pSrc.y);
        const frac = clamp(totalDist > 0.01 ? curDist / totalDist : 0.5, 0, 1);
        const apex = Math.min(2.6 * tilePx, totalDist * 0.24);
        const arc = Math.sin(frac * Math.PI) * apex;

        // Ground shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.beginPath();
        ctx.ellipse(pCur.x, pCur.y, tilePx * (0.14 - Math.sin(frac * Math.PI) * 0.04), tilePx * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();

        // Short arcing trail
        const prevFrac = Math.max(0, frac - 0.12);
        const prevArc = Math.sin(prevFrac * Math.PI) * apex;
        const px = pSrc.x + dx * prevFrac;
        const py = pSrc.y + dy * prevFrac - prevArc;
        ctx.strokeStyle = palette.smoke;
        ctx.lineWidth = Math.max(2, tilePx * 0.075);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(pCur.x, pCur.y - arc);
        ctx.stroke();

        // Shell body
        const sy = pCur.y - arc;
        ctx.fillStyle = palette.shellArc;
        ctx.beginPath();
        ctx.arc(pCur.x, sy, Math.max(3.6, tilePx * 0.13), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.shell;
        ctx.beginPath();
        ctx.arc(pCur.x, sy, Math.max(2.6, tilePx * 0.095), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(pCur.x - 1, sy - 1.5, 2, 2);
      } else if (pr.kind === 'missile') {
        const lift = tilePx * 0.26;
        const ang = Math.atan2(uy, ux);
        // Smoke trail puffs
        for (let i = 1; i <= 7; i += 1) {
          const back = i * tilePx * 0.20;
          const sx = pCur.x - ux * back + Math.sin(timeSec * 12 + i) * 1.5;
          const sy = pCur.y - lift - uy * back + Math.cos(timeSec * 11 + i) * 1.5;
          ctx.fillStyle = palette.smoke;
          ctx.globalAlpha = (1 - i / 8) * 0.72;
          ctx.beginPath();
          ctx.arc(sx, sy, tilePx * (0.08 + i * 0.025), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        ctx.save();
        ctx.translate(pCur.x, pCur.y - lift);
        ctx.rotate(ang);
        // Exhaust flame
        ctx.fillStyle = palette.missileFlame;
        ctx.beginPath();
        ctx.moveTo(-tilePx * 0.22, -tilePx * 0.08);
        ctx.lineTo(-tilePx * (0.48 + 0.12 * Math.sin(timeSec * 40)), 0);
        ctx.lineTo(-tilePx * 0.22, tilePx * 0.08);
        ctx.closePath();
        ctx.fill();
        // Missile fuselage
        ctx.fillStyle = palette.unitOutline;
        ctx.fillRect(-tilePx * 0.24, -tilePx * 0.09, tilePx * 0.48, tilePx * 0.18);
        ctx.fillStyle = palette.missile;
        ctx.fillRect(-tilePx * 0.20, -tilePx * 0.055, tilePx * 0.36, tilePx * 0.11);
        ctx.fillStyle = palette.reticleAttack;
        ctx.beginPath();
        ctx.moveTo(tilePx * 0.16, -tilePx * 0.06);
        ctx.lineTo(tilePx * 0.32, 0);
        ctx.lineTo(tilePx * 0.16, tilePx * 0.06);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // 14. Active effects (expanding retro bursts, hits, kills, pings)
    if (Array.isArray(view.activeEffects)) {
      for (const fx of view.activeEffects) {
        const dur = fx.duration > 0 ? fx.duration : 0.45;
        const prog = clamp((fx.age || 0) / dur, 0, 1);
        const alpha = 1 - prog;
        const pt = toScreen(fx.x, fx.y);
        const baseR = (fx.r || 1.0) * tilePx;

        ctx.save();
        if (fx.kind === 'hit') {
          const r = tilePx * (0.14 + prog * 0.36);
          ctx.strokeStyle = palette.blastMid;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 2;
          for (let i = 0; i < 6; i += 1) {
            const a = (i * Math.PI) / 3 + prog * 0.5;
            ctx.beginPath();
            ctx.moveTo(pt.x + Math.cos(a) * r * 0.35, pt.y + Math.sin(a) * r * 0.35);
            ctx.lineTo(pt.x + Math.cos(a) * r, pt.y + Math.sin(a) * r);
            ctx.stroke();
          }
        } else if (fx.kind === 'blast' || fx.kind === 'kill') {
          const maxR = Math.max(tilePx * 0.45, baseR);
          const curR = maxR * (0.28 + Math.sin(prog * Math.PI * 0.65) * 0.85);
          // Shockwave ring
          ctx.strokeStyle = palette.blastCore;
          ctx.globalAlpha = alpha * 0.65;
          ctx.lineWidth = Math.max(2, (1 - prog) * 4);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, maxR * (0.4 + prog * 0.9), 0, Math.PI * 2);
          ctx.stroke();

          // Outer jagged burst
          ctx.globalAlpha = alpha * 0.95;
          drawStarPolygon(ctx, pt.x, pt.y, fx.kind === 'kill' ? 10 : 8, curR, curR * 0.52, prog * 1.1);
          ctx.fillStyle = palette.blastOuter;
          ctx.fill();

          // Mid golden burst
          if (prog < 0.78) {
            drawStarPolygon(ctx, pt.x, pt.y, 7, curR * 0.68, curR * 0.34, -prog * 1.6);
            ctx.fillStyle = palette.blastMid;
            ctx.fill();
          }
          // Hot white core
          if (prog < 0.45) {
            ctx.fillStyle = palette.blastCore;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, curR * 0.34 * (1 - prog / 0.45), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (fx.kind === 'ping') {
          ctx.strokeStyle = fx.team === localTeam ? palette.reticleMoveAlt : palette.reticleAttack;
          ctx.globalAlpha = alpha * 0.9;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, tilePx * (0.4 + prog * 2.4), 0, Math.PI * 2);
          ctx.stroke();
        } else if (fx.kind === 'stun') {
          const maxR = Math.max(tilePx * 1.4, (fx.r || 2.6) * tilePx);
          const outerR = maxR * (0.18 + prog * 0.95);
          const innerR = outerR * 0.72;
          if (prog < 0.32) {
            ctx.fillStyle = palette.stun;
            ctx.globalAlpha = (1 - prog / 0.32) * 0.28;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, outerR, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = alpha * 0.95;
          ctx.strokeStyle = palette.stun;
          ctx.lineWidth = Math.max(2.5, (1 - prog) * 5);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, outerR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1.5, (1 - prog) * 2.8);
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, innerR, prog * 4, prog * 4 + Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.strokeStyle = palette.stunAlt;
          ctx.lineWidth = 1.6;
          for (let s = 0; s < 8; s += 1) {
            const a = (s * Math.PI) / 4 + prog * 3.2;
            const r0 = innerR * 0.85;
            const r1 = outerR * 1.08;
            const rm = (r0 + r1) * 0.5;
            const jitter = (s % 2 === 0 ? 1 : -1) * 0.14;
            ctx.beginPath();
            ctx.moveTo(pt.x + Math.cos(a) * r0, pt.y + Math.sin(a) * r0);
            ctx.lineTo(pt.x + Math.cos(a + jitter) * rm, pt.y + Math.sin(a + jitter) * rm);
            ctx.lineTo(pt.x + Math.cos(a) * r1, pt.y + Math.sin(a) * r1);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // 15. Battle Console offline static & warning banner
    if (view.battleOffline === true && !view.replayMode) {
      drawStaticNoiseRect(ctx, rect.x, rect.y, rect.w, rect.h, staticPhase + 1, 0.82);
      const midX = rect.x + rect.w * 0.5;
      const midY = rect.y + rect.h * 0.5;
      const line1 = 'BATTLE CONSOLE OFFLINE';
      const line2 = 'PRESS F4 TO REPAIR';
      const s1 = fitPixelTextScale(line1, rect.w - 40, 2.4, 1);
      const s2 = fitPixelTextScale(line2, rect.w - 40, 1.6, 1);
      const h1 = Math.ceil(7 * s1);
      const h2 = Math.ceil(7 * s2);
      const boxW = Math.min(rect.w - 16, Math.max(measurePixelText(line1, s1), measurePixelText(line2, s2)) + 28);
      const boxH = h1 + h2 + 28;
      const ox = Math.round(midX - boxW * 0.5);
      const oy = Math.round(midY - boxH * 0.5);
      const flash = Math.sin(timeSec * 8) > 0;
      ctx.fillStyle = 'rgba(10, 12, 16, 0.94)';
      ctx.fillRect(ox, oy, boxW, boxH);
      ctx.strokeStyle = flash ? palette.reticleAttack : palette.stunAlt;
      ctx.lineWidth = 3;
      ctx.strokeRect(ox + 1.5, oy + 1.5, boxW - 3, boxH - 3);
      drawPixelText(ctx, line1, midX, oy + 10, s1, flash ? palette.stunAlt : '#ffffff', 'center', '#000000');
      drawPixelText(ctx, line2, midX, oy + 18 + h1, s2, '#ffffff', 'center', '#000000');
    }

    ctx.restore();

    if (view.dragBox && view.dragBox.pane === 'tactical') {
      drawDragBox(ctx, view.dragBox);
    }
  }

  function renderTelemetry(params, palette) {
    const ctx = getCtx(telemetryCanvas);
    if (!ctx) return;
    const { cssW, cssH, dpr } = syncCanvasSize(telemetryCanvas);
    if (cssW <= 0 || cssH <= 0) return;
    if (palette.id === 'c64') {
      renderC64Telemetry(ctx, { cssW, cssH, dpr }, params);
      return;
    }

    const { map, state, view = {}, timeSec = 0, scenarioName, callsigns } = params;
    const localTeam = view.localTeam === 1 ? 1 : 0;
    const mode = view.mode || 'normal';
    const pad = Math.max(8, Math.round(Math.min(cssW, cssH) * 0.045));

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Full-screen color-coded telemetry when setting destination (magenta group / green single)
    if (mode === 'dest' || mode === 'attack') {
      const isGroup = view.destIsGroup === true;
      const fillBg = isGroup ? palette.crtDestGroupBg : palette.crtDestSingleBg;
      const ink = isGroup ? palette.crtDestGroupText : palette.crtDestSingleText;
      const flash = Math.sin(timeSec * 8) > 0;
      ctx.fillStyle = fillBg;
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.strokeStyle = palette.crtBorder;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, cssW - 4, cssH - 4);
      ctx.strokeStyle = ink;
      ctx.globalAlpha = flash ? 0.9 : 0.45;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(6.5, 6.5, cssW - 13, cssH - 13);
      ctx.globalAlpha = 1;

      const msg = 'SETTING DESTINATION';
      const ms = fitPixelTextScale(msg, Math.max(60, cssW - pad * 2 - 12), clamp(cssH * 0.012, 1.5, 2.8), 1);
      const mh = Math.ceil(7 * ms);
      const shadow = ink === '#ffffff' ? 'rgba(0, 0, 0, 0.55)' : null;
      drawPixelText(ctx, msg, cssW * 0.5, Math.round(cssH * 0.5 - mh * 0.5), ms, ink, 'center', shadow);

      ctx.fillStyle = palette.crtScanline;
      for (let y = 4; y < cssH - 4; y += 3) {
        ctx.fillRect(4, y, cssW - 8, 1);
      }
      return;
    }

    // Warm burnt-amber / magenta CRT screen with subtle phosphor radial glow
    const bgGrad = ctx.createRadialGradient(
      cssW * 0.5, cssH * 0.44, Math.min(cssW, cssH) * 0.08,
      cssW * 0.5, cssH * 0.5, Math.max(cssW, cssH) * 0.72,
    );
    bgGrad.addColorStop(0, palette.crtBgGlow);
    bgGrad.addColorStop(0.62, palette.crtBg);
    bgGrad.addColorStop(1, palette.crtBgDeep);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    // Recessed CRT bezel border
    ctx.strokeStyle = palette.crtBorder;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, cssW - 4, cssH - 4);
    ctx.strokeStyle = palette.crtBorderHi;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(5.5, 5.5, cssW - 11, cssH - 11);
    ctx.globalAlpha = 1;

    const innerX = pad + 4;
    const innerY = pad + 2;
    const innerW = Math.max(60, cssW - innerX * 2);
    const innerH = Math.max(60, cssH - innerY * 2);
    const cx = cssW * 0.5;

    const units = state && Array.isArray(state.units) ? state.units : [];
    const selCount = countSelected(view.selectedIds);
    let primary = null;
    if (view.primaryUnitId !== null && view.primaryUnitId !== undefined) {
      primary = units.find((u) => u.id === view.primaryUnitId) || null;
    }
    if (!primary && selCount > 0) {
      primary = units.find((u) => isSelected(view.selectedIds, u.id)) || null;
    }

    if (primary) {
      const spec = UNIT_SPECS[primary.type] || UNIT_SPECS[UNIT_TYPE.GRUNT];
      const maxE = primary.maxEnergy > 0 ? primary.maxEnergy : 100;
      const curE = primary.energy ?? maxE;
      const damagedPrefix = curE < maxE * 0.99 || primary.stunned ? '* ' : '';
      const numStr = String(primary.num ?? 0).padStart(2, '0');
      const extra = selCount > 1 ? ` +${selCount - 1}` : '';
      const header = `${damagedPrefix}${spec.label} ${numStr}${extra}`;
      const isFriendly = primary.team === localTeam;

      const headScale = fitPixelTextScale(header, innerW, clamp(innerH * 0.0115, 1.5, 3), 1);
      const headH = Math.ceil(7 * headScale);
      let cursorY = innerY + 2;

      drawPixelText(ctx, header, cx, cursorY, headScale, palette.crtTextBright, 'center', palette.crtShadow);
      cursorY += headH + 6;

      // Subtle rule
      ctx.fillStyle = palette.crtBoxStroke;
      ctx.fillRect(innerX, cursorY, innerW, 1);
      cursorY += 6;

      // Meta row: GROUP + TERRAIN badge
      const metaScale = clamp(Math.floor((innerH * 0.0072) * 2) * 0.5, 1, 2);
      const metaH = Math.ceil(7 * metaScale);
      const groupStr = isFriendly ? `GROUP: ${primary.group || '-'}` : 'HOSTILE';
      drawPixelText(ctx, groupStr, innerX, cursorY, metaScale, isFriendly ? palette.crtText : palette.crtAccent, 'left', palette.crtShadow);

      const tile = map ? getTile(map, Math.floor(primary.x), Math.floor(primary.y)) : TERRAIN.CLEAR;
      const tLabel = primary.type === UNIT_TYPE.DRONE ? 'AIRBORNE' : (TERRAIN_LABELS[tile] || 'CLEAR');
      const badgeW = measurePixelText(tLabel, metaScale) + 10;
      const badgeH = metaH + 4;
      ctx.fillStyle = palette.crtBox;
      ctx.fillRect(innerX + innerW - badgeW, cursorY - 2, badgeW, badgeH);
      ctx.strokeStyle = palette.crtBoxStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(innerX + innerW - badgeW + 0.5, cursorY - 1.5, badgeW - 1, badgeH - 1);
      drawPixelText(ctx, tLabel, innerX + innerW - badgeW * 0.5, cursorY, metaScale, palette.crtAccent, 'center', palette.crtShadow);
      cursorY += metaH + 8;

      // Reserve bottom block for energy + weapon + specials/action
      const comcenSpecials = state ? (state.specials || state.comcen || null) : null;
      const hasComcenSpecials = primary.type === UNIT_TYPE.COMCEN && isFriendly && Boolean(comcenSpecials);
      const hasDroneFuel = primary.type === UNIT_TYPE.DRONE && typeof primary.fuel === 'number';
      const hasDroneTtl = !hasDroneFuel && primary.type === UNIT_TYPE.DRONE && typeof primary.ttl === 'number';
      let statScale = clamp(Math.floor((innerH * 0.0068) * 2) * 0.5, 1, 1.8);
      let rowGap = 5;
      let statH = Math.ceil(7 * statScale);
      const barH = clamp(Math.round(innerH * 0.045), 6, 12);
      const calcBottomH = () => {
        const extraLineH = (hasComcenSpecials || hasDroneFuel || hasDroneTtl) ? statH + rowGap : 0;
        return statH + rowGap + barH + rowGap + 2 + statH + rowGap + extraLineH + statH + 2;
      };
      if (innerY + innerH - cursorY - calcBottomH() - 6 < 34) {
        statScale = 1;
        rowGap = 3;
        statH = 7;
      }
      const bpH = Math.max(24, innerY + innerH - cursorY - calcBottomH() - 6);

      // Framed 3-view orthographic blueprint bay
      ctx.fillStyle = palette.crtBox;
      ctx.fillRect(innerX, cursorY, innerW, bpH);
      ctx.strokeStyle = palette.crtBoxStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(innerX + 0.5, cursorY + 0.5, innerW - 1, bpH - 1);
      drawUnitBlueprint(
        ctx,
        primary.type,
        innerX + 4,
        cursorY + 3,
        innerW - 8,
        bpH - 6,
        palette.crtBlueprint,
        palette.crtBlueprintAccent,
      );

      if (primary.healing) {
        const blink = Math.sin(timeSec * 8) > -0.2;
        if (blink) {
          drawPixelText(ctx, '+REPAIR+', innerX + innerW - 5, cursorY + 4, 1, palette.crtAccent, 'right', palette.crtShadow);
        }
      }

      // Lower telemetry readout block
      let sy = cursorY + bpH + 6;
      const ratio = clamp(curE / maxE, 0, 1);
      const pct = Math.round(ratio * 100);
      drawPixelText(ctx, `ENERGY: ${pct}%`, innerX, sy, statScale, palette.crtText, 'left', palette.crtShadow);
      sy += statH + rowGap;

      // Chunky segmented retro bar
      const segs = 20;
      const gap = 2;
      const segW = Math.max(2, (innerW - gap * (segs - 1)) / segs);
      const litSegs = ratio > 0 ? Math.max(1, Math.round(ratio * segs)) : 0;
      const barCol = ratio > 0.55 ? palette.crtBarGood : ratio > 0.25 ? palette.crtBarMid : palette.crtBarLow;
      for (let i = 0; i < segs; i += 1) {
        ctx.fillStyle = i < litSegs ? barCol : palette.crtBarBg;
        ctx.fillRect(innerX + i * (segW + gap), sy, segW, barH);
      }
      sy += barH + rowGap + 2;

      const weapLine = `WEAPON: ${formatWeapon(primary)}`;
      const wScale = fitPixelTextScale(weapLine, innerW, statScale, 1);
      drawPixelText(ctx, weapLine, innerX, sy, wScale, palette.crtText, 'left', palette.crtShadow);
      sy += statH + rowGap;

      if (hasComcenSpecials) {
        const sp = comcenSpecials;
        const mCd = sp.missileCd > 0.1 ? `(${Math.ceil(sp.missileCd)}S)` : '';
        const dCd = sp.droneCd > 0.1 ? `(${Math.ceil(sp.droneCd)}S)` : '';
        const mslStr = String(sp.missiles ?? 0).padStart(2, '0');
        const spLine = `MSL:${mslStr}${mCd}  DRN:${sp.drones ?? 0}${dCd}`;
        const spScale = fitPixelTextScale(spLine, innerW, statScale, 1);
        drawPixelText(ctx, spLine, innerX, sy, spScale, palette.crtAccent, 'left', palette.crtShadow);
        sy += statH + rowGap;
      } else if (hasDroneFuel) {
        const dLine = `FUEL: ${Math.ceil(primary.fuel)}%`;
        drawPixelText(ctx, dLine, innerX, sy, statScale, palette.crtAccent, 'left', palette.crtShadow);
        sy += statH + rowGap;
      } else if (hasDroneTtl) {
        const dLine = `CHARGE: ${Math.ceil(primary.ttl)}S`;
        drawPixelText(ctx, dLine, innerX, sy, statScale, palette.crtAccent, 'left', palette.crtShadow);
        sy += statH + rowGap;
      }

      const actLine = `ACTION: ${formatAction(primary, state ? state.phase : PHASES.PLAYING)}`;
      const aScale = fitPixelTextScale(actLine, innerW, statScale, 1);
      drawPixelText(ctx, actLine, innerX, sy, aScale, palette.crtTextBright, 'left', palette.crtShadow);
    } else {
      // Nothing selected: scenario title, live unit tally, score & clicks, brief hint
      const title = scenarioName
        || (map && SCENARIOS[map.scenario] ? SCENARIOS[map.scenario].name : 'MODEM WARS HD');
      const titleScale = fitPixelTextScale(title, innerW, clamp(innerH * 0.0095, 1.5, 2.5), 1);
      let cy = innerY + Math.max(4, innerH * 0.03);
      drawPixelText(ctx, title, cx, cy, titleScale, palette.crtTextBright, 'center', palette.crtShadow);
      cy += Math.ceil(7 * titleScale) + 6;

      ctx.fillStyle = palette.crtBoxStroke;
      ctx.fillRect(innerX, cy, innerW, 1);
      cy += 8;

      const phase = state ? state.phase : PHASES.SETUP;
      let statusLine = 'STATUS: STANDBY';
      if (view.replayMode) statusLine = 'GAME FILM PLAYBACK';
      else if (phase === PHASES.SETUP) {
        const myReady = state && Array.isArray(state.ready) ? state.ready[localTeam] : false;
        statusLine = myReady ? 'SETUP: READY' : 'SETUP: DEPLOY FORCES';
      } else if (phase === PHASES.PLAYING) statusLine = 'LINK ACTIVE // COMBAT';
      else if (phase === PHASES.ENDED) {
        if (state && state.winner === localTeam) statusLine = 'RESULT: VICTORY!';
        else if (state && state.winner !== null) statusLine = 'RESULT: DEFEAT';
        else statusLine = 'RESULT: DRAW';
      }
      const stScale = fitPixelTextScale(statusLine, innerW, 1.6, 1);
      drawPixelText(ctx, statusLine, cx, cy, stScale, palette.crtAccent, 'center', palette.crtShadow);
      cy += Math.ceil(7 * stScale) + 12;

      // Live unit tally
      const counts = { grunt: 0, rider: 0, boomer: 0, spy: 0, comcen: 0, drone: 0 };
      for (const u of units) {
        if (u.team === localTeam && Object.prototype.hasOwnProperty.call(counts, u.type)) {
          counts[u.type] += 1;
        }
      }
      const tallyBoxH = Math.max(44, innerH * 0.24);
      ctx.fillStyle = palette.crtBox;
      ctx.fillRect(innerX, cy, innerW, tallyBoxH);
      ctx.strokeStyle = palette.crtBoxStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(innerX + 0.5, cy + 0.5, innerW - 1, tallyBoxH - 1);

      const pad2 = (n) => String(n).padStart(2, '0');
      const showSpecials = !view.replayMode && state && state.specials && counts.comcen > 0;
      const fullTally = `GR:${pad2(counts.grunt)} RI:${pad2(counts.rider)} BO:${pad2(counts.boomer)} SP:${pad2(counts.spy)} CC:${pad2(counts.comcen)}`;
      if (measurePixelText(fullTally, 1.25) <= innerW - 12) {
        const ts = fitPixelTextScale(fullTally, innerW - 12, 1.6, 1);
        const rowY = cy + tallyBoxH * (showSpecials ? 0.34 : 0.5) - 3.5 * ts;
        drawPixelText(ctx, fullTally, cx, rowY, ts, palette.crtText, 'center', palette.crtShadow);
      } else {
        const row1 = `GR:${pad2(counts.grunt)}  RI:${pad2(counts.rider)}  BO:${pad2(counts.boomer)}`;
        const row2 = `SP:${pad2(counts.spy)}  CC:${pad2(counts.comcen)}${counts.drone > 0 ? `  DR:${pad2(counts.drone)}` : ''}`;
        const ts = fitPixelTextScale(row1, innerW - 12, 1.6, 1);
        const y1 = cy + tallyBoxH * (showSpecials ? 0.28 : 0.34) - 3.5 * ts;
        const y2 = cy + tallyBoxH * (showSpecials ? 0.58 : 0.68) - 3.5 * ts;
        drawPixelText(ctx, row1, cx, y1, ts, palette.crtText, 'center', palette.crtShadow);
        drawPixelText(ctx, row2, cx, y2, ts, palette.crtText, 'center', palette.crtShadow);
      }
      if (showSpecials) {
        const spStr = `MSL:${state.specials.missiles}   DRN:${state.specials.drones}`;
        drawPixelText(ctx, spStr, cx, cy + tallyBoxH - 13, 1.15, palette.crtTextDim, 'center', palette.crtShadow);
      }
      cy += tallyBoxH + 12;

      // Score & clicks summary
      const s0 = state && Array.isArray(state.scores) ? state.scores[0] : 0;
      const s1 = state && Array.isArray(state.scores) ? state.scores[1] : 0;
      const n0 = (Array.isArray(callsigns) && callsigns[0] ? String(callsigns[0]) : 'ALPHA').slice(0, 12);
      const n1 = (Array.isArray(callsigns) && callsigns[1] ? String(callsigns[1]) : 'BRAVO').slice(0, 12);
      const leftStr = localTeam === 0 ? `${n0} ${String(s0).padStart(3, '0')}` : `${n1} ${String(s1).padStart(3, '0')}`;
      const rightStr = localTeam === 0 ? `${String(s1).padStart(3, '0')} ${n1}` : `${String(s0).padStart(3, '0')} ${n0}`;
      const scoreScale = fitPixelTextScale(`${leftStr}   ${rightStr}`, innerW, 1.7, 1);
      drawPixelText(ctx, leftStr, innerX, cy, scoreScale, palette.crtTextBright, 'left', palette.crtShadow);
      drawPixelText(ctx, rightStr, innerX + innerW, cy, scoreScale, palette.crtTextDim, 'right', palette.crtShadow);
      cy += Math.ceil(7 * scoreScale) + 10;

      const clicks = state && Number.isFinite(state.clicksLeft) ? Math.max(0, state.clicksLeft) : 0;
      const clkStr = `CLICKS LEFT: ${clicks.toFixed(1)}`;
      const clkScale = fitPixelTextScale(clkStr, innerW, 1.6, 1);
      drawPixelText(ctx, clkStr, cx, cy, clkScale, palette.crtAccent, 'center', palette.crtShadow);

      // Brief hint anchored at bottom
      let hint = 'SELECT UNIT OR PRESS 1-6';
      if (view.replayMode) hint = 'CLICK UNIT TO INSPECT';
      else if (phase === PHASES.SETUP) hint = 'RIGHT-CLICK MOVE / F1 READY';
      else if (phase === PHASES.ENDED) hint = 'REVIEW FILM OR REMATCH';
      const hScale = fitPixelTextScale(hint, innerW, 1.25, 1);
      drawPixelText(ctx, hint, cx, innerY + innerH - Math.ceil(7 * hScale) - 2, hScale, palette.crtTextDim, 'center', palette.crtShadow);
    }

    // Active command mode banner for non-destination modes (missile, drone, setup_place)
    const banner = MODE_BANNERS[mode];
    if (banner) {
      const flash = Math.sin(timeSec * 8.5) > -0.4;
      const bScale = fitPixelTextScale(banner.text, innerW - 14, 1.8, 1);
      const bh = Math.ceil(7 * bScale) + 12;
      const by = Math.round(innerY + innerH * 0.42 - bh * 0.5);
      ctx.fillStyle = banner.danger ? palette.crtBannerDangerBg : palette.crtBannerBg;
      ctx.fillRect(innerX + 2, by, innerW - 4, bh);
      ctx.strokeStyle = palette.crtBorder;
      ctx.lineWidth = flash ? 2.5 : 1;
      ctx.strokeRect(innerX + 2, by, innerW - 4, bh);
      drawPixelText(
        ctx,
        banner.text,
        cx,
        by + 6,
        bScale,
        banner.danger ? palette.crtBannerDangerText : palette.crtBannerText,
        'center',
      );
    }

    // Ultra-light horizontal CRT scanlines
    ctx.fillStyle = palette.crtScanline;
    for (let y = 4; y < cssH - 4; y += 3) {
      ctx.fillRect(4, y, cssW - 8, 1);
    }
  }

  function render(params = {}) {
    const palette = getPalette(params.paletteId);
    const fogStr = params.state ? params.state.fog : null;
    const fogShade = params.fogShade !== false;
    const fogBytes = ensureFogBytes(fogStr, Boolean(params.fogEnabled) && fogShade);
    const tacSize = syncCanvasSize(tacticalCanvas);
    const tacLayout = tacSize.cssW > 0 && tacSize.cssH > 0
      ? computeTacticalLayout(tacSize.cssW, tacSize.cssH)
      : computeTacticalLayout(1, 1);
    renderStrategic(params, palette, fogBytes, tacLayout.tilesX, tacLayout.tilesY);
    renderTactical(params, palette, fogBytes, tacSize, tacLayout);
    renderTelemetry(params, palette);
  }

  return {
    resize,
    render,
    invalidateCache,
  };
}
