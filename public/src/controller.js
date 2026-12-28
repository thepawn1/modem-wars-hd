// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Session orchestrator, simulation loop, networking, replay, and UI bindings for Modem Wars HD.

import {
  ACTIONS,
  ALLOWED_CLICKS,
  ALLOWED_COMSPEED,
  ALLOWED_TERPTS,
  CMD,
  CONSOLES,
  DEFAULT_MATCH_CONFIG,
  END_REASONS,
  FILM_INTERVAL_TICKS,
  GRID_H,
  GRID_W,
  GROUPS,
  LIMITS,
  MISSILE_SPEC,
  MSG,
  PALETTE_IDS,
  PHASES,
  RADAR_SPEC,
  SCENARIO_IDS,
  SCENARIOS,
  SNAPSHOT_INTERVAL_TICKS,
  STANCE,
  SUPPORT_TABS,
  TICK_DT,
  TICK_RATE,
  UNIT_SPECS,
  UNIT_TYPE,
} from './constants.js';
import {
  byteLength,
  clamp,
  createRateLimiter,
  encodeEnvelope,
  mapIdToSeed,
  sanitizeCallsign,
  sanitizeRoomCode,
  sanitizeText,
  seedToMapId,
  validateDifficulty,
  validateFilm,
  validateMatchConfig,
  validateSignalingUrl,
} from './protocol.js';
import { generateMap } from './mapgen.js';
import { createSimulation } from './simulation.js';
import { getPalette } from './palettes.js';
import { drawTitleArt } from './sprites.js';
import { createRenderer } from './renderer.js';
import { drawDroneConsole, drawRadarConsole, drawRepairSchematic } from './consoles.js';
import { createAudio } from './audio.js';
import {
  buildIceServers,
  createNullModemTransport,
  createRelayWebRtcTransport,
  createWebRtcManualTransport,
} from './transport.js';
import { createInputController } from './input.js';

const PREFS_KEY = 'mw_hd_prefs_v1';
const EXPECTED_SNAP_MS = SNAPSHOT_INTERVAL_TICKS * TICK_DT * 1000;
const FILM_FRAME_SEC = FILM_INTERVAL_TICKS / TICK_RATE;
const REPLAY_SPEEDS = Object.freeze([1, 2, 4]);
const REPLAY_PERSPECTIVES = Object.freeze(['all', 'blue', 'red']);
const REPAIR_TARGETS = Object.freeze(['energy', 'battle', 'radar', 'drone']);
const CUSTOM_COLS = 7;
const CUSTOM_ROWS = 5;
const CUSTOM_CELL_COUNT = CUSTOM_COLS * CUSTOM_ROWS;
const CUSTOM_STEP = 1.35;
const LAST_QTR_HOLD_MS = 2200;
const MAX_CRATERS = 64;
const MAX_SEEN_PROJECTILES = 1200;
const MAX_PENDING_PINGS = 16;

function randomSeed() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] & 0x01FFFFFF) >>> 0;
}

function loadPrefs() {
  const defaults = {
    palette: 'ega',
    scanlines: true,
    muted: false,
    callsign: 'COMMANDER',
    bridges: false,
    fogShade: true,
  };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      palette: PALETTE_IDS.includes(parsed.palette) ? parsed.palette : 'ega',
      scanlines: typeof parsed.scanlines === 'boolean' ? parsed.scanlines : true,
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
      callsign: sanitizeCallsign(parsed.callsign, 'COMMANDER'),
      bridges: typeof parsed.bridges === 'boolean' ? parsed.bridges : false,
      fogShade: typeof parsed.fogShade === 'boolean' ? parsed.fogShade : true,
    };
  } catch {
    return defaults;
  }
}

function savePrefs(prefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({
      palette: prefs.palette,
      scanlines: Boolean(prefs.scanlines),
      muted: Boolean(prefs.muted),
      callsign: prefs.callsign,
      bridges: Boolean(prefs.bridges),
      fogShade: Boolean(prefs.fogShade),
    }));
  } catch {
    // Storage may be unavailable under opaque origins or private mode.
  }
}

function lerpAngle(a, b, t) {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

function angleDiff(a, b) {
  return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
}

function getSafeComcen(snap, localTeam = 0) {
  const raw = snap && snap.comcen && typeof snap.comcen === 'object' ? snap.comcen : null;
  const sp = snap && snap.specials && typeof snap.specials === 'object' ? snap.specials : {};
  const subs = raw && raw.subsystems && typeof raw.subsystems === 'object' ? raw.subsystems : {};
  const rep = raw && raw.repairProgress && typeof raw.repairProgress === 'object' ? raw.repairProgress : {};
  return {
    alive: raw ? Boolean(raw.alive) : false,
    x: raw && Number.isFinite(raw.x) ? raw.x : GRID_W * 0.5,
    y: raw && Number.isFinite(raw.y) ? raw.y : (localTeam === 0 ? 43 : 5),
    energy: raw && Number.isFinite(raw.energy) ? raw.energy : 0,
    maxEnergy: raw && Number.isFinite(raw.maxEnergy) && raw.maxEnergy > 0 ? raw.maxEnergy : 100,
    stunned: Boolean(raw && raw.stunned),
    stunProgress: raw && Number.isFinite(raw.stunProgress) ? raw.stunProgress : 0,
    subsystems: {
      battle: subs.battle === 'damaged' ? 'damaged' : 'ok',
      radar: subs.radar === 'damaged' ? 'damaged' : 'ok',
      drone: subs.drone === 'damaged' ? 'damaged' : 'ok',
    },
    repairProgress: {
      battle: Number.isFinite(rep.battle) ? rep.battle : 0,
      radar: Number.isFinite(rep.radar) ? rep.radar : 0,
      drone: Number.isFinite(rep.drone) ? rep.drone : 0,
    },
    missiles: raw && Number.isFinite(raw.missiles) ? raw.missiles : (sp.missiles || 0),
    drones: raw && Number.isFinite(raw.drones) ? raw.drones : (sp.drones || 0),
    missileCd: raw && Number.isFinite(raw.missileCd) ? raw.missileCd : (sp.missileCd || 0),
    droneCd: raw && Number.isFinite(raw.droneCd) ? raw.droneCd : (sp.droneCd || 0),
    revealed: Boolean(raw && raw.revealed),
  };
}

function clampToRadarRange(x, y, ccx, ccy, margin = 0.02) {
  const maxR = Math.max(1, RADAR_SPEC.radius - margin);
  let dx = x - ccx;
  let dy = y - ccy;
  const dist = Math.hypot(dx, dy);
  if (dist > maxR && dist > 0) {
    dx = (dx / dist) * maxR;
    dy = (dy / dist) * maxR;
  }
  return {
    x: clamp(ccx + dx, 0.5, GRID_W - 0.5),
    y: clamp(ccy + dy, 0.5, GRID_H - 0.5),
  };
}

function formatUnitShortTag(u) {
  const letter = (UNIT_SPECS[u.type] ? UNIT_SPECS[u.type].label : 'U')[0] || 'U';
  return `${letter}${String(u.num ?? 0).padStart(2, '0')}`;
}

function syncAuxCanvas(canvas) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { cssW: rect.width, cssH: rect.height, dpr };
}

