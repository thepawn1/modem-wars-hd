// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Procedural HD retro sprites, 3-view telemetry blueprints, and title screen illustration.

import { drawC64TitleArt } from './c64.js';
import { GROUP_SHORT, STANCE, UNIT_TYPE } from './constants.js';
import { drawPixelText, getPalette, measurePixelText } from './palettes.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash1(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function polygon(ctx, pts, close = true) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  if (close) ctx.closePath();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

// ============================================================================
// TITLE SCREEN ART
// ============================================================================

function drawStarburst(ctx, cx, cy, spikes, outerR, innerR, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / spikes;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function getHeroCannonPose(cx, groundY, s, timeSec, targetX, targetY) {
  const recoil = Math.max(0, Math.sin(timeSec * 5.2)) ** 6 * 6;
  const breath = Math.sin(timeSec * 1.9) * 1.8;
  const pivotLx = 44 - recoil * 0.4;
  const pivotLy = -162 + breath;
  const pivotSx = cx + pivotLx * s;
  const pivotSy = groundY + pivotLy * s;
  const aim = Number.isFinite(targetX) && Number.isFinite(targetY)
    ? clamp(Math.atan2(targetY - pivotSy, targetX - pivotSx), -0.36, 0.28)
    : -0.14;
  const cosA = Math.cos(aim);
  const sinA = Math.sin(aim);
  const toScreen = (lx, ly) => ({
    x: pivotSx + (lx * cosA - ly * sinA) * s,
    y: pivotSy + (lx * sinA + ly * cosA) * s,
  });
  const bx = 22 - recoil;
  return {
    recoil,
    breath,
    pivotLx,
    pivotLy,
    aim,
    bx,
    upperTip: toScreen(bx + 108, -6),
    lowerTip: toScreen(bx + 102, 6),
  };
}

function drawHeroMech(ctx, cx, groundY, s, p, timeSec, pose) {
  const cannon = pose || getHeroCannonPose(cx, groundY, s, timeSec);
  const { breath, pivotLx, pivotLy, aim, bx } = cannon;
  const flash = 0.65 + 0.35 * Math.sin(timeSec * 14.0);

  ctx.save();
  ctx.translate(cx, groundY);
  ctx.scale(s, s);

  // Ground contact shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
  ctx.beginPath();
  ctx.ellipse(2, 4, 86, 15, 0, 0, Math.PI * 2);
  ctx.fill();

  // Rear leg (far left-back)
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  polygon(ctx, [
    [-22, -108 + breath],
    [-48, -68],
    [-34, -62],
    [-8, -98 + breath],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  polygon(ctx, [
    [-48, -68],
    [-68, -10],
    [-48, -8],
    [-30, -60],
  ]);
  ctx.fill();
  // Rear footpad
  polygon(ctx, [
    [-82, -2],
    [-68, -18],
    [-42, -16],
    [-36, 0],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Front leg (closer right-forward)
  polygon(ctx, [
    [16, -104 + breath],
    [48, -62],
    [28, -54],
    [0, -94 + breath],
  ]);
  ctx.fillStyle = p.titleMech;
  ctx.fill();
  ctx.strokeStyle = p.titleMechDark;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // Knee armor cap
  polygon(ctx, [
    [32, -72],
    [54, -66],
    [50, -48],
    [26, -54],
  ]);
  ctx.fillStyle = p.titleMechHi;
  ctx.fill();
  // Lower shin
  polygon(ctx, [
    [46, -56],
    [66, -10],
    [40, -6],
    [24, -52],
  ]);
  ctx.fillStyle = p.titleMech;
  ctx.fill();
  ctx.stroke();
  // Shin firelight edge highlight
  ctx.strokeStyle = p.titleGlow;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(46, -56);
  ctx.lineTo(66, -10);
  ctx.stroke();
  // Front footpad
  polygon(ctx, [
    [26, 2],
    [34, -18],
    [70, -16],
    [84, 2],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Pelvis / waist turret ring
  polygon(ctx, [
    [-34, -122 + breath],
    [32, -122 + breath],
    [24, -96 + breath],
    [-26, -96 + breath],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Far-side twin missile pod (left)
  polygon(ctx, [
    [-78, -196 + breath],
    [-38, -206 + breath],
    [-34, -158 + breath],
    [-74, -152 + breath],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      ctx.fillStyle = (r + c) % 2 === 0 ? p.titleMechAccent : p.titleGlow;
      ctx.beginPath();
      ctx.arc(-66 + c * 11, -186 + r * 14 + breath, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Twin dorsal communications antennae
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-26, -214 + breath);
  ctx.lineTo(-42, -264 + breath);
  ctx.moveTo(-12, -218 + breath);
  ctx.lineTo(-18, -252 + breath);
  ctx.stroke();
  ctx.fillStyle = p.titleMechAccent;
  ctx.beginPath();
  ctx.arc(-42, -264 + breath, 3 + Math.sin(timeSec * 6) * 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Main hunched armored torso
  polygon(ctx, [
    [-50, -192 + breath],
    [-22, -220 + breath],
    [32, -214 + breath],
    [58, -182 + breath],
    [46, -124 + breath],
    [-36, -122 + breath],
    [-54, -150 + breath],
  ]);
  const torsoGrad = ctx.createLinearGradient(-50, -220 + breath, 58, -124 + breath);
  torsoGrad.addColorStop(0, p.titleMechHi);
  torsoGrad.addColorStop(0.38, p.titleMech);
  torsoGrad.addColorStop(1, p.titleMechDark);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = p.titleMechDark;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Top-right warm firelight rim along torso
  ctx.strokeStyle = p.titleGlow;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(28, -214 + breath);
  ctx.lineTo(58, -182 + breath);
  ctx.lineTo(46, -124 + breath);
  ctx.stroke();

  // Armored chest vents & cockpit cowl
  polygon(ctx, [
    [-18, -206 + breath],
    [36, -198 + breath],
    [44, -172 + breath],
    [-12, -176 + breath],
  ]);
  ctx.fillStyle = p.titleMechDark;
  ctx.fill();
  // Glowing visor slit
  polygon(ctx, [
    [-8, -194 + breath],
    [34, -188 + breath],
    [38, -179 + breath],
    [-6, -184 + breath],
  ]);
  ctx.fillStyle = p.titleMechAccent;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = 0.65;
  ctx.fillRect(4, -190 + breath, 24, 3);
  ctx.globalAlpha = 1;

  // Lower chest grille ribs
  ctx.fillStyle = p.titleMechDark;
  for (let i = 0; i < 4; i += 1) {
    ctx.fillRect(-10 + i * 11, -158 + breath, 6, 22);
  }

  // Heavy cannon shoulder mount & main barrel (angled toward blast target, firing)
  ctx.save();
  ctx.translate(pivotLx, pivotLy);
  ctx.rotate(aim);

  // Armored pauldron
  roundRectPath(ctx, -20, -24, 48, 44, 6);
  ctx.fillStyle = p.titleMech;
  ctx.fill();
  ctx.strokeStyle = p.titleMechDark;
  ctx.lineWidth = 2.8;
  ctx.stroke();
  ctx.strokeStyle = p.titleGlow;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-14, -22);
  ctx.lineTo(24, -22);
  ctx.lineTo(28, 12);
  ctx.stroke();

  // Barrel jacket
  ctx.fillStyle = p.titleMechDark;
  ctx.fillRect(bx, -13, 62, 26);
  ctx.fillStyle = p.titleMechHi;
  ctx.fillRect(bx + 2, -10, 56, 6);
  // Twin extended muzzle tubes
  ctx.fillStyle = p.titleMechDark;
  ctx.fillRect(bx + 60, -10, 48, 8);
  ctx.fillRect(bx + 60, 2, 42, 8);
  ctx.fillStyle = p.titleMechHi;
  ctx.fillRect(bx + 62, -9, 42, 2.5);
  ctx.fillRect(bx + 62, 3, 36, 2.5);

  // Blazing muzzle burst
  const mx = bx + 112;
  const my = -2;
  const mg = ctx.createRadialGradient(mx, my, 2, mx, my, 54 * flash);
  mg.addColorStop(0, '#ffffff');
  mg.addColorStop(0.28, p.blastMid);
  mg.addColorStop(0.62, p.blastOuter);
  mg.addColorStop(1, 'rgba(255, 80, 0, 0)');
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.arc(mx, my, 54 * flash, 0, Math.PI * 2);
  ctx.fill();

  drawStarburst(ctx, mx + 6, my, 8, 38 * flash, 10 * flash, timeSec * 1.4);
  ctx.fillStyle = p.blastMid;
  ctx.fill();
  drawStarburst(ctx, mx + 4, my, 6, 20 * flash, 6 * flash, -timeSec * 2.1);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.restore();
  ctx.restore();
}

function drawFlankMech(ctx, cx, groundY, s, p, flipX, alpha = 0.9) {
  ctx.save();
  ctx.translate(cx, groundY);
  ctx.scale(flipX ? -s : s, s);
  ctx.globalAlpha = alpha;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 38, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Legs
  ctx.strokeStyle = p.titleMechDark;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-10, -48);
  ctx.lineTo(-24, -26);
  ctx.lineTo(-30, -2);
  ctx.moveTo(10, -48);
  ctx.lineTo(24, -26);
  ctx.lineTo(30, -2);
  ctx.stroke();

  // Hull
  polygon(ctx, [
    [-26, -78],
    [-8, -94],
    [22, -88],
    [30, -64],
    [18, -46],
    [-20, -46],
  ]);
  ctx.fillStyle = p.titleMech;
  ctx.fill();
  ctx.strokeStyle = p.titleMechDark;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Cannon
  ctx.fillStyle = p.titleMechDark;
  ctx.fillRect(16, -74, 34, 7);
  ctx.fillRect(16, -64, 28, 6);

  // Glowing visor
  ctx.fillStyle = p.titleLaser;
  ctx.fillRect(2, -82, 18, 4);

  // Antenna
  ctx.strokeStyle = p.titleMechHi;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-10, -94);
  ctx.lineTo(-16, -114);
  ctx.stroke();

  ctx.restore();
}

function drawTitleLogo(ctx, width, height, p, timeSec) {
  const title = 'MODEM WARS';
  const maxW = width * 0.88;
  const maxH = height * 0.16;
  const rawScale = Math.min(maxW / (title.length * 6 - 1), maxH / 7);
  const scale = clamp(Math.floor(rawScale), 3, 18);
  const logoH = 7 * scale;
  const topY = Math.max(18, Math.round(height * 0.08));
  const cx = Math.round(width * 0.5);
  const logoW = measurePixelText(title, scale);

  // Subtle decorative horizontal speed rules flanking / framing header
  const barY = topY + logoH + Math.max(10, Math.round(scale * 1.4));
  ctx.save();
  const ruleW = Math.min(width * 0.9, logoW + 64);
  const ruleGrad = ctx.createLinearGradient(cx - ruleW * 0.5, 0, cx + ruleW * 0.5, 0);
  ruleGrad.addColorStop(0, 'rgba(255,255,255,0)');
  ruleGrad.addColorStop(0.2, p.titleWordMid);
  ruleGrad.addColorStop(0.5, p.titleWordTop);
  ruleGrad.addColorStop(0.8, p.titleWordMid);
  ruleGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = ruleGrad;
  ctx.fillRect(cx - ruleW * 0.5, barY, ruleW, Math.max(2, Math.round(scale * 0.25)));

  // 3D stepped extrusion bevel
  const depth = clamp(Math.round(scale * 0.85), 3, 11);
  for (let d = depth; d >= 1; d -= 1) {
    drawPixelText(ctx, title, cx + d * 0.7, topY + d, scale, p.titleWordBevel, 'center');
  }
  // Crisp dark perimeter outline for instant separation over bright sky/glow
  const ol = Math.max(1, Math.round(scale * 0.18));
  drawPixelText(ctx, title, cx - ol, topY, scale, p.titleWordBevel, 'center');
  drawPixelText(ctx, title, cx + ol, topY, scale, p.titleWordBevel, 'center');
  drawPixelText(ctx, title, cx, topY - ol, scale, p.titleWordBevel, 'center');

  // Metallic 3-stop vertical gradient face
  const faceGrad = ctx.createLinearGradient(0, topY, 0, topY + logoH);
  faceGrad.addColorStop(0, p.titleWordTop);
  faceGrad.addColorStop(0.42, p.titleWordTop);
  faceGrad.addColorStop(0.48, p.titleWordMid);
  faceGrad.addColorStop(0.82, p.titleWordBot);
  faceGrad.addColorStop(1, p.titleWordMid);
  drawPixelText(ctx, title, cx, topY, scale, faceGrad, 'center');

  // Subtle passing gleam highlight clipped to a diagonal band
  const cycle = (timeSec * 0.34) % 1;
  if (cycle < 0.45) {
    const t = cycle / 0.45;
    const gx = cx - logoW * 0.65 + t * (logoW * 1.3);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(gx - 28, topY - 4);
    ctx.lineTo(gx + 18, topY - 4);
    ctx.lineTo(gx - 14, topY + logoH + 4);
    ctx.lineTo(gx - 60, topY + logoH + 4);
    ctx.closePath();
    ctx.clip();
    ctx.globalAlpha = 0.36;
    drawPixelText(ctx, title, cx, topY, scale, '#ffffff', 'center');
    ctx.restore();
  }

  // Subtitle
  const sub = width < 520
    ? 'HD REMASTER // 1988 TRIBUTE'
    : 'HD REMASTER // OZARK SOFTSCAPE 1988 TRIBUTE';
  const subScale = clamp(Math.floor((width * 0.86) / (sub.length * 6 - 1)), 1, Math.max(1, Math.floor(scale * 0.24)));
  const subY = barY + Math.max(8, Math.round(scale * 0.9));
  drawPixelText(ctx, sub, cx, subY, subScale, p.titleSub, 'center', 'rgba(0, 0, 0, 0.85)');
  ctx.restore();
}

export function drawTitleArt(ctx, width, height, timeSec, palette) {
  const p = palette || getPalette('ega');
  if (p.id === 'c64') {
    drawC64TitleArt(ctx, width, height, timeSec);
    return;
  }
  const t = Number.isFinite(timeSec) ? timeSec : 0;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const horizonY = h * 0.61;
  const unitS = clamp(Math.min(w / 960, h / 540), 0.42, 2.2);

  ctx.save();

  // 1. Layered dramatic battle sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, p.titleSkyTop);
  sky.addColorStop(0.56, p.titleSkyMid);
  sky.addColorStop(0.88, p.titleSkyHorizon);
  sky.addColorStop(1, p.titleGlow);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + 2);

  // Twinkling stars in upper sky
  for (let i = 0; i < 64; i += 1) {
    const sx = hash1(i * 13 + 7) * w;
    const sy = hash1(i * 29 + 11) * horizonY * 0.66;
    const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (1.8 + hash1(i) * 3.4) + i));
    const sz = hash1(i * 5) > 0.82 ? 2.2 : 1.3;
    ctx.fillStyle = `rgba(255, 255, 255, ${(twinkle * 0.72).toFixed(3)})`;
    ctx.fillRect(sx, sy, sz, sz);
  }

  // Horizon radial amber glow
  const sunX = w * 0.68;
  const sunR = Math.max(w, h) * 0.46;
  const sunGlow = ctx.createRadialGradient(sunX, horizonY, 8, sunX, horizonY, sunR);
  sunGlow.addColorStop(0, p.titleGlow);
  sunGlow.addColorStop(0.32, 'rgba(255, 110, 28, 0.34)');
  sunGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, w, horizonY + 8);
  ctx.restore();

  // Retro sliced glowing sun disc tucked behind ridges
  const discR = clamp(Math.min(w, h) * 0.14, 34, 115);
  const discY = horizonY - discR * 0.25;
  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, discY, discR, Math.PI, 0, false);
  ctx.lineTo(sunX + discR, horizonY);
  ctx.lineTo(sunX - discR, horizonY);
  ctx.closePath();
  ctx.clip();
  const discGrad = ctx.createLinearGradient(0, discY - discR, 0, horizonY);
  discGrad.addColorStop(0, p.titleWordTop);
  discGrad.addColorStop(0.6, p.titleGlow);
  discGrad.addColorStop(1, p.titleSkyHorizon);
  ctx.fillStyle = discGrad;
  ctx.fillRect(sunX - discR, discY - discR, discR * 2, discR * 1.4);
  ctx.fillStyle = p.titleSkyHorizon;
  for (let i = 0; i < 6; i += 1) {
    const sy = horizonY - i * (discR * 0.16) - 4;
    ctx.fillRect(sunX - discR, sy, discR * 2, 1.5 + (5 - i) * 0.85);
  }
  ctx.restore();

  // 2. Sweeping distant dark mountain ridge silhouette
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 2);
  const ridgePts = [
    [0, 0.08], [0.09, 0.14], [0.18, 0.07], [0.27, 0.19], [0.37, 0.11],
    [0.48, 0.16], [0.58, 0.06], [0.69, 0.12], [0.80, 0.05], [0.91, 0.15], [1.0, 0.09],
  ];
  for (const [rx, ry] of ridgePts) {
    ctx.lineTo(rx * w, horizonY - ry * h * 0.42);
  }
  ctx.lineTo(w, horizonY + 2);
  ctx.closePath();
  ctx.fillStyle = p.titleRidge;
  ctx.fill();

  // Distant hovering recon drone silhouettes
  for (let i = 0; i < 3; i += 1) {
    const dx = ((w * (0.2 + i * 0.31) + t * (10 + i * 4)) % (w + 80)) - 40;
    const dy = horizonY - h * (0.16 + (i % 2) * 0.08) + Math.sin(t * 2 + i * 2) * 4;
    ctx.fillStyle = p.titleMechDark;
    ctx.beginPath();
    ctx.moveTo(dx + 10 * unitS, dy);
    ctx.lineTo(dx, dy - 3 * unitS);
    ctx.lineTo(dx - 8 * unitS, dy);
    ctx.lineTo(dx, dy + 3 * unitS);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = p.titleLaser;
    ctx.fillRect(dx - 1, dy - 1, 2, 2);
  }

  // 3. Perspective tactical horizon grid ground plane
  const groundGrad = ctx.createLinearGradient(0, horizonY, 0, h);
  groundGrad.addColorStop(0, p.titleSkyHorizon);
  groundGrad.addColorStop(0.14, p.titleGround);
  groundGrad.addColorStop(1, '#050508');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, horizonY, w, h - horizonY);
  ctx.clip();
  ctx.strokeStyle = p.titleGrid;
  ctx.lineWidth = Math.max(1, unitS * 1.15);
  const vanishX = w * 0.52;
  const cols = 18;
  for (let i = -cols; i <= cols; i += 1) {
    const bottomX = vanishX + i * Math.max(70, w * 0.095);
    ctx.beginPath();
    ctx.moveTo(vanishX, horizonY);
    ctx.lineTo(bottomX, h + 10);
    ctx.stroke();
  }
  const rows = 14;
  const scroll = (t * 0.22) % 1;
  for (let i = 0; i < rows; i += 1) {
    const frac = (i + scroll) / rows;
    const py = horizonY + frac * frac * (h - horizonY + 12);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }
  ctx.restore();

  // Bright horizon seam glow
  ctx.fillStyle = p.titleGlow;
  ctx.fillRect(0, horizonY - 1, w, 2);

  // 4. Sweeping billowing battlefield smoke plumes
  const smokeCenters = [
    [0.14, 0.58, 72], [0.24, 0.54, 88], [0.49, 0.57, 68],
    [0.74, 0.54, 96], [0.85, 0.57, 84], [0.64, 0.59, 64],
  ];
  for (let i = 0; i < smokeCenters.length; i += 1) {
    const [sx, sy, sr] = smokeCenters[i];
    const drift = Math.sin(t * 0.45 + i * 1.7) * 12 * unitS;
    const r = sr * unitS;
    const sg = ctx.createRadialGradient(sx * w + drift, sy * h, r * 0.12, sx * w + drift, sy * h, r);
    sg.addColorStop(0, 'rgba(30, 20, 22, 0.62)');
    sg.addColorStop(0.7, 'rgba(20, 14, 18, 0.28)');
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(sx * w + drift, sy * h, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Twin laser bolts anchored directly to hero mech dual barrel muzzles
  const heroX = w * (w < 540 ? 0.34 : 0.31);
  const heroGroundY = h * 0.87;
  const heroScale = unitS * 0.98;
  const blastX = w * (w < 540 ? 0.80 : 0.77);
  const blastY = horizonY + h * 0.08;
  const cannonPose = getHeroCannonPose(heroX, heroGroundY, heroScale, t, blastX, blastY);

  const laserPulse = 0.72 + 0.28 * Math.sin(t * 12);
  ctx.save();
  ctx.lineCap = 'round';
  // Upper barrel plasma laser bolt
  ctx.strokeStyle = p.titleLaser;
  ctx.globalAlpha = 0.46 * laserPulse;
  ctx.lineWidth = 10 * unitS;
  ctx.beginPath();
  ctx.moveTo(cannonPose.upperTip.x, cannonPose.upperTip.y);
  ctx.lineTo(blastX - 8 * unitS, blastY - 6 * unitS);
  ctx.stroke();
  ctx.globalAlpha = 0.96;
  ctx.lineWidth = 3.0 * unitS;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Lower barrel warm tracer bolt
  ctx.strokeStyle = p.blastMid;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 6.5 * unitS;
  ctx.beginPath();
  ctx.moveTo(cannonPose.lowerTip.x, cannonPose.lowerTip.y);
  ctx.lineTo(blastX - 10 * unitS, blastY + 6 * unitS);
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.1 * unitS;
  ctx.globalAlpha = 0.92;
  ctx.stroke();
  ctx.restore();

  // 6. Fiery explosion on the right
  const expScale = unitS * (0.94 + 0.08 * Math.sin(t * 6.5));
  const expGlow = ctx.createRadialGradient(blastX, blastY, 6, blastX, blastY, 130 * expScale);
  expGlow.addColorStop(0, '#ffffff');
  expGlow.addColorStop(0.24, p.blastMid);
  expGlow.addColorStop(0.55, p.blastOuter);
  expGlow.addColorStop(1, 'rgba(255, 40, 0, 0)');
  ctx.fillStyle = expGlow;
  ctx.beginPath();
  ctx.arc(blastX, blastY, 130 * expScale, 0, Math.PI * 2);
  ctx.fill();

  drawStarburst(ctx, blastX, blastY, 12, 86 * expScale, 32 * expScale, t * 0.5);
  ctx.fillStyle = p.blastOuter;
  ctx.fill();
  drawStarburst(ctx, blastX, blastY - 4 * expScale, 9, 54 * expScale, 20 * expScale, -t * 0.8);
  ctx.fillStyle = p.blastMid;
  ctx.fill();
  drawStarburst(ctx, blastX, blastY - 6 * expScale, 7, 26 * expScale, 10 * expScale, t * 1.1);
  ctx.fillStyle = p.blastCore;
  ctx.fill();

  // Animated flying embers
  for (let i = 0; i < 28; i += 1) {
    const phase = (t * (0.45 + hash1(i * 19) * 0.45) + hash1(i * 7)) % 1;
    const ang = -Math.PI + hash1(i * 31) * Math.PI * 1.15;
    const dist = phase * (160 + hash1(i * 41) * 140) * unitS;
    const ex = blastX + Math.cos(ang) * dist;
    const ey = blastY + Math.sin(ang) * dist + phase * phase * 70 * unitS;
    const alpha = 1 - phase;
    ctx.fillStyle = i % 2 === 0 ? p.blastMid : p.blastOuter;
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillRect(ex, ey, 3 * unitS * (1 - phase * 0.5), 3 * unitS * (1 - phase * 0.5));
  }
  ctx.globalAlpha = 1;

  // 7. Flanking smaller mechs + huge hero bipedal walker
  drawFlankMech(ctx, w * 0.12, horizonY + h * 0.11, unitS * 0.72, p, false, 0.86);
  drawFlankMech(ctx, w * 0.61, horizonY + h * 0.09, unitS * 0.66, p, true, 0.82);
  drawHeroMech(ctx, heroX, heroGroundY, heroScale, p, t, cannonPose);

  // Rising foreground glowing embers across lower half
  for (let i = 0; i < 22; i += 1) {
    const phase = (t * (0.14 + hash1(i * 23) * 0.18) + hash1(i * 3)) % 1;
    const ex = hash1(i * 17) * w + Math.sin(t * 1.6 + i) * 18;
    const ey = h * (1.02 - phase * 0.58);
    ctx.fillStyle = p.titleGlow;
    ctx.globalAlpha = Math.sin(phase * Math.PI) * 0.7;
    ctx.fillRect(ex, ey, 2.2, 2.2);
  }
  ctx.globalAlpha = 1;

  // 8. Bold beveled headline + subtitle
  drawTitleLogo(ctx, w, h, p, t);

  // 9. Pulsing prompt pill at bottom
  const prompt = 'PRESS ANY KEY OR CLICK TO CONTINUE';
  const promptScale = clamp(Math.floor((w * 0.82) / (prompt.length * 6 - 1)), 1, Math.max(1, Math.round(unitS * 2.1)));
  const pw = measurePixelText(prompt, promptScale);
  const ph = 7 * promptScale;
  const py = Math.round(h - ph - Math.max(18, h * 0.055));
  const px = Math.round(w * 0.5);
  const pulse = 0.58 + 0.42 * Math.sin(t * 4.2);

  roundRectPath(ctx, px - pw * 0.5 - 16, py - 8, pw + 32, ph + 16, 3);
  ctx.fillStyle = 'rgba(8, 10, 16, 0.78)';
  ctx.fill();
  ctx.strokeStyle = p.titleWordMid;
  ctx.globalAlpha = pulse;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  drawPixelText(ctx, prompt, px, py, promptScale, '#ffffff', 'center', 'rgba(0,0,0,0.9)');
  ctx.globalAlpha = 1;

  // 10. Subtle retro scanline sheen & soft edge vignette
  ctx.fillStyle = 'rgba(0, 0, 0, 0.09)';
  for (let y = 0; y < h; y += 3) {
    ctx.fillRect(0, y, w, 1);
  }
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.46)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  ctx.restore();
}

// ============================================================================
// TOP-DOWN TACTICAL UNIT SPRITES
// ============================================================================

function drawMuzzleSpark(ctx, x, y, r, p) {
  ctx.save();
  ctx.fillStyle = p.blastMid;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, r * 0.75, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGruntBody(ctx, tc, p, stride, firing, lw) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Tucked pod feet / lower skirt tabs pulsing subtly when marching
  ctx.fillStyle = p.unitOutline;
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = lw;
  roundRectPath(ctx, -0.34 + stride * 0.45, -0.60, 0.34, 0.16, 0.05);
  ctx.fill();
  roundRectPath(ctx, -0.34 - stride * 0.45, 0.44, 0.34, 0.16, 0.05);
  ctx.fill();

  // Single straight protruding forward centered cannon barrel
  const tipX = firing ? 0.84 : 1.00;
  ctx.fillStyle = p.unitOutline;
  ctx.fillRect(0.20, -0.11, tipX - 0.14, 0.22);
  ctx.fillStyle = '#aeb9c7';
  ctx.fillRect(0.24, -0.065, tipX - 0.20, 0.13);
  ctx.fillStyle = '#eef5fc';
  ctx.fillRect(0.26, -0.05, tipX - 0.24, 0.045);
  // Crisp narrow muzzle tip collar
  ctx.fillStyle = p.unitOutline;
  ctx.fillRect(tipX - 0.08, -0.13, 0.11, 0.26);
  ctx.fillStyle = tc.light;
  ctx.fillRect(tipX - 0.06, -0.08, 0.05, 0.16);
  if (firing) drawMuzzleSpark(ctx, tipX + 0.14, 0, 0.17, p);

  // Compact hemispherical round-domed chassis
  const domeX = -0.10;
  const domeR = 0.54;
  ctx.beginPath();
  ctx.arc(domeX, 0, domeR, 0, Math.PI * 2);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Lower-rear shaded dome rim for volume
  ctx.beginPath();
  ctx.arc(domeX, 0, domeR * 0.86, -0.45, Math.PI * 0.88);
  ctx.strokeStyle = tc.dark;
  ctx.lineWidth = 0.10;
  ctx.stroke();

  // Upper-left specular dome crescent
  ctx.beginPath();
  ctx.arc(domeX - 0.10, -0.11, domeR * 0.52, Math.PI * 0.85, Math.PI * 1.95);
  ctx.fillStyle = tc.light;
  ctx.fill();

  // Tiny side skirt armor seams
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = 0.065;
  for (const sy of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(domeX - 0.16, sy * 0.34);
    ctx.lineTo(domeX - 0.16, sy * 0.52);
    ctx.moveTo(domeX + 0.12, sy * 0.36);
    ctx.lineTo(domeX + 0.12, sy * 0.50);
    ctx.stroke();
  }

  // Subtle rear vent louver & recessed top hatch ring
  ctx.fillStyle = tc.dark;
  ctx.fillRect(domeX - 0.40, -0.14, 0.12, 0.28);
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = 0.055;
  ctx.beginPath();
  ctx.arc(domeX - 0.04, 0, 0.18, 0, Math.PI * 2);
  ctx.stroke();

  // Forward glowing sensor visor above gun mantlet
  roundRectPath(ctx, domeX + 0.24, -0.14, 0.15, 0.28, 0.05);
  ctx.fillStyle = p.unitOutline;
  ctx.fill();
  ctx.fillStyle = tc.glow;
  ctx.fillRect(domeX + 0.27, -0.09, 0.08, 0.18);
}

function drawRiderBody(ctx, tc, p, gait, firing, lw) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 4-legged X-shaped spider-walker legs with snappy 2-frame alternating diagonal stride
  const legs = [
    [0.18, -0.16, 0.46 + gait * 0.55, -0.46, 0.78 + gait, -0.76],
    [-0.18, -0.16, -0.46 - gait * 0.55, -0.46, -0.78 - gait, -0.76],
    [0.18, 0.16, 0.46 - gait * 0.55, 0.46, 0.78 - gait, 0.76],
    [-0.18, 0.16, -0.46 + gait * 0.55, 0.46, -0.78 + gait, 0.76],
  ];
  for (const [x0, y0, kx, ky, fx, fy] of legs) {
    ctx.strokeStyle = p.unitOutline;
    ctx.lineWidth = 0.25;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(kx, ky);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    ctx.strokeStyle = tc.dark;
    ctx.lineWidth = 0.13;
    ctx.stroke();

    ctx.strokeStyle = tc.main;
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(kx, ky);
    ctx.stroke();

    // Knee cap & splayed footpad tip
    ctx.fillStyle = tc.light;
    ctx.beginPath();
    ctx.arc(kx, ky, 0.09, 0, Math.PI * 2);
    ctx.arc(fx, fy, 0.10, 0, Math.PI * 2);
    ctx.fill();
  }

  // Compact armored central diamond/oval pod
  polygon(ctx, [
    [-0.48, 0],
    [-0.22, -0.32],
    [0.24, -0.30],
    [0.50, 0],
    [0.24, 0.30],
    [-0.22, 0.32],
  ]);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Dorsal highlight armor ridge
  polygon(ctx, [
    [-0.28, 0],
    [-0.08, -0.18],
    [0.22, -0.12],
    [0.22, 0.12],
    [-0.08, 0.18],
  ]);
  ctx.fillStyle = tc.light;
  ctx.fill();

  // Rear engine tail notch
  ctx.fillStyle = tc.dark;
  ctx.fillRect(-0.40, -0.10, 0.12, 0.20);

  // Tiny twin glowing forward sensor eyes
  for (const ey of [-0.11, 0.11]) {
    ctx.fillStyle = p.unitOutline;
    ctx.beginPath();
    ctx.arc(0.27, ey, 0.085, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tc.glow;
    ctx.beginPath();
    ctx.arc(0.28, ey, 0.048, 0, Math.PI * 2);
    ctx.fill();
  }

  if (firing) {
    drawMuzzleSpark(ctx, 0.68, 0, 0.16, p);
  }
}

function drawBoomerBody(ctx, tc, p, isMoving, firing, lw, t) {
  ctx.lineJoin = 'round';
  const treadShift = isMoving ? ((t * 1.8) % 0.22) : 0;

  // Wide rectangular twin heavy armored track pods
  for (const sy of [-0.62, 0.62]) {
    roundRectPath(ctx, -0.82, sy - 0.21, 1.50, 0.42, 0.05);
    ctx.fillStyle = '#252a32';
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = p.unitOutline;
    ctx.stroke();

    // Crisp rectangular tread ribs
    ctx.fillStyle = '#626b78';
    for (let rx = -0.72 + treadShift; rx < 0.58; rx += 0.22) {
      ctx.fillRect(rx, sy - 0.15, 0.08, 0.30);
    }
    // Armored upper fender strip
    ctx.fillStyle = tc.dark;
    ctx.fillRect(-0.76, sy - 0.05, 1.38, 0.10);
  }

  // Wide rectangular armored chassis hull
  roundRectPath(ctx, -0.76, -0.44, 1.36, 0.88, 0.05);
  ctx.fillStyle = tc.dark;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Rear rectangular ammo bustle
  ctx.fillStyle = tc.main;
  ctx.fillRect(-0.72, -0.36, 0.24, 0.72);
  ctx.strokeRect(-0.72, -0.36, 0.24, 0.72);

  // Sloped boxy rectangular artillery turret/casemate
  polygon(ctx, [
    [-0.48, -0.38],
    [0.24, -0.38],
    [0.44, -0.24],
    [0.44, 0.24],
    [0.24, 0.38],
    [-0.48, 0.38],
  ]);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Bright sloped top armor bevel
  polygon(ctx, [
    [-0.40, -0.30],
    [0.20, -0.30],
    [0.34, -0.18],
    [0.34, 0.02],
    [-0.40, 0.02],
  ]);
  ctx.fillStyle = tc.light;
  ctx.fill();

  // Rectangular commander hatch & side hull seams
  ctx.fillStyle = tc.dark;
  ctx.fillRect(-0.30, -0.18, 0.28, 0.36);
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = lw * 0.7;
  ctx.strokeRect(-0.30, -0.18, 0.28, 0.36);

  // Heavy centered artillery cannon with recoil animation
  const tipX = firing ? 0.76 : 1.06;
  // Armored boxy gun mantlet sleeve
  ctx.fillStyle = p.unitOutline;
  ctx.fillRect(0.16, -0.19, 0.34, 0.38);
  ctx.fillStyle = tc.dark;
  ctx.fillRect(0.20, -0.14, 0.26, 0.28);
  // Heavy thick barrel tube
  ctx.fillStyle = p.unitOutline;
  ctx.fillRect(0.32, -0.15, tipX - 0.26, 0.30);
  ctx.fillStyle = '#8b96a6';
  ctx.fillRect(0.36, -0.095, tipX - 0.34, 0.19);
  ctx.fillStyle = '#e4edf7';
  ctx.fillRect(0.38, -0.075, tipX - 0.38, 0.065);
  // Chunky rectangular muzzle brake
  ctx.fillStyle = p.unitOutline;
  ctx.fillRect(tipX - 0.14, -0.21, 0.18, 0.42);
  ctx.fillStyle = tc.light;
  ctx.fillRect(tipX - 0.10, -0.15, 0.09, 0.30);
  if (firing) drawMuzzleSpark(ctx, tipX + 0.18, 0, 0.26, p);
}

function drawSpyBody(ctx, tc, p, lw, t, seed) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const pulse = 0.72 + 0.28 * Math.sin(t * 7 + seed);

  const tips = [
    [0.74, -0.66],
    [0.74, 0.66],
    [-0.84, 0],
  ];

  // Unmistakable Y-shaped forked struts
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = 0.30;
  ctx.beginPath();
  for (const [tx, ty] of tips) {
    ctx.moveTo(0, 0);
    ctx.lineTo(tx, ty);
  }
  ctx.stroke();

  ctx.strokeStyle = tc.main;
  ctx.lineWidth = 0.16;
  ctx.stroke();

  ctx.strokeStyle = tc.light;
  ctx.lineWidth = 0.06;
  ctx.stroke();

  // Subtle rotating radar sweep arc around central hub
  const sweep = t * 2.8 + seed;
  ctx.fillStyle = tc.glow;
  ctx.globalAlpha = 0.26;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 0.62, sweep, sweep + 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Sensor nodes at fork tips
  for (let i = 0; i < tips.length; i += 1) {
    const [tx, ty] = tips[i];
    const nr = i < 2 ? 0.22 : 0.17;
    ctx.beginPath();
    ctx.arc(tx, ty, nr, 0, Math.PI * 2);
    ctx.fillStyle = tc.dark;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = p.unitOutline;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tx, ty, nr * 0.56 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = tc.glow;
    ctx.fill();
  }

  // Central recon hub
  ctx.beginPath();
  ctx.arc(0, 0, 0.33, 0, Math.PI * 2);
  ctx.fillStyle = tc.dark;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 0.23, 0, Math.PI * 2);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 0.12, 0, Math.PI * 2);
  ctx.fillStyle = tc.glow;
  ctx.fill();
}

