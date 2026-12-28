// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Retro high-DPI color palettes and crisp 5x7 bitmap pixel font for Modem Wars HD.

export const PALETTES = Object.freeze({
  ega: Object.freeze({
    id: 'ega',
    name: 'DOS EGA',
    bg: '#141920',
    paneVoid: '#1a2029',
    bezel: '#3c4654',
    bezelLight: '#738298',
    bezelDark: '#171c24',

    ground: '#e8e26c',
    groundAlt: '#dfd85d',
    groundGrain: '#c9c144',
    groundLight: '#f4f09a',
    gridLine: 'rgba(64, 56, 18, 0.065)',

    yardLine: 'rgba(68, 54, 16, 0.42)',
    midLine: 'rgba(104, 48, 10, 0.66)',
    yardLabel: 'rgba(54, 42, 12, 0.72)',

    woodsDark: '#215818',
    woodsMid: '#378226',
    woodsLight: '#68bf46',
    woodsRim: '#9be270',
    woodsShadow: 'rgba(24, 44, 10, 0.34)',
    woodsStrategic: '#2f8224',
    woodsStrategicHi: '#58b840',

    hill1: '#d9c450',
    hill1Shade: '#bfa636',
    hill1Stroke: '#8d4c0e',
    hill1Highlight: '#f0e486',
    hill2: '#cca43d',
    hill2Shade: '#ad8327',
    hill2Stroke: '#632f05',
    hill2Highlight: '#e8cf6d',

    riverDeep: '#123ea6',
    river: '#1f5ad8',
    riverLight: '#5690ff',
    riverFoam: '#b0d4ff',
    riverBank: '#baa040',
    riverBankWet: '#8d762b',

    bridgeWood: '#9b6432',
    bridgePlank: '#74451b',
    bridgeHi: '#c88e56',
    bridgeRail: '#3f220b',

    recBase: '#636d7a',
    recPlate: '#9aa5b4',
    recDark: '#303742',
    recGlow: '#48ff96',
    recGlowEnemy: '#ff665c',
    recText: '#112118',

    fogStrategic: 'rgba(26, 28, 20, 0.42)',
    fogTactical: 'rgba(24, 26, 18, 0.43)',
    fogHatch: 'rgba(14, 16, 10, 0.14)',

    friendly: '#1f56d8',
    friendlyDark: '#0b2268',
    friendlyLight: '#6ea8ff',
    friendlyGlow: '#9ef2ff',
    friendlyPip: '#1748cc',
    friendlyPipHi: '#85bcff',

    enemy: '#d4242a',
    enemyDark: '#610a0e',
    enemyLight: '#ff7a75',
    enemyGlow: '#ffe078',
    enemyPip: '#cc1c22',
    enemyPipHi: '#ff8e85',

    unitOutline: '#0f131a',
    unitShadow: 'rgba(16, 18, 10, 0.38)',

    selectOuter: '#0c0f14',
    selectInner: '#ffffff',
    selectAccent: '#fff066',
    viewportOuter: '#0b0e14',
    viewportInner: '#ffffff',

    reticleMove: '#ffffff',
    reticleMoveAlt: '#52f0ff',
    reticleAttack: '#ff3b30',
    reticleMissile: '#ffb020',
    reticleDrone: '#4cff94',
    orderLine: 'rgba(255, 255, 255, 0.82)',
    orderAttackLine: 'rgba(255, 62, 50, 0.88)',
    orderRetreatLine: 'rgba(110, 255, 170, 0.85)',

    setupShade: 'rgba(112, 18, 14, 0.24)',
    setupLine: '#fff478',

    hpBg: '#12151a',
    hpGood: '#48f078',
    hpMid: '#ffc832',
    hpLow: '#ff3b30',
    heal: '#5cff9d',

    pulse: '#8ef2ff',
    pulseCore: '#ffffff',
    bolt: '#ffe860',
    shell: '#262a32',
    shellArc: '#ffad33',
    missile: '#f8fbff',
    missileFlame: '#ff6a00',
    smoke: 'rgba(70, 62, 52, 0.44)',
    blastCore: '#ffffff',
    blastMid: '#ffe24a',
    blastOuter: '#ff4e1a',
    crater: '#594826',
    craterRim: '#a38d42',

    crtBg: '#8a4c00',
    crtBgDeep: '#562b00',
    crtBgGlow: '#a86006',
    crtScanline: 'rgba(28, 12, 0, 0.13)',
    crtBorder: '#261202',
    crtBorderHi: '#d48622',
    crtBox: 'rgba(42, 18, 0, 0.34)',
    crtBoxStroke: 'rgba(255, 214, 130, 0.48)',
    crtText: '#fff4cc',
    crtTextDim: '#f2c774',
    crtTextBright: '#ffffff',
    crtShadow: 'rgba(34, 14, 0, 0.82)',
    crtAccent: '#ffe252',
    crtBlueprint: '#fff9e6',
    crtBlueprintAccent: '#ffcf60',
    crtBarBg: '#3a1c00',
    crtBarGood: '#fff2a6',
    crtBarMid: '#ffad2b',
    crtBarLow: '#ff4238',
    crtBannerBg: '#fff4cc',
    crtBannerText: '#4d2400',
    crtBannerDangerBg: '#ff3b30',
    crtBannerDangerText: '#ffffff',
    crtDestGroupBg: '#a800a8',
    crtDestGroupText: '#ffffff',
    crtDestSingleBg: '#008a20',
    crtDestSingleText: '#ffffff',

    digIn: '#8d4c0e',
    digInHi: '#e09020',
    blitz: '#fff066',
    blitzAlt: '#ff5e52',
    stun: '#52f0ff',
    stunAlt: '#fff066',
    stunFlash: '#ff5e52',
    cloakBracket: '#9ef2ff',

    titleSkyTop: '#060a18',
    titleSkyMid: '#18254c',
    titleSkyHorizon: '#ba4212',
    titleGlow: '#ff9d2e',
    titleRidge: '#1c1824',
    titleGrid: 'rgba(92, 170, 255, 0.34)',
    titleGround: '#16100e',
    titleMech: '#3b4c6b',
    titleMechHi: '#93b6e8',
    titleMechDark: '#121826',
    titleMechAccent: '#ff5232',
    titleLaser: '#7ef4ff',
    titleWordTop: '#fff9cc',
    titleWordMid: '#ffaf24',
    titleWordBot: '#c43210',
    titleWordBevel: '#240a06',
    titleSub: '#ffe8a3',
  }),

  c64: Object.freeze({
    id: 'c64',
    name: 'C64 1988',
    bg: '#000000',
    paneVoid: '#7b7b7b',
    bezel: '#7b7b7b',
    bezelLight: '#b2b2b2',
    bezelDark: '#4a4a4a',

    ground: '#d8e272',
    groundAlt: '#d8e272',
    groundGrain: '#553800',
    groundLight: '#d8e272',
    gridLine: '#d8e272',

    yardLine: '#2e2c9b',
    midLine: '#2e2c9b',
    yardLabel: '#2e2c9b',

    woodsDark: '#553800',
    woodsMid: '#56ac4d',
    woodsLight: '#56ac4d',
    woodsRim: '#a9ff9f',
    woodsShadow: '#4a4a4a',
    woodsStrategic: '#56ac4d',
    woodsStrategicHi: '#a9ff9f',

    hill1: '#d8e272',
    hill1Shade: '#8e5029',
    hill1Stroke: '#553800',
    hill1Highlight: '#d8e272',
    hill2: '#d8e272',
    hill2Shade: '#8e5029',
    hill2Stroke: '#553800',
    hill2Highlight: '#8e5029',

    riverDeep: '#2e2c9b',
    river: '#75cec8',
    riverLight: '#706deb',
    riverFoam: '#ffffff',
    riverBank: '#553800',
    riverBankWet: '#553800',

    bridgeWood: '#8e5029',
    bridgePlank: '#553800',
    bridgeHi: '#b2b2b2',
    bridgeRail: '#000000',

    recBase: '#4a4a4a',
    recPlate: '#7b7b7b',
    recDark: '#000000',
    recGlow: '#a9ff9f',
    recGlowEnemy: '#c46c71',
    recText: '#000000',

    fogStrategic: '#7b7b7b',
    fogTactical: '#7b7b7b',
    fogHatch: '#4a4a4a',

    friendly: '#2e2c9b',
    friendlyDark: '#000000',
    friendlyLight: '#706deb',
    friendlyGlow: '#75cec8',
    friendlyPip: '#2e2c9b',
    friendlyPipHi: '#706deb',

    enemy: '#813338',
    enemyDark: '#000000',
    enemyLight: '#c46c71',
    enemyGlow: '#d8e272',
    enemyPip: '#813338',
    enemyPipHi: '#c46c71',

    unitOutline: '#000000',
    unitShadow: '#000000',

    selectOuter: '#000000',
    selectInner: '#ffffff',
    selectAccent: '#d8e272',
    viewportOuter: '#000000',
    viewportInner: '#ffffff',

    reticleMove: '#ffffff',
    reticleMoveAlt: '#75cec8',
    reticleAttack: '#813338',
    reticleMissile: '#c46c71',
    reticleDrone: '#a9ff9f',
    orderLine: '#ffffff',
    orderAttackLine: '#813338',
    orderRetreatLine: '#a9ff9f',

    setupShade: '#4a4a4a',
    setupLine: '#d8e272',

    hpBg: '#000000',
    hpGood: '#a9ff9f',
    hpMid: '#d8e272',
    hpLow: '#813338',
    heal: '#a9ff9f',

    pulse: '#75cec8',
    pulseCore: '#ffffff',
    bolt: '#d8e272',
    shell: '#000000',
    shellArc: '#8e5029',
    missile: '#ffffff',
    missileFlame: '#c46c71',
    smoke: '#7b7b7b',
    blastCore: '#ffffff',
    blastMid: '#d8e272',
    blastOuter: '#813338',
    crater: '#4a4a4a',
    craterRim: '#553800',

    crtBg: '#8e5029',
    crtBgDeep: '#8e5029',
    crtBgGlow: '#8e5029',
    crtScanline: '#000000',
    crtBorder: '#000000',
    crtBorderHi: '#d8e272',
    crtBox: '#8e5029',
    crtBoxStroke: '#553800',
    crtText: '#d8e272',
    crtTextDim: '#d8e272',
    crtTextBright: '#ffffff',
    crtShadow: '#553800',
    crtAccent: '#d8e272',
    crtBlueprint: '#d8e272',
    crtBlueprintAccent: '#ffffff',
    crtBarBg: '#553800',
    crtBarGood: '#d8e272',
    crtBarMid: '#c46c71',
    crtBarLow: '#813338',
    crtBannerBg: '#d8e272',
    crtBannerText: '#000000',
    crtBannerDangerBg: '#813338',
    crtBannerDangerText: '#ffffff',
    crtDestGroupBg: '#8e3c97',
    crtDestGroupText: '#ffffff',
    crtDestSingleBg: '#56ac4d',
    crtDestSingleText: '#ffffff',

    digIn: '#553800',
    digInHi: '#8e5029',
    blitz: '#d8e272',
    blitzAlt: '#c46c71',
    stun: '#75cec8',
    stunAlt: '#d8e272',
    stunFlash: '#c46c71',
    cloakBracket: '#75cec8',

    titleSkyTop: '#706deb',
    titleSkyMid: '#706deb',
    titleSkyHorizon: '#706deb',
    titleGlow: '#d8e272',
    titleRidge: '#2e2c9b',
    titleGrid: '#553800',
    titleGround: '#56ac4d',
    titleMech: '#7b7b7b',
    titleMechHi: '#b2b2b2',
    titleMechDark: '#4a4a4a',
    titleMechAccent: '#813338',
    titleLaser: '#75cec8',
    titleWordTop: '#d8e272',
    titleWordMid: '#c46c71',
    titleWordBot: '#813338',
    titleWordBevel: '#000000',
    titleSub: '#d8e272',
  }),

  cga: Object.freeze({
    id: 'cga',
    name: 'CGA PAL 1',
    bg: '#09030c',
    paneVoid: '#14061a',
    bezel: '#341242',
    bezelLight: '#55ffff',
    bezelDark: '#100314',

    ground: '#f2f7fa',
    groundAlt: '#e4eef5',
    groundGrain: '#c6dce8',
    groundLight: '#ffffff',
    gridLine: 'rgba(40, 10, 56, 0.06)',

    yardLine: 'rgba(128, 12, 98, 0.38)',
    midLine: 'rgba(168, 8, 124, 0.68)',
    yardLabel: 'rgba(104, 8, 82, 0.78)',

    woodsDark: '#007488',
    woodsMid: '#00b8cc',
    woodsLight: '#4ceef8',
    woodsRim: '#b8ffff',
    woodsShadow: 'rgba(0, 46, 62, 0.30)',
    woodsStrategic: '#00b2c6',
    woodsStrategicHi: '#55ffff',

    hill1: '#f0d6ec',
    hill1Shade: '#dfb2d8',
    hill1Stroke: '#c81496',
    hill1Highlight: '#ffffff',
    hill2: '#e2aeda',
    hill2Shade: '#c97ec0',
    hill2Stroke: '#7a045a',
    hill2Highlight: '#f9e6f6',

    riverDeep: '#004b78',
    river: '#0074a8',
    riverLight: '#35d8f0',
    riverFoam: '#ffffff',
    riverBank: '#c292b8',
    riverBankWet: '#88427a',

    bridgeWood: '#a81482',
    bridgePlank: '#6c0652',
    bridgeHi: '#f486da',
    bridgeRail: '#1e0418',

    recBase: '#422050',
    recPlate: '#c8eef5',
    recDark: '#1a0622',
    recGlow: '#55ffff',
    recGlowEnemy: '#ff55dd',
    recText: '#14041a',

    fogStrategic: 'rgba(30, 10, 38, 0.36)',
    fogTactical: 'rgba(26, 8, 34, 0.36)',
    fogHatch: 'rgba(14, 2, 20, 0.14)',

    friendly: '#005e88',
    friendlyDark: '#002236',
    friendlyLight: '#55ffff',
    friendlyGlow: '#ffffff',
    friendlyPip: '#005078',
    friendlyPipHi: '#55ffff',

    enemy: '#d40088',
    enemyDark: '#4d0030',
    enemyLight: '#ff7ee0',
    enemyGlow: '#ffffff',
    enemyPip: '#cc0082',
    enemyPipHi: '#ff8ae4',

    unitOutline: '#0a020e',
    unitShadow: 'rgba(16, 4, 22, 0.36)',

    selectOuter: '#0a020e',
    selectInner: '#55ffff',
    selectAccent: '#ff55dd',
    viewportOuter: '#0a020e',
    viewportInner: '#ff55dd',

    reticleMove: '#0088a8',
    reticleMoveAlt: '#55ffff',
    reticleAttack: '#e00088',
    reticleMissile: '#ff33bb',
    reticleDrone: '#00d8f0',
    orderLine: 'rgba(0, 128, 168, 0.88)',
    orderAttackLine: 'rgba(224, 0, 136, 0.92)',
    orderRetreatLine: 'rgba(0, 196, 224, 0.90)',

    setupShade: 'rgba(160, 0, 112, 0.22)',
    setupLine: '#ff55dd',

    hpBg: '#0c0210',
    hpGood: '#55ffff',
    hpMid: '#ffffff',
    hpLow: '#ff55dd',
    heal: '#55ffff',

    pulse: '#55ffff',
    pulseCore: '#ffffff',
    bolt: '#ff77e8',
    shell: '#1c0424',
    shellArc: '#ff55dd',
    missile: '#ffffff',
    missileFlame: '#ff33cc',
    smoke: 'rgba(84, 30, 96, 0.38)',
    blastCore: '#ffffff',
    blastMid: '#55ffff',
    blastOuter: '#ff22bb',
    crater: '#4a1842',
    craterRim: '#b868a8',

    crtBg: '#98107c',
    crtBgDeep: '#5c044a',
    crtBgGlow: '#b81a98',
    crtScanline: 'rgba(24, 0, 20, 0.14)',
    crtBorder: '#20021a',
    crtBorderHi: '#ff77e8',
    crtBox: 'rgba(40, 0, 34, 0.36)',
    crtBoxStroke: 'rgba(110, 255, 255, 0.54)',
    crtText: '#ffffff',
    crtTextDim: '#9efcff',
    crtTextBright: '#ffffff',
    crtShadow: 'rgba(32, 0, 26, 0.85)',
    crtAccent: '#55ffff',
    crtBlueprint: '#ffffff',
    crtBlueprintAccent: '#55ffff',
    crtBarBg: '#3c0230',
    crtBarGood: '#55ffff',
    crtBarMid: '#ffffff',
    crtBarLow: '#ff77cc',
    crtBannerBg: '#55ffff',
    crtBannerText: '#2c0024',
    crtBannerDangerBg: '#ffffff',
    crtBannerDangerText: '#8c006e',
    crtDestGroupBg: '#ff55dd',
    crtDestGroupText: '#14041a',
    crtDestSingleBg: '#00a8c0',
    crtDestSingleText: '#ffffff',

    digIn: '#a81482',
    digInHi: '#ff55dd',
    blitz: '#55ffff',
    blitzAlt: '#ff55dd',
    stun: '#55ffff',
    stunAlt: '#ffffff',
    stunFlash: '#ff55dd',
    cloakBracket: '#55ffff',

    titleSkyTop: '#040008',
    titleSkyMid: '#240038',
    titleSkyHorizon: '#a8007e',
    titleGlow: '#ff55dd',
    titleRidge: '#180024',
    titleGrid: 'rgba(85, 255, 255, 0.42)',
    titleGround: '#0a0010',
    titleMech: '#006888',
    titleMechHi: '#55ffff',
    titleMechDark: '#0c0218',
    titleMechAccent: '#ff55dd',
    titleLaser: '#55ffff',
    titleWordTop: '#ffffff',
    titleWordMid: '#55ffff',
    titleWordBot: '#ff55dd',
    titleWordBevel: '#240020',
    titleSub: '#55ffff',
  }),
});

