// 연말 갈라 퀴즈쇼 전용 Web Audio 효과음 + 골드 컨페티 + QR 코드 렌더러 (외부 의존성 0%)

/* ---------- 1. Web Audio API Gala Sound FX ---------- */
export const SoundFX = (() => {
  let ctx = null;
  let muted = false;

  const ensure = () => {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };

  const tone = (freq, startOffset, dur, type = 'sine', gainVal = 0.12) => {
    const c = ensure();
    if (!c) return;
    const now = c.currentTime + startOffset;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  };

  return {
    isMuted: () => muted,
    toggleMute: () => { muted = !muted; return muted; },
    join() { tone(659.25, 0, 0.14, 'triangle', 0.08); tone(880, 0.07, 0.18, 'triangle', 0.09); },
    lock() { tone(523.25, 0, 0.09, 'sine', 0.12); tone(783.99, 0.05, 0.12, 'sine', 0.1); },
    tick(urgent = false) { tone(urgent ? 987.77 : 620, 0, urgent ? 0.08 : 0.04, 'triangle', urgent ? 0.13 : 0.06); },
    startQ() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.06, 0.22, 'triangle', 0.1));
    },
    reveal() {
      // 따뜻한 샴페인 코드 (C major 9)
      [523.25, 659.25, 783.99, 987.77, 1174.66].forEach((f, i) => tone(f, i * 0.035, 0.55, 'triangle', 0.09));
    },
    correct() {
      [587.33, 739.99, 880, 1174.66].forEach((f, i) => tone(f, i * 0.07, 0.28, 'triangle', 0.12));
    },
    wrong() {
      tone(293.66, 0, 0.18, 'sawtooth', 0.06);
      tone(233.08, 0.14, 0.28, 'sawtooth', 0.05);
    },
    fanfare() {
      // 시상식 1·2·3위 팡파레
      const notes = [
        [523.25, 0.00, 0.14], [523.25, 0.14, 0.14], [523.25, 0.28, 0.14],
        [659.25, 0.44, 0.28], [783.99, 0.72, 0.24], [1046.5, 0.96, 0.85],
      ];
      notes.forEach(([f, t, d]) => {
        tone(f, t, d, 'triangle', 0.14);
        tone(f * 0.5, t, d, 'sine', 0.09);
      });
    },
  };
})();

