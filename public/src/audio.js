// Copyright 2026 Daniel Lees
// SPDX-License-Identifier: Apache-2.0

// Procedural Web Audio API retro SFX and 2400-baud modem synthesizer for Modem Wars HD.
// Lazy-initialized, zero external assets, graceful no-op when AudioContext is unavailable.

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

const DTMF_TONES = Object.freeze([
  [697, 1336], // 2
  [770, 1209], // 4
  [697, 1209], // 1
  [852, 1336], // 8
  [770, 1477], // 6
  [852, 1209], // 7
  [770, 1336], // 5
]);

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;
  let volume = 0.18;

  let lastShotMs = -1e9;
  let lastBlastMs = -1e9;
  let lastAlertMs = -1e9;
  let lastDroneAlertMs = -1e9;
  let lastRadarPingMs = -1e9;
  let lastRepairMs = -1e9;
  let lastStunMs = -1e9;
  let lastGroupMenuMs = -1e9;

  function nowMs() {
    if (ctx && Number.isFinite(ctx.currentTime)) return ctx.currentTime * 1000;
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function applyGain() {
    if (!ctx || !master) return;
    const target = muted ? 0 : volume;
    try {
      master.gain.setTargetAtTime(target, ctx.currentTime, 0.012);
    } catch {
      master.gain.value = target;
    }
  }

  function ensureContext() {
    if (ctx) return ctx;
    const AudioCtx = typeof globalThis !== 'undefined'
      ? (globalThis.AudioContext || globalThis.webkitAudioContext)
      : null;
    if (typeof AudioCtx !== 'function') return null;
    try {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.12;
        master.connect(comp);
        comp.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      return ctx;
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer) return noiseBuffer;
    const len = Math.max(1, Math.floor(ac.sampleRate * 1.4));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 0x19880901;
    for (let i = 0; i < len; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  function ready() {
    if (muted) return null;
    const ac = ensureContext();
    if (!ac) return null;
    if (ac.state === 'suspended' && typeof ac.resume === 'function') {
      ac.resume().catch(() => {});
    }
    if (ac.state === 'closed') return null;
    return ac;
  }

  function tone(ac, {
    type = 'square',
    freq = 440,
    freqEnd = null,
    start = ac.currentTime,
    duration = 0.08,
    gain = 0.25,
    filterFreq = null,
    filterType = 'lowpass',
    exp = true,
  }) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    osc.type = type;
    const f0 = Math.max(20, freq);
    osc.frequency.setValueAtTime(f0, start);
    if (freqEnd !== null) {
      const f1 = Math.max(20, freqEnd);
      if (exp) osc.frequency.exponentialRampToValueAtTime(f1, start + duration);
      else osc.frequency.linearRampToValueAtTime(f1, start + duration);
    }

    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(0.008, duration * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    let flt = null;
    if (filterFreq !== null) {
      flt = ac.createBiquadFilter();
      flt.type = filterType;
      flt.frequency.setValueAtTime(filterFreq, start);
      osc.connect(flt);
      flt.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.015);
    osc.onended = () => {
      try {
        osc.disconnect();
        if (flt) flt.disconnect();
        env.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
    };
  }

  function noise(ac, {
    start = ac.currentTime,
    duration = 0.18,
    gain = 0.3,
    freqStart = 1200,
    freqEnd = 200,
    filterType = 'lowpass',
    q = 1.0,
  }) {
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);
    const flt = ac.createBiquadFilter();
    flt.type = filterType;
    flt.Q.setValueAtTime(q, start);
    flt.frequency.setValueAtTime(Math.max(40, freqStart), start);
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);

    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(0.012, duration * 0.15));
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(flt);
    flt.connect(env);
    env.connect(master);
    src.start(start);
    src.stop(start + duration + 0.02);
    src.onended = () => {
      try {
        src.disconnect();
        flt.disconnect();
        env.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
    };
  }

  function unlock() {
    const ac = ensureContext();
    if (ac && ac.state === 'suspended' && typeof ac.resume === 'function') {
      ac.resume().catch(() => {});
    }
  }

  function setMuted(value) {
    muted = Boolean(value);
    applyGain();
  }

  function isMuted() {
    return muted;
  }

  function setVolume(v) {
    volume = clamp(Number(v), 0, 1);
    applyGain();
  }

  function playClick() {
    const ac = ready();
    if (!ac) return;
    tone(ac, { type: 'triangle', freq: 1180, freqEnd: 580, duration: 0.024, gain: 0.22 });
  }

  function playSelect() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, { type: 'square', freq: 520, start: t, duration: 0.036, gain: 0.13, filterFreq: 2200 });
    tone(ac, { type: 'square', freq: 780, start: t + 0.036, duration: 0.048, gain: 0.15, filterFreq: 2600 });
  }

  function playOrder() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, { type: 'triangle', freq: 440, start: t, duration: 0.035, gain: 0.22 });
    tone(ac, { type: 'triangle', freq: 660, start: t + 0.035, duration: 0.035, gain: 0.24 });
    tone(ac, { type: 'square', freq: 880, start: t + 0.07, duration: 0.05, gain: 0.12, filterFreq: 2400 });
  }

  function playReady() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i += 1) {
      tone(ac, {
        type: 'square',
        freq: notes[i],
        start: t + i * 0.065,
        duration: i === notes.length - 1 ? 0.16 : 0.06,
        gain: 0.15,
        filterFreq: 2800,
      });
    }
  }

  function playError() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, { type: 'sawtooth', freq: 195, freqEnd: 135, start: t, duration: 0.13, gain: 0.22, filterFreq: 750 });
  }

  function playShot(kind = 'pulse') {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastShotMs < 48) return;
    lastShotMs = now;
    const t = ac.currentTime;

    if (kind === 'bolt') {
      tone(ac, { type: 'triangle', freq: 1480, freqEnd: 460, start: t, duration: 0.06, gain: 0.20 });
    } else if (kind === 'shell') {
      tone(ac, { type: 'sine', freq: 170, freqEnd: 52, start: t, duration: 0.18, gain: 0.36 });
      noise(ac, { start: t, duration: 0.14, gain: 0.22, freqStart: 780, freqEnd: 140 });
    } else if (kind === 'missile') {
      noise(ac, { start: t, duration: 0.36, gain: 0.28, freqStart: 360, freqEnd: 1850, filterType: 'bandpass', q: 1.4 });
      tone(ac, { type: 'sawtooth', freq: 120, freqEnd: 68, start: t, duration: 0.30, gain: 0.16, filterFreq: 420 });
    } else {
      tone(ac, { type: 'square', freq: 1120, freqEnd: 250, start: t, duration: 0.09, gain: 0.13, filterFreq: 2600 });
      tone(ac, { type: 'triangle', freq: 920, freqEnd: 220, start: t, duration: 0.085, gain: 0.14 });
    }
  }

  function playBlast(size = 1) {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastBlastMs < 70) return;
    lastBlastMs = now;
    const s = clamp(Number(size) || 1, 0.4, 3.0);
    const dur = 0.22 + s * 0.18;
    const t = ac.currentTime;

    tone(ac, { type: 'sine', freq: 115 / Math.sqrt(s * 0.7), freqEnd: 26, start: t, duration: dur * 0.85, gain: Math.min(0.45, 0.26 * s) });
    noise(ac, {
      start: t,
      duration: dur,
      gain: Math.min(0.42, 0.22 * s),
      freqStart: 1350,
      freqEnd: 120,
      filterType: 'lowpass',
    });
  }

  function playModemDial() {
    const ac = ready();
    if (!ac) return;
    let t = ac.currentTime;
    // Brief North American dial tone
    tone(ac, { type: 'sine', freq: 350, start: t, duration: 0.18, gain: 0.14 });
    tone(ac, { type: 'sine', freq: 440, start: t, duration: 0.18, gain: 0.14 });
    t += 0.22;
    for (const [f1, f2] of DTMF_TONES) {
      tone(ac, { type: 'sine', freq: f1, start: t, duration: 0.055, gain: 0.15 });
      tone(ac, { type: 'sine', freq: f2, start: t, duration: 0.055, gain: 0.15 });
      t += 0.082;
    }
  }

  function playModemConnect() {
    const ac = ready();
    if (!ac) return;
    let t = ac.currentTime;
    // 2100 Hz answer tone with slight dual-detune wobble
    tone(ac, { type: 'sine', freq: 2100, start: t, duration: 0.28, gain: 0.14 });
    tone(ac, { type: 'sine', freq: 2106, start: t + 0.12, duration: 0.16, gain: 0.08 });
    t += 0.30;

    // Alternating V.22bis FSK handshake chirps
    const fsk = [980, 1180, 1650, 1850, 1180, 1850, 980, 1650, 1850, 1650];
    for (const f of fsk) {
      tone(ac, { type: 'square', freq: f, start: t, duration: 0.032, gain: 0.10, filterFreq: 2600 });
      t += 0.034;
    }

    // Brief carrier-training hiss burst
    noise(ac, { start: t, duration: 0.24, gain: 0.18, freqStart: 1700, freqEnd: 1300, filterType: 'bandpass', q: 1.8 });
    tone(ac, { type: 'sine', freq: 1200, freqEnd: 2400, start: t + 0.04, duration: 0.14, gain: 0.08 });
    t += 0.26;

    // Clean carrier-lock confirmation chirp
    tone(ac, { type: 'triangle', freq: 1046.5, start: t, duration: 0.065, gain: 0.20 });
    tone(ac, { type: 'triangle', freq: 1567.98, start: t + 0.065, duration: 0.11, gain: 0.22 });
  }

  function playModemDrop() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    noise(ac, { start: t, duration: 0.16, gain: 0.14, freqStart: 1400, freqEnd: 400, filterType: 'bandpass', q: 1.5 });
    tone(ac, { type: 'sawtooth', freq: 1650, freqEnd: 320, start: t + 0.04, duration: 0.24, gain: 0.15, filterFreq: 2000 });
    tone(ac, { type: 'triangle', freq: 180, freqEnd: 60, start: t + 0.30, duration: 0.04, gain: 0.22 });
  }

  function playScore() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    const notes = [783.99, 987.77, 1174.66, 1567.98];
    for (let i = 0; i < notes.length; i += 1) {
      tone(ac, { type: 'triangle', freq: notes[i], start: t + i * 0.05, duration: 0.085, gain: 0.22 });
    }
  }

  function playAlert() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastAlertMs < 350) return;
    lastAlertMs = now;
    const t = ac.currentTime;
    tone(ac, { type: 'square', freq: 880, start: t, duration: 0.09, gain: 0.16, filterFreq: 2200 });
    tone(ac, { type: 'square', freq: 660, start: t + 0.10, duration: 0.09, gain: 0.16, filterFreq: 2000 });
    tone(ac, { type: 'square', freq: 880, start: t + 0.20, duration: 0.11, gain: 0.16, filterFreq: 2200 });
  }

  function playDroneAlert() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastDroneAlertMs < 550) return;
    lastDroneAlertMs = now;
    const t = ac.currentTime;
    for (let i = 0; i < 2; i += 1) {
      const off = i * 0.19;
      tone(ac, { type: 'square', freq: 1180, freqEnd: 920, start: t + off, duration: 0.13, gain: 0.17, filterFreq: 2600 });
      tone(ac, { type: 'sawtooth', freq: 590, freqEnd: 460, start: t + off, duration: 0.13, gain: 0.11, filterFreq: 1400 });
    }
  }

  function playRadarPing() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastRadarPingMs < 280) return;
    lastRadarPingMs = now;
    const t = ac.currentTime;
    tone(ac, { type: 'sine', freq: 2180, freqEnd: 2060, start: t, duration: 0.11, gain: 0.16 });
    tone(ac, { type: 'triangle', freq: 4320, freqEnd: 4160, start: t, duration: 0.04, gain: 0.06 });
  }

  function playRepair() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastRepairMs < 95) return;
    lastRepairMs = now;
    const t = ac.currentTime;
    noise(ac, { start: t, duration: 0.03, gain: 0.12, freqStart: 2200, freqEnd: 900, filterType: 'bandpass', q: 2.2 });
    tone(ac, { type: 'triangle', freq: 380, freqEnd: 820, start: t + 0.015, duration: 0.065, gain: 0.20 });
  }

  function playStun() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastStunMs < 180) return;
    lastStunMs = now;
    const t = ac.currentTime;
    tone(ac, { type: 'sawtooth', freq: 1680, freqEnd: 140, start: t, duration: 0.28, gain: 0.18, filterFreq: 2800 });
    tone(ac, { type: 'square', freq: 1240, freqEnd: 95, start: t + 0.02, duration: 0.24, gain: 0.12, filterFreq: 2200 });
    noise(ac, { start: t, duration: 0.16, gain: 0.18, freqStart: 3200, freqEnd: 420, filterType: 'bandpass', q: 1.6 });
  }

  function playGroupMenu() {
    const ac = ready();
    if (!ac) return;
    const now = nowMs();
    if (now - lastGroupMenuMs < 60) return;
    lastGroupMenuMs = now;
    const t = ac.currentTime;
    tone(ac, { type: 'triangle', freq: 740, freqEnd: 960, start: t, duration: 0.045, gain: 0.16 });
  }

  function playVictory() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    const seq = [
      [523.25, 0.00, 0.10],
      [659.25, 0.10, 0.10],
      [783.99, 0.20, 0.10],
      [1046.5, 0.30, 0.20],
      [783.99, 0.52, 0.10],
      [1046.5, 0.64, 0.34],
    ];
    for (const [freq, off, dur] of seq) {
      tone(ac, { type: 'square', freq, start: t + off, duration: dur, gain: 0.15, filterFreq: 2800 });
      tone(ac, { type: 'triangle', freq: freq * 0.5, start: t + off, duration: dur, gain: 0.16 });
    }
  }

  function playDefeat() {
    const ac = ready();
    if (!ac) return;
    const t = ac.currentTime;
    const seq = [
      [440.0, 0.00, 0.16],
      [392.0, 0.18, 0.16],
      [349.23, 0.36, 0.16],
      [261.63, 0.54, 0.42],
    ];
    for (const [freq, off, dur] of seq) {
      tone(ac, { type: 'sawtooth', freq, start: t + off, duration: dur, gain: 0.14, filterFreq: 1100 });
      tone(ac, { type: 'triangle', freq: freq * 0.5, start: t + off, duration: dur, gain: 0.16 });
    }
  }

  return {
    unlock,
    setMuted,
    isMuted,
    setVolume,
    playClick,
    playSelect,
    playOrder,
    playReady,
    playError,
    playShot,
    playBlast,
    playModemDial,
    playModemConnect,
    playModemDrop,
    playScore,
    playAlert,
    playDroneAlert,
    playRadarPing,
    playRepair,
    playStun,
    playGroupMenu,
    playVictory,
    playDefeat,
  };
}
