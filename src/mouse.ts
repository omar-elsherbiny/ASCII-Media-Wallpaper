// Pure damped mouse tracker with stillness auto-fade for Phosphor Spotlight & Glyph Repel.

const HOLD_MS = 1200;

export interface MouseFrame {
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  active: number;
}

export interface MouseTracker {
  onMove(nx: number, ny: number, nowMs: number): void;
  onLeave(): void;
  step(nowMs: number, dtSec: number): MouseFrame;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return Math.min(1, Math.max(0, v));
}

export function createMouseTracker(): MouseTracker {
  let hasMoved = false;
  let left = true;
  let lastMoveMs = -Infinity;
  let targetX = 0.5;
  let targetY = 0.5;
  let x = 0.5;
  let y = 0.5;
  let vx = 0;
  let vy = 0;
  let speed = 0;
  let active = 0;

  return {
    onMove(nx, ny, nowMs) {
      const cx = clamp01(nx);
      const cy = clamp01(ny);
      if (!hasMoved) {
        x = cx;
        y = cy;
        hasMoved = true;
      }
      targetX = cx;
      targetY = cy;
      left = false;
      lastMoveMs = nowMs;
    },

    onLeave() {
      left = true;
    },

    step(nowMs, dtSec) {
      const dt = Math.min(0.1, Math.max(0.001, dtSec));
      const posAlpha = 1 - Math.exp(-dt * 14);
      const prevX = x;
      const prevY = y;
      x += (targetX - x) * posAlpha;
      y += (targetY - y) * posAlpha;

      const vAlpha = 1 - Math.exp(-dt * 10);
      const rawVx = (x - prevX) / dt;
      const rawVy = (y - prevY) / dt;
      vx += (rawVx - vx) * vAlpha;
      vy += (rawVy - vy) * vAlpha;
      speed = Math.min(2.5, Math.hypot(vx, vy));
      if (speed < 0.005) speed = 0;

      const shouldHold = hasMoved && !left && nowMs - lastMoveMs <= HOLD_MS;
      if (shouldHold) {
        active += (1 - active) * (1 - Math.exp(-dt * 16));
        if (active > 0.995) active = 1;
      } else {
        active *= Math.exp(-dt * 3.2);
        if (active < 0.005) active = 0;
      }

      return { x, y, vx, vy, speed, active };
    },
  };
}

export function bindMouseListeners(tracker: MouseTracker, onWake: () => void): void {
  window.addEventListener('mousemove', (event) => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    tracker.onMove(event.clientX / w, event.clientY / h, performance.now());
    onWake();
  });
  window.addEventListener('mouseleave', () => {
    tracker.onLeave();
    onWake();
  });
}
