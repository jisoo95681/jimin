/** Easing, tweens and critically-damped springs. */

export const ease = {
  linear: (t) => t,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inCubic: (t) => t * t * t,
  outQuint: (t) => 1 - Math.pow(1 - t, 5),
  inOutQuint: (t) => (t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2),
  /** Slow lift-off, long glide, soft settle — the arrival flight. */
  cinematic: (t) => {
    const a = t * t * t;
    const b = 1 - Math.pow(1 - t, 4.2);
    return a * (1 - t) + b * t;
  },
  outBack: (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2),
};

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Frame-rate independent exponential approach. */
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** Critically damped spring — no overshoot, smooth arrival. */
export class Spring {
  constructor(value = 0, stiffness = 9) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.stiffness = stiffness;
  }
  set(v) { this.value = this.target = v; this.velocity = 0; }
  update(dt) {
    const w = this.stiffness;
    const d = clamp(dt, 0, 0.05);
    const delta = this.value - this.target;
    const a = -w * w * delta - 2 * w * this.velocity;
    this.velocity += a * d;
    this.value += this.velocity * d;
    return this.value;
  }
}

/** A simple time-driven tween queue. */
export class Timeline {
  constructor() { this.items = []; }
  add(duration, onUpdate, easing = ease.inOutCubic, onDone = null) {
    this.items.push({ duration, onUpdate, easing, onDone, elapsed: 0, started: false });
    return this;
  }
  wait(duration) { return this.add(duration, () => {}, ease.linear); }
  get done() { return this.items.length === 0; }
  update(dt) {
    if (!this.items.length) return;
    const item = this.items[0];
    item.started = true;
    item.elapsed += dt;
    const t = item.duration <= 0 ? 1 : clamp(item.elapsed / item.duration, 0, 1);
    item.onUpdate(item.easing(t), t);
    if (t >= 1) {
      this.items.shift();
      if (item.onDone) item.onDone();
      // A zero-length leftover shouldn't eat a frame.
      if (this.items.length && this.items[0].duration === 0) this.update(0);
    }
  }
  clear() { this.items.length = 0; }
}

/** Quadratic Bezier through three points, written into `out`. */
export function bezier3(out, p0, p1, p2, t) {
  const u = 1 - t;
  out.x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x;
  out.y = u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y;
  out.z = u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z;
  return out;
}