function drawComcenBody(ctx, tc, p, lw, t) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Heavy twin continuous caterpillar tracks
  for (const sy of [-0.70, 0.70]) {
    roundRectPath(ctx, -0.86, sy - 0.12, 1.68, 0.24, 0.06);
    ctx.fillStyle = '#252a32';
    ctx.fill();
    ctx.lineWidth = lw * 0.85;
    ctx.strokeStyle = p.unitOutline;
    ctx.stroke();
    ctx.fillStyle = '#5e6775';
    for (let rx = -0.74; rx <= 0.68; rx += 0.24) {
      ctx.fillRect(rx, sy - 0.08, 0.08, 0.16);
    }
  }

  // Imposing armored mobile command hull
  polygon(ctx, [
    [-0.90, -0.52], [-0.72, -0.68], [0.68, -0.68], [0.92, -0.44],
    [0.92, 0.44], [0.68, 0.68], [-0.72, 0.68], [-0.90, 0.52],
  ]);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Bright top deck bevel
  roundRectPath(ctx, -0.72, -0.52, 1.38, 1.04, 0.12);
  ctx.fillStyle = tc.light;
  ctx.fill();
  roundRectPath(ctx, -0.64, -0.44, 1.24, 0.88, 0.08);
  ctx.fillStyle = tc.main;
  ctx.fill();

  // Forward armored cab & glowing panoramic visor
  polygon(ctx, [
    [0.44, -0.48], [0.76, -0.36], [0.76, 0.36], [0.44, 0.48],
  ]);
  ctx.fillStyle = tc.dark;
  ctx.fill();
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = lw * 0.7;
  ctx.stroke();

  polygon(ctx, [
    [0.54, -0.38], [0.72, -0.28], [0.72, 0.28], [0.54, 0.38],
  ]);
  ctx.fillStyle = tc.glow;
  ctx.fill();

  // Flank missile bay hatch doors
  for (const sy of [-0.36, 0.18]) {
    ctx.fillStyle = tc.dark;
    ctx.fillRect(-0.56, sy, 0.40, 0.18);
    ctx.strokeStyle = p.unitOutline;
    ctx.lineWidth = 0.05;
    ctx.strokeRect(-0.56, sy, 0.40, 0.18);
    ctx.fillStyle = p.blastMid;
    ctx.fillRect(-0.50, sy + 0.06, 0.08, 0.06);
    ctx.fillRect(-0.30, sy + 0.06, 0.08, 0.06);
  }

  // Central elevated radar dome
  ctx.beginPath();
  ctx.arc(0.02, 0, 0.38, 0, Math.PI * 2);
  ctx.fillStyle = tc.dark;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0.02, 0, 0.24, 0, Math.PI * 2);
  ctx.fillStyle = tc.light;
  ctx.fill();

  // Rotating curved radar dish
  ctx.save();
  ctx.translate(0.02, 0);
  ctx.rotate(t * 2.2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.11;
  ctx.beginPath();
  ctx.arc(0, 0, 0.28, -0.95, 0.95);
  ctx.stroke();
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0.24, 0);
  ctx.stroke();
  ctx.restore();

  // Twin rear antennae with blinking beacons
  const blink = Math.sin(t * 7.5) > 0;
  for (const sy of [-0.52, 0.52]) {
    ctx.strokeStyle = '#e8f0f8';
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    ctx.moveTo(-0.74, sy);
    ctx.lineTo(-1.02, sy * 1.18);
    ctx.stroke();
    ctx.fillStyle = blink ? '#ffffff' : tc.glow;
    ctx.beginPath();
    ctx.arc(-1.02, sy * 1.18, 0.08, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawDroneBody(ctx, tc, p, lw, t, ttl) {
  const rotors = [
    [0.54, -0.58],
    [0.54, 0.58],
    [-0.54, -0.58],
    [-0.54, 0.58],
  ];

  // Diagonal rotor booms
  ctx.strokeStyle = p.unitOutline;
  ctx.lineWidth = 0.18;
  ctx.beginPath();
  for (const [rx, ry] of rotors) {
    ctx.moveTo(0, 0);
    ctx.lineTo(rx, ry);
  }
  ctx.stroke();
  ctx.strokeStyle = tc.light;
  ctx.lineWidth = 0.07;
  ctx.stroke();

  // Spinning translucent rotor blur rings
  const spin = t * 28;
  for (let i = 0; i < rotors.length; i += 1) {
    const [rx, ry] = rotors[i];
    ctx.fillStyle = 'rgba(255, 255, 255, 0.30)';
    ctx.beginPath();
    ctx.arc(rx, ry, 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.unitOutline;
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.arc(rx, ry, 0.26, spin + i, spin + i + 2.2);
    ctx.stroke();
  }

  // Sleek diamond fuselage
  polygon(ctx, [
    [0.82, 0],
    [0.04, 0.44],
    [-0.76, 0],
    [0.04, -0.44],
  ]);
  ctx.fillStyle = tc.main;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.unitOutline;
  ctx.stroke();

  // Center highlight panel
  polygon(ctx, [
    [0.50, 0],
    [0.04, 0.22],
    [-0.42, 0],
    [0.04, -0.22],
  ]);
  ctx.fillStyle = tc.light;
  ctx.fill();

  // Blinking armed-charge LED (faster when battery/fuel is low)
  const rate = typeof ttl === 'number' && ttl < 20 ? 18 : 8;
  const lit = Math.sin(t * rate) > -0.1;
  ctx.beginPath();
  ctx.arc(0.08, 0, 0.14, 0, Math.PI * 2);
  ctx.fillStyle = lit ? '#ff3b30' : tc.dark;
  ctx.fill();
  if (lit) {
    ctx.beginPath();
    ctx.arc(0.08, 0, 0.06, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}

export function drawUnitSprite(ctx, unit, cx, cy, sizePx, palette, isFriendly, timeSec, opts = {}) {
  const p = palette || getPalette('ega');
  const t = Number.isFinite(timeSec) ? timeSec : 0;
  const size = Math.max(10, sizePx);
  const r = size * 0.44;
  const isDrone = unit.type === UNIT_TYPE.DRONE;
  const angle = typeof unit.viewAngle === 'number'
    ? unit.viewAngle
    : (typeof unit.angle === 'number' ? unit.angle : -Math.PI * 0.5);
  const selected = Boolean(opts.selected);
  const primary = Boolean(opts.primary);
  const isMoving = Boolean(opts.isMoving);
  const showGroup = Boolean(opts.showGroup);
  const isCloaked = isFriendly && Boolean(unit.cloaked);
  const isStunned = Boolean(unit.stunned);
  const stance = unit.stance || STANCE.NORMAL;
  const baseTc = isFriendly
    ? { main: p.friendly, dark: p.friendlyDark, light: p.friendlyLight, glow: p.friendlyGlow }
    : { main: p.enemy, dark: p.enemyDark, light: p.enemyLight, glow: p.enemyGlow };
  const tc = selected
    ? (p.id === 'cga'
      ? { main: '#ffffff', dark: '#00a8c0', light: '#55ffff', glow: '#ffffff' }
      : { main: p.selectAccent, dark: '#b87e00', light: '#ffffff', glow: '#ffffff' })
    : baseTc;
  const seed = (unit.id || unit.num || 1) * 1.37;
  const bob = isDrone ? Math.sin(t * 6.2 + seed) * size * 0.04 : 0;
  const half = Math.round(size * 0.50);
  const bx = Math.round(cx - half);
  const by = Math.round(cy + bob - half);
  const bw = half * 2;

  ctx.save();

  // Inverted solid black box for every selected unit; white outer border on primary leader
  if (selected) {
    if (primary) {
      const borderW = Math.max(2, Math.round(size * 0.055));
      if (p.id === 'cga') {
        ctx.fillStyle = p.selectOuter;
        ctx.fillRect(bx - borderW - 1, by - borderW - 1, bw + (borderW + 1) * 2, bw + (borderW + 1) * 2);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx - borderW, by - borderW, bw + borderW * 2, bw + borderW * 2);
    }
    ctx.fillStyle = p.selectOuter;
    ctx.fillRect(bx, by, bw, bw);
  } else {
    // Ground contact shadow (offset further for flying drone)
    ctx.fillStyle = p.unitShadow;
    ctx.beginPath();
    if (isDrone) {
      ctx.ellipse(cx + size * 0.16, cy + size * 0.24, r * 0.68, r * 0.44, 0, 0, Math.PI * 2);
    } else {
      ctx.ellipse(cx + size * 0.05, cy + size * 0.08, r * 0.88, r * 0.78, 0, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Healing pulse ring
  if (unit.healing) {
    const hp = 0.5 + 0.5 * Math.sin(t * 7);
    ctx.strokeStyle = p.heal;
    ctx.globalAlpha = 0.45 + hp * 0.4;
    ctx.lineWidth = Math.max(1.5, size * 0.045);
    ctx.beginPath();
    ctx.arc(cx, cy + bob, r * (1.02 + hp * 0.12), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Rotated unit hull in normalized [-1, 1] space
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.rotate(angle);
  ctx.scale(r, r);
  if (isCloaked) {
    ctx.globalAlpha = selected ? 0.80 : 0.56;
  }
  const lw = clamp(1.7 / r, 0.06, 0.16);
  const stride = isMoving ? Math.sin(t * 13 + seed) * 0.16 : 0;
  const riderGait = isMoving ? (((Math.floor(t * 10 + seed) & 1) === 0 ? 1 : -1) * 0.18) : 0;
  const droneCharge = typeof unit.fuel === 'number' ? unit.fuel : unit.ttl;

  switch (unit.type) {
    case UNIT_TYPE.GRUNT:
      drawGruntBody(ctx, tc, p, stride, Boolean(unit.firing), lw);
      break;
    case UNIT_TYPE.RIDER:
      drawRiderBody(ctx, tc, p, riderGait, Boolean(unit.firing), lw);
      break;
    case UNIT_TYPE.BOOMER:
      drawBoomerBody(ctx, tc, p, isMoving, Boolean(unit.firing), lw, t);
      break;
    case UNIT_TYPE.SPY:
      drawSpyBody(ctx, tc, p, lw, t, seed);
      break;
    case UNIT_TYPE.COMCEN:
      drawComcenBody(ctx, tc, p, lw, t);
      break;
    case UNIT_TYPE.DRONE:
      drawDroneBody(ctx, tc, p, lw, t, droneCharge);
      break;
    default:
      drawGruntBody(ctx, tc, p, stride, false, lw);
      break;
  }
  ctx.restore();

  // Friendly cloaked dashed stealth bracket
  if (isCloaked) {
    const pad = selected ? 1 : 0;
    const cx0 = bx - pad + 0.5;
    const cy0 = by - pad + 0.5;
    const cw = bw + pad * 2 - 1;
    ctx.save();
    ctx.strokeStyle = p.unitOutline;
    ctx.lineWidth = Math.max(2, size * 0.06);
    ctx.setLineDash([Math.max(3, size * 0.12), Math.max(2, size * 0.09)]);
    ctx.strokeRect(cx0, cy0, cw, cw);
    ctx.strokeStyle = p.cloakBracket;
    ctx.lineWidth = Math.max(1.2, size * 0.036);
    ctx.strokeRect(cx0, cy0, cw, cw);
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Dug-in / digging corner sandbag entrenchment brackets [ ]
  if (stance === STANCE.DUG_IN || stance === STANCE.DIGGING) {
    const isDigging = stance === STANCE.DIGGING;
    const flashOn = !isDigging || ((Math.floor(t * 6 + seed) & 1) === 0);
    if (flashOn) {
      const arm = Math.max(4, Math.round(size * (isDigging ? 0.18 : 0.28)));
      const off = selected ? (primary ? 4 : 2) : 1;
      const lx = bx - off;
      const rx = bx + bw + off;
      const ty = by - off;
      const botY = by + bw + off;
      ctx.save();
      ctx.lineCap = 'square';
      ctx.lineJoin = 'miter';
      const strokeBrackets = (color, width) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        // Top-left
        ctx.moveTo(lx + arm, ty); ctx.lineTo(lx, ty); ctx.lineTo(lx, ty + arm);
        // Top-right
        ctx.moveTo(rx - arm, ty); ctx.lineTo(rx, ty); ctx.lineTo(rx, ty + arm);
        // Bottom-left
        ctx.moveTo(lx, botY - arm); ctx.lineTo(lx, botY); ctx.lineTo(lx + arm, botY);
        // Bottom-right
        ctx.moveTo(rx - arm, botY); ctx.lineTo(rx, botY); ctx.lineTo(rx, botY - arm);
        ctx.stroke();
      };
      strokeBrackets(p.unitOutline, Math.max(3.6, size * 0.12));
      strokeBrackets(p.digIn, Math.max(2.2, size * 0.075));
      strokeBrackets(p.digInHi, Math.max(1.0, size * 0.03));
      ctx.restore();
    }
  }

  // Blitz flashing pulse outline + double-chevron speed rim
  if (stance === STANCE.BLITZ) {
    const pulseOn = (Math.floor(t * 8 + seed) & 1) === 0;
    const bCol = pulseOn ? p.blitz : p.blitzAlt;
    const off = selected ? (primary ? 4 : 2) : 2;
    ctx.save();
    ctx.strokeStyle = bCol;
    ctx.lineWidth = Math.max(1.6, size * 0.048);
    ctx.setLineDash([Math.max(4, size * 0.14), Math.max(3, size * 0.10)]);
    ctx.strokeRect(bx - off + 0.5, by - off + 0.5, bw + off * 2 - 1, bw + off * 2 - 1);
    ctx.setLineDash([]);

    // Forward double-chevron speed rim
    ctx.translate(cx, cy + bob);
    ctx.rotate(angle);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < 2; i += 1) {
      const chX = r * (1.10 + i * 0.22);
      const chW = r * 0.16;
      const chH = r * (0.34 - i * 0.06);
      ctx.strokeStyle = p.unitOutline;
      ctx.lineWidth = Math.max(2.6, size * 0.08);
      ctx.beginPath();
      ctx.moveTo(chX - chW, -chH);
      ctx.lineTo(chX, 0);
      ctx.lineTo(chX - chW, chH);
      ctx.stroke();
      ctx.strokeStyle = i === 0 ? bCol : (pulseOn ? p.blitzAlt : p.blitz);
      ctx.lineWidth = Math.max(1.4, size * 0.042);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Stunned pulsing flash + bold flashing STUN / ! indicator
  if (isStunned) {
    const flash = (Math.floor(t * 7 + seed) & 1) === 0;
    ctx.save();
    ctx.fillStyle = flash ? p.stunFlash : '#ffffff';
    ctx.globalAlpha = flash ? 0.26 : 0.16;
    ctx.beginPath();
    ctx.arc(cx, cy + bob, r * 0.96, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = flash ? p.stunFlash : '#ffffff';
    ctx.lineWidth = Math.max(1.5, size * 0.045);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Small center lightning bolt flash
    if (flash) {
      ctx.strokeStyle = p.stunAlt;
      ctx.lineWidth = Math.max(1.6, size * 0.048);
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.14, cy + bob - r * 0.42);
      ctx.lineTo(cx - r * 0.14, cy + bob - r * 0.02);
      ctx.lineTo(cx + r * 0.10, cy + bob + r * 0.04);
      ctx.lineTo(cx - r * 0.16, cy + bob + r * 0.42);
      ctx.stroke();
    }

    const label = size >= 30 ? 'STUN!' : '!';
    const ls = size >= 52 ? 1.2 : 1;
    const lwPx = measurePixelText(label, ls);
    const lhPx = Math.ceil(7 * ls);
    const pillW = lwPx + 6;
    const pillH = lhPx + 4;
    const px = Math.round(cx - pillW * 0.5);
    const py = Math.round(by - pillH - (primary && selected ? 3 : 2));
    ctx.fillStyle = '#0c0f14';
    ctx.fillRect(px, py, pillW, pillH);
    ctx.strokeStyle = flash ? p.stunFlash : p.stunAlt;
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, pillW - 1, pillH - 1);
    drawPixelText(ctx, label, cx, py + 2, ls, flash ? p.stunAlt : '#ffffff', 'center');
    ctx.restore();
  }

  // Compact health bar when damaged or selected
  const maxE = unit.maxEnergy > 0 ? unit.maxEnergy : 100;
  const ratio = clamp((unit.energy ?? maxE) / maxE, 0, 1);
  if ((selected || ratio < 0.995) && size >= 18) {
    const barW = Math.max(18, Math.round(size * 0.74));
    const barH = Math.max(3, Math.round(size * 0.095));
    const hbx = Math.round(cx - barW * 0.5);
    const hby = Math.round(cy + size * 0.50 + (selected ? (primary ? 5 : 3) : 1));
    ctx.fillStyle = p.hpBg;
    ctx.fillRect(hbx - 1, hby - 1, barW + 2, barH + 2);
    ctx.fillStyle = ratio > 0.55 ? p.hpGood : ratio > 0.28 ? p.hpMid : p.hpLow;
    ctx.fillRect(hbx, hby, Math.max(1, Math.round(barW * ratio)), barH);
  }

  // Compact 1-letter group chip (GROUP_SHORT) in top-left corner for friendly units
  if (showGroup && isFriendly && unit.group && size >= 26) {
    const chip = GROUP_SHORT[unit.group] || String(unit.group).slice(0, 1);
    const gs = size >= 52 ? 1.4 : 1;
    const chipW = Math.ceil(5 * gs) + 4;
    const chipH = Math.ceil(7 * gs) + 3;
    const gx = Math.round(cx - size * 0.49);
    const gy = Math.round(cy - size * 0.49);
    ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
    ctx.fillRect(gx, gy, chipW, chipH);
    ctx.strokeStyle = baseTc.light;
    ctx.lineWidth = 1;
    ctx.strokeRect(gx + 0.5, gy + 0.5, chipW - 1, chipH - 1);
    drawPixelText(ctx, chip, gx + 2, gy + 1.5, gs, '#ffffff', 'left');
  }

  // Subtle '+' healing glyph at top-right
  if (unit.healing && size >= 26) {
    drawPixelText(ctx, '+', cx + size * 0.34, cy - size * 0.48, 1, p.heal, 'center', '#08180c');
  }

  ctx.restore();
}

// ============================================================================
// 3-VIEW ORTHOGRAPHIC TELEMETRY BLUEPRINTS (FRONT / SIDE / TOP-DOWN)
// ============================================================================

function drawBlueprintGrunt(ctx, view, color, accent) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (view === 0) {
    // Front: compact domed bell silhouette with tiny side skirt seams and gun muzzle
    ctx.beginPath();
    ctx.arc(0, -0.02, 0.50, Math.PI, 0);
    ctx.lineTo(0.58, 0.54);
    ctx.lineTo(-0.58, 0.54);
    ctx.closePath();
    ctx.fill();
    // Compact twin biped foot stubs
    ctx.fillRect(-0.52, 0.54, 0.30, 0.16);
    ctx.fillRect(0.22, 0.54, 0.30, 0.16);
    // Visor slit & centered gun bore
    ctx.fillStyle = accent;
    ctx.fillRect(-0.22, -0.32, 0.44, 0.10);
    ctx.beginPath();
    ctx.arc(0, 0.08, 0.13, 0, Math.PI * 2);
    ctx.fill();
    // Side skirt seam ticks
    ctx.fillRect(-0.46, 0.24, 0.08, 0.20);
    ctx.fillRect(0.38, 0.24, 0.08, 0.20);
  } else if (view === 1) {
    // Side: domed bell pod on compact biped legs with long forward barrel (facing right)
    ctx.lineWidth = 0.14;
    ctx.beginPath();
    ctx.moveTo(-0.26, 0.40); ctx.lineTo(-0.36, 0.68);
    ctx.moveTo(0.14, 0.40); ctx.lineTo(0.24, 0.68);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-0.08, -0.02, 0.48, Math.PI, 0);
    ctx.lineTo(0.42, 0.44);
    ctx.lineTo(-0.58, 0.44);
    ctx.closePath();
    ctx.fill();
    // Long straight centered protruding barrel
    ctx.fillRect(0.30, -0.04, 0.60, 0.16);
    ctx.fillStyle = accent;
    ctx.fillRect(0.14, -0.30, 0.20, 0.10);
    ctx.fillRect(0.78, -0.07, 0.12, 0.22);
    ctx.fillRect(-0.46, 0.06, 0.10, 0.26);
  } else {
    // Top-down: round dome + single straight forward barrel (facing up)
    ctx.fillRect(-0.09, -0.88, 0.18, 0.62);
    ctx.beginPath();
    ctx.arc(0, 0.14, 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(-0.12, -0.88, 0.24, 0.10);
    ctx.fillRect(-0.12, -0.22, 0.24, 0.10);
    ctx.beginPath();
    ctx.arc(0, 0.14, 0.18, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlueprintRider(ctx, view, color, accent) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (view === 0) {
    // Front: wide low 4-leg spider silhouette
    ctx.lineWidth = 0.13;
    ctx.beginPath();
    ctx.moveTo(-0.34, 0.06); ctx.lineTo(-0.68, 0.24); ctx.lineTo(-0.84, 0.66);
    ctx.moveTo(0.34, 0.06); ctx.lineTo(0.68, 0.24); ctx.lineTo(0.84, 0.66);
    ctx.moveTo(-0.22, 0.14); ctx.lineTo(-0.42, 0.36); ctx.lineTo(-0.50, 0.66);
    ctx.moveTo(0.22, 0.14); ctx.lineTo(0.42, 0.36); ctx.lineTo(0.50, 0.66);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0.04, 0.42, 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(-0.15, 0.02, 0.08, 0, Math.PI * 2);
    ctx.arc(0.15, 0.02, 0.08, 0, Math.PI * 2);
    ctx.fill();
  } else if (view === 1) {
    // Side: wide low 4-leg spider silhouette (facing right)
    ctx.lineWidth = 0.13;
    ctx.beginPath();
    ctx.moveTo(-0.36, 0.06); ctx.lineTo(-0.66, 0.24); ctx.lineTo(-0.82, 0.66);
    ctx.moveTo(0.36, 0.06); ctx.lineTo(0.66, 0.24); ctx.lineTo(0.82, 0.66);
    ctx.moveTo(-0.18, 0.14); ctx.lineTo(-0.34, 0.36); ctx.lineTo(-0.42, 0.66);
    ctx.moveTo(0.18, 0.14); ctx.lineTo(0.34, 0.36); ctx.lineTo(0.42, 0.66);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0.04, 0.48, 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0.30, 0.02, 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Top-down: X-shaped 4 splayed diagonal legs + central diamond pod (facing up)
    ctx.lineWidth = 0.16;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-0.72, -0.70);
    ctx.moveTo(0, 0); ctx.lineTo(0.72, -0.70);
    ctx.moveTo(0, 0); ctx.lineTo(-0.72, 0.70);
    ctx.moveTo(0, 0); ctx.lineTo(0.72, 0.70);
    ctx.stroke();
    polygon(ctx, [
      [0, -0.46], [0.32, -0.18], [0.32, 0.20], [0, 0.46], [-0.32, 0.20], [-0.32, -0.18],
    ]);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(-0.12, -0.22, 0.075, 0, Math.PI * 2);
    ctx.arc(0.12, -0.22, 0.075, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlueprintBoomer(ctx, view, color, accent) {
  ctx.fillStyle = color;
  if (view === 0) {
    // Front: wide boxy dual-track chassis with sloped boxy turret
    roundRectPath(ctx, -0.84, -0.02, 0.34, 0.72, 0.05);
    ctx.fill();
    roundRectPath(ctx, 0.50, -0.02, 0.34, 0.72, 0.05);
    ctx.fill();
    roundRectPath(ctx, -0.48, 0.02, 0.96, 0.52, 0.04);
    ctx.fill();
    // Sloped boxy rectangular turret
    polygon(ctx, [
      [-0.48, 0.04], [-0.36, -0.46], [0.36, -0.46], [0.48, 0.04],
    ]);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(-0.16, -0.34, 0.32, 0.24);
  } else if (view === 1) {
    // Side: classic sloped tracked SPG/mortar carrier (facing right)
    roundRectPath(ctx, -0.82, 0.24, 1.56, 0.46, 0.16);
    ctx.fill();
    roundRectPath(ctx, -0.72, 0.0, 1.32, 0.26, 0.04);
    ctx.fill();
    // Sloped boxy casemate turret
    polygon(ctx, [
      [-0.64, 0.02], [-0.52, -0.40], [0.22, -0.40], [0.40, 0.02],
    ]);
    ctx.fill();
    // Long heavy elevated artillery cannon
    ctx.save();
    ctx.translate(0.18, -0.26);
    ctx.rotate(-0.34);
    ctx.fillRect(0, -0.11, 0.78, 0.22);
    ctx.fillStyle = accent;
    ctx.fillRect(0.64, -0.16, 0.16, 0.32);
    ctx.restore();
    ctx.fillStyle = accent;
    for (let wx = -0.58; wx <= 0.52; wx += 0.27) {
      ctx.beginPath();
      ctx.arc(wx, 0.47, 0.10, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Top-down: wide rectangular twin-tread hull + boxy turret + long centered barrel (facing up)
    roundRectPath(ctx, -0.80, -0.56, 0.30, 1.24, 0.04);
    ctx.fill();
    roundRectPath(ctx, 0.50, -0.56, 0.30, 1.24, 0.04);
    ctx.fill();
    roundRectPath(ctx, -0.48, -0.48, 0.96, 1.08, 0.04);
    ctx.fill();
    ctx.fillRect(-0.12, -0.92, 0.24, 0.66);
    ctx.fillStyle = accent;
    ctx.fillRect(-0.18, -0.92, 0.36, 0.14);
    ctx.fillRect(-0.26, -0.16, 0.52, 0.44);
  }
}

function drawBlueprintSpy(ctx, view, color, accent) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (view === 0) {
    // Front
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    ctx.moveTo(-0.20, 0.12); ctx.lineTo(-0.52, 0.68);
    ctx.moveTo(0.20, 0.12); ctx.lineTo(0.52, 0.68);
    ctx.moveTo(-0.20, -0.12); ctx.lineTo(-0.58, -0.52);
    ctx.moveTo(0.20, -0.12); ctx.lineTo(0.58, -0.52);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(-0.58, -0.52, 0.16, 0, Math.PI * 2);
    ctx.arc(0.58, -0.52, 0.16, 0, Math.PI * 2);
    ctx.arc(0, 0, 0.11, 0, Math.PI * 2);
    ctx.fill();
  } else if (view === 1) {
    // Side
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    ctx.moveTo(0, 0.12); ctx.lineTo(0.36, 0.68);
    ctx.moveTo(0, 0.12); ctx.lineTo(-0.44, 0.68);
    ctx.moveTo(0, -0.08); ctx.lineTo(0.60, -0.48);
    ctx.moveTo(0, 0); ctx.lineTo(-0.68, -0.06);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0.60, -0.48, 0.15, 0, Math.PI * 2);
    ctx.arc(-0.68, -0.06, 0.12, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Top-down Y shape (facing up)
    ctx.lineWidth = 0.18;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-0.62, -0.64);
    ctx.moveTo(0, 0); ctx.lineTo(0.62, -0.64);
    ctx.moveTo(0, 0); ctx.lineTo(0, 0.76);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(-0.62, -0.64, 0.18, 0, Math.PI * 2);
    ctx.arc(0.62, -0.64, 0.18, 0, Math.PI * 2);
    ctx.arc(0, 0.76, 0.14, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlueprintComcen(ctx, view, color, accent) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  if (view === 0) {
    // Front
    roundRectPath(ctx, -0.76, 0.18, 0.24, 0.52, 0.08);
    ctx.fill();
    roundRectPath(ctx, 0.52, 0.18, 0.24, 0.52, 0.08);
    ctx.fill();
    roundRectPath(ctx, -0.62, -0.18, 1.24, 0.72, 0.10);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -0.20, 0.36, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    // Dish + twin antennae
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(0, -0.56); ctx.lineTo(0, -0.72);
    ctx.arc(0, -0.76, 0.22, 0.3, Math.PI - 0.3);
    ctx.moveTo(-0.48, -0.18); ctx.lineTo(-0.54, -0.82);
    ctx.moveTo(0.48, -0.18); ctx.lineTo(0.54, -0.82);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillRect(-0.42, 0.0, 0.84, 0.18);
  } else if (view === 1) {
    // Side (facing right)
    roundRectPath(ctx, -0.84, 0.32, 1.66, 0.38, 0.16);
    ctx.fill();
    polygon(ctx, [
      [-0.84, -0.16], [0.46, -0.16], [0.82, 0.08], [0.82, 0.34], [-0.84, 0.34],
    ]);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0.0, -0.16, 0.34, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(0, -0.50); ctx.lineTo(0, -0.68);
    ctx.moveTo(-0.18, -0.76); ctx.lineTo(0.18, -0.62);
    ctx.moveTo(-0.68, -0.16); ctx.lineTo(-0.78, -0.82);
    ctx.moveTo(-0.52, -0.16); ctx.lineTo(-0.58, -0.74);
    ctx.stroke();
    ctx.fillStyle = accent;
    polygon(ctx, [[0.38, -0.06], [0.68, 0.10], [0.68, 0.22], [0.38, 0.22]]);
    ctx.fill();
    for (let wx = -0.56; wx <= 0.56; wx += 0.37) {
      ctx.beginPath();
      ctx.arc(wx, 0.51, 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Top-down (facing up: angled front cab, twin tracks, dish, rear antennae)
    roundRectPath(ctx, -0.70, -0.62, 0.18, 1.28, 0.05);
    ctx.fill();
    roundRectPath(ctx, 0.52, -0.62, 0.18, 1.28, 0.05);
    ctx.fill();
    polygon(ctx, [
      [-0.50, -0.48], [-0.34, -0.78], [0.34, -0.78], [0.50, -0.48],
      [0.50, 0.68], [-0.50, 0.68],
    ]);
    ctx.fill();
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(-0.36, 0.68); ctx.lineTo(-0.46, 0.90);
    ctx.moveTo(0.36, 0.68); ctx.lineTo(0.46, 0.90);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillRect(-0.28, -0.62, 0.56, 0.18);
    ctx.beginPath();
    ctx.arc(0, 0.04, 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-0.36, 0.42, 0.20, 0.16);
    ctx.fillRect(0.16, 0.42, 0.20, 0.16);
  }
}

function drawBlueprintDrone(ctx, view, color, accent) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  if (view === 0) {
    // Front
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(-0.78, -0.14); ctx.lineTo(0.78, -0.14);
    ctx.moveTo(-0.88, -0.28); ctx.lineTo(-0.52, -0.28);
    ctx.moveTo(0.52, -0.28); ctx.lineTo(0.88, -0.28);
    ctx.stroke();
    polygon(ctx, [[0, -0.34], [0.42, 0], [0, 0.28], [-0.42, 0]]);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, 0.04, 0.12, 0, Math.PI * 2);
    ctx.fill();
  } else if (view === 1) {
    // Side
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(-0.78, -0.24); ctx.lineTo(-0.34, -0.24);
    ctx.moveTo(0.34, -0.24); ctx.lineTo(0.78, -0.24);
    ctx.stroke();
    polygon(ctx, [[-0.68, 0], [0, -0.22], [0.76, 0.02], [0, 0.20]]);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0.04, 0.24, 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Top-down (facing up)
    ctx.lineWidth = 0.11;
    ctx.beginPath();
    ctx.moveTo(-0.58, -0.58); ctx.lineTo(0.58, 0.58);
    ctx.moveTo(0.58, -0.58); ctx.lineTo(-0.58, 0.58);
    ctx.stroke();
    ctx.lineWidth = 0.07;
    for (const [rx, ry] of [[-0.58, -0.58], [0.58, -0.58], [-0.58, 0.58], [0.58, 0.58]]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 0.22, 0, Math.PI * 2);
      ctx.stroke();
    }
    polygon(ctx, [[0, -0.74], [0.38, 0], [0, 0.68], [-0.38, 0]]);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, -0.06, 0.14, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawUnitBlueprint(ctx, unitType, x, y, width, height, color, accentColor) {
  if (width < 12 || height < 12) return;
  const fg = color || '#fff8e0';
  const ac = accentColor || '#ffd166';
  const labels = ['F', 'S', 'T'];
  const labelH = height >= 42 ? 10 : 0;
  const drawH = Math.max(8, height - labelH);
  const bayW = width / 3;
  const scale = Math.min(bayW * 0.42, drawH * 0.46);

  ctx.save();

  // Faint drafting baseline for Front and Side bays
  ctx.strokeStyle = fg;
  ctx.globalAlpha = 0.24;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const baseY = y + drawH * 0.52 + scale * 0.72;
  ctx.moveTo(x + 8, baseY);
  ctx.lineTo(x + bayW * 2 - 8, baseY);
  // Subtle bay dividers
  ctx.setLineDash([2, 3]);
  ctx.moveTo(Math.round(x + bayW) + 0.5, y + 6);
  ctx.lineTo(Math.round(x + bayW) + 0.5, y + height - 6);
  ctx.moveTo(Math.round(x + bayW * 2) + 0.5, y + 6);
  ctx.lineTo(Math.round(x + bayW * 2) + 0.5, y + height - 6);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  for (let i = 0; i < 3; i += 1) {
    const cx = x + bayW * (i + 0.5);
    const cy = y + drawH * 0.52;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    switch (unitType) {
      case UNIT_TYPE.GRUNT:
        drawBlueprintGrunt(ctx, i, fg, ac);
        break;
      case UNIT_TYPE.RIDER:
        drawBlueprintRider(ctx, i, fg, ac);
        break;
      case UNIT_TYPE.BOOMER:
        drawBlueprintBoomer(ctx, i, fg, ac);
        break;
      case UNIT_TYPE.SPY:
        drawBlueprintSpy(ctx, i, fg, ac);
        break;
      case UNIT_TYPE.COMCEN:
        drawBlueprintComcen(ctx, i, fg, ac);
        break;
      case UNIT_TYPE.DRONE:
        drawBlueprintDrone(ctx, i, fg, ac);
        break;
      default:
        drawBlueprintGrunt(ctx, i, fg, ac);
        break;
    }
    ctx.restore();

    if (labelH > 0) {
      ctx.globalAlpha = 0.58;
      drawPixelText(ctx, labels[i], cx, y + height - 8, 1, fg, 'center');
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();
}
