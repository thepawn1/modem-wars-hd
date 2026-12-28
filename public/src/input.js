// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Pointer and keyboard input controller for Modem Wars HD.

import { CONSOLES, GRID_W, GROUPS, PHASES, SUPPORT_TABS, UNIT_SPECS } from './constants.js';
import { droneHitTest, radarHitTest, radarScreenToWorld, repairHitTest } from './consoles.js';
import { screenToStrategicWorld, screenToTacticalWorld } from './renderer.js';

const DRAG_THRESHOLD_PX = 6;
const DOUBLE_TAP_MS = 380;
const PAN_SPEED_TILES_PER_SEC = 18;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock']);
const DIGIT_CODES = Object.freeze(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6']);
const CONSOLE_KEYS = Object.freeze(['F1', 'F2', 'F3', 'F4']);

function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function getLocalCoords(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function toWorld(pane, canvas, clientX, clientY, ctx) {
  if (pane === 'strategic') {
    return screenToStrategicWorld(canvas, clientX, clientY, ctx.flip);
  }
  return screenToTacticalWorld(canvas, clientX, clientY, ctx.cameraX, ctx.cameraY, ctx.flip);
}

function findUnitNear(units, wx, wy, pane, canvasWidth, filterTeam = null, preferTeam = null) {
  if (!Array.isArray(units) || units.length === 0) return null;
  const baseRadius = pane === 'strategic'
    ? Math.max(1.05, (GRID_W / Math.max(1, canvasWidth)) * 8.5)
    : 0.64;

  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    if (filterTeam !== null && u.team !== filterTeam) continue;
    const spec = UNIT_SPECS[u.type];
    const radius = pane === 'strategic'
      ? (u.type === 'comcen' ? baseRadius * 1.25 : baseRadius)
      : Math.max(baseRadius, spec ? spec.radius * 1.55 : baseRadius);
    const dist = Math.hypot(u.x - wx, u.y - wy);
    if (dist > radius) continue;
    const bias = preferTeam !== null && u.team === preferTeam ? -0.35 : 0;
    const score = dist + bias;
    if (score < bestScore) {
      bestScore = score;
      best = u;
    }
  }
  return best;
}

function hasFriendlySelection(ctx) {
  if (!ctx.selectedIds || ctx.selectedIds.size === 0 || !Array.isArray(ctx.units)) return false;
  for (let i = 0; i < ctx.units.length; i += 1) {
    const u = ctx.units[i];
    if (u.team === ctx.localTeam && ctx.selectedIds.has(u.id)) return true;
  }
  return false;
}

export function createInputController({
  strategicCanvas,
  tacticalCanvas,
  radarCanvas,
  droneCanvas,
  repairCanvas,
  chatInput,
  getContext,
  handlers,
}) {
  const pressedCodes = new Set();
  let drag = null;
  let lastGroupTap = null;
  let lastGroupTapAt = 0;
  let suppressNextClick = false;
  const cleanups = [];

  function listen(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  function clearDrag() {
    if (drag) {
      drag = null;
      handlers.onDragBox(null);
    }
  }

  function clearKeys() {
    pressedCodes.clear();
  }

  function bindBattleCanvas(pane, canvas) {
    listen(canvas, 'contextmenu', (e) => {
      e.preventDefault();
    });

    listen(canvas, 'wheel', (e) => {
      e.preventDefault();
    }, { passive: false });

    listen(canvas, 'pointerdown', (e) => {
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.BATTLE) return;
      handlers.onUserGesture();
      if (ctx.chatOpen) handlers.onCloseChat();

      const local = getLocalCoords(canvas, e.clientX, e.clientY);
      const world = toWorld(pane, canvas, e.clientX, e.clientY, ctx);

      if (e.button === 2) {
        e.preventDefault();
        clearDrag();
        if (ctx.replayMode) {
          handlers.onMoveCamera(world.x, world.y);
          return;
        }
        const enemy = findUnitNear(ctx.units, world.x, world.y, pane, local.width, 1 - ctx.localTeam);
        handlers.onContextCommand({
          pane,
          x: world.x,
          y: world.y,
          enemyId: enemy ? enemy.id : null,
          attackMove: Boolean(e.shiftKey || e.altKey),
        });
        return;
      }

      if (e.button !== 0) return;
      e.preventDefault();

      // Active targeting mode commits immediately on left-down for crisp response.
      if (!ctx.replayMode && ctx.mode && ctx.mode !== 'normal') {
        const enemy = findUnitNear(ctx.units, world.x, world.y, pane, local.width, 1 - ctx.localTeam);
        handlers.onTargetCommit({
          mode: ctx.mode,
          x: world.x,
          y: world.y,
          enemyId: enemy ? enemy.id : null,
        });
        suppressNextClick = true;
        return;
      }

      drag = {
        pane,
        canvas,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startLocalX: local.x,
        startLocalY: local.y,
        shiftKey: Boolean(e.shiftKey),
        active: false,
      };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore when synthetic events have no active pointer capture.
      }
    });

    listen(canvas, 'pointermove', (e) => {
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.BATTLE) return;
      const local = getLocalCoords(canvas, e.clientX, e.clientY);
      const world = toWorld(pane, canvas, e.clientX, e.clientY, ctx);
      handlers.onHoverWorld(world);

      if (!drag || drag.pane !== pane) return;
      const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      if (!drag.active && dist >= DRAG_THRESHOLD_PX) {
        drag.active = true;
      }
      if (drag.active) {
        handlers.onDragBox({
          pane,
          x0: drag.startLocalX,
          y0: drag.startLocalY,
          x1: local.x,
          y1: local.y,
        });
      }
    });

    function finishPointer(e, cancelled) {
      if (!drag || drag.pane !== pane) return;
      const current = drag;
      drag = null;
      handlers.onDragBox(null);
      try {
        if (canvas.hasPointerCapture && canvas.hasPointerCapture(current.pointerId)) {
          canvas.releasePointerCapture(current.pointerId);
        }
      } catch {
        // Ignore capture release mismatch.
      }
      if (cancelled) return;
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }

      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.BATTLE) return;

      if (current.active) {
        const w0 = toWorld(pane, canvas, current.startClientX, current.startClientY, ctx);
        const w1 = toWorld(pane, canvas, e.clientX, e.clientY, ctx);
        handlers.onBoxSelect({
          minX: Math.min(w0.x, w1.x),
          maxX: Math.max(w0.x, w1.x),
          minY: Math.min(w0.y, w1.y),
          maxY: Math.max(w0.y, w1.y),
          additive: current.shiftKey,
        });
        return;
      }

      const local = getLocalCoords(canvas, e.clientX, e.clientY);
      const world = toWorld(pane, canvas, e.clientX, e.clientY, ctx);
      const hit = findUnitNear(ctx.units, world.x, world.y, pane, local.width, null, ctx.localTeam);
      if (hit) {
        handlers.onSelectUnit(hit.id, Boolean(e.shiftKey));
      } else if (pane === 'strategic') {
        handlers.onMoveCamera(world.x, world.y);
      } else {
        handlers.onClearSelection();
      }
    }

    listen(canvas, 'pointerup', (e) => finishPointer(e, false));
    listen(canvas, 'pointercancel', (e) => finishPointer(e, true));

    listen(canvas, 'pointerleave', () => {
      if (!drag) handlers.onHoverWorld(null);
    });

    listen(canvas, 'dblclick', (e) => {
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.replayMode || ctx.console !== CONSOLES.BATTLE) return;
      if (ctx.mode && ctx.mode !== 'normal') return;
      const local = getLocalCoords(canvas, e.clientX, e.clientY);
      const world = toWorld(pane, canvas, e.clientX, e.clientY, ctx);
      const hit = findUnitNear(ctx.units, world.x, world.y, pane, local.width, ctx.localTeam);
      if (hit) {
        e.preventDefault();
        handlers.onSelectType(hit.type);
      }
    });
  }

  bindBattleCanvas('strategic', strategicCanvas);
  bindBattleCanvas('tactical', tacticalCanvas);

  if (radarCanvas) {
    listen(radarCanvas, 'contextmenu', (e) => e.preventDefault());
    listen(radarCanvas, 'pointermove', (e) => {
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.RADAR || ctx.replayMode) return;
      const world = radarScreenToWorld(radarCanvas, e.clientX, e.clientY, ctx.comcenX, ctx.comcenY, ctx.flip);
      if (world) {
        handlers.onRadarAim(world);
      }
    });
    listen(radarCanvas, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.RADAR || ctx.replayMode) return;
      e.preventDefault();
      handlers.onUserGesture();
      if (ctx.chatOpen) handlers.onCloseChat();
      const hit = radarHitTest(radarCanvas, e.clientX, e.clientY);
      if (!hit) return;
      if (hit.kind === 'screen') {
        const world = radarScreenToWorld(radarCanvas, e.clientX, e.clientY, ctx.comcenX, ctx.comcenY, ctx.flip);
        if (world) handlers.onRadarAim(world);
        handlers.onRadarFire(world);
      } else if (hit.kind === 'fire') {
        handlers.onRadarFire(null);
      }
    });
  }

  if (droneCanvas) {
    listen(droneCanvas, 'contextmenu', (e) => e.preventDefault());
    listen(droneCanvas, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      const ctx = getContext();
      if (ctx.screen !== 'battle' || ctx.hasOpenModal || ctx.console !== CONSOLES.DRONE || ctx.replayMode) return;
      e.preventDefault();
      handlers.onUserGesture();
      if (ctx.chatOpen) handlers.onCloseChat();
      const hit = droneHitTest(droneCanvas, e.clientX, e.clientY);
      if (hit === 'launch') handlers.onDroneLaunch();
      else if (hit === 'strike') handlers.onDroneStrike();
    });
  }

  if (repairCanvas) {
    listen(repairCanvas, 'contextmenu', (e) => e.preventDefault());
    listen(repairCanvas, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      const ctx = getContext();
      if (
        ctx.screen !== 'battle'
        || ctx.hasOpenModal
        || ctx.console !== CONSOLES.SUPPORT
        || ctx.supportTab !== SUPPORT_TABS.REPAIR
        || ctx.replayMode
      ) {
        return;
      }
      e.preventDefault();
      handlers.onUserGesture();
      const hit = repairHitTest(repairCanvas, e.clientX, e.clientY);
      if (hit) handlers.onRepairCanvasHit(hit);
    });
  }

  if (chatInput) {
    listen(chatInput, 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handlers.onSubmitChat();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handlers.onCloseChat();
      }
    });
  }

  listen(window, 'keydown', (e) => {
    const ctx = getContext();
    const typing = isTypingTarget(e.target);

    if (ctx.screen === 'title') {
      if (!MODIFIER_KEYS.has(e.key) && !e.repeat) {
        e.preventDefault();
        handlers.onTitleContinue();
      }
      return;
    }

    if (e.key === 'Escape') {
      if (ctx.hasOpenModal) {
        e.preventDefault();
        handlers.onEscapeModal();
      } else if (ctx.screen === 'battle') {
        e.preventDefault();
        if (ctx.telemetryMenuOpen) {
          handlers.onCloseTelemetryMenu();
        } else if (ctx.mode && ctx.mode !== 'normal') {
          handlers.onCancelMode();
        } else if (ctx.chatOpen) {
          handlers.onCloseChat();
        } else if (!ctx.replayMode && ctx.console !== CONSOLES.BATTLE) {
          handlers.onConsoleKey(1);
        } else {
          handlers.onTogglePause();
        }
      }
      return;
    }

    // Always block browser F1-F4 defaults during battle (unless a modal or text field owns focus).
    const fnIdx = CONSOLE_KEYS.indexOf(e.code);
    if (fnIdx !== -1 && ctx.screen === 'battle' && !ctx.hasOpenModal) {
      e.preventDefault();
      if (!e.repeat && !ctx.replayMode) {
        if (ctx.chatOpen) handlers.onCloseChat();
        handlers.onUserGesture();
        handlers.onConsoleKey(fnIdx + 1);
      }
      return;
    }

    if (ctx.hasOpenModal || typing) {
      return;
    }

    // Fullscreen toggle on menu and battle.
    if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
      e.preventDefault();
      handlers.onToggleFullscreen();
      return;
    }

    if (ctx.screen === 'menu') {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        if (e.key === 'Enter' && e.repeat) return;
        handlers.onMenuKey(e.key);
      }
      return;
    }

    if (ctx.screen !== 'battle') return;

    handlers.onUserGesture();
    const hasMod = e.ctrlKey || e.metaKey || e.altKey;
    const isPlaying = ctx.phase === PHASES.PLAYING && !ctx.replayMode;
    const activeConsole = ctx.console || CONSOLES.BATTLE;
    const isBattle = activeConsole === CONSOLES.BATTLE;
    const isRadar = activeConsole === CONSOLES.RADAR;
    const isDrone = activeConsole === CONSOLES.DRONE;
    const isSupport = activeConsole === CONSOLES.SUPPORT;
    const selectedFriendly = isBattle && hasFriendlySelection(ctx);
    const isButtonTarget = Boolean(e.target && e.target.tagName === 'BUTTON');

    if (
      e.code === 'ArrowUp'
      || e.code === 'ArrowDown'
      || e.code === 'ArrowLeft'
      || e.code === 'ArrowRight'
    ) {
      e.preventDefault();
      if (isSupport) {
        if (!e.repeat && ctx.supportTab === SUPPORT_TABS.REPAIR) {
          if (e.code === 'ArrowUp') handlers.onRepairNav(-1);
          else if (e.code === 'ArrowDown') handlers.onRepairNav(1);
        }
        return;
      }
      pressedCodes.add(e.code);
      return;
    }

    if (!hasMod && (e.code === 'KeyW' || e.code === 'KeyS')) {
      if (isSupport) {
        if (!e.repeat && ctx.supportTab === SUPPORT_TABS.REPAIR) {
          handlers.onRepairNav(e.code === 'KeyW' ? -1 : 1);
        }
        return;
      }
      pressedCodes.add(e.code);
      return;
    }

    if (!hasMod && (e.code === 'KeyA' || e.code === 'KeyD')) {
      if (isBattle && isPlaying && selectedFriendly) {
        if (!e.repeat) {
          e.preventDefault();
          handlers.onSetMode(e.code === 'KeyA' ? 'attack' : 'dest');
        }
      } else if (!isSupport) {
        pressedCodes.add(e.code);
      }
      return;
    }

    if (e.repeat || hasMod) return;

    if (e.code === 'Space' || e.key === 'Enter') {
      if (!ctx.replayMode && isRadar) {
        e.preventDefault();
        handlers.onRadarFire(null);
        return;
      }
      if (!ctx.replayMode && isDrone) {
        e.preventDefault();
        handlers.onDroneTrigger();
        return;
      }
      if (!ctx.replayMode && isSupport && ctx.supportTab === SUPPORT_TABS.REPAIR) {
        if (e.code === 'Space' || !isButtonTarget) {
          e.preventDefault();
          handlers.onRepairTrigger();
          return;
        }
        return;
      }
      if (e.code === 'Space') {
        if (isBattle && ctx.telemetryMenuOpen && isButtonTarget) return;
        e.preventDefault();
        if (ctx.replayMode) {
          handlers.onReplayToggle();
        } else {
          handlers.onCenterComCen();
        }
        return;
      }
      if (e.key === 'Enter' && ctx.canChat && isBattle) {
        e.preventDefault();
        handlers.onOpenChat();
        return;
      }
      return;
    }

    if (e.code === 'KeyT' && ctx.canChat) {
      e.preventDefault();
      handlers.onOpenChat();
      return;
    }

    if (e.code === 'KeyC') {
      e.preventDefault();
      handlers.onCenterComCen();
      return;
    }

    if (e.code === 'KeyP') {
      e.preventDefault();
      if (ctx.mode && ctx.mode !== 'normal') {
        handlers.onCancelMode();
      } else {
        handlers.onTogglePause();
      }
      return;
    }

    if (ctx.replayMode) {
      if (e.code === 'Tab' && isBattle) {
        e.preventDefault();
        handlers.onCycleUnit(Boolean(e.shiftKey));
      }
      return;
    }

    if (isPlaying && e.code === 'KeyM') {
      e.preventDefault();
      handlers.onConsoleKey(2);
      return;
    }

    if (isPlaying && e.code === 'KeyX') {
      e.preventDefault();
      handlers.onDroneKey();
      return;
    }

    if (!isBattle) return;

    if (e.code === 'Tab') {
      e.preventDefault();
      handlers.onCycleUnit(Boolean(e.shiftKey));
      return;
    }

    const digitIdx = DIGIT_CODES.indexOf(e.code);
    if (digitIdx !== -1) {
      e.preventDefault();
      const group = GROUPS[digitIdx];
      if (e.shiftKey) {
        handlers.onAssignGroup(group);
      } else {
        const now = performance.now();
        const isDouble = lastGroupTap === group && now - lastGroupTapAt <= DOUBLE_TAP_MS;
        lastGroupTap = group;
        lastGroupTapAt = now;
        handlers.onSelectGroup(group, isDouble);
      }
      return;
    }

    if (e.code === 'Backquote' || e.key === '~' || e.key === '`') {
      e.preventDefault();
      handlers.onSelectAll();
      return;
    }

    if (e.code === 'KeyG') {
      if (ctx.phase === PHASES.SETUP || ctx.phase === PHASES.PLAYING) {
        e.preventDefault();
        handlers.onGroupMenu();
      }
      return;
    }

    if (!isPlaying) return;

    switch (e.code) {
      case 'KeyH':
        e.preventDefault();
        handlers.onHold();
        break;
      case 'KeyR':
        e.preventDefault();
        handlers.onRetreat();
        break;
      default:
        break;
    }
  });

  listen(window, 'keyup', (e) => {
    pressedCodes.delete(e.code);
  });

  listen(window, 'blur', () => {
    clearKeys();
    clearDrag();
  });

  function getSteerVector() {
    let vx = 0;
    let vy = 0;
    if (pressedCodes.has('ArrowLeft') || pressedCodes.has('KeyA')) vx -= 1;
    if (pressedCodes.has('ArrowRight') || pressedCodes.has('KeyD')) vx += 1;
    if (pressedCodes.has('ArrowUp') || pressedCodes.has('KeyW')) vy -= 1;
    if (pressedCodes.has('ArrowDown') || pressedCodes.has('KeyS')) vy += 1;
    return { vx, vy };
  }

  function getPanDelta(dtSec, flip) {
    const { vx, vy } = getSteerVector();
    if (vx === 0 && vy === 0) return { dx: 0, dy: 0 };
    const len = Math.hypot(vx, vy);
    const step = (PAN_SPEED_TILES_PER_SEC * dtSec) / len;
    const svx = vx * step;
    const svy = vy * step;
    return {
      dx: flip ? -svx : svx,
      dy: flip ? -svy : svy,
    };
  }

  function destroy() {
    clearKeys();
    clearDrag();
    for (let i = 0; i < cleanups.length; i += 1) {
      cleanups[i]();
    }
    cleanups.length = 0;
  }

  return {
    getPanDelta,
    getSteerVector,
    clearKeys,
    clearDrag,
    destroy,
  };
}
