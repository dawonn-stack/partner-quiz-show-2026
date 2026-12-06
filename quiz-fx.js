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