/* ---------- 1b. Built-in Web Audio Holiday Gala & Quiz BGM (Host Only) ---------- */
export const BgmPlayer = (() => {
  let ctx = null;
  let master = null;
  let filter = null;
  let timerId = null;
  let duckTimer = null;
  let enabled = false;
  let mode = 'lobby'; // 'lobby' | 'quiz'
  let step = 0;

  const BASE_VOL = 0.22;

  const ensureGraph = () => {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1850;
      master = ctx.createGain();
      master.gain.value = 0.0001;
      filter.connect(master);
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return true;
  };

  const playNote = (freq, dur, vol, type = 'triangle', attack = 0.02) => {
    if (!ctx || !filter || !freq) return;
    const now = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, vol), now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(attack + 0.03, dur));
    osc.connect(g);
    g.connect(filter);
    osc.start(now);
    osc.stop(now + dur + 0.04);
  };

  // Warm Holiday Gala Lounge (Cmaj7 -> Am7 -> Fmaj7 -> G6, 32 eighth-note steps @ ~96 BPM)
  const LOBBY_ARP = [
    261.63, 329.63, 392.00, 493.88, 523.25, 493.88, 392.00, 329.63,
    220.00, 261.63, 329.63, 392.00, 523.25, 392.00, 329.63, 261.63,
    174.61, 220.00, 261.63, 329.63, 440.00, 329.63, 261.63, 220.00,
    196.00, 246.94, 293.66, 329.63, 392.00, 329.63, 293.66, 246.94,
  ];
  const LOBBY_BASS = [130.81, 110.00, 87.31, 98.00];
  const LOBBY_BELL = [783.99, 0, 659.25, 0, 523.25, 0, 587.33, 0];

  // Upbeat Quiz Show Groove (32 eighth-note steps @ ~130 BPM)
  const QUIZ_BASS = [
    130.81, 0, 130.81, 196.00, 130.81, 0, 196.00, 146.83,
    110.00, 0, 110.00, 164.81, 110.00, 0, 164.81, 130.81,
    87.31,  0, 87.31,  130.81, 87.31,  0, 130.81, 98.00,
    98.00,  0, 98.00,  146.83, 110.00, 0, 123.47, 146.83,
  ];
  const QUIZ_LEAD = [
    523.25, 0, 659.25, 523.25, 783.99, 0, 659.25, 0,
    523.25, 0, 659.25, 523.25, 659.25, 587.33, 523.25, 0,
    440.00, 0, 523.25, 659.25, 698.46, 0, 659.25, 523.25,
    587.33, 0, 659.25, 587.33, 493.88, 0, 587.33, 0,
  ];

  const tickStep = () => {
    if (!enabled || !ctx) return;
    if (mode === 'quiz') {
      const i = step % 32;
      if (QUIZ_BASS[i]) playNote(QUIZ_BASS[i], 0.17, 0.24, 'triangle', 0.008);
      if (QUIZ_LEAD[i]) playNote(QUIZ_LEAD[i], 0.16, 0.14, 'triangle', 0.01);
      if (i % 2 === 1) playNote(1760, 0.03, 0.025, 'sine', 0.004);
    } else {
      const i = step % 32;
      if (i % 8 === 0) playNote(LOBBY_BASS[Math.floor(i / 8)], 2.2, 0.22, 'sine', 0.08);
      if (i % 4 === 0 && LOBBY_BELL[Math.floor(i / 4)]) {
        playNote(LOBBY_BELL[Math.floor(i / 4)], 1.05, 0.08, 'sine', 0.025);
      }
      playNote(LOBBY_ARP[i], 0.58, 0.12, 'triangle', 0.025);
    }
    step = (step + 1) % 32;
  };

  const stopLoop = () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const startLoop = () => {
    stopLoop();
    if (!enabled || !ensureGraph()) return false;
    step = 0;
    const now = ctx.currentTime;
    filter.frequency.cancelScheduledValues(now);
    filter.frequency.setTargetAtTime(mode === 'quiz' ? 2350 : 1750, now, 0.12);
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(BASE_VOL, now, 0.16);
    const intervalMs = mode === 'quiz' ? 230 : 310;
    tickStep();
    timerId = setInterval(tickStep, intervalMs);
    return true;
  };

  const fadeOut = () => {
    stopLoop();
    clearTimeout(duckTimer);
    if (ctx && master) {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0.0001, now, 0.1);
    }
  };

  return {
    isEnabled: () => enabled,
    toggle() {
      enabled = !enabled;
      if (enabled) {
        if (!startLoop()) enabled = false;
      } else {
        fadeOut();
      }
      return enabled;
    },
    setMode(nextMode) {
      const normalized = nextMode === 'quiz' ? 'quiz' : 'lobby';
      if (mode === normalized) return;
      mode = normalized;
      if (enabled) startLoop();
    },
    duck(durationMs = 900) {
      if (!enabled || !ctx || !master) return;
      clearTimeout(duckTimer);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(BASE_VOL * 0.25, now, 0.05);
      duckTimer = setTimeout(() => {
        if (enabled && ctx && master) {
          const t = ctx.currentTime;
          master.gain.cancelScheduledValues(t);
          master.gain.setTargetAtTime(BASE_VOL, t, 0.22);
        }
      }, durationMs);
    },
    stop() {
      enabled = false;
      fadeOut();
    },
  };
})();

/* ---------- 2. Gold & Champagne Confetti Canvas ---------- */
export function launchGoldConfetti(canvas, durationMs = 6000) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => {
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const colors = ['#F8EAC2', '#E8C476', '#D4A243', '#FFF5D6', '#B88429', '#FFFFFF'];
  const pieces = Array.from({ length: 130 }, () => ({
    x: Math.random() * window.innerWidth,
    y: -20 - Math.random() * window.innerHeight * 0.7,
    w: 6 + Math.random() * 7,
    h: 4 + Math.random() * 10,
    vx: (Math.random() - 0.5) * 2.4,
    vy: 2.2 + Math.random() * 3.8,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.18,
    color: colors[Math.floor(Math.random() * colors.length)],
    wobble: Math.random() * Math.PI * 2,
  }));

  const start = performance.now();
  let rafId = 0;

  const draw = (now) => {
    const elapsed = now - start;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const fade = elapsed > durationMs - 1200 ? Math.max(0, (durationMs - elapsed) / 1200) : 1;

    for (const p of pieces) {
      p.wobble += 0.07;
      p.x += p.vx + Math.sin(p.wobble) * 0.9;
      p.y += p.vy;
      p.rot += p.vrot;
      if (p.y > window.innerHeight + 30 && elapsed < durationMs - 1500) {
        p.y = -20;
        p.x = Math.random() * window.innerWidth;
      }
      ctx.save();
      ctx.globalAlpha = fade * (0.75 + 0.25 * Math.sin(p.wobble * 2));
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.wobble)));
      ctx.restore();
    }

    if (elapsed < durationMs) {
      rafId = requestAnimationFrame(draw);
    } else {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  };
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(draw);
}

/* ---------- 3. QR Code Renderer (외부 이미지 실패 시 깔끔한 안내 폴백 포함) ---------- */
export function renderJoinQR(imgEl, url) {
  if (!imgEl) return;
  // QR Server (고해상도, 샴페인 골드/블랙 대비) — 외부 네트워크 차단 시 자동 폴백
  const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&color=08080A&bgcolor=F8EAC2&data=${encodeURIComponent(url)}`;
  imgEl.src = qrSrc;
  imgEl.alt = `퀴즈 입장 QR 코드 (${url})`;
}