export function getPalette(id) {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(PALETTES, id)) {
    return PALETTES[id];
  }
  return PALETTES.ega;
}

// 5x7 uppercase pixel-block glyphs encoded as 7 5-bit row masks (MSB = leftmost column).
const FONT_5X7 = Object.freeze({
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],

  0: [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  1: [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  2: [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  3: [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  4: [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  5: [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  6: [0x0e, 0x10, 0x1e, 0x11, 0x11, 0x11, 0x0e],
  7: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  8: [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  9: [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x1c],

  ':': [0x00, 0x00, 0x04, 0x00, 0x04, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '/': [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '?': [0x0e, 0x11, 0x01, 0x06, 0x04, 0x00, 0x04],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08],
  "'": [0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '#': [0x0a, 0x0a, 0x1f, 0x0a, 0x1f, 0x0a, 0x0a],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '*': [0x00, 0x15, 0x0e, 0x1f, 0x0e, 0x15, 0x00],
  '>': [0x10, 0x08, 0x04, 0x02, 0x04, 0x08, 0x10],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  _: [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '"': [0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00],
});

export function measurePixelText(text, scale) {
  const str = String(text ?? '');
  if (!str.length) return 0;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return (str.length * 6 - 1) * s;
}

function renderGlyphRun(ctx, upper, startX, startY, s) {
  const pad = s < 2 ? 0.15 : 0.2;
  const cellH = s + pad;
  for (let i = 0; i < upper.length; i += 1) {
    const glyph = FONT_5X7[upper[i]];
    if (!glyph) continue;
    const gx = startX + i * 6 * s;
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row];
      if (!bits) continue;
      const ry = startY + row * s;
      let col = 0;
      while (col < 5) {
        if ((bits & (1 << (4 - col))) !== 0) {
          let run = 1;
          while (col + run < 5 && (bits & (1 << (4 - (col + run)))) !== 0) {
            run += 1;
          }
          ctx.fillRect(gx + col * s, ry, run * s + pad, cellH);
          col += run;
        } else {
          col += 1;
        }
      }
    }
  }
}

export function drawPixelText(ctx, text, x, y, scale, color, align = 'left', shadowColor = null) {
  const upper = String(text ?? '').toUpperCase();
  if (!upper.length) return;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const width = measurePixelText(upper, s);

  let drawX = x;
  if (align === 'center') {
    drawX -= width * 0.5;
  } else if (align === 'right') {
    drawX -= width;
  }
  const rx = Math.round(drawX);
  const ry = Math.round(y);

  if (shadowColor) {
    const off = Math.max(1, Math.round(s * 0.65));
    ctx.fillStyle = shadowColor;
    renderGlyphRun(ctx, upper, rx + off, ry + off, s);
  }
  ctx.fillStyle = color;
  renderGlyphRun(ctx, upper, rx, ry, s);
}