function fitFilmForTransport(film) {
  const maxBytes = LIMITS.MAX_MSG_BYTES - 1024;
  if (byteLength(encodeEnvelope({ t: MSG.FILM, film })) <= maxBytes) {
    return film;
  }
  const src = film.frames;
  if (src.length <= 2) return null;

  const sample = (count) => {
    const out = [];
    const last = src.length - 1;
    for (let i = 0; i < count; i += 1) {
      const idx = i === count - 1 ? last : Math.round((i / (count - 1)) * last);
      out.push(src[idx]);
    }
    return { ...film, frames: out };
  };

  let lo = 2;
  let hi = src.length - 1;
  let best = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = sample(mid);
    if (byteLength(encodeEnvelope({ t: MSG.FILM, film: candidate })) <= maxBytes) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function formatEndReason(reason, won) {
  switch (reason) {
    case END_REASONS.COMCEN_DESTROYED:
      return won ? 'ENEMY COMCEN DESTROYED' : 'FRIENDLY COMCEN DESTROYED';
    case END_REASONS.COMCEN_TOUCHDOWN:
      return won ? 'COMCEN TOUCHDOWN BEYOND ENEMY 75% LINE' : 'ENEMY COMCEN REACHED YOUR 75% LINE';
    case END_REASONS.TIME_EXPIRED:
      return 'MATCH CLOCK EXPIRED (SCORE DECISION)';
    case END_REASONS.FORFEIT:
      return won ? 'OPPONENT FORFEITED THE MATCH' : 'YOU FORFEITED THE MATCH';
    default:
      return 'ENGAGEMENT CONCLUDED';
  }
}

function populateScenarioSelect(selectEl) {
  const opts = [];
  for (let i = 0; i < SCENARIO_IDS.length; i += 1) {
    const sc = SCENARIOS[SCENARIO_IDS[i]];
    const opt = document.createElement('option');
    opt.value = sc.id;
    opt.textContent = sc.name;
    opts.push(opt);
  }
  selectEl.replaceChildren(...opts);
}

function populateClicksSelect(selectEl) {
  const opts = [];
  for (let i = 0; i < ALLOWED_CLICKS.length; i += 1) {
    const c = ALLOWED_CLICKS[i];
    const opt = document.createElement('option');
    opt.value = String(c);
    opt.textContent = `${c} CLICKS (${(c / 10).toFixed(1)}M)`;
    opts.push(opt);
  }
  selectEl.replaceChildren(...opts);
}

function createEmptyBattle() {
  return {
    cameraX: GRID_W * 0.5,
    cameraY: 42.5,
    selectedIds: new Set(),
    primaryUnitId: null,
    selectionIsGroup: false,
    activeGroup: null,
    mode: 'normal',
    activeConsole: CONSOLES.BATTLE,
    supportTab: SUPPORT_TABS.STATS,
    repairTarget: 'battle',
    radarCrosshairWorld: null,
    lastDroneSteerAngle: null,
    wasComcenStunned: false,
    wasDroneAlert: false,
    telemetryMenu: null,
    customGrid: new Array(CUSTOM_CELL_COUNT).fill(null),
    customPickedIdx: -1,
    hoverWorld: null,
    dragBox: null,
    activeEffects: [],
    craters: [],
    seenProjectiles: new Set(),
    prevSnap: null,
    currSnap: null,
    currSnapAt: 0,
    lastSnapTick: -1,
    lastPhase: null,
    lastLocalScore: 0,
    gameoverShown: false,
    forfeitArmed: false,
    miscForfeitArmed: false,
    chatOpen: false,
    tickerText: '',
    lastNoticeAt: 0,
    cycleIndex: 0,
    simAccum: 0,
    lastSentTick: -1,
  };
}

export function createController(dom) {
  const prefs = loadPrefs();
  const audio = createAudio();
  audio.setMuted(prefs.muted);

  const renderer = createRenderer({
    strategicCanvas: dom.strategicCanvas,
    tacticalCanvas: dom.tacticalCanvas,
    telemetryCanvas: dom.telemetryCanvas,
  });
  const titleCtx = dom.titleCanvas.getContext('2d');
  const radarCtx = dom.radarCanvas.getContext('2d');
  const droneCtx = dom.droneCanvas.getContext('2d');
  const repairCtx = dom.repairCanvas.getContext('2d');
  let customCellBtns = [];

  let screen = 'title';
  let activeModal = null;
  let connectTab = 'dial';
  let menuIndex = 0;
  let lastFilm = null;
  let session = null;
  let replay = null;
  let battle = createEmptyBattle();
  let soloSeed = randomSeed();
  let lobbyConfig = { ...DEFAULT_MATCH_CONFIG, bridges: prefs.bridges, seed: randomSeed() };
  let stats = { played: 0, wins: 0, losses: 0 };
  let pingTimer = null;
  let bgHostTimer = null;
  let bgHostLastMs = 0;
  const pendingPings = new Set();
  const localChatLimiter = createRateLimiter(LIMITS.CHAT_RATE_PER_10S, 10000);
  const peerChatLimiter = createRateLimiter(LIMITS.CHAT_RATE_PER_10S, 10000);

  let rafId = null;
  let lastRafMs = 0;
  let titleStartMs = 0;
  let resizeObserver = null;
  let destroyed = false;
  let lastHudSig = '';
  let lastSupportSig = '';
  let lastTmenuSig = '';
  const cleanups = [];

  function listen(target, type, fn) {
    if (!target) return;
    target.addEventListener(type, fn);
    cleanups.push(() => target.removeEventListener(type, fn));
  }

  function applyPrefsToDom() {
    document.documentElement.setAttribute('data-palette', prefs.palette);
    document.documentElement.setAttribute('data-scanlines', prefs.scanlines ? 'on' : 'off');
    const pal = getPalette(prefs.palette);
    dom.menuCallsignVal.textContent = prefs.callsign;
    dom.menuPaletteVal.textContent = pal.name;
    dom.menuScanlinesVal.textContent = prefs.scanlines ? 'ON' : 'OFF';
    dom.menuSfxVal.textContent = prefs.muted ? 'OFF' : 'ON';
    dom.menuBridgesVal.textContent = prefs.bridges ? 'ON' : 'OFF';
    dom.btnMenuBridges.classList.toggle('is-on', Boolean(prefs.bridges));
    dom.miscFogVal.textContent = prefs.fogShade ? 'ON' : 'OFF';
    dom.soloBridges.checked = Boolean(prefs.bridges);
    if (!session || session.role === 'host') {
      lobbyConfig.bridges = Boolean(prefs.bridges);
      dom.stageBridges.checked = Boolean(prefs.bridges);
    }
    dom.btnLedAudio.classList.toggle('is-on', !prefs.muted);
    dom.btnHudCrt.classList.toggle('is-active', prefs.scanlines);
    dom.btnHudSfx.classList.toggle('is-active', !prefs.muted);
    dom.btnHudSfx.textContent = prefs.muted ? 'MUTE' : 'SFX';
    if (document.activeElement !== dom.connectCallsign) {
      dom.connectCallsign.value = prefs.callsign;
    }
    if (document.activeElement !== dom.soloCallsign) {
      dom.soloCallsign.value = prefs.callsign;
    }
  }

  function setMenuStatus(text) {
    dom.menuStatus.textContent = text;
  }

  function setConnectStatus(state, detail) {
    dom.connectStatus.setAttribute('data-state', state || 'idle');
    dom.connectStatus.textContent = detail || 'IDLE.';
    const showCancel = Boolean(
      session
      && session.kind !== 'solo'
      && !session.peerConnected
      && (state === 'waiting' || state === 'connecting'),
    );
    dom.btnConnectReset.hidden = !showCancel;
  }

  function pushTicker(text) {
    const clean = sanitizeText(String(text || ''), 140);
    if (!clean) return;
    battle.tickerText = clean;
    battle.lastNoticeAt = performance.now();
    dom.tickerText.textContent = clean;
  }

  function setBridgesPref(enabled, broadcastHost = true) {
    const next = Boolean(enabled);
    prefs.bridges = next;
    savePrefs(prefs);
    applyPrefsToDom();
    if (broadcastHost && session && session.role === 'host' && session.transport && session.connected) {
      lobbyConfig = { ...lobbyConfig, bridges: next };
      session.transport.send({ t: MSG.CONFIG, config: lobbyConfig });
    }
  }

  function updateFilmMenuState() {
    const hasFilm = Boolean(lastFilm);
    dom.menuFilmTag.textContent = hasFilm ? `${lastFilm.frames.length} FRM` : 'NO FILM';
    dom.menuItems.forEach((btn) => {
      const act = btn.getAttribute('data-menu-action');
      if (act === 'watch-film' || act === 'save-film') {
        btn.classList.toggle('is-disabled', !hasFilm);
      }
    });
    dom.btnGameoverWatch.disabled = !hasFilm;
    dom.btnGameoverSave.disabled = !hasFilm;
    dom.btnGameoverWatch.textContent = hasFilm ? 'WATCH GAME FILM' : 'AWAITING FILM...';
    dom.manualStatsFilm.textContent = hasFilm ? `${lastFilm.frames.length} FRAMES` : 'NONE';
  }

  function updateStatsDom() {
    dom.manualStatsPlayed.textContent = String(stats.played);
    dom.manualStatsWins.textContent = String(stats.wins);
    dom.manualStatsLosses.textContent = String(stats.losses);
  }

  function setScreen(next) {
    screen = next;
    dom.screenTitle.hidden = next !== 'title';
    dom.screenMenu.hidden = next !== 'menu';
    dom.screenBattle.hidden = next !== 'battle';
    input.clearKeys();
    input.clearDrag();
    if (next === 'battle') {
      resizeActiveConsole();
      requestAnimationFrame(() => resizeActiveConsole());
    }
    syncBgHostLoop();
  }

  function openModal(name) {
    activeModal = name;
    dom.modalConnect.hidden = name !== 'connect';
    dom.modalSolo.hidden = name !== 'solo';
    dom.modalManual.hidden = name !== 'manual';
    dom.modalPause.hidden = name !== 'pause';
    dom.modalGameover.hidden = name !== 'gameover';
    input.clearKeys();
    input.clearDrag();
    if (name === 'manual') {
      updateStatsDom();
      updateFilmMenuState();
      dom.manualBody.scrollTop = 0;
    } else if (name === 'pause') {
      battle.forfeitArmed = false;
      dom.pauseForfeitConfirm.hidden = true;
      const canForfeit = Boolean(
        !replay
        && session
        && battle.currSnap
        && battle.currSnap.phase !== PHASES.ENDED,
      );
      dom.btnPauseForfeit.hidden = !canForfeit;
    }
  }

  function closeAllModals() {
    activeModal = null;
    dom.modalConnect.hidden = true;
    dom.modalSolo.hidden = true;
    dom.modalManual.hidden = true;
    dom.modalPause.hidden = true;
    dom.modalGameover.hidden = true;
    input.clearKeys();
  }

  function setConnectTab(tab) {
    connectTab = tab;
    const tabs = [
      ['dial', dom.tabConnectDial, dom.panelConnectDial],
      ['null', dom.tabConnectNull, dom.panelConnectNull],
      ['relay', dom.tabConnectRelay, dom.panelConnectRelay],
    ];
    for (const [id, btn, panel] of tabs) {
      const active = id === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      panel.hidden = !active;
    }
  }

  function setConnectButtonsBusy(busy) {
    dom.btnDialOffer.disabled = busy;
    dom.btnDialAnswer.disabled = busy;
    dom.btnDialConnect.disabled = busy;
    dom.btnNullHost.disabled = busy;
    dom.btnNullJoin.disabled = busy;
    dom.btnRelayHost.disabled = busy;
    dom.btnRelayJoin.disabled = busy;
  }

  function clearConnectFields() {
    dom.dialOfferOut.value = '';
    dom.dialAnswerIn.value = '';
    dom.dialOfferIn.value = '';
    dom.dialAnswerOut.value = '';
    dom.dialOfferIce.textContent = 'HOST: 0  SRFLX: 0  RELAY: 0';
    dom.dialAnswerIce.textContent = 'HOST: 0  SRFLX: 0  RELAY: 0';
    dom.relayRoomOut.value = '';
    dom.connectStaging.hidden = true;
  }

  function stopPingLoop() {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    pendingPings.clear();
  }

  function stopBgHostLoop() {
    if (bgHostTimer !== null) {
      clearInterval(bgHostTimer);
      bgHostTimer = null;
    }
  }

  function stepHostSimulation(dtSec) {
    if (!session || !session.sim || replay) return;
    const pausedSolo = session.kind === 'solo' && activeModal === 'pause';
    if (pausedSolo || session.sim.phase === PHASES.ENDED) return;
    battle.simAccum += dtSec;
    let stepped = false;
    while (battle.simAccum >= TICK_DT) {
      battle.simAccum -= TICK_DT;
      session.sim.step();
      stepped = true;
      if (session.sim.phase === PHASES.ENDED) break;
    }
    if (stepped) {
      flushHostSnapshots(false);
    }
  }

  function syncBgHostLoop() {
    const shouldRun = Boolean(
      !destroyed
      && document.hidden
      && screen === 'battle'
      && !replay
      && session
      && session.kind !== 'solo'
      && session.role === 'host'
      && session.sim
      && session.sim.phase !== PHASES.ENDED,
    );
    if (!shouldRun) {
      stopBgHostLoop();
      return;
    }
    if (bgHostTimer !== null) return;
    bgHostLastMs = performance.now();
    bgHostTimer = setInterval(() => {
      if (
        destroyed
        || !document.hidden
        || screen !== 'battle'
        || replay
        || !session
        || !session.sim
        || session.sim.phase === PHASES.ENDED
      ) {
        stopBgHostLoop();
        return;
      }
      const now = performance.now();
      const dt = clamp((now - bgHostLastMs) / 1000, 0, 1.0);
      bgHostLastMs = now;
      stepHostSimulation(dt);
    }, 100);
  }

  function startPingLoop() {
    stopPingLoop();
    const sendPing = () => {
      if (!session || !session.transport || !session.connected) return;
      const ts = Date.now();
      if (pendingPings.size >= MAX_PENDING_PINGS) {
        const oldest = pendingPings.values().next().value;
        pendingPings.delete(oldest);
      }
      if (session.transport.send({ t: MSG.PING, ts })) {
        pendingPings.add(ts);
      }
      if (performance.now() - session.lastPeerMsgAt > LIMITS.STALE_PEER_MS) {
        session.stale = true;
      }
    };
    sendPing();
    pingTimer = setInterval(sendPing, LIMITS.PING_INTERVAL_MS);
  }

  function teardownSession() {
    stopPingLoop();
    stopBgHostLoop();
    if (session && session.transport) {
      try {
        session.transport.close();
      } catch {
        // Ignore close races.
      }
    }
    session = null;
    setConnectButtonsBusy(false);
    dom.optTurnCred.value = '';
  }

  function readCallsignInput(el) {
    const clean = sanitizeCallsign(el.value, 'COMMANDER');
    prefs.callsign = clean;
    savePrefs(prefs);
    applyPrefsToDom();
    return clean;
  }

  function readIceConfig() {
    return buildIceServers({
      stunEnabled: Boolean(dom.optStunEnabled.checked),
      customStunUrl: dom.optCustomStun.value,
      turnUrl: dom.optTurnUrl.value,
      turnUsername: dom.optTurnUser.value,
      turnCredential: dom.optTurnCred.value,
    });
  }

  function syncLobbyDom() {
    dom.lobbyScenario.value = lobbyConfig.scenario;
    dom.lobbyClicks.value = String(lobbyConfig.clicks);
    dom.stageComspeed.value = String(lobbyConfig.comSpeed);
    dom.stageTerpts.value = String(lobbyConfig.terPts);
    dom.stageBridges.checked = Boolean(lobbyConfig.bridges);
    dom.stageRecyclers.checked = Boolean(lobbyConfig.recyclers);
    if (document.activeElement !== dom.stageMapid) {
      dom.stageMapid.value = seedToMapId(lobbyConfig.seed);
    }
    const sc = SCENARIOS[lobbyConfig.scenario];
    dom.lobbyScenarioDesc.textContent = sc ? sc.description : '';

    if (!session || !session.peerConnected) {
      dom.connectStaging.hidden = true;
      return;
    }
    const isHost = session.role === 'host';
    dom.connectStaging.hidden = false;
    dom.lobbyRoleBadge.textContent = isHost ? 'HOST (BLUE)' : 'GUEST (BLUE)';
    dom.lobbyRoleBadge.setAttribute('data-phase', 'playing');
    const enemyName = isHost ? session.names[1] : session.names[0];
    dom.lobbyOpponentName.textContent = enemyName || 'CONNECTING...';
    dom.lobbyScenario.disabled = !isHost;
    dom.lobbyClicks.disabled = !isHost;
    dom.stageComspeed.disabled = !isHost;
    dom.stageTerpts.disabled = !isHost;
    dom.stageBridges.disabled = !isHost;
    dom.stageRecyclers.disabled = !isHost;
    dom.stageMapid.disabled = !isHost;
    dom.btnStageRand.disabled = !isHost;
    dom.lobbyGuestNote.hidden = isHost;
    dom.btnLobbyStart.hidden = !isHost;
    dom.btnLobbyStart.disabled = !isHost;
  }

  function readStageConfigFromDom(scenarioChanged = false) {
    const scenario = SCENARIOS[dom.lobbyScenario.value] ? dom.lobbyScenario.value : DEFAULT_MATCH_CONFIG.scenario;
    const sc = SCENARIOS[scenario];
    const clicks = scenarioChanged && sc
      ? sc.defaultClicks
      : (ALLOWED_CLICKS.includes(Number(dom.lobbyClicks.value)) ? Number(dom.lobbyClicks.value) : DEFAULT_MATCH_CONFIG.clicks);
    const comSpeed = ALLOWED_COMSPEED.includes(Number(dom.stageComspeed.value))
      ? Number(dom.stageComspeed.value)
      : DEFAULT_MATCH_CONFIG.comSpeed;
    const terPts = ALLOWED_TERPTS.includes(Number(dom.stageTerpts.value))
      ? Number(dom.stageTerpts.value)
      : DEFAULT_MATCH_CONFIG.terPts;
    const bridges = Boolean(dom.stageBridges.checked);
    const recyclers = scenarioChanged && sc ? Boolean(sc.recyclersDefault) : Boolean(dom.stageRecyclers.checked);
    const parsedSeed = mapIdToSeed(dom.stageMapid.value);
    const seed = parsedSeed !== null ? (parsedSeed & 0x01FFFFFF) >>> 0 : lobbyConfig.seed;
    return validateMatchConfig({ scenario, clicks, seed, bridges, recyclers, comSpeed, terPts })
      || { ...DEFAULT_MATCH_CONFIG, seed: lobbyConfig.seed };
  }

  function beginMultiplayerSession(kind, role) {
    teardownSession();
    const callsign = readCallsignInput(dom.connectCallsign);
    const scenario = SCENARIOS[dom.lobbyScenario.value] ? dom.lobbyScenario.value : DEFAULT_MATCH_CONFIG.scenario;
    const clicks = ALLOWED_CLICKS.includes(Number(dom.lobbyClicks.value))
      ? Number(dom.lobbyClicks.value)
      : (SCENARIOS[scenario] ? SCENARIOS[scenario].defaultClicks : DEFAULT_MATCH_CONFIG.clicks);
    const comSpeed = ALLOWED_COMSPEED.includes(Number(dom.stageComspeed.value)) ? Number(dom.stageComspeed.value) : 1;
    const terPts = ALLOWED_TERPTS.includes(Number(dom.stageTerpts.value)) ? Number(dom.stageTerpts.value) : 1;
    lobbyConfig = {
      scenario,
      clicks,
      seed: randomSeed(),
      bridges: Boolean(prefs.bridges),
      recyclers: Boolean(dom.stageRecyclers.checked),
      comSpeed,
      terPts,
    };
    const next = {
      kind,
      role,
      localTeam: role === 'guest' ? 1 : 0,
      flip: role === 'guest',
      transport: null,
      sim: null,
      map: null,
      config: { ...lobbyConfig },
      difficulty: null,
      names: role === 'host' ? [callsign, 'GUEST'] : ['HOST', callsign],
      connected: false,
      peerConnected: false,
      rttMs: null,
      lastPeerMsgAt: performance.now(),
      stale: false,
      rematch: [false, false],
      filmSent: false,
    };
    session = next;
    return { next, callsign };
  }

  function handleTransportState(ownerSession, ev) {
    if (session !== ownerSession) return;
    const state = ev.state;
    const detail = ev.detail || '';
    setConnectStatus(state, detail);

    if (typeof ev.rttMs === 'number') {
      session.rttMs = ev.rttMs;
    }

    if (state === 'connected') {
      session.connected = true;
      session.stale = false;
      session.lastPeerMsgAt = performance.now();
      if (!session.peerConnected) {
        session.peerConnected = true;
        audio.playModemConnect();
        startPingLoop();
        if (session.role === 'guest') {
          session.transport.send({ t: MSG.HELLO, callsign: prefs.callsign });
        } else {
          session.transport.send({
            t: MSG.WELCOME,
            callsign: prefs.callsign,
            config: lobbyConfig,
            hostReady: false,
          });
        }
        syncLobbyDom();
      }
      return;
    }

    if (state === 'closed' || state === 'error') {
      stopPingLoop();
      session.connected = false;
      session.stale = true;
      setConnectButtonsBusy(false);
      if (screen === 'battle' && !replay) {
        audio.playModemDrop();
        pushTicker(detail || 'CARRIER LOST (PEER DISCONNECTED).');
        if (activeModal === 'gameover') {
          updateGameoverRematchDom();
        }
      } else {
        session.peerConnected = false;
        syncLobbyDom();
        audio.playError();
      }
    }
  }

  function handleTransportMessage(ownerSession, env) {
    if (session !== ownerSession) return;
    session.lastPeerMsgAt = performance.now();
    session.stale = false;

    switch (env.t) {
      case MSG.PING:
        session.transport.send({ t: MSG.PONG, ts: env.ts });
        break;

      case MSG.PONG:
        if (pendingPings.has(env.ts)) {
          pendingPings.delete(env.ts);
          session.rttMs = Math.max(0, Math.round(Date.now() - env.ts));
        }
        break;

      case MSG.HELLO:
        if (session.role === 'host') {
          session.names[1] = sanitizeCallsign(env.callsign, 'GUEST');
          session.transport.send({
            t: MSG.WELCOME,
            callsign: prefs.callsign,
            config: lobbyConfig,
            hostReady: false,
          });
          syncLobbyDom();
        }
        break;

      case MSG.WELCOME:
        if (session.role === 'guest') {
          session.names[0] = sanitizeCallsign(env.callsign, 'HOST');
          lobbyConfig = { ...env.config };
          syncLobbyDom();
        }
        break;

      case MSG.CONFIG:
        if (session.role === 'guest') {
          lobbyConfig = { ...env.config };
          syncLobbyDom();
        }
        break;

      case MSG.START_MATCH:
        if (session.role === 'guest') {
          const valid = validateMatchConfig(env.config);
          if (valid) {
            lobbyConfig = { ...valid };
            launchGuestMatch(valid);
          }
        }
        break;

      case MSG.CMD:
        if (session.role === 'host' && session.sim) {
          if (session.sim.applyCommand(1, env.cmd)) {
            flushHostSnapshots(true);
          }
        }
        break;

      case MSG.SNAPSHOT:
        if (session.role === 'guest' && !replay && env.snap.tick >= battle.lastSnapTick) {
          ingestGuestSnapshot(env.snap);
        }
        break;

      case MSG.CHAT:
        if (peerChatLimiter.allow()) {
          const sender = session.names[1 - session.localTeam] || 'OPPONENT';
          pushTicker(`[${sender}]: ${env.text}`);
        }
        break;

      case MSG.FORFEIT:
        if (session.role === 'host' && session.sim && session.sim.phase !== PHASES.ENDED) {
          session.sim.forfeit(1);
          flushHostSnapshots(true);
        }
        break;

      case MSG.REMATCH:
        session.rematch[1 - session.localTeam] = Boolean(env.accept);
        if (activeModal === 'gameover') {
          updateGameoverRematchDom();
        }
        if (session.role === 'host' && session.rematch[0] && session.rematch[1]) {
          startHostMatch({ ...lobbyConfig, seed: randomSeed() });
        }
        break;

      case MSG.FILM:
        if (session.role === 'guest') {
          lastFilm = env.film;
          updateFilmMenuState();
          pushTicker('GAME FILM RECEIVED FROM HOST.');
        }
        break;

      default:
        break;
    }
  }

  function formatIceSummary(c) {
    if (!c) return 'HOST: 0  SRFLX: 0  RELAY: 0';
    return `HOST: ${c.host}  SRFLX: ${c.srflx}  RELAY: ${c.relay}`;
  }

  async function onDialGenerateOffer() {
    audio.unlock();
    audio.playModemDial();
    const { next, callsign } = beginMultiplayerSession('webrtc-manual', 'host');
    clearConnectFields();
    setConnectButtonsBusy(true);
    try {
      const transport = createWebRtcManualTransport({
        role: 'host',
        callsign,
        iceServers: readIceConfig(),
        onMessage: (env) => handleTransportMessage(next, env),
        onState: (ev) => handleTransportState(next, ev),
      });
      next.transport = transport;
      const { dialCode, candidates } = await transport.createOffer();
      if (session !== next) return;
      dom.dialOfferOut.value = dialCode;
      dom.dialOfferIce.textContent = formatIceSummary(candidates);
      dom.btnDialConnect.disabled = false;
      dom.btnDialOffer.disabled = false;
    } catch (err) {
      if (session !== next) return;
      setConnectStatus('error', err && err.message ? err.message : 'FAILED TO CREATE OFFER.');
      setConnectButtonsBusy(false);
      audio.playError();
    }
  }

  async function onDialConnectAnswer() {
    audio.unlock();
    audio.playClick();
    if (!session || session.kind !== 'webrtc-manual' || session.role !== 'host' || !session.transport) {
      setConnectStatus('error', 'GENERATE AN OFFER CODE FIRST.');
      audio.playError();
      return;
    }
    const code = dom.dialAnswerIn.value.trim();
    if (!code) {
      setConnectStatus('error', 'PASTE THE GUEST ANSWER CODE FIRST.');
      audio.playError();
      return;
    }
    const owner = session;
    setConnectButtonsBusy(true);
    try {
      const { remoteCallsign } = await owner.transport.acceptAnswer(code);
      if (session !== owner) return;
      if (remoteCallsign) owner.names[1] = sanitizeCallsign(remoteCallsign, 'GUEST');
      dom.btnDialConnect.disabled = false;
    } catch (err) {
      if (session !== owner) return;
      setConnectStatus('error', err && err.message ? err.message : 'INVALID ANSWER CODE.');
      setConnectButtonsBusy(false);
      audio.playError();
    }
  }

  async function onDialCreateAnswer() {
    audio.unlock();
    audio.playModemDial();
    const offerCode = dom.dialOfferIn.value.trim();
    if (!offerCode) {
      setConnectStatus('error', 'PASTE THE HOST OFFER CODE FIRST.');
      audio.playError();
      return;
    }
    const { next, callsign } = beginMultiplayerSession('webrtc-manual', 'guest');
    dom.dialOfferOut.value = '';
    dom.dialAnswerOut.value = '';
    dom.dialAnswerIce.textContent = 'HOST: 0  SRFLX: 0  RELAY: 0';
    dom.connectStaging.hidden = true;
    setConnectButtonsBusy(true);
    try {
      const transport = createWebRtcManualTransport({
        role: 'guest',
        callsign,
        iceServers: readIceConfig(),
        onMessage: (env) => handleTransportMessage(next, env),
        onState: (ev) => handleTransportState(next, ev),
      });
      next.transport = transport;
      const { dialCode, remoteCallsign, candidates } = await transport.acceptOffer(offerCode);
      if (session !== next) return;
      if (remoteCallsign) next.names[0] = sanitizeCallsign(remoteCallsign, 'HOST');
      dom.dialAnswerOut.value = dialCode;
      dom.dialAnswerIce.textContent = formatIceSummary(candidates);
      dom.btnDialAnswer.disabled = false;
    } catch (err) {
      if (session !== next) return;
      setConnectStatus('error', err && err.message ? err.message : 'FAILED TO PROCESS OFFER.');
      setConnectButtonsBusy(false);
      audio.playError();
    }
  }

  function startNullModem(role) {
    audio.unlock();
    audio.playModemDial();
    const channelName = dom.nullChannelIn.value.trim() || 'MW-LINK-01';
    const { next, callsign } = beginMultiplayerSession('null-modem', role);
    setConnectButtonsBusy(true);
    const transport = createNullModemTransport({
      channelName,
      role,
      callsign,
      onMessage: (env) => handleTransportMessage(next, env),
      onState: (ev) => handleTransportState(next, ev),
    });
    next.transport = transport;
    if (transport.getState() === 'error') {
      setConnectButtonsBusy(false);
    }
  }

  async function startRelay(role) {
    audio.unlock();
    audio.playModemDial();
    const serverUrl = validateSignalingUrl(dom.relayUrlIn.value);
    if (!serverUrl) {
      setConnectStatus('error', 'ENTER A VALID HTTPS OR LOOPBACK HTTP SERVER URL.');
      audio.playError();
      return;
    }
    let roomCode = null;
    if (role === 'guest') {
      roomCode = sanitizeRoomCode(dom.relayRoomIn.value);
      if (!roomCode) {
        setConnectStatus('error', 'ENTER A VALID ROOM CODE (EXAMPLE: ABCD-2345).');
        audio.playError();
        return;
      }
    }
    const { next, callsign } = beginMultiplayerSession('webrtc-relay', role);
    dom.relayRoomOut.value = '';
    setConnectButtonsBusy(true);
    try {
      const transport = createRelayWebRtcTransport({
        role,
        serverUrl,
        roomCode,
        callsign,
        iceServers: readIceConfig(),
        onMessage: (env) => handleTransportMessage(next, env),
        onState: (ev) => handleTransportState(next, ev),
      });
      next.transport = transport;
      if (role === 'host') {
        const res = await transport.hostRoom();
        if (session !== next) return;
        dom.relayRoomOut.value = res.roomCode;
      } else {
        await transport.joinRoom(roomCode);
      }
    } catch (err) {
      if (session !== next) return;
      setConnectStatus('error', err && err.message ? err.message : 'RELAY CONNECTION FAILED.');
      setConnectButtonsBusy(false);
      audio.playError();
    }
  }

  async function copyText(text, sourceEl, label) {
    if (!text) {
      audio.playError();
      return;
    }
    audio.playClick();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        setConnectStatus(session ? session.transport?.getState() || 'idle' : 'idle', `${label} COPIED TO CLIPBOARD.`);
        return;
      }
    } catch {
      // Fallback below.
    }
    if (sourceEl) {
      sourceEl.focus();
      sourceEl.select();
      try {
        document.execCommand('copy');
        setConnectStatus(session ? session.transport?.getState() || 'idle' : 'idle', `${label} SELECTED AND COPIED.`);
        return;
      } catch {
        // Leave selected for manual Ctrl+C.
      }
    }
    setConnectStatus(session ? session.transport?.getState() || 'idle' : 'idle', `PRESS CTRL+C TO COPY ${label}.`);
  }

  function applyConsoleVisibility() {
    const isReplay = Boolean(replay);
    const cur = isReplay ? CONSOLES.BATTLE : battle.activeConsole;
    dom.consoleTabs.hidden = isReplay;
    dom.consoleBattle.hidden = cur !== CONSOLES.BATTLE;
    dom.consoleRadar.hidden = cur !== CONSOLES.RADAR;
    dom.consoleDrone.hidden = cur !== CONSOLES.DRONE;
    dom.consoleSupport.hidden = cur !== CONSOLES.SUPPORT;

    const st = battle.supportTab;
    dom.supViewStats.hidden = st !== SUPPORT_TABS.STATS;
    dom.supViewRepair.hidden = st !== SUPPORT_TABS.REPAIR;
    dom.supViewMisc.hidden = st !== SUPPORT_TABS.MISC;

    const tabs = [
      [CONSOLES.BATTLE, dom.tabConsoleBattle],
      [CONSOLES.RADAR, dom.tabConsoleRadar],
      [CONSOLES.DRONE, dom.tabConsoleDrone],
      [CONSOLES.SUPPORT, dom.tabConsoleSupport],
    ];
    for (let i = 0; i < tabs.length; i += 1) {
      const [id, btn] = tabs[i];
      const active = id === cur;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    const supTabs = [
      [SUPPORT_TABS.STATS, dom.supTabStats],
      [SUPPORT_TABS.REPAIR, dom.supTabRepair],
      [SUPPORT_TABS.MISC, dom.supTabMisc],
    ];
    for (let i = 0; i < supTabs.length; i += 1) {
      const [id, btn] = supTabs[i];
      const active = id === st;
      btn.classList.toggle('is-on', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function resizeActiveConsole() {
    if (screen !== 'battle') return;
    if (replay || battle.activeConsole === CONSOLES.BATTLE) {
      renderer.resize();
    } else if (battle.activeConsole === CONSOLES.RADAR) {
      syncAuxCanvas(dom.radarCanvas);
    } else if (battle.activeConsole === CONSOLES.DRONE) {
      syncAuxCanvas(dom.droneCanvas);
    } else if (battle.activeConsole === CONSOLES.SUPPORT && battle.supportTab === SUPPORT_TABS.REPAIR) {
      syncAuxCanvas(dom.repairCanvas);
    }
  }

  function pickDefaultRepairTarget(cc) {
    if (!cc || cc.stunned) return;
    const cur = battle.repairTarget;
    if (cur === 'energy' && cc.energy < cc.maxEnergy - 0.5) return;
    if ((cur === 'battle' || cur === 'radar' || cur === 'drone') && cc.subsystems[cur] === 'damaged') return;
    if (cc.subsystems.battle === 'damaged') battle.repairTarget = 'battle';
    else if (cc.subsystems.radar === 'damaged') battle.repairTarget = 'radar';
    else if (cc.subsystems.drone === 'damaged') battle.repairTarget = 'drone';
    else if (cc.energy < cc.maxEnergy - 0.5) battle.repairTarget = 'energy';
  }

  function setSupportTab(tab) {
    if (!tab) return;
    battle.supportTab = tab;
    battle.miscForfeitArmed = false;
    dom.miscForfeitConfirm.hidden = true;
    if (tab === SUPPORT_TABS.REPAIR && battle.currSnap) {
      const localTeam = session ? session.localTeam : 0;
      pickDefaultRepairTarget(getSafeComcen(battle.currSnap, localTeam));
    }
    applyConsoleVisibility();
    lastSupportSig = '';
    syncHud();
    if (screen === 'battle' && battle.activeConsole === CONSOLES.SUPPORT && tab === SUPPORT_TABS.REPAIR) {
      renderActiveConsole(performance.now());
      requestAnimationFrame(() => resizeActiveConsole());
    }
  }

  function setConsole(nextConsole, nextSupportTab = null) {
    if (replay) {
      battle.activeConsole = CONSOLES.BATTLE;
      applyConsoleVisibility();
      return;
    }
    const localTeam = session ? session.localTeam : 0;
    const cc = getSafeComcen(battle.currSnap, localTeam);
    const prev = battle.activeConsole;
    battle.activeConsole = nextConsole;

    if (nextConsole !== CONSOLES.BATTLE) {
      battle.mode = 'normal';
      closeTelemetryMenu();
    }
    if (prev === CONSOLES.DRONE && nextConsole !== CONSOLES.DRONE) {
      battle.lastDroneSteerAngle = null;
    }
    if (nextConsole === CONSOLES.RADAR) {
      if (!battle.radarCrosshairWorld) {
        battle.radarCrosshairWorld = { x: cc.x, y: cc.y };
      } else {
        battle.radarCrosshairWorld = clampToRadarRange(
          battle.radarCrosshairWorld.x,
          battle.radarCrosshairWorld.y,
          cc.x,
          cc.y,
          0.02,
        );
      }
      if (!cc.stunned && cc.subsystems.radar === 'ok' && cc.alive) {
        audio.playRadarPing();
      }
    }
    if (nextConsole === CONSOLES.SUPPORT) {
      battle.miscForfeitArmed = false;
      dom.miscForfeitConfirm.hidden = true;
      if (nextSupportTab) {
        battle.supportTab = nextSupportTab;
      } else if (cc.stunned) {
        battle.supportTab = SUPPORT_TABS.REPAIR;
      }
      if (battle.supportTab === SUPPORT_TABS.REPAIR) {
        pickDefaultRepairTarget(cc);
      }
    }

    input.clearKeys();
    input.clearDrag();
    applyConsoleVisibility();
    lastHudSig = '';
    lastSupportSig = '';
    syncHud();
    if (screen === 'battle') {
      resizeActiveConsole();
      renderActiveConsole(performance.now());
      requestAnimationFrame(() => resizeActiveConsole());
    }
  }

  function resetBattleView(localTeam) {
    replay = null;
    battle = createEmptyBattle();
    battle.cameraX = GRID_W * 0.5;
    battle.cameraY = localTeam === 0 ? 42.5 : 5.5;
    localChatLimiter.reset();
    peerChatLimiter.reset();
    renderer.invalidateCache();
    dom.chatInput.hidden = true;
    dom.chatInput.value = '';
    dom.telemetryMenu.hidden = true;
    dom.miscForfeitConfirm.hidden = true;
    applyConsoleVisibility();
    setScreen('battle');
    closeAllModals();
    pushTicker('SETUP PHASE: RIGHT-CLICK TO REPOSITION UNITS BEHIND MIDLINE. PRESS F1 WHEN READY.');
    lastHudSig = '';
    lastSupportSig = '';
    lastTmenuSig = '';
    syncHud();
  }

  function startSoloMatch() {
    audio.unlock();
    audio.playReady();
    teardownSession();
    const callsign = readCallsignInput(dom.soloCallsign);
    const scenario = SCENARIOS[dom.soloScenario.value] ? dom.soloScenario.value : 'scrimmage';
    const clicks = ALLOWED_CLICKS.includes(Number(dom.soloClicks.value))
      ? Number(dom.soloClicks.value)
      : (SCENARIOS[scenario] ? SCENARIOS[scenario].defaultClicks : DEFAULT_MATCH_CONFIG.clicks);
    const difficulty = validateDifficulty(dom.soloDifficulty.value);
    const comSpeed = ALLOWED_COMSPEED.includes(Number(dom.soloComspeed.value)) ? Number(dom.soloComspeed.value) : 1;
    const terPts = ALLOWED_TERPTS.includes(Number(dom.soloTerpts.value)) ? Number(dom.soloTerpts.value) : 1;
    const bridges = Boolean(dom.soloBridges.checked);
    const recyclers = Boolean(dom.soloRecyclers.checked);
    const parsedSeed = mapIdToSeed(dom.soloMapid.value);
    if (parsedSeed !== null) {
      soloSeed = (parsedSeed & 0x01FFFFFF) >>> 0;
    }
    const config = validateMatchConfig({
      scenario,
      clicks,
      seed: soloSeed,
      bridges,
      recyclers,
      comSpeed,
      terPts,
    }) || { ...DEFAULT_MATCH_CONFIG, seed: soloSeed };
    const sim = createSimulation(config, {
      aiTeam: 1,
      aiDifficulty: difficulty,
      names: [callsign, `TRAINER (${difficulty.slice(0, 3).toUpperCase()})`],
      recordFilm: true,
    });
    session = {
      kind: 'solo',
      role: 'host',
      localTeam: 0,
      flip: false,
      transport: null,
      sim,
      map: sim.map,
      config,
      difficulty,
      names: sim.names,
      connected: true,
      peerConnected: false,
      rttMs: null,
      lastPeerMsgAt: performance.now(),
      stale: false,
      rematch: [false, false],
      filmSent: false,
    };
    resetBattleView(0);
    const snap = sim.getSnapshot(0, { consumeEvents: true });
    processLocalSnapshot(snap);
    syncHud();
  }

  function startHostMatch(config) {
    if (!session || session.role !== 'host' || !session.transport) return;
    audio.playReady();
    const valid = validateMatchConfig(config) || { ...DEFAULT_MATCH_CONFIG, seed: randomSeed() };
    lobbyConfig = { ...valid };
    session.config = { ...valid };
    session.rematch = [false, false];
    session.filmSent = false;
    session.names[0] = prefs.callsign;
    const sim = createSimulation(valid, {
      aiTeam: null,
      names: [session.names[0], session.names[1] || 'GUEST'],
      recordFilm: true,
    });
    session.sim = sim;
    session.map = sim.map;
    session.transport.send({ t: MSG.START_MATCH, config: valid });
    resetBattleView(0);
    flushHostSnapshots(true);
    syncBgHostLoop();
  }

  function launchGuestMatch(config) {
    if (!session || session.role !== 'guest') return;
    audio.playReady();
    session.config = { ...config };
    session.map = generateMap(config.scenario, config.seed, {
      bridges: Boolean(config.bridges),
      recyclers: Boolean(config.recyclers),
    });
    session.rematch = [false, false];
    session.filmSent = false;
    session.names[1] = prefs.callsign;
    resetBattleView(1);
    pushTicker('MATCH STARTING. SYNCING BATTLEFIELD FROM HOST...');
  }

  function processSnapshotEvents(snap, localTeam) {
    if (Array.isArray(snap.projectiles)) {
      if (battle.seenProjectiles.size > MAX_SEEN_PROJECTILES) {
        battle.seenProjectiles.clear();
      }
      for (let i = 0; i < snap.projectiles.length; i += 1) {
        const pr = snap.projectiles[i];
        if (!battle.seenProjectiles.has(pr.id)) {
          battle.seenProjectiles.add(pr.id);
          audio.playShot(pr.kind);
        }
      }
    }

    if (Array.isArray(snap.effects)) {
      for (let i = 0; i < snap.effects.length; i += 1) {
        const fx = snap.effects[i];
        battle.activeEffects.push({
          ...fx,
          age: 0,
          duration: fx.kind === 'hit' ? 0.28 : fx.kind === 'ping' ? 0.85 : 0.55,
        });
        if (fx.kind === 'stun') {
          audio.playStun();
        } else if (fx.kind === 'ping' && battle.activeConsole === CONSOLES.RADAR) {
          audio.playRadarPing();
        }
        if (fx.kind === 'blast' || fx.kind === 'kill') {
          audio.playBlast(fx.kind === 'kill' ? Math.max(1.1, fx.r) : fx.r);
          battle.craters.push({
            x: fx.x,
            y: fx.y,
            r: Math.max(0.55, fx.r * 0.44),
            alpha: 0.62,
          });
          if (battle.craters.length > MAX_CRATERS) {
            battle.craters.shift();
          }
        }
      }
    }

    if (Array.isArray(snap.notices)) {
      for (let i = 0; i < snap.notices.length; i += 1) {
        const msg = snap.notices[i];
        pushTicker(msg);
        if (msg.includes('COMCEN UNDER FIRE')) {
          audio.playAlert();
        }
      }
    }

    const cc = getSafeComcen(snap, localTeam);
    if (snap.phase === PHASES.PLAYING && !replay) {
      if (!battle.wasComcenStunned && cc.stunned) {
        audio.playStun();
        setConsole(CONSOLES.SUPPORT, SUPPORT_TABS.REPAIR);
        pushTicker('COMCEN STUNNED! REPAIR SYSTEMS!');
      }
      const alertNow = Boolean(snap.droneAlert);
      if (!battle.wasDroneAlert && alertNow) {
        audio.playDroneAlert();
      }
      battle.wasComcenStunned = cc.stunned;
      battle.wasDroneAlert = alertNow;
    } else {
      battle.wasComcenStunned = false;
      battle.wasDroneAlert = false;
    }

    if (!snap.activeDrone) {
      battle.lastDroneSteerAngle = null;
    }

    const myScore = snap.scores[localTeam] || 0;
    if (myScore > battle.lastLocalScore && battle.lastPhase === PHASES.PLAYING) {
      audio.playScore();
    }
    battle.lastLocalScore = myScore;

    if (battle.lastPhase !== snap.phase) {
      if (battle.lastPhase === PHASES.SETUP && snap.phase === PHASES.PLAYING) {
        audio.playReady();
      }
      if (snap.phase === PHASES.ENDED && !battle.gameoverShown) {
        battle.gameoverShown = true;
        handleMatchEnded(snap);
      }
      battle.lastPhase = snap.phase;
    }

    // Prune dead unit IDs from selection.
    if (battle.selectedIds.size > 0) {
      const alive = new Set();
      for (let i = 0; i < snap.units.length; i += 1) alive.add(snap.units[i].id);
      for (const id of battle.selectedIds) {
        if (!alive.has(id)) battle.selectedIds.delete(id);
      }
      if (battle.primaryUnitId !== null && !alive.has(battle.primaryUnitId)) {
        battle.primaryUnitId = battle.selectedIds.size > 0 ? battle.selectedIds.values().next().value : null;
      }
      updateSelectionGroupMeta(snap.units, localTeam);
    }
  }

  function processLocalSnapshot(snap) {
    battle.prevSnap = battle.currSnap || snap;
    battle.currSnap = snap;
    battle.currSnapAt = performance.now();
    battle.lastSnapTick = snap.tick;
    processSnapshotEvents(snap, session ? session.localTeam : 0);
  }

  function ingestGuestSnapshot(snap) {
    battle.prevSnap = battle.currSnap || snap;
    battle.currSnap = snap;
    battle.currSnapAt = performance.now();
    battle.lastSnapTick = snap.tick;
    processSnapshotEvents(snap, 1);
    syncHud();
  }

  function flushHostSnapshots(forceRemote = false) {
    if (!session || !session.sim) return;
    const localSnap = session.sim.getSnapshot(0, { consumeEvents: true });
    processLocalSnapshot(localSnap);
    if (
      session.transport
      && session.connected
      && (forceRemote || session.sim.tick - battle.lastSentTick >= SNAPSHOT_INTERVAL_TICKS || localSnap.phase === PHASES.ENDED)
    ) {
      battle.lastSentTick = session.sim.tick;
      const guestSnap = session.sim.getSnapshot(1, { consumeEvents: true });
      session.transport.send({ t: MSG.SNAPSHOT, snap: guestSnap });
    }
    syncHud();
  }

  function handleMatchEnded(snap) {
    if (!session) return;
    const localTeam = session.localTeam;
    const enemyTeam = 1 - localTeam;
    const won = snap.winner === localTeam;
    const draw = snap.winner === null;

    stats.played += 1;
    if (won) stats.wins += 1;
    else if (!draw) stats.losses += 1;

    if (won) audio.playVictory();
    else audio.playDefeat();

    if (session.sim) {
      lastFilm = session.sim.getGameFilm();
      if (session.transport && session.connected && !session.filmSent) {
        session.filmSent = true;
        const fitted = fitFilmForTransport(lastFilm);
        if (fitted) {
          session.transport.send({ t: MSG.FILM, film: fitted });
        }
      }
    }

    dom.gameoverTitle.textContent = draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    dom.gameoverReason.textContent = formatEndReason(snap.endReason, won);
    dom.gameoverBlueName.textContent = session.names[localTeam] || 'YOU';
    dom.gameoverBlueScore.textContent = String(snap.scores[localTeam] || 0).padStart(3, '0');
    dom.gameoverRedName.textContent = session.names[enemyTeam] || 'OPPONENT';
    dom.gameoverRedScore.textContent = String(snap.scores[enemyTeam] || 0).padStart(3, '0');
    updateFilmMenuState();
    updateGameoverRematchDom();
    battle.mode = 'normal';
    closeTelemetryMenu();
    stopBgHostLoop();
    openModal('gameover');
  }

  function updateGameoverRematchDom() {
    if (!session || session.kind === 'solo') {
      dom.gameoverRematchStatus.textContent = '';
      dom.btnGameoverRematch.disabled = false;
      dom.btnGameoverRematch.textContent = 'REMATCH';
      return;
    }
    if (!session.connected) {
      dom.gameoverRematchStatus.textContent = 'CARRIER LOST. RETURN TO MAIN MENU TO RECONNECT.';
      dom.btnGameoverRematch.disabled = true;
      dom.btnGameoverRematch.textContent = 'DISCONNECTED';
      return;
    }
    const mine = session.rematch[session.localTeam];
    const theirs = session.rematch[1 - session.localTeam];
    if (mine && !theirs) {
      dom.gameoverRematchStatus.textContent = 'REMATCH REQUESTED. WAITING FOR OPPONENT...';
      dom.btnGameoverRematch.disabled = true;
      dom.btnGameoverRematch.textContent = 'WAITING...';
    } else if (!mine && theirs) {
      dom.gameoverRematchStatus.textContent = 'OPPONENT REQUESTED A REMATCH!';
      dom.btnGameoverRematch.disabled = false;
      dom.btnGameoverRematch.textContent = 'ACCEPT REMATCH';
    } else {
      dom.gameoverRematchStatus.textContent = 'PRESS REMATCH TO PLAY AGAIN ON A FRESH MAP.';
      dom.btnGameoverRematch.disabled = false;
      dom.btnGameoverRematch.textContent = 'REMATCH';
    }
  }

  function sendCommand(cmd) {
    if (!session || replay) return false;
    if (session.sim) {
      const ok = session.sim.applyCommand(0, cmd);
      if (ok) {
        flushHostSnapshots(cmd.type === CMD.SETUP_READY || cmd.type === CMD.SETUP_MOVE);
      }
      return ok;
    }
    if (session.transport && session.connected) {
      return session.transport.send({ t: MSG.CMD, cmd });
    }
    return false;
  }

  function getSelectedFriendlyUnits() {
    if (!battle.currSnap || !session) return [];
    const out = [];
    const units = battle.currSnap.units;
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.team === session.localTeam && battle.selectedIds.has(u.id)) {
        out.push(u);
      }
    }
    return out;
  }

  function findFriendlyComCen() {
    if (!battle.currSnap) return null;
    const team = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
    return battle.currSnap.units.find((u) => u.team === team && u.type === UNIT_TYPE.COMCEN) || null;
  }

  function updateSelectionGroupMeta(units, team) {
    if (!Array.isArray(units) || battle.selectedIds.size === 0) {
      battle.selectionIsGroup = false;
      battle.activeGroup = null;
      if (battle.telemetryMenu) closeTelemetryMenu();
      return;
    }
    const friendly = units.filter((u) => u.team === team && battle.selectedIds.has(u.id));
    if (friendly.length === 0) {
      battle.selectionIsGroup = false;
      battle.activeGroup = null;
      if (battle.telemetryMenu) closeTelemetryMenu();
      return;
    }
    if (battle.selectionIsGroup && battle.activeGroup) {
      const stillInGroup = friendly.some((u) => u.group === battle.activeGroup);
      if (stillInGroup) return;
      battle.selectionIsGroup = false;
    }
    let shared = friendly[0].group || null;
    if (shared !== null) {
      for (let i = 1; i < friendly.length; i += 1) {
        if (friendly[i].group !== shared) {
          shared = null;
          break;
        }
      }
    }
    battle.activeGroup = shared;
  }

  function closeTelemetryMenu() {
    battle.telemetryMenu = null;
    battle.customPickedIdx = -1;
    dom.telemetryMenu.hidden = true;
    lastTmenuSig = '';
  }

  function getGroupAliveMembers(group) {
    if (!battle.currSnap || !session || !group) return [];
    return battle.currSnap.units
      .filter((u) => u.team === session.localTeam && u.group === group && u.type !== UNIT_TYPE.DRONE)
      .sort((a, b) => a.num - b.num);
  }

  function buildCustomGridCells() {
    const btns = [];
    for (let i = 0; i < CUSTOM_CELL_COUNT; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tmenu-cell';
      btn.setAttribute('data-cell-idx', String(i));
      const row = Math.floor(i / CUSTOM_COLS) - 2;
      const col = (i % CUSTOM_COLS) - 3;
      btn.setAttribute('aria-label', `Column ${col}, Row ${row}`);
      if (col === 0 && row === 0) btn.classList.add('is-center');
      btns.push(btn);
    }
    dom.tmenuCustomGrid.replaceChildren(...btns);
    customCellBtns = btns;
    for (let i = 0; i < btns.length; i += 1) {
      const idx = i;
      listen(btns[idx], 'click', () => onCustomCellClick(idx));
    }
  }

  function renderCustomGridDom() {
    for (let i = 0; i < customCellBtns.length; i += 1) {
      const btn = customCellBtns[i];
      const item = battle.customGrid[i];
      btn.textContent = item ? item.label : '';
      btn.classList.toggle('is-occupied', Boolean(item));
      btn.classList.toggle('is-picked', i === battle.customPickedIdx);
    }
    if (battle.customPickedIdx >= 0 && battle.customGrid[battle.customPickedIdx]) {
      dom.tmenuCustomHint.textContent = `MOVE ${battle.customGrid[battle.customPickedIdx].label}`;
    } else {
      dom.tmenuCustomHint.textContent = 'PICK UNIT / CELL';
    }
  }

  function openCustomEditor() {
    const group = battle.activeGroup;
    if (!group || !session) return;
    const members = getGroupAliveMembers(group).slice(0, LIMITS.CUSTOM_SLOT_MAX);
    if (members.length === 0) return;
    const grid = new Array(CUSTOM_CELL_COUNT).fill(null);
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < members.length; i += 1) {
      cx += members[i].x;
      cy += members[i].y;
    }
    cx /= members.length;
    cy /= members.length;
    const sign = session.flip ? -1 : 1;

    for (let i = 0; i < members.length; i += 1) {
      const u = members[i];
      const vx = ((u.x - cx) * sign) / CUSTOM_STEP;
      const vy = ((u.y - cy) * sign) / CUSTOM_STEP;
      let bestIdx = -1;
      let bestD2 = Infinity;
      for (let r = 0; r < CUSTOM_ROWS; r += 1) {
        const gy = r - 2;
        for (let c = 0; c < CUSTOM_COLS; c += 1) {
          const idx = r * CUSTOM_COLS + c;
          if (grid[idx] !== null) continue;
          const gx = c - 3;
          const d2 = (gx - vx) * (gx - vx) + (gy - vy) * (gy - vy);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
        }
      }
      if (bestIdx !== -1) {
        grid[bestIdx] = { id: u.id, label: formatUnitShortTag(u) };
      }
    }
    battle.customGrid = grid;
    battle.customPickedIdx = -1;
    battle.telemetryMenu = 'custom';
    lastTmenuSig = '';
    renderCustomGridDom();
    syncTelemetryMenu();
  }

  function onCustomCellClick(idx) {
    if (battle.telemetryMenu !== 'custom') return;
    const picked = battle.customPickedIdx;
    if (picked === -1) {
      if (battle.customGrid[idx] !== null) {
        battle.customPickedIdx = idx;
        audio.playClick();
        renderCustomGridDom();
      }
      return;
    }
    if (picked === idx) {
      battle.customPickedIdx = -1;
      audio.playClick();
      renderCustomGridDom();
      return;
    }
    const tmp = battle.customGrid[idx];
    battle.customGrid[idx] = battle.customGrid[picked];
    battle.customGrid[picked] = tmp;
    battle.customPickedIdx = -1;
    audio.playSelect();
    renderCustomGridDom();
  }

  function saveCustomFormation() {
    if (!session || !battle.activeGroup) return;
    const sign = session.flip ? -1 : 1;
    const slots = [];
    for (let i = 0; i < battle.customGrid.length; i += 1) {
      const item = battle.customGrid[i];
      if (!item) continue;
      const col = (i % CUSTOM_COLS) - 3;
      const row = Math.floor(i / CUSTOM_COLS) - 2;
      slots.push({
        id: item.id,
        dx: col * CUSTOM_STEP * sign,
        dy: row * CUSTOM_STEP * sign,
      });
    }
    if (slots.length === 0) return;
    if (sendCommand({ type: CMD.FORMATION, group: battle.activeGroup, op: 'custom', slots: slots.slice(0, LIMITS.CUSTOM_SLOT_MAX) })) {
      audio.playOrder();
      pushTicker(`CUSTOM FORMATION APPLIED TO ${battle.activeGroup}.`);
      closeTelemetryMenu();
    } else {
      audio.playError();
    }
  }

  function toggleGroupMenu() {
    if (replay || !session || !battle.currSnap || battle.activeConsole !== CONSOLES.BATTLE) return;
    if (battle.currSnap.phase === PHASES.ENDED) return;
    if (battle.telemetryMenu) {
      audio.playClick();
      closeTelemetryMenu();
      return;
    }
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0) {
      audio.playError();
      pushTicker('SELECT A GROUP OR UNIT FIRST.');
      return;
    }
    battle.mode = 'normal';
    const primary = sel.find((u) => u.id === battle.primaryUnitId) || sel[0];
    if (battle.activeGroup && getGroupAliveMembers(battle.activeGroup).length > 0) {
      battle.telemetryMenu = 'group';
    } else if (primary && primary.group && getGroupAliveMembers(primary.group).length > 0) {
      battle.activeGroup = primary.group;
      battle.telemetryMenu = 'group';
    } else {
      battle.activeGroup = null;
      battle.telemetryMenu = 'membership';
    }
    audio.playGroupMenu();
    lastTmenuSig = '';
    syncTelemetryMenu();
  }

  function toggleGroupOption(option) {
    if (!battle.activeGroup) return;
    const members = getGroupAliveMembers(battle.activeGroup);
    if (members.length === 0) return;
    let enabled = true;
    if (option === 'cloak') {
      enabled = !members.some((u) => u.cloaked);
    } else if (option === 'dig_in') {
      enabled = !members.some((u) => u.stance === STANCE.DUG_IN || u.stance === STANCE.DIGGING);
    } else if (option === 'blitz') {
      enabled = !members.some((u) => u.stance === STANCE.BLITZ);
    }
    if (sendCommand({ type: CMD.GROUP_OPTION, group: battle.activeGroup, option, enabled })) {
      audio.playOrder();
      lastTmenuSig = '';
      syncTelemetryMenu();
    } else {
      audio.playError();
    }
  }

  function issueFormationOp(op) {
    if (!battle.activeGroup) return;
    if (sendCommand({ type: CMD.FORMATION, group: battle.activeGroup, op })) {
      audio.playOrder();
      pushTicker(`${battle.activeGroup}: ${op.replace('_', ' ').toUpperCase()}.`);
      closeTelemetryMenu();
    } else {
      audio.playError();
    }
  }

  function triggerDirectUnit() {
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0 || !battle.currSnap) return;
    const primary = sel.find((u) => u.id === battle.primaryUnitId) || sel[0];
    battle.selectedIds = new Set([primary.id]);
    battle.primaryUnitId = primary.id;
    battle.selectionIsGroup = false;
    battle.activeGroup = primary.group || null;
    closeTelemetryMenu();
    if (battle.currSnap.phase === PHASES.PLAYING) {
      battle.mode = 'dest';
      pushTicker(`DIRECT UNIT: ${formatUnitShortTag(primary)} - SELECT DESTINATION.`);
    } else {
      pushTicker(`DIRECT UNIT: ${formatUnitShortTag(primary)} - RIGHT-CLICK TO PLACE.`);
    }
    audio.playSelect();
  }

  function syncTelemetryMenu() {
    const sub = battle.telemetryMenu;
    if (!sub || replay || battle.activeConsole !== CONSOLES.BATTLE || !battle.currSnap || !session) {
      if (!dom.telemetryMenu.hidden) dom.telemetryMenu.hidden = true;
      return;
    }
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0 || battle.currSnap.phase === PHASES.ENDED) {
      closeTelemetryMenu();
      return;
    }
    const group = battle.activeGroup;
    const members = group ? getGroupAliveMembers(group) : [];
    const effectiveSub = (sub === 'group' || sub === 'formation' || sub === 'custom') && members.length === 0
      ? 'membership'
      : sub;
    if (effectiveSub !== sub) battle.telemetryMenu = effectiveSub;

    const isSetup = battle.currSnap.phase === PHASES.SETUP;
    const cloaked = members.some((u) => u.cloaked);
    const dugIn = members.some((u) => u.stance === STANCE.DUG_IN || u.stance === STANCE.DIGGING);
    const blitz = members.some((u) => u.stance === STANCE.BLITZ);
    const canCloak = members.some((u) => UNIT_SPECS[u.type] && UNIT_SPECS[u.type].canCloak);
    const canDig = members.some((u) => UNIT_SPECS[u.type] && UNIT_SPECS[u.type].canDigIn);
    const canBlitz = !isSetup && members.some((u) => UNIT_SPECS[u.type] && UNIT_SPECS[u.type].canBlitz);
    const primary = sel.find((u) => u.id === battle.primaryUnitId) || sel[0];

    const sig = [
      effectiveSub, group || '', members.length, sel.length, primary ? primary.id : 0,
      isSetup, cloaked, dugIn, blitz, canCloak, canDig, canBlitz,
    ].join('|');
    if (sig === lastTmenuSig) return;
    lastTmenuSig = sig;

    dom.telemetryMenu.hidden = false;
    dom.tmenuGroup.hidden = effectiveSub !== 'group';
    dom.tmenuFormation.hidden = effectiveSub !== 'formation';
    dom.tmenuCustom.hidden = effectiveSub !== 'custom';
    dom.tmenuMembership.hidden = effectiveSub !== 'membership';

    if (effectiveSub === 'group') {
      dom.tmenuGroupName.textContent = `GROUP: ${group}`;
      dom.btnTmCloak.textContent = cloaked ? 'CLOAKING ON' : 'CLOAKING OFF';
      dom.btnTmCloak.classList.toggle('is-on', cloaked);
      dom.btnTmCloak.disabled = !canCloak;
      dom.btnTmDig.textContent = dugIn ? 'EXIT DIG IN' : 'DIG IN';
      dom.btnTmDig.classList.toggle('is-on', dugIn);
      dom.btnTmDig.disabled = !canDig;
      dom.btnTmBlitz.textContent = blitz ? 'BLITZ OFF' : 'SET BLITZ';
      dom.btnTmBlitz.classList.toggle('is-on', blitz);
      dom.btnTmBlitz.disabled = !canBlitz;
    } else if (effectiveSub === 'formation') {
      dom.tmenuFormName.textContent = `GROUP: ${group}`;
    } else if (effectiveSub === 'membership') {
      dom.tmenuMemSub.textContent = sel.length === 1 && primary
        ? `${UNIT_SPECS[primary.type].label} ${String(primary.num).padStart(2, '0')}`
        : `${sel.length} UNITS`;
      dom.tmenuGroupBtns.forEach((btn) => {
        const g = btn.getAttribute('data-group');
        btn.classList.toggle('is-on', Boolean(group && g === group));
      });
    }
  }

  function moveCamera(x, y) {
    battle.cameraX = clamp(x, 0, GRID_W);
    battle.cameraY = clamp(y, 0, GRID_H);
  }

  function centerOnComCen() {
    if (!replay && battle.activeConsole !== CONSOLES.BATTLE) {
      setConsole(CONSOLES.BATTLE);
    }
    const cc = findFriendlyComCen();
    if (cc) {
      moveCamera(cc.x, cc.y);
      battle.selectedIds = new Set([cc.id]);
      battle.primaryUnitId = cc.id;
      battle.selectionIsGroup = false;
      battle.activeGroup = cc.group || null;
      audio.playSelect();
    }
  }

  function setMode(nextMode) {
    if (replay || !session || !battle.currSnap || battle.currSnap.phase !== PHASES.PLAYING) {
      battle.mode = 'normal';
      return;
    }
    if ((nextMode === 'dest' || nextMode === 'attack') && getSelectedFriendlyUnits().length === 0) {
      audio.playError();
      pushTicker('SELECT AT LEAST ONE FRIENDLY UNIT FIRST.');
      return;
    }
    closeTelemetryMenu();
    battle.mode = battle.mode === nextMode ? 'normal' : nextMode;
    audio.playClick();
  }

  function buildOrderGroupMeta() {
    return {
      group: battle.selectionIsGroup ? battle.activeGroup : null,
      directUnit: !battle.selectionIsGroup,
    };
  }

  function issueHold() {
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0) return;
    if (sendCommand({ type: CMD.ORDER, unitIds: sel.map((u) => u.id), action: ACTIONS.HOLD, ...buildOrderGroupMeta() })) {
      battle.mode = 'normal';
      audio.playOrder();
      pushTicker(`HOLD ORDER SENT TO ${sel.length} UNIT(S).`);
    }
  }

  function issueRetreat() {
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0) return;
    if (sendCommand({ type: CMD.ORDER, unitIds: sel.map((u) => u.id), action: ACTIONS.RETREAT, ...buildOrderGroupMeta() })) {
      battle.mode = 'normal';
      audio.playOrder();
      pushTicker(`FALLING BACK ${sel.length} UNIT(S) TO BASE.`);
    }
  }

  function fireRadarMissile(targetWorld = null) {
    if (replay || !session || !battle.currSnap) return;
    if (battle.currSnap.phase !== PHASES.PLAYING) {
      audio.playError();
      pushTicker('WEAPONS LOCKED DURING SETUP. PRESS F1 WHEN READY.');
      return;
    }
    const cc = getSafeComcen(battle.currSnap, session.localTeam);
    if (!cc.alive || cc.stunned || cc.subsystems.radar === 'damaged') {
      audio.playError();
      pushTicker('RADAR OFFLINE. REPAIR IN F4.');
      return;
    }
    if (cc.missiles <= 0 || cc.missileCd > 0.05) {
      audio.playError();
      pushTicker(cc.missiles <= 0 ? 'NO MISSILES REMAINING.' : 'MISSILE LAUNCHER RELOADING.');
      return;
    }
    const raw = targetWorld || battle.radarCrosshairWorld || { x: cc.x, y: cc.y };
    const clamped = clampToRadarRange(raw.x, raw.y, cc.x, cc.y, 0.02);
    battle.radarCrosshairWorld = clamped;
    if (Math.hypot(clamped.x - cc.x, clamped.y - cc.y) > MISSILE_SPEC.range + 1e-6) {
      audio.playError();
      return;
    }
    if (sendCommand({ type: CMD.LAUNCH_MISSILE, x: clamped.x, y: clamped.y })) {
      audio.playOrder();
    } else {
      audio.playError();
    }
  }

  function launchDrone() {
    if (replay || !session || !battle.currSnap) return;
    if (battle.currSnap.phase !== PHASES.PLAYING) {
      audio.playError();
      pushTicker('WEAPONS LOCKED DURING SETUP. PRESS F1 WHEN READY.');
      return;
    }
    const cc = getSafeComcen(battle.currSnap, session.localTeam);
    if (!cc.alive || cc.stunned || cc.subsystems.drone === 'damaged') {
      audio.playError();
      pushTicker('DRONE SYSTEM OFFLINE. REPAIR IN F4.');
      return;
    }
    if (battle.currSnap.activeDrone) return;
    if (cc.drones <= 0 || cc.droneCd > 0.05) {
      audio.playError();
      pushTicker(cc.drones <= 0 ? 'NO DRONES REMAINING.' : 'DRONE BAY RECHARGING.');
      return;
    }
    const angle = session.localTeam === 0 ? -Math.PI / 2 : Math.PI / 2;
    if (sendCommand({ type: CMD.LAUNCH_DRONE, angle })) {
      battle.lastDroneSteerAngle = angle;
      audio.playOrder();
    } else {
      audio.playError();
    }
  }

  function strikeDrone() {
    if (replay || !session || !battle.currSnap || battle.currSnap.phase !== PHASES.PLAYING) return;
    if (!battle.currSnap.activeDrone) return;
    if (sendCommand({ type: CMD.DETONATE_DRONE })) {
      battle.lastDroneSteerAngle = null;
      audio.playOrder();
    }
  }

  function triggerDrone() {
    if (battle.currSnap && battle.currSnap.activeDrone) {
      strikeDrone();
    } else {
      launchDrone();
    }
  }

  function issueDroneAction() {
    if (battle.activeConsole === CONSOLES.DRONE && battle.currSnap && battle.currSnap.activeDrone) {
      strikeDrone();
      return;
    }
    audio.playClick();
    setConsole(CONSOLES.DRONE);
  }

  function sendRepairPulse(target) {
    if (replay || !session || !battle.currSnap) return;
    const cc = getSafeComcen(battle.currSnap, session.localTeam);
    if (cc.stunned) {
      if (sendCommand({ type: CMD.REPAIR_PULSE, target: 'unstun' })) {
        audio.playRepair();
      }
      return;
    }
    if (!REPAIR_TARGETS.includes(target)) return;
    battle.repairTarget = target;
    lastSupportSig = '';
    if (battle.currSnap.phase !== PHASES.PLAYING) {
      audio.playClick();
      syncHud();
      return;
    }
    if (sendCommand({ type: CMD.REPAIR_PULSE, target })) {
      audio.playRepair();
    } else {
      audio.playClick();
    }
    syncHud();
  }

  function executeForfeit() {
    if (!session || replay) return;
    battle.forfeitArmed = false;
    battle.miscForfeitArmed = false;
    dom.pauseForfeitConfirm.hidden = true;
    dom.miscForfeitConfirm.hidden = true;
    closeAllModals();
    if (session.sim) {
      session.sim.forfeit(0);
      flushHostSnapshots(true);
    } else if (session.transport && session.connected) {
      session.transport.send({ t: MSG.FORFEIT });
      pushTicker('FORFEIT TRANSMITTED TO HOST...');
    }
  }

  function toggleReady() {
    if (!session || !battle.currSnap || battle.currSnap.phase !== PHASES.SETUP) return;
    const nextReady = !battle.currSnap.ready[session.localTeam];
    if (sendCommand({ type: CMD.SETUP_READY, ready: nextReady })) {
      audio.playReady();
      pushTicker(nextReady ? 'READY CONFIRMED. AWAITING OPPONENT...' : 'READY CANCELLED.');
    }
  }

  function selectGroup(group, center = false) {
    if (!battle.currSnap) return;
    const team = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
    const members = battle.currSnap.units.filter(
      (u) => u.team === team && u.group === group && u.type !== UNIT_TYPE.DRONE,
    );
    if (members.length === 0) return;
    battle.selectedIds = new Set(members.map((u) => u.id));
    battle.primaryUnitId = members[0].id;
    battle.selectionIsGroup = true;
    battle.activeGroup = group;
    lastTmenuSig = '';
    audio.playSelect();
    if (center) {
      const avgX = members.reduce((a, u) => a + u.x, 0) / members.length;
      const avgY = members.reduce((a, u) => a + u.y, 0) / members.length;
      moveCamera(avgX, avgY);
    }
  }

  function assignGroup(group) {
    const sel = getSelectedFriendlyUnits();
    if (sel.length === 0) return;
    if (sendCommand({ type: CMD.ASSIGN_GROUP, unitIds: sel.map((u) => u.id), group })) {
      battle.activeGroup = group;
      if (group === null) battle.selectionIsGroup = false;
      lastTmenuSig = '';
      audio.playClick();
      pushTicker(group ? `ASSIGNED ${sel.length} UNIT(S) TO GROUP ${group}.` : `REMOVED ${sel.length} UNIT(S) FROM GROUP.`);
      syncTelemetryMenu();
    }
  }

  function selectAllCombat() {
    if (!battle.currSnap || !session) return;
    const members = battle.currSnap.units.filter(
      (u) => u.team === session.localTeam && u.type !== UNIT_TYPE.COMCEN && u.type !== UNIT_TYPE.DRONE,
    );
    if (members.length === 0) return;
    battle.selectedIds = new Set(members.map((u) => u.id));
    battle.primaryUnitId = members[0].id;
    battle.selectionIsGroup = false;
    updateSelectionGroupMeta(battle.currSnap.units, session.localTeam);
    lastTmenuSig = '';
    audio.playSelect();
  }

  function cycleFriendlyUnit(reverse) {
    if (!battle.currSnap) return;
    const team = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
    const list = battle.currSnap.units
      .filter((u) => u.team === team)
      .sort((a, b) => a.num - b.num);
    if (list.length === 0) return;
    battle.cycleIndex = (battle.cycleIndex + (reverse ? -1 : 1) + list.length) % list.length;
    const u = list[battle.cycleIndex];
    battle.selectedIds = new Set([u.id]);
    battle.primaryUnitId = u.id;
    battle.selectionIsGroup = false;
    battle.activeGroup = u.group || null;
    lastTmenuSig = '';
    moveCamera(u.x, u.y);
    audio.playSelect();
  }

  function canChatNow() {
    return Boolean(screen === 'battle' && !replay && session && session.kind !== 'solo');
  }

  function openChat() {
    if (!canChatNow()) return;
    battle.chatOpen = true;
    dom.chatInput.hidden = false;
    dom.chatInput.focus();
    input.clearKeys();
  }

  function closeChat() {
    battle.chatOpen = false;
    dom.chatInput.hidden = true;
    dom.chatInput.value = '';
    if (document.activeElement === dom.chatInput) {
      dom.chatInput.blur();
    }
  }

  function submitChat() {
    if (!canChatNow()) {
      closeChat();
      return;
    }
    const text = sanitizeText(dom.chatInput.value, LIMITS.MAX_CHAT_LEN);
    closeChat();
    if (!text) return;
    if (!localChatLimiter.allow()) {
      audio.playError();
      pushTicker('COMMS THROTTLED. WAIT A MOMENT BEFORE SENDING AGAIN.');
      return;
    }
    if (session.transport && session.connected && session.transport.send({ t: MSG.CHAT, text })) {
      pushTicker(`[${prefs.callsign}]: ${text}`);
      audio.playClick();
    } else {
      audio.playError();
      pushTicker('UNABLE TO TRANSMIT: CARRIER DOWN.');
    }
  }

  function startReplay(film) {
    if (!film || !Array.isArray(film.frames) || film.frames.length === 0) {
      setMenuStatus('NO GAME FILM AVAILABLE YET. FINISH A MATCH OR LOAD ONE.');
      audio.playError();
      return;
    }
    audio.playClick();
    teardownSession();
    battle = createEmptyBattle();
    const map = generateMap(film.config.scenario, film.config.seed, {
      bridges: Boolean(film.config.bridges),
      recyclers: Boolean(film.config.recyclers),
    });
    replay = {
      film,
      map,
      playing: true,
      speed: 1,
      timeSec: 0,
      durationSec: Math.max(0.01, (film.frames.length - 1) * FILM_FRAME_SEC),
      perspective: 'all',
    };
    battle.cameraX = GRID_W * 0.5;
    battle.cameraY = GRID_H * 0.5;
    renderer.invalidateCache();
    closeChat();
    closeTelemetryMenu();
    applyConsoleVisibility();
    closeAllModals();
    setScreen('battle');
    pushTicker(`PLAYING GAME FILM: ${film.names[0]} VS ${film.names[1]}`);
    lastHudSig = '';
    syncHud();
  }

  function saveFilm() {
    if (!lastFilm) {
      setMenuStatus('NO GAME FILM RECORDED YET. COMPLETE A MATCH FIRST.');
      audio.playError();
      return;
    }
    audio.playClick();
    const json = JSON.stringify(lastFilm);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const link = document.createElement('a');
    link.href = url;
    link.download = `modem-wars-${lastFilm.config.scenario}-${stamp}.mwfilm.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMenuStatus('GAME FILM DOWNLOADED (.MWFILM.JSON).');
  }

  async function handleFilmFile(file) {
    if (!file) return;
    if (file.size > LIMITS.MAX_FILM_BYTES) {
      setMenuStatus('FILM FILE EXCEEDS 3 MB SAFETY LIMIT.');
      audio.playError();
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = validateFilm(parsed);
      if (res.error) {
        setMenuStatus(`INVALID GAME FILM: ${res.error}`);
        audio.playError();
        return;
      }
      lastFilm = res.film;
      updateFilmMenuState();
      startReplay(res.film);
    } catch {
      setMenuStatus('FAILED TO PARSE GAME FILM JSON.');
      audio.playError();
    }
  }

  function cyclePalette() {
    const idx = PALETTE_IDS.indexOf(prefs.palette);
    prefs.palette = PALETTE_IDS[(idx + 1) % PALETTE_IDS.length];
    savePrefs(prefs);
    applyPrefsToDom();
    audio.playClick();
  }

  function toggleScanlines() {
    prefs.scanlines = !prefs.scanlines;
    savePrefs(prefs);
    applyPrefsToDom();
    audio.playClick();
  }

  function toggleMute() {
    prefs.muted = !prefs.muted;
    audio.setMuted(prefs.muted);
    savePrefs(prefs);
    applyPrefsToDom();
    if (!prefs.muted) audio.playClick();
  }

  function toggleFullscreen() {
    audio.unlock();
    if (!document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function returnToMainMenu() {
    audio.playClick();
    teardownSession();
    replay = null;
    battle = createEmptyBattle();
    closeChat();
    closeAllModals();
    setScreen('menu');
    updateFilmMenuState();
    setMenuStatus('RETURNED TO COMMAND CONSOLE.');
  }

  function setMenuIndex(idx) {
    const len = dom.menuItems.length;
    menuIndex = ((idx % len) + len) % len;
    for (let i = 0; i < len; i += 1) {
      dom.menuItems[i].classList.toggle('is-active', i === menuIndex);
    }
  }

  function openConnectModal(tab) {
    teardownSession();
    clearConnectFields();
    setConnectTab(tab);
    setConnectStatus('idle', 'IDLE. SELECT LINK MODE TO BEGIN.');
    dom.connectCallsign.value = prefs.callsign;
    lobbyConfig = {
      ...lobbyConfig,
      bridges: Boolean(prefs.bridges),
      seed: randomSeed(),
    };
    syncLobbyDom();
    openModal('connect');
  }

  function triggerMenuAction(action) {
    audio.unlock();
    switch (action) {
      case 'modem':
        audio.playClick();
        openConnectModal('dial');
        break;
      case 'null-modem':
        audio.playClick();
        openConnectModal('null');
        break;
      case 'solo': {
        audio.playClick();
        soloSeed = randomSeed();
        dom.soloCallsign.value = prefs.callsign;
        dom.soloBridges.checked = Boolean(prefs.bridges);
        dom.soloMapid.value = seedToMapId(soloSeed);
        const sc = SCENARIOS[dom.soloScenario.value];
        dom.soloScenarioDesc.textContent = sc ? sc.description : '';
        openModal('solo');
        break;
      }
      case 'watch-film':
        startReplay(lastFilm);
        break;
      case 'save-film':
        saveFilm();
        break;
      case 'load-film':
        audio.playClick();
        dom.filmFileInput.value = '';
        dom.filmFileInput.click();
        break;
      case 'manual':
        audio.playClick();
        openModal('manual');
        break;
      default:
        break;
    }
  }

  function getReplayView() {
    if (!replay) return null;
    const frames = replay.film.frames;
    const floatIdx = clamp(replay.timeSec / FILM_FRAME_SEC, 0, Math.max(0, frames.length - 1));
    const i0 = Math.floor(floatIdx);
    const i1 = Math.min(frames.length - 1, i0 + 1);
    const alpha = i1 === i0 ? 0 : floatIdx - i0;
    const f0 = frames[i0];
    const f1 = frames[i1];

    const prevMap = new Map();
    for (let i = 0; i < f0.units.length; i += 1) prevMap.set(f0.units[i].id, f0.units[i]);

    const units = f1.units.map((u) => {
      const p = prevMap.get(u.id);
      if (!p || alpha <= 0 || Math.hypot(u.x - p.x, u.y - p.y) > 6) return u;
      return {
        ...u,
        x: p.x + (u.x - p.x) * alpha,
        y: p.y + (u.y - p.y) * alpha,
        angle: lerpAngle(p.angle, u.angle, alpha),
      };
    });

    return {
      tick: f1.tick,
      phase: PHASES.PLAYING,
      clicksLeft: f0.clicksLeft + (f1.clicksLeft - f0.clicksLeft) * alpha,
      lastQuarter: false,
      scores: f1.scores,
      ready: [true, true],
      winner: replay.film.winner,
      endReason: replay.film.endReason,
      comcen: getSafeComcen(null, 0),
      specials: { missiles: 0, drones: 0, missileCd: 0, droneCd: 0 },
      droneAlert: false,
      activeDrone: null,
      radarContacts: [],
      stats: [
        { grunt: 0, rider: 0, boomer: 0, spy: 0, drones: 0, missiles: 0, kills: 0, recycler: 'none' },
        { grunt: 0, rider: 0, boomer: 0, spy: 0, drones: 0, missiles: 0, kills: 0, recycler: 'none' },
      ],
      units,
      projectiles: [],
      effects: [],
      notices: [],
      fog: null,
    };
  }

  function getInterpolatedGuestSnap(nowMs) {
    const curr = battle.currSnap;
    const prev = battle.prevSnap;
    if (!curr || !prev || prev === curr) return curr;
    const t = clamp((nowMs - battle.currSnapAt) / EXPECTED_SNAP_MS, 0, 1.25);
    const prevMap = new Map();
    for (let i = 0; i < prev.units.length; i += 1) prevMap.set(prev.units[i].id, prev.units[i]);

    const units = curr.units.map((u) => {
      const p = prevMap.get(u.id);
      if (!p || Math.hypot(u.x - p.x, u.y - p.y) > 6) return u;
      return {
        ...u,
        x: clamp(p.x + (u.x - p.x) * t, 0, GRID_W),
        y: clamp(p.y + (u.y - p.y) * t, 0, GRID_H),
        angle: lerpAngle(p.angle, u.angle, clamp(t, 0, 1)),
      };
    });
    return { ...curr, units };
  }

  function getRenderState(nowMs) {
    if (replay) {
      const state = getReplayView();
      battle.currSnap = state;
      return state;
    }
    if (session && session.role === 'guest') {
      return getInterpolatedGuestSnap(nowMs);
    }
    return battle.currSnap;
  }

  function syncLastQuarterTicker(snap, isReplay, localTeam, enemyTeam) {
    if (
      !isReplay
      && snap
      && snap.phase === PHASES.PLAYING
      && snap.lastQuarter
      && !battle.chatOpen
      && performance.now() - battle.lastNoticeAt >= LAST_QTR_HOLD_MS
    ) {
      const line = `CLICKS:${Math.ceil(snap.clicksLeft)}   US:${snap.scores[localTeam] || 0}   THEM:${snap.scores[enemyTeam] || 0}`;
      if (dom.tickerText.textContent !== line) {
        dom.tickerText.textContent = line;
      }
    }
  }

  function syncSupportViews(snap, localTeam, enemyTeam, names, cfg) {
    if (battle.activeConsole !== CONSOLES.SUPPORT || replay) return;
    const cc = getSafeComcen(snap, localTeam);
    const emptyTeam = { grunt: 0, rider: 0, boomer: 0, spy: 0, drones: 0, missiles: 0, kills: 0, recycler: 'none' };
    const stArr = snap && Array.isArray(snap.stats) && snap.stats.length === 2 ? snap.stats : [emptyTeam, emptyTeam];
    const us = stArr[localTeam] || emptyTeam;
    const them = stArr[enemyTeam] || emptyTeam;
    const sc = cfg && SCENARIOS[cfg.scenario] ? SCENARIOS[cfg.scenario] : null;
    const mapId = cfg ? seedToMapId(cfg.seed) : '-----';
    const ePct = Math.round(clamp((cc.energy / cc.maxEnergy) * 100, 0, 100));
    const canForfeit = Boolean(session && snap && snap.phase !== PHASES.ENDED);

    const sig = [
      battle.supportTab, battle.repairTarget, cc.stunned, Math.round(cc.stunProgress), ePct,
      cc.subsystems.battle, Math.round(cc.repairProgress.battle),
      cc.subsystems.radar, Math.round(cc.repairProgress.radar),
      cc.subsystems.drone, Math.round(cc.repairProgress.drone),
      us.grunt, us.rider, us.boomer, us.spy, us.drones, us.missiles, us.recycler,
      them.grunt, them.rider, them.boomer, them.spy, them.drones, them.missiles, them.recycler,
      names[localTeam], names[enemyTeam], cfg ? cfg.comSpeed : 1, cfg ? cfg.terPts : 1, mapId,
      canForfeit, prefs.fogShade,
    ].join('|');
    if (sig === lastSupportSig) return;
    lastSupportSig = sig;

    const pad2 = (n) => String(n ?? 0).padStart(2, '0');
    dom.supStatsScenario.textContent = sc ? sc.name : 'MODEM WARS HD';
    dom.supStatsNameUs.textContent = names[localTeam] || 'BLUE';
    dom.supStatsNameThem.textContent = names[enemyTeam] || 'RED';
    dom.supStatGruntUs.textContent = pad2(us.grunt);
    dom.supStatGruntThem.textContent = pad2(them.grunt);
    dom.supStatRiderUs.textContent = pad2(us.rider);
    dom.supStatRiderThem.textContent = pad2(them.rider);
    dom.supStatBoomerUs.textContent = pad2(us.boomer);
    dom.supStatBoomerThem.textContent = pad2(them.boomer);
    dom.supStatSpyUs.textContent = pad2(us.spy);
    dom.supStatSpyThem.textContent = pad2(them.spy);
    dom.supStatDronesUs.textContent = pad2(us.drones);
    dom.supStatDronesThem.textContent = pad2(them.drones);
    dom.supStatMissilesUs.textContent = pad2(us.missiles);
    dom.supStatMissilesThem.textContent = pad2(them.missiles);
    dom.supStatComspeed.textContent = String(cfg ? cfg.comSpeed : 1);
    dom.supStatTerpts.textContent = String(cfg ? cfg.terPts : 1);
    dom.supStatRecyclerUs.textContent = String(us.recycler || 'none').toUpperCase();
    dom.supStatRecyclerThem.textContent = String(them.recycler || 'none').toUpperCase();
    dom.supStatMapid.textContent = mapId;

    dom.repairMenu.hidden = cc.stunned;
    dom.repairStunPanel.hidden = !cc.stunned;
    dom.repStunPct.textContent = `RECOVERY: ${Math.round(cc.stunProgress)}%`;

    dom.repValEnergy.textContent = `${ePct}%`;
    dom.btnRepEnergy.classList.toggle('is-dmg', ePct < 100);
    dom.btnRepEnergy.classList.toggle('is-selected', battle.repairTarget === 'energy');

    const fmtSub = (key) => {
      if (cc.subsystems[key] !== 'damaged') return 'OK';
      const p = Math.round(cc.repairProgress[key] || 0);
      return p > 0 ? `DMG ${p}%` : 'DMG';
    };
    const subRows = [
      ['battle', dom.btnRepBattle, dom.repValBattle],
      ['radar', dom.btnRepRadar, dom.repValRadar],
      ['drone', dom.btnRepDrone, dom.repValDrone],
    ];
    for (let i = 0; i < subRows.length; i += 1) {
      const [key, btn, valEl] = subRows[i];
      const dmg = cc.subsystems[key] === 'damaged';
      valEl.textContent = fmtSub(key);
      btn.classList.toggle('is-dmg', dmg);
      btn.classList.toggle('is-selected', battle.repairTarget === key);
    }

    dom.miscFogVal.textContent = prefs.fogShade ? 'ON' : 'OFF';
    dom.btnMiscForfeit.hidden = !canForfeit;
  }

  function syncHud() {
    if (screen !== 'battle') return;
    const snap = battle.currSnap;
    const isReplay = Boolean(replay);
    const localTeam = isReplay
      ? (replay.perspective === 'red' ? 1 : 0)
      : (session ? session.localTeam : 0);
    const enemyTeam = 1 - localTeam;
    const names = isReplay
      ? replay.film.names
      : (session ? session.names : ['ALPHA', 'BRAVO']);
    const cfg = isReplay ? replay.film.config : (session ? session.config : DEFAULT_MATCH_CONFIG);

    syncLastQuarterTicker(snap, isReplay, localTeam, enemyTeam);

    const phase = isReplay ? 'replay' : (snap ? snap.phase : PHASES.SETUP);
    const sBlue = snap ? snap.scores[localTeam] || 0 : 0;
    const sRed = snap ? snap.scores[enemyTeam] || 0 : 0;
    const clicks = snap && Number.isFinite(snap.clicksLeft) ? snap.clicksLeft.toFixed(1) : '0.0';
    const myReady = !isReplay && snap ? Boolean(snap.ready[localTeam]) : false;
    const enemyReady = !isReplay && snap ? Boolean(snap.ready[enemyTeam]) : false;
    const cc = getSafeComcen(snap, localTeam);
    const droneAlert = !isReplay && Boolean(snap && snap.droneAlert);
    const droneLive = !isReplay && Boolean(snap && snap.activeDrone);
    const radarDmg = !isReplay && cc.subsystems.radar === 'damaged';
    const droneDmg = !isReplay && cc.subsystems.drone === 'damaged';
    const battleDmg = !isReplay && cc.subsystems.battle === 'damaged';
    const supportAlert = !isReplay && (cc.stunned || battleDmg || radarDmg || droneDmg);
    const selFriendly = getSelectedFriendlyUnits();
    const mapId = cfg ? seedToMapId(cfg.seed) : '-----';

    let linkText = 'SOLO AI';
    let linkWarn = '';
    if (isReplay) {
      linkText = 'GAME FILM';
    } else if (session) {
      if (session.kind === 'solo') {
        linkText = `SOLO ${(session.difficulty || 'MED').slice(0, 3).toUpperCase()}`;
      } else if (!session.connected) {
        linkText = 'CARRIER LOST';
        linkWarn = 'warn';
      } else if (session.stale) {
        linkText = 'LINK STALE';
        linkWarn = 'warn';
      } else if (session.kind === 'null-modem') {
        linkText = session.rttMs !== null ? `NULL-MODEM ${session.rttMs}MS` : 'NULL-MODEM';
      } else {
        linkText = session.rttMs !== null ? `P2P ${session.rttMs}MS` : 'P2P LINK';
      }
    }

    const rPct = isReplay ? Math.round((replay.timeSec / replay.durationSec) * 1000) : 0;
    const sig = [
      linkText, linkWarn, names[localTeam], names[enemyTeam], sBlue, sRed, clicks, phase,
      myReady, enemyReady, droneAlert, droneLive, radarDmg, droneDmg, supportAlert,
      selFriendly.length, battle.selectedIds.size, battle.activeGroup || '', battle.selectionIsGroup,
      battle.mode, battle.activeConsole, Boolean(battle.telemetryMenu), mapId,
      Boolean(cfg && cfg.bridges), Boolean(cfg && cfg.recyclers),
      isReplay ? replay.playing : 0, isReplay ? replay.speed : 0, isReplay ? replay.perspective : '', rPct,
    ].join('|');

    if (sig !== lastHudSig) {
      lastHudSig = sig;

      dom.linkPill.textContent = linkText;
      if (linkWarn) dom.linkPill.setAttribute('data-alert', linkWarn);
      else dom.linkPill.removeAttribute('data-alert');

      dom.scoreBlueName.textContent = names[localTeam] || 'BLUE';
      dom.scoreBlueVal.textContent = String(sBlue).padStart(3, '0');
      dom.scoreRedName.textContent = names[enemyTeam] || 'RED';
      dom.scoreRedVal.textContent = String(sRed).padStart(3, '0');
      dom.clicksVal.textContent = clicks;
      dom.phaseBadge.textContent = phase === 'playing' ? 'BATTLE' : phase.toUpperCase();
      dom.phaseBadge.setAttribute('data-phase', phase);

      // Console switcher strip
      dom.consoleTabs.hidden = isReplay;
      if (!isReplay) {
        dom.tabConsoleRadar.classList.toggle('is-alert', droneAlert);
        dom.tabConsoleRadar.classList.toggle('is-dmg', radarDmg);
        dom.tabRadarFlag.hidden = !radarDmg;
        dom.tabRadarFlag.textContent = 'DMG';

        dom.tabConsoleDrone.classList.toggle('is-live', droneLive && !droneDmg);
        dom.tabConsoleDrone.classList.toggle('is-dmg', droneDmg);
        dom.tabDroneFlag.hidden = !droneDmg && !droneLive;
        dom.tabDroneFlag.textContent = droneDmg ? 'DMG' : 'LIVE';

        dom.tabConsoleSupport.classList.toggle('is-alert', supportAlert);
        dom.tabSupportFlag.hidden = !supportAlert;
        dom.tabSupportFlag.textContent = cc.stunned ? 'STUN' : 'DMG';
        dom.supTabRepair.classList.toggle('is-alert', supportAlert);

        dom.consoleMapTag.textContent = `MAP:${mapId}`;
        dom.consoleBrgTag.textContent = `BRG:${cfg && cfg.bridges ? 'ON' : 'OFF'}`;
        dom.consoleRecTag.hidden = !(cfg && cfg.recyclers);
      }

      const targeting = !isReplay && battle.activeConsole === CONSOLES.BATTLE && battle.mode !== 'normal';
      dom.paneStrategic.setAttribute('data-cursor', targeting ? 'target' : 'default');
      dom.paneTactical.setAttribute('data-cursor', targeting ? 'target' : 'default');

      dom.cmdRowSetup.hidden = isReplay || phase !== PHASES.SETUP;
      dom.cmdRowPlay.hidden = isReplay || phase === PHASES.SETUP;
      dom.cmdRowReplay.hidden = !isReplay;
      dom.cmdRowGroups.hidden = isReplay;
      dom.btnChatToggle.hidden = !canChatNow();

      if (phase === PHASES.SETUP && !isReplay) {
        dom.btnReady.textContent = myReady ? 'READY: YES [F1]' : 'READY [F1]';
        dom.btnReady.classList.toggle('is-ready', myReady);
        dom.btnSetupGrp.disabled = selFriendly.length === 0;
        dom.btnSetupGrp.classList.toggle('is-active', Boolean(battle.telemetryMenu));
        dom.setupStatusLabel.textContent = myReady
          ? (enemyReady ? 'STARTING...' : 'AWAITING OPPONENT')
          : (enemyReady ? 'OPPONENT READY [F1]' : 'RIGHT-CLICK MOVE');
      }

      if (!isReplay && phase !== PHASES.SETUP) {
        const noSel = selFriendly.length === 0 || phase === PHASES.ENDED;
        dom.btnCmdHold.disabled = noSel;
        dom.btnCmdMove.disabled = noSel;
        dom.btnCmdAttack.disabled = noSel;
        dom.btnCmdGrp.disabled = noSel;
        dom.btnCmdMove.classList.toggle('is-active', battle.mode === 'dest');
        dom.btnCmdAttack.classList.toggle('is-active', battle.mode === 'attack');
        dom.btnCmdGrp.classList.toggle('is-active', Boolean(battle.telemetryMenu));

        dom.btnCmdRad.disabled = phase === PHASES.ENDED;
        dom.btnCmdRad.classList.toggle('is-alert', droneAlert);
        dom.btnCmdDrn.disabled = phase === PHASES.ENDED;
        dom.btnCmdDrn.classList.toggle('is-live', droneLive);
      }

      if (!isReplay && snap) {
        const counts = {};
        for (let i = 0; i < GROUPS.length; i += 1) counts[GROUPS[i]] = 0;
        const selectedGroups = new Set();
        for (let i = 0; i < snap.units.length; i += 1) {
          const u = snap.units[i];
          if (u.team !== localTeam || !u.group) continue;
          if (Object.prototype.hasOwnProperty.call(counts, u.group)) {
            counts[u.group] += 1;
          }
          if (battle.selectedIds.has(u.id)) selectedGroups.add(u.group);
        }
        dom.groupChips.forEach((chip) => {
          const g = chip.getAttribute('data-group');
          chip.classList.toggle('is-empty', (counts[g] || 0) === 0);
          chip.classList.toggle('is-active', selectedGroups.has(g) && selectedGroups.size === 1);
        });
        dom.selectionCount.textContent = `SEL ${String(battle.selectedIds.size).padStart(2, '0')}`;
      }

      if (isReplay) {
        dom.btnReplayToggle.textContent = replay.playing ? 'PAUSE' : 'PLAY';
        dom.btnReplaySpeed.textContent = `${replay.speed}X`;
        dom.btnReplayPersp.textContent = replay.perspective.toUpperCase();
        if (document.activeElement !== dom.replayScrubber) {
          dom.replayScrubber.value = String(rPct);
        }
      }
    }

    syncSupportViews(snap, localTeam, enemyTeam, names, cfg);
    syncTelemetryMenu();
  }

  function renderActiveConsole(nowMs) {
    const renderState = getRenderState(nowMs);
    const map = replay ? replay.map : (session ? session.map : null);
    const localTeam = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
    const flip = replay ? replay.perspective === 'red' : Boolean(session && session.flip);
    const timeSec = nowMs / 1000;
    const cc = getSafeComcen(renderState, localTeam);

    if (replay || battle.activeConsole === CONSOLES.BATTLE) {
      const scenarioId = replay ? replay.film.config.scenario : (session ? session.config.scenario : null);
      const battleOffline = Boolean(
        !replay
        && renderState
        && renderState.phase === PHASES.PLAYING
        && (cc.stunned || cc.subsystems.battle === 'damaged'),
      );
      renderer.render({
        map,
        state: renderState,
        paletteId: prefs.palette,
        fogEnabled: !replay,
        fogShade: replay && replay.perspective === 'all' ? false : Boolean(prefs.fogShade),
        scenarioName: scenarioId && SCENARIOS[scenarioId] ? SCENARIOS[scenarioId].name : 'MODEM WARS HD',
        callsigns: replay ? replay.film.names : (session ? session.names : ['ALPHA', 'BRAVO']),
        timeSec,
        view: {
          flip,
          localTeam,
          cameraX: battle.cameraX,
          cameraY: battle.cameraY,
          selectedIds: battle.selectedIds,
          primaryUnitId: battle.primaryUnitId,
          mode: replay ? 'normal' : battle.mode,
          destIsGroup: Boolean(battle.selectionIsGroup),
          battleOffline,
          hoverWorld: battle.hoverWorld,
          dragBox: battle.dragBox,
          activeEffects: battle.activeEffects,
          craters: battle.craters,
          missileRangePreview: null,
          replayMode: Boolean(replay),
          perspectiveLabel: replay ? `FILM: ${replay.perspective.toUpperCase()}` : null,
        },
      });
      return;
    }

    if (battle.activeConsole === CONSOLES.RADAR && radarCtx) {
      const sz = syncAuxCanvas(dom.radarCanvas);
      if (!sz) return;
      const aim = battle.radarCrosshairWorld
        ? clampToRadarRange(battle.radarCrosshairWorld.x, battle.radarCrosshairWorld.y, cc.x, cc.y, 0)
        : { x: cc.x, y: cc.y };
      drawRadarConsole(radarCtx, sz.cssW, sz.cssH, sz.dpr, {
        map,
        state: renderState,
        paletteId: prefs.palette,
        timeSec,
        view: {
          localTeam,
          flip,
          activeEffects: battle.activeEffects,
          crosshairWorld: aim,
        },
      });
      return;
    }

    if (battle.activeConsole === CONSOLES.DRONE && droneCtx) {
      const sz = syncAuxCanvas(dom.droneCanvas);
      if (!sz) return;
      drawDroneConsole(droneCtx, sz.cssW, sz.cssH, sz.dpr, {
        map,
        state: renderState,
        paletteId: prefs.palette,
        timeSec,
        view: {
          localTeam,
          flip,
          activeEffects: battle.activeEffects,
        },
      });
      return;
    }

    if (battle.activeConsole === CONSOLES.SUPPORT && battle.supportTab === SUPPORT_TABS.REPAIR && repairCtx) {
      const sz = syncAuxCanvas(dom.repairCanvas);
      if (!sz) return;
      drawRepairSchematic(repairCtx, sz.cssW, sz.cssH, sz.dpr, {
        comcen: cc,
        selectedTarget: battle.repairTarget,
        paletteId: prefs.palette,
        timeSec,
      });
    }
  }

  function renderTitleFrame(nowMs) {
    if (!titleCtx) return;
    const rect = dom.titleCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
    const tw = Math.max(1, Math.round(rect.width * dpr));
    const th = Math.max(1, Math.round(rect.height * dpr));
    if (dom.titleCanvas.width !== tw || dom.titleCanvas.height !== th) {
      dom.titleCanvas.width = tw;
      dom.titleCanvas.height = th;
    }
    titleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTitleArt(titleCtx, rect.width, rect.height, (nowMs - titleStartMs) / 1000, getPalette(prefs.palette));
  }

  function frame(nowMs) {
    if (destroyed) return;
    const dt = lastRafMs > 0 ? clamp((nowMs - lastRafMs) / 1000, 0, 0.1) : 0;
    lastRafMs = nowMs;

    if (screen === 'title') {
      renderTitleFrame(nowMs);
    } else if (screen === 'battle') {
      if (replay) {
        if (replay.playing && activeModal === null) {
          replay.timeSec += dt * replay.speed;
          if (replay.timeSec >= replay.durationSec) {
            replay.timeSec = replay.durationSec;
            replay.playing = false;
          }
        }
      } else if (session && session.sim && bgHostTimer === null) {
        stepHostSimulation(dt);
      }

      const flip = replay ? replay.perspective === 'red' : Boolean(session && session.flip);
      const localTeam = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
      if (activeModal === null && !battle.chatOpen) {
        if (replay || battle.activeConsole === CONSOLES.BATTLE) {
          const pan = input.getPanDelta(dt, flip);
          if (pan.dx !== 0 || pan.dy !== 0) {
            moveCamera(battle.cameraX + pan.dx, battle.cameraY + pan.dy);
          }
        } else if (battle.activeConsole === CONSOLES.RADAR && battle.currSnap) {
          const pan = input.getPanDelta(dt, flip);
          if (pan.dx !== 0 || pan.dy !== 0) {
            const cc = getSafeComcen(battle.currSnap, localTeam);
            const cur = battle.radarCrosshairWorld || { x: cc.x, y: cc.y };
            battle.radarCrosshairWorld = clampToRadarRange(cur.x + pan.dx, cur.y + pan.dy, cc.x, cc.y, 0.02);
          }
        } else if (battle.activeConsole === CONSOLES.DRONE && battle.currSnap && battle.currSnap.activeDrone) {
          const { vx, vy } = input.getSteerVector();
          if (vx !== 0 || vy !== 0) {
            const viewAngle = Math.atan2(vy, vx);
            const worldAngle = flip ? viewAngle + Math.PI : viewAngle;
            if (battle.lastDroneSteerAngle === null || angleDiff(battle.lastDroneSteerAngle, worldAngle) > 0.01) {
              if (sendCommand({ type: CMD.STEER_DRONE, angle: worldAngle })) {
                battle.lastDroneSteerAngle = worldAngle;
              }
            }
          }
        }
      }

      for (let i = battle.activeEffects.length - 1; i >= 0; i -= 1) {
        const fx = battle.activeEffects[i];
        fx.age += dt;
        if (fx.age >= fx.duration) {
          battle.activeEffects.splice(i, 1);
        }
      }

      renderActiveConsole(nowMs);
      syncHud();
    }

    rafId = requestAnimationFrame(frame);
  }

  const input = createInputController({
    strategicCanvas: dom.strategicCanvas,
    tacticalCanvas: dom.tacticalCanvas,
    radarCanvas: dom.radarCanvas,
    droneCanvas: dom.droneCanvas,
    repairCanvas: dom.repairCanvas,
    chatInput: dom.chatInput,
    getContext: () => {
      const localTeam = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
      const cc = getSafeComcen(battle.currSnap, localTeam);
      return {
        screen,
        hasOpenModal: activeModal !== null,
        phase: battle.currSnap ? battle.currSnap.phase : PHASES.SETUP,
        replayMode: Boolean(replay),
        console: replay ? CONSOLES.BATTLE : battle.activeConsole,
        supportTab: battle.supportTab,
        telemetryMenuOpen: Boolean(battle.telemetryMenu),
        mode: battle.mode,
        flip: replay ? replay.perspective === 'red' : Boolean(session && session.flip),
        localTeam,
        cameraX: battle.cameraX,
        cameraY: battle.cameraY,
        comcenX: cc.x,
        comcenY: cc.y,
        units: battle.currSnap ? battle.currSnap.units : [],
        selectedIds: battle.selectedIds,
        chatOpen: battle.chatOpen,
        canChat: canChatNow(),
      };
    },
    handlers: {
      onUserGesture: () => audio.unlock(),
      onTitleContinue: () => {
        if (screen !== 'title') return;
        audio.unlock();
        audio.playClick();
        setScreen('menu');
        updateFilmMenuState();
      },
      onMenuKey: (key) => {
        if (key === 'ArrowUp') {
          setMenuIndex(menuIndex - 1);
          audio.playClick();
        } else if (key === 'ArrowDown') {
          setMenuIndex(menuIndex + 1);
          audio.playClick();
        } else if (key === 'Enter') {
          const btn = dom.menuItems[menuIndex];
          if (btn) triggerMenuAction(btn.getAttribute('data-menu-action'));
        }
      },
      onEscapeModal: () => {
        if (activeModal === 'connect') {
          audio.playClick();
          teardownSession();
          closeAllModals();
        } else if (activeModal === 'solo' || activeModal === 'manual' || activeModal === 'pause') {
          audio.playClick();
          closeAllModals();
        }
      },
      onCancelMode: () => {
        battle.mode = 'normal';
        audio.playClick();
      },
      onCloseTelemetryMenu: () => {
        audio.playClick();
        closeTelemetryMenu();
      },
      onConsoleKey: (num) => {
        if (replay) return;
        if (num === 1) {
          if (battle.currSnap && battle.currSnap.phase === PHASES.SETUP && battle.activeConsole === CONSOLES.BATTLE) {
            toggleReady();
          } else if (battle.activeConsole !== CONSOLES.BATTLE) {
            audio.playClick();
            setConsole(CONSOLES.BATTLE);
          }
        } else if (num === 2) {
          if (battle.activeConsole !== CONSOLES.RADAR) {
            audio.playClick();
            setConsole(CONSOLES.RADAR);
          }
        } else if (num === 3) {
          if (battle.activeConsole !== CONSOLES.DRONE) {
            audio.playClick();
            setConsole(CONSOLES.DRONE);
          }
        } else if (num === 4) {
          if (battle.activeConsole !== CONSOLES.SUPPORT) {
            audio.playClick();
            setConsole(CONSOLES.SUPPORT);
          }
        }
      },
      onRadarAim: (world) => {
        battle.radarCrosshairWorld = world;
      },
      onRadarFire: (world) => fireRadarMissile(world),
      onDroneLaunch: launchDrone,
      onDroneStrike: strikeDrone,
      onDroneTrigger: triggerDrone,
      onRepairCanvasHit: (hit) => {
        if (!battle.currSnap || !session) return;
        const cc = getSafeComcen(battle.currSnap, session.localTeam);
        if (cc.stunned) {
          if (hit === 'unstun') sendRepairPulse('unstun');
        } else if (REPAIR_TARGETS.includes(hit)) {
          sendRepairPulse(hit);
        }
      },
      onRepairNav: (delta) => {
        if (!battle.currSnap || !session) return;
        const cc = getSafeComcen(battle.currSnap, session.localTeam);
        if (cc.stunned) return;
        const idx = REPAIR_TARGETS.indexOf(battle.repairTarget);
        const nextIdx = ((idx === -1 ? 0 : idx) + delta + REPAIR_TARGETS.length) % REPAIR_TARGETS.length;
        battle.repairTarget = REPAIR_TARGETS[nextIdx];
        lastSupportSig = '';
        audio.playClick();
        syncHud();
      },
      onRepairTrigger: () => {
        if (!battle.currSnap || !session) return;
        const cc = getSafeComcen(battle.currSnap, session.localTeam);
        sendRepairPulse(cc.stunned ? 'unstun' : battle.repairTarget);
      },
      onTogglePause: () => {
        audio.playClick();
        if (activeModal === 'pause') closeAllModals();
        else openModal('pause');
      },
      onToggleFullscreen: toggleFullscreen,
      onHoverWorld: (pt) => { battle.hoverWorld = pt; },
      onDragBox: (box) => { battle.dragBox = box; },
      onMoveCamera: (x, y) => moveCamera(x, y),
      onClearSelection: () => {
        battle.selectedIds.clear();
        battle.primaryUnitId = null;
        battle.selectionIsGroup = false;
        battle.activeGroup = null;
        closeTelemetryMenu();
      },
      onSelectUnit: (unitId, additive) => {
        if (!battle.currSnap) return;
        const unit = battle.currSnap.units.find((u) => u.id === unitId);
        if (!unit) return;
        const team = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
        if (!additive || unit.team !== team) {
          battle.selectedIds = new Set([unit.id]);
          battle.primaryUnitId = unit.id;
        } else {
          // Remove any inspected hostile before adding friendly.
          for (const id of Array.from(battle.selectedIds)) {
            const existing = battle.currSnap.units.find((u) => u.id === id);
            if (!existing || existing.team !== team) battle.selectedIds.delete(id);
          }
          if (battle.selectedIds.has(unit.id)) battle.selectedIds.delete(unit.id);
          else battle.selectedIds.add(unit.id);
          battle.primaryUnitId = battle.selectedIds.has(unit.id)
            ? unit.id
            : (battle.selectedIds.values().next().value ?? null);
        }
        battle.selectionIsGroup = false;
        updateSelectionGroupMeta(battle.currSnap.units, team);
        lastTmenuSig = '';
        audio.playSelect();
      },
      onBoxSelect: ({ minX, maxX, minY, maxY, additive }) => {
        if (!battle.currSnap) return;
        const team = replay ? (replay.perspective === 'red' ? 1 : 0) : (session ? session.localTeam : 0);
        const inside = battle.currSnap.units.filter(
          (u) => u.team === team && u.x >= minX && u.x <= maxX && u.y >= minY && u.y <= maxY,
        );
        if (!additive) battle.selectedIds.clear();
        for (let i = 0; i < inside.length; i += 1) {
          battle.selectedIds.add(inside[i].id);
        }
        if (inside.length > 0) {
          battle.primaryUnitId = inside[0].id;
          audio.playSelect();
        } else if (!additive) {
          battle.primaryUnitId = null;
        }
        battle.selectionIsGroup = false;
        updateSelectionGroupMeta(battle.currSnap.units, team);
        lastTmenuSig = '';
      },
      onSelectType: (type) => {
        if (!battle.currSnap || !session) return;
        const matches = battle.currSnap.units.filter((u) => u.team === session.localTeam && u.type === type);
        if (matches.length === 0) return;
        battle.selectedIds = new Set(matches.map((u) => u.id));
        battle.primaryUnitId = matches[0].id;
        battle.selectionIsGroup = false;
        updateSelectionGroupMeta(battle.currSnap.units, session.localTeam);
        lastTmenuSig = '';
        audio.playSelect();
      },
      onContextCommand: ({ x, y, enemyId, attackMove }) => {
        if (!session || !battle.currSnap) return;
        if (battle.mode !== 'normal') {
          battle.mode = 'normal';
          audio.playClick();
          return;
        }
        const sel = getSelectedFriendlyUnits();
        if (sel.length === 0) {
          moveCamera(x, y);
          return;
        }
        const ids = sel.map((u) => u.id);
        const meta = buildOrderGroupMeta();
        if (battle.currSnap.phase === PHASES.SETUP) {
          if (sendCommand({ type: CMD.SETUP_MOVE, unitIds: ids, x, y, group: meta.group })) {
            audio.playOrder();
          }
          return;
        }
        if (battle.currSnap.phase !== PHASES.PLAYING) return;
        if (enemyId !== null) {
          if (sendCommand({ type: CMD.ORDER, unitIds: ids, action: ACTIONS.ATTACK, targetId: enemyId, x, y, ...meta })) {
            audio.playOrder();
          }
        } else {
          const action = attackMove ? ACTIONS.ATTACK_MOVE : ACTIONS.MOVE;
          if (sendCommand({ type: CMD.ORDER, unitIds: ids, action, x, y, ...meta })) {
            audio.playOrder();
          }
        }
      },
      onTargetCommit: ({ mode, x, y, enemyId }) => {
        if (!session || !battle.currSnap || battle.currSnap.phase !== PHASES.PLAYING) {
          battle.mode = 'normal';
          return;
        }
        const sel = getSelectedFriendlyUnits();
        if (sel.length === 0) {
          battle.mode = 'normal';
          return;
        }
        const ids = sel.map((u) => u.id);
        const meta = buildOrderGroupMeta();
        if (mode === 'dest') {
          if (sendCommand({ type: CMD.ORDER, unitIds: ids, action: ACTIONS.MOVE, x, y, ...meta })) {
            audio.playOrder();
          }
        } else if (mode === 'attack') {
          const cmd = enemyId !== null
            ? { type: CMD.ORDER, unitIds: ids, action: ACTIONS.ATTACK, targetId: enemyId, x, y, ...meta }
            : { type: CMD.ORDER, unitIds: ids, action: ACTIONS.ATTACK_MOVE, x, y, ...meta };
          if (sendCommand(cmd)) audio.playOrder();
        }
        battle.mode = 'normal';
      },
      onSelectGroup: selectGroup,
      onAssignGroup: assignGroup,
      onSelectAll: selectAllCombat,
      onCycleUnit: cycleFriendlyUnit,
      onCenterComCen: centerOnComCen,
      onHold: issueHold,
      onGroupMenu: toggleGroupMenu,
      onRetreat: issueRetreat,
      onSetMode: setMode,
      onDroneKey: issueDroneAction,
      onOpenChat: openChat,
      onCloseChat: closeChat,
      onSubmitChat: submitChat,
      onReplayToggle: () => {
        if (!replay) return;
        if (!replay.playing && replay.timeSec >= replay.durationSec) {
          replay.timeSec = 0;
        }
        replay.playing = !replay.playing;
        audio.playClick();
      },
    },
  });

  function bindDomEvents() {
    listen(dom.screenTitle, 'pointerdown', () => {
      if (screen !== 'title') return;
      audio.unlock();
      audio.playClick();
      setScreen('menu');
      updateFilmMenuState();
    });

    listen(dom.btnLedStats, 'click', () => triggerMenuAction('manual'));
    listen(dom.btnLedAudio, 'click', () => { audio.unlock(); toggleMute(); });
    listen(dom.btnLedVideo, 'click', () => { audio.unlock(); cyclePalette(); });

    dom.menuItems.forEach((btn, idx) => {
      listen(btn, 'pointerenter', () => setMenuIndex(idx));
      listen(btn, 'click', () => {
        setMenuIndex(idx);
        triggerMenuAction(btn.getAttribute('data-menu-action'));
      });
    });

    listen(dom.filmFileInput, 'change', () => {
      const file = dom.filmFileInput.files && dom.filmFileInput.files[0];
      void handleFilmFile(file);
    });

    listen(dom.btnMenuBridges, 'click', () => {
      audio.unlock();
      audio.playClick();
      setBridgesPref(!prefs.bridges, false);
      setMenuStatus(prefs.bridges
        ? 'BRIDGES: ON (RETRO UPDATE). RIVERS REQUIRE BRIDGE CROSSINGS.'
        : 'BRIDGES: OFF (CLASSIC). RIVERS ARE FORDABLE WITH NO BRIDGES.');
    });
    listen(dom.btnMenuCallsign, 'click', () => {
      audio.unlock();
      audio.playClick();
      openConnectModal('dial');
      dom.connectCallsign.focus();
      dom.connectCallsign.select();
    });
    listen(dom.btnMenuPalette, 'click', () => { audio.unlock(); cyclePalette(); });
    listen(dom.btnMenuScanlines, 'click', () => { audio.unlock(); toggleScanlines(); });
    listen(dom.btnMenuSfx, 'click', () => { audio.unlock(); toggleMute(); });
    listen(dom.btnMenuFullscreen, 'click', toggleFullscreen);

    // Connect modal
    listen(dom.btnConnectClose, 'click', () => {
      audio.playClick();
      teardownSession();
      closeAllModals();
    });
    listen(dom.btnConnectReset, 'click', () => {
      audio.playClick();
      teardownSession();
      clearConnectFields();
      setConnectStatus('idle', 'LINK CANCELLED. SELECT A MODE TO RETRY.');
    });
    listen(dom.connectCallsign, 'change', () => readCallsignInput(dom.connectCallsign));
    listen(dom.tabConnectDial, 'click', () => { audio.playClick(); setConnectTab('dial'); });
    listen(dom.tabConnectNull, 'click', () => { audio.playClick(); setConnectTab('null'); });
    listen(dom.tabConnectRelay, 'click', () => { audio.playClick(); setConnectTab('relay'); });

    listen(dom.btnDialOffer, 'click', () => void onDialGenerateOffer());
    listen(dom.btnDialCopyOffer, 'click', () => void copyText(dom.dialOfferOut.value, dom.dialOfferOut, 'OFFER CODE'));
    listen(dom.btnDialConnect, 'click', () => void onDialConnectAnswer());
    listen(dom.btnDialAnswer, 'click', () => void onDialCreateAnswer());
    listen(dom.btnDialCopyAnswer, 'click', () => void copyText(dom.dialAnswerOut.value, dom.dialAnswerOut, 'ANSWER CODE'));

    listen(dom.btnNullHost, 'click', () => startNullModem('host'));
    listen(dom.btnNullJoin, 'click', () => startNullModem('guest'));
    listen(dom.btnRelayHost, 'click', () => void startRelay('host'));
    listen(dom.btnRelayJoin, 'click', () => void startRelay('guest'));
    listen(dom.btnRelayCopyRoom, 'click', () => void copyText(dom.relayRoomOut.value, dom.relayRoomOut, 'ROOM CODE'));

    const onLobbyConfigChange = (scenarioChanged = false) => {
      if (!session || session.role !== 'host') return;
      lobbyConfig = readStageConfigFromDom(scenarioChanged);
      dom.stageMapid.value = seedToMapId(lobbyConfig.seed);
      if (prefs.bridges !== lobbyConfig.bridges) {
        setBridgesPref(lobbyConfig.bridges, false);
      }
      syncLobbyDom();
      if (session.transport && session.connected) {
        session.transport.send({ t: MSG.CONFIG, config: lobbyConfig });
      }
    };
    listen(dom.lobbyScenario, 'change', () => onLobbyConfigChange(true));
    listen(dom.lobbyClicks, 'change', () => onLobbyConfigChange(false));
    listen(dom.stageComspeed, 'change', () => onLobbyConfigChange(false));
    listen(dom.stageTerpts, 'change', () => onLobbyConfigChange(false));
    listen(dom.stageBridges, 'change', () => {
      audio.playClick();
      if (session && session.role === 'host') {
        onLobbyConfigChange(false);
      } else {
        setBridgesPref(Boolean(dom.stageBridges.checked), false);
      }
    });
    listen(dom.stageRecyclers, 'change', () => {
      audio.playClick();
      onLobbyConfigChange(false);
    });
    listen(dom.stageMapid, 'change', () => {
      if (!session || session.role !== 'host') return;
      const parsed = mapIdToSeed(dom.stageMapid.value);
      if (parsed === null) {
        dom.stageMapid.value = seedToMapId(lobbyConfig.seed);
        audio.playError();
        return;
      }
      lobbyConfig = { ...lobbyConfig, seed: (parsed & 0x01FFFFFF) >>> 0 };
      dom.stageMapid.value = seedToMapId(lobbyConfig.seed);
      onLobbyConfigChange(false);
    });
    listen(dom.btnStageRand, 'click', () => {
      if (!session || session.role !== 'host') return;
      audio.playClick();
      lobbyConfig = { ...lobbyConfig, seed: randomSeed() };
      dom.stageMapid.value = seedToMapId(lobbyConfig.seed);
      onLobbyConfigChange(false);
    });
    listen(dom.btnLobbyStart, 'click', () => {
      if (session && session.role === 'host') {
        lobbyConfig = readStageConfigFromDom(false);
        startHostMatch({ ...lobbyConfig });
      }
    });
    listen(dom.btnLobbyDisconnect, 'click', () => {
      audio.playModemDrop();
      teardownSession();
      clearConnectFields();
      setConnectStatus('idle', 'DISCONNECTED.');
    });

    // Solo modal
    listen(dom.btnSoloClose, 'click', () => { audio.playClick(); closeAllModals(); });
    listen(dom.soloCallsign, 'change', () => readCallsignInput(dom.soloCallsign));
    listen(dom.soloScenario, 'change', () => {
      const sc = SCENARIOS[dom.soloScenario.value];
      if (sc) {
        dom.soloScenarioDesc.textContent = sc.description;
        dom.soloClicks.value = String(sc.defaultClicks);
        dom.soloRecyclers.checked = Boolean(sc.recyclersDefault);
      } else {
        dom.soloScenarioDesc.textContent = '';
      }
    });
    listen(dom.soloBridges, 'change', () => {
      audio.playClick();
      setBridgesPref(Boolean(dom.soloBridges.checked), true);
    });
    listen(dom.soloMapid, 'change', () => {
      const parsed = mapIdToSeed(dom.soloMapid.value);
      if (parsed !== null) {
        soloSeed = (parsed & 0x01FFFFFF) >>> 0;
      } else {
        audio.playError();
      }
      dom.soloMapid.value = seedToMapId(soloSeed);
    });
    listen(dom.btnSoloRand, 'click', () => {
      audio.playClick();
      soloSeed = randomSeed();
      dom.soloMapid.value = seedToMapId(soloSeed);
    });
    listen(dom.btnSoloLaunch, 'click', startSoloMatch);

    // Manual modal
    listen(dom.btnManualClose, 'click', () => { audio.playClick(); closeAllModals(); });

    // Pause modal
    listen(dom.btnPauseResume, 'click', () => { audio.playClick(); closeAllModals(); });
    listen(dom.btnPauseManual, 'click', () => { audio.playClick(); openModal('manual'); });
    listen(dom.btnPauseForfeit, 'click', () => {
      audio.playClick();
      battle.forfeitArmed = true;
      dom.pauseForfeitConfirm.hidden = false;
    });
    listen(dom.btnPauseForfeitNo, 'click', () => {
      audio.playClick();
      battle.forfeitArmed = false;
      dom.pauseForfeitConfirm.hidden = true;
    });
    listen(dom.btnPauseForfeitYes, 'click', () => {
      if (!battle.forfeitArmed) return;
      executeForfeit();
    });
    listen(dom.btnPauseMenu, 'click', returnToMainMenu);

    // Gameover modal
    listen(dom.btnGameoverWatch, 'click', () => startReplay(lastFilm));
    listen(dom.btnGameoverSave, 'click', saveFilm);
    listen(dom.btnGameoverRematch, 'click', () => {
      if (!session) return;
      audio.playClick();
      if (session.kind === 'solo') {
        const nextCfg = { ...session.config, seed: randomSeed() };
        session.sim.reset(nextCfg, {
          aiTeam: 1,
          aiDifficulty: session.difficulty,
          names: session.names,
          recordFilm: true,
        });
        session.config = nextCfg;
        session.map = session.sim.map;
        resetBattleView(0);
        processLocalSnapshot(session.sim.getSnapshot(0, { consumeEvents: true }));
        return;
      }
      if (!session.connected || !session.transport) return;
      session.rematch[session.localTeam] = true;
      session.transport.send({ t: MSG.REMATCH, accept: true });
      updateGameoverRematchDom();
      if (session.role === 'host' && session.rematch[0] && session.rematch[1]) {
        startHostMatch({ ...lobbyConfig, seed: randomSeed() });
      }
    });
    listen(dom.btnGameoverMenu, 'click', returnToMainMenu);

    // Backdrop click closes non-gameover modals
    const dismissible = [
      [dom.modalConnect, () => { teardownSession(); closeAllModals(); }],
      [dom.modalSolo, closeAllModals],
      [dom.modalManual, closeAllModals],
      [dom.modalPause, closeAllModals],
    ];
    for (const [el, fn] of dismissible) {
      listen(el, 'pointerdown', (e) => {
        if (e.target === el) {
          audio.playClick();
          fn();
        }
      });
    }

    // Battle HUD
    listen(dom.btnHudPal, 'click', cyclePalette);
    listen(dom.btnHudCrt, 'click', toggleScanlines);
    listen(dom.btnHudSfx, 'click', toggleMute);
    listen(dom.btnHudFs, 'click', toggleFullscreen);
    listen(dom.btnHudMenu, 'click', () => { audio.playClick(); openModal('pause'); });

    // Console switcher tabs
    listen(dom.tabConsoleBattle, 'click', () => { audio.playClick(); setConsole(CONSOLES.BATTLE); });
    listen(dom.tabConsoleRadar, 'click', () => { audio.playClick(); setConsole(CONSOLES.RADAR); });
    listen(dom.tabConsoleDrone, 'click', () => { audio.playClick(); setConsole(CONSOLES.DRONE); });
    listen(dom.tabConsoleSupport, 'click', () => { audio.playClick(); setConsole(CONSOLES.SUPPORT); });

    // Support console tabs & controls
    listen(dom.supTabStats, 'click', () => { audio.playClick(); setSupportTab(SUPPORT_TABS.STATS); });
    listen(dom.supTabRepair, 'click', () => { audio.playClick(); setSupportTab(SUPPORT_TABS.REPAIR); });
    listen(dom.supTabMisc, 'click', () => { audio.playClick(); setSupportTab(SUPPORT_TABS.MISC); });
    listen(dom.btnSupResumeTop, 'click', () => { audio.playClick(); setConsole(CONSOLES.BATTLE); });

    listen(dom.btnRepEnergy, 'click', () => sendRepairPulse('energy'));
    listen(dom.btnRepBattle, 'click', () => sendRepairPulse('battle'));
    listen(dom.btnRepRadar, 'click', () => sendRepairPulse('radar'));
    listen(dom.btnRepDrone, 'click', () => sendRepairPulse('drone'));
    listen(dom.btnRepExit, 'click', () => { audio.playClick(); setConsole(CONSOLES.BATTLE); });
    listen(dom.btnRepUnstun, 'click', () => sendRepairPulse('unstun'));

    listen(dom.btnMiscResume, 'click', () => { audio.playClick(); setConsole(CONSOLES.BATTLE); });
    listen(dom.btnMiscFog, 'click', () => {
      prefs.fogShade = !prefs.fogShade;
      savePrefs(prefs);
      applyPrefsToDom();
      lastSupportSig = '';
      audio.playClick();
      syncHud();
    });
    listen(dom.btnMiscManual, 'click', () => { audio.playClick(); openModal('manual'); });
    listen(dom.btnMiscForfeit, 'click', () => {
      audio.playClick();
      battle.miscForfeitArmed = true;
      dom.miscForfeitConfirm.hidden = false;
    });
    listen(dom.btnMiscForfeitNo, 'click', () => {
      audio.playClick();
      battle.miscForfeitArmed = false;
      dom.miscForfeitConfirm.hidden = true;
    });
    listen(dom.btnMiscForfeitYes, 'click', () => {
      if (!battle.miscForfeitArmed) return;
      executeForfeit();
    });
    listen(dom.btnMiscMenu, 'click', returnToMainMenu);

    // Telemetry magenta Group / Formation / Custom / Membership menu
    listen(dom.btnTmCloak, 'click', () => toggleGroupOption('cloak'));
    listen(dom.btnTmDig, 'click', () => toggleGroupOption('dig_in'));
    listen(dom.btnTmBlitz, 'click', () => toggleGroupOption('blitz'));
    listen(dom.btnTmMembership, 'click', () => {
      audio.playGroupMenu();
      battle.telemetryMenu = 'membership';
      lastTmenuSig = '';
      syncTelemetryMenu();
    });
    listen(dom.btnTmFormation, 'click', () => {
      audio.playGroupMenu();
      battle.telemetryMenu = 'formation';
      lastTmenuSig = '';
      syncTelemetryMenu();
    });
    listen(dom.btnTmDirect, 'click', triggerDirectUnit);
    listen(dom.btnTmExit, 'click', () => { audio.playClick(); closeTelemetryMenu(); });

    listen(dom.btnTmSweepLeft, 'click', () => issueFormationOp('sweep_left'));
    listen(dom.btnTmSweepRight, 'click', () => issueFormationOp('sweep_right'));
    listen(dom.btnTmReverse, 'click', () => issueFormationOp('reverse'));
    listen(dom.btnTmCustom, 'click', () => { audio.playGroupMenu(); openCustomEditor(); });
    listen(dom.btnTmFormExit, 'click', () => {
      audio.playClick();
      battle.telemetryMenu = 'group';
      lastTmenuSig = '';
      syncTelemetryMenu();
    });

    listen(dom.btnTmCustomSave, 'click', saveCustomFormation);
    listen(dom.btnTmCustomCancel, 'click', () => {
      audio.playClick();
      battle.telemetryMenu = 'formation';
      lastTmenuSig = '';
      syncTelemetryMenu();
    });

    listen(dom.btnTmMemRemove, 'click', () => assignGroup(null));
    dom.tmenuGroupBtns.forEach((btn) => {
      listen(btn, 'click', () => {
        const g = btn.getAttribute('data-group');
        if (GROUPS.includes(g)) assignGroup(g);
      });
    });
    listen(dom.btnTmMemExit, 'click', () => {
      audio.playClick();
      if (battle.activeGroup && getGroupAliveMembers(battle.activeGroup).length > 0) {
        battle.telemetryMenu = 'group';
        lastTmenuSig = '';
        syncTelemetryMenu();
      } else {
        closeTelemetryMenu();
      }
    });

    listen(dom.btnReady, 'click', toggleReady);
    listen(dom.btnSetupGrp, 'click', toggleGroupMenu);
    listen(dom.btnSetupHq, 'click', centerOnComCen);
    listen(dom.btnCmdHold, 'click', issueHold);
    listen(dom.btnCmdMove, 'click', () => setMode('dest'));
    listen(dom.btnCmdAttack, 'click', () => setMode('attack'));
    listen(dom.btnCmdGrp, 'click', toggleGroupMenu);
    listen(dom.btnCmdRad, 'click', () => { audio.playClick(); setConsole(CONSOLES.RADAR); });
    listen(dom.btnCmdDrn, 'click', () => { audio.playClick(); setConsole(CONSOLES.DRONE); });
    listen(dom.btnCmdHq, 'click', centerOnComCen);

    dom.groupChips.forEach((chip) => {
      listen(chip, 'click', (e) => {
        const g = chip.getAttribute('data-group');
        if (!GROUPS.includes(g)) return;
        if (e.shiftKey) assignGroup(g);
        else selectGroup(g, false);
      });
    });
    listen(dom.btnSelectAll, 'click', selectAllCombat);

    listen(dom.btnReplayToggle, 'click', () => {
      if (!replay) return;
      if (!replay.playing && replay.timeSec >= replay.durationSec) replay.timeSec = 0;
      replay.playing = !replay.playing;
      audio.playClick();
    });
    listen(dom.btnReplaySpeed, 'click', () => {
      if (!replay) return;
      const idx = REPLAY_SPEEDS.indexOf(replay.speed);
      replay.speed = REPLAY_SPEEDS[(idx + 1) % REPLAY_SPEEDS.length];
      audio.playClick();
    });
    listen(dom.replayScrubber, 'input', () => {
      if (!replay) return;
      const val = clamp(Number(dom.replayScrubber.value) / 1000, 0, 1);
      replay.timeSec = val * replay.durationSec;
    });
    listen(dom.btnReplayPersp, 'click', () => {
      if (!replay) return;
      const idx = REPLAY_PERSPECTIVES.indexOf(replay.perspective);
      replay.perspective = REPLAY_PERSPECTIVES[(idx + 1) % REPLAY_PERSPECTIVES.length];
      audio.playClick();
    });
    listen(dom.btnReplayExit, 'click', returnToMainMenu);

    listen(dom.btnChatToggle, 'click', () => {
      if (battle.chatOpen) submitChat();
      else openChat();
    });

    listen(window, 'resize', () => {
      if (screen === 'battle') resizeActiveConsole();
    });
    listen(document, 'fullscreenchange', () => {
      if (screen === 'battle') resizeActiveConsole();
    });
    listen(document, 'visibilitychange', () => {
      if (!document.hidden) {
        lastRafMs = performance.now();
        if (screen === 'battle') {
          syncHud();
          resizeActiveConsole();
        }
      }
      syncBgHostLoop();
    });
    listen(window, 'beforeunload', () => {
      teardownSession();
    });
  }

  function start() {
    populateScenarioSelect(dom.lobbyScenario);
    populateScenarioSelect(dom.soloScenario);
    populateClicksSelect(dom.lobbyClicks);
    populateClicksSelect(dom.soloClicks);
    const defaultSc = SCENARIOS[DEFAULT_MATCH_CONFIG.scenario];
    dom.soloScenario.value = defaultSc.id;
    dom.soloClicks.value = String(defaultSc.defaultClicks);
    dom.soloRecyclers.checked = Boolean(defaultSc.recyclersDefault);
    dom.soloScenarioDesc.textContent = defaultSc.description;
    dom.soloMapid.value = seedToMapId(soloSeed);
    dom.lobbyScenario.value = defaultSc.id;
    dom.lobbyClicks.value = String(defaultSc.defaultClicks);
    dom.lobbyScenarioDesc.textContent = defaultSc.description;
    buildCustomGridCells();
    applyPrefsToDom();
    syncLobbyDom();
    applyConsoleVisibility();
    updateFilmMenuState();
    updateStatsDom();
    setMenuIndex(0);
    setConnectTab('dial');
    bindDomEvents();

    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        if (screen === 'battle') resizeActiveConsole();
      });
      resizeObserver.observe(dom.battleMain);
    }

    setScreen('title');
    titleStartMs = performance.now();
    lastRafMs = titleStartMs;
    rafId = requestAnimationFrame(frame);
  }

  function destroy() {
    destroyed = true;
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (resizeObserver) resizeObserver.disconnect();
    stopBgHostLoop();
    teardownSession();
    input.destroy();
    for (let i = 0; i < cleanups.length; i += 1) {
      cleanups[i]();
    }
    cleanups.length = 0;
  }

  return { start, destroy };
}
