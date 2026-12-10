/*!
 * Wire physics and drawing from NodeGraph, a DesignPass.dev component by Ernest Liu
 * (ernestliu.com). Docs & live playground: https://designpass.dev/components/node-graph
 * MIT licensed. Keep this notice in copies and adaptations.
 *
 * Adapted for SchemaLoom: the helpers below are NodeGraph's own (`stepSpring`,
 * `wireControls`, bolts, strikes, the perimeter arc, sparks), lifted out of its component so
 * the React Flow canvas can draw the same electric live wire and the same landing. Values
 * and curves are unchanged; only the module shape differs.
 */

export interface Vec {
  x: number;
  y: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** One decimal, as text: path strings stay short and stable between frames. */
export function f(n: number): string {
  return String(Math.round(n * 10) / 10);
}

export function stepSpring(
  x: number,
  v: number,
  target: number,
  k: number,
  c: number,
  dt: number,
): readonly [number, number] {
  const nv = v + (-k * (x - target) - c * v) * dt;
  return [x + nv * dt, nv] as const;
}

/** Control points for a wire leaving `a` to the right and entering `b` from the left. */
export function wireControls(a: Vec, b: Vec): [Vec, Vec] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let c = clamp(Math.abs(dx) * 0.5, 44, 220);
  if (dx < 0) c += Math.min(150, -dx * 0.3 + Math.abs(dy) * 0.15);
  return [
    { x: a.x + c, y: a.y },
    { x: b.x - c, y: b.y },
  ];
}

/** A rope link's controls: NodeGraph's, dropped by a sag that grows with the span. */
export function ropeControls(a: Vec, b: Vec): [Vec, Vec] {
  const [c1, c2] = wireControls(a, b);
  const sag = Math.min(64, Math.hypot(b.x - a.x, b.y - a.y) * 0.16);
  return [
    { x: c1.x, y: c1.y + sag },
    { x: c2.x, y: c2.y + sag },
  ];
}

/** A rope's pluck: a decaying standing wave across the wire, over ~1.2 s. Zero after. */
export function pluckOffset(age: number): ((t: number) => number) | null {
  if (age < 0 || age >= 1.2) return null;
  const amp = 11 * Math.exp(-age * 4.2);
  const w = Math.PI * 2 * 6 * age;
  return (t) =>
    amp *
    (Math.sin(Math.PI * t) * Math.cos(w) + 0.35 * Math.sin(2 * Math.PI * t) * Math.cos(2 * w));
}

export function bezPoint(a: Vec, c1: Vec, c2: Vec, b: Vec, t: number): Vec {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return {
    x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x,
    y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y,
  };
}

export function bezTangent(a: Vec, c1: Vec, c2: Vec, b: Vec, t: number): Vec {
  const u = 1 - t;
  const x = 3 * u * u * (c1.x - a.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (b.x - c2.x);
  const y = 3 * u * u * (c1.y - a.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (b.y - c2.y);
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
}

export function approxLength(a: Vec, c1: Vec, c2: Vec, b: Vec): number {
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const net =
    Math.hypot(c1.x - a.x, c1.y - a.y) +
    Math.hypot(c2.x - c1.x, c2.y - c1.y) +
    Math.hypot(b.x - c2.x, b.y - c2.y);
  return (chord + net) / 2;
}

export function curvePath(a: Vec, c1: Vec, c2: Vec, b: Vec): string {
  return `M${f(a.x)} ${f(a.y)}C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(b.x)} ${f(b.y)}`;
}

/** Polyline along the curve between t0 and t1, displaced along the normal. */
export function sampledPath(
  a: Vec,
  c1: Vec,
  c2: Vec,
  b: Vec,
  steps: number,
  offset: ((t: number, i: number) => number) | null,
  t0 = 0,
  t1 = 1,
  out?: Vec[],
): string {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    const p = bezPoint(a, c1, c2, b, t);
    const o = offset ? offset(t, i) : 0;
    if (o !== 0) {
      const tan = bezTangent(a, c1, c2, b, t);
      p.x -= tan.y * o;
      p.y += tan.x * o;
    }
    out?.push(p);
    d += `${i ? 'L' : 'M'}${f(p.x)} ${f(p.y)}`;
  }
  return d;
}

/** Midpoint displacement: jagged at every scale, pinned to zero at both ends. */
export function fractalOffsets(levels: number, rough = 0.56): Float32Array {
  const n = (1 << levels) + 1;
  const out = new Float32Array(n);
  let step = n - 1;
  let amp = 0.55;
  while (step > 1) {
    const half = step >> 1;
    for (let i = half; i < n; i += step) {
      out[i] = ((out[i - half] ?? 0) + (out[i + half] ?? 0)) / 2 + (Math.random() * 2 - 1) * amp;
    }
    amp *= rough;
    step = half;
  }
  return out;
}

export interface Bolt {
  main: Float32Array;
  second: Float32Array;
  branches: { at: number; dir: number; segs: Vec[] }[];
  next: number;
}

export function boltLevels(len: number): number {
  return len < 140 ? 4 : len < 380 ? 5 : 6;
}

export function makeBolt(len: number, locked: boolean, now: number): Bolt {
  const levels = boltLevels(len);
  const n = (1 << levels) + 1;
  const branchCount = locked ? (Math.random() < 0.65 ? 2 : 1) : Math.random() < 0.35 ? 1 : 0;
  const branches = Array.from({ length: branchCount }, () => ({
    at: Math.floor(n * (0.18 + Math.random() * 0.64)),
    dir: Math.random() < 0.5 ? -1 : 1,
    segs: Array.from({ length: 3 }, () => ({
      x: -3 + Math.random() * 10,
      y: 3 + Math.random() * 7,
    })),
  }));
  return {
    main: fractalOffsets(levels),
    second: fractalOffsets(levels, 0.62),
    branches,
    next: now + (locked ? 28 : 42) + Math.random() * 22,
  };
}

/**
 * Bridge arc strike interval, independent of display refresh rate: ~35-40 new
 * shapes/s on 60Hz and 120Hz+ alike.
 */
const STRIKE_MIN_MS = 10;
const STRIKE_JITTER_MS = 20;

/** One strike of the bridge arc, in a normalized frame so it follows the moving ends. */
export interface Strike {
  main: Float32Array;
  second: Float32Array;
  forks: { at: number; segs: Vec[] }[];
  bow: number;
  empty: boolean;
  glowOpacity: string;
  coreOpacity: string;
  until: number;
}

export function makeStrike(now: number): Strike {
  const main = fractalOffsets(5, 0.72);
  const forks: Strike['forks'] = [];
  for (let k = 0; k < 2; k++) {
    if (Math.random() > 0.5) continue;
    const side = Math.random() < 0.5 ? -1 : 1;
    forks.push({
      at: 6 + Math.floor(Math.random() * (main.length - 12)),
      segs: Array.from({ length: 2 }, () => ({
        x: 1 + Math.random() * 4,
        y: side * (2 + Math.random() * 4),
      })),
    });
  }
  return {
    main,
    second: fractalOffsets(5, 0.78),
    forks,
    bow: Math.random() * 2 - 1,
    empty: Math.random() < 0.08,
    glowOpacity: (0.1 + Math.random() * 0.12).toFixed(2),
    coreOpacity: (0.65 + Math.random() * 0.35).toFixed(2),
    until: now + STRIKE_MIN_MS + Math.random() * STRIKE_JITTER_MS,
  };
}

/** Lays a strike onto the gap from `a` to `b`: main strand with forks, a fainter second. */
export function strikePaths(
  strike: Strike,
  a: Vec,
  b: Vec,
  energy: number,
): { glow: string; core: string; faint: string } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4 || strike.empty) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;
  const amp = Math.min(8, 1.5 + dist * 0.1) * energy;
  const bow = strike.bow * Math.min(16, dist * 0.2);
  const strand = (offs: Float32Array, scale: number, out?: Vec[]) => {
    const n = offs.length - 1;
    let d = '';
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const o = (offs[i] ?? 0) * amp * scale + Math.sin(Math.PI * t) * bow;
      const p = { x: a.x + dx * t + nx * o, y: a.y + dy * t + ny * o };
      out?.push(p);
      d += `${i ? 'L' : 'M'}${f(p.x)} ${f(p.y)}`;
    }
    return d;
  };
  const pts: Vec[] = [];
  const main = strand(strike.main, 2, pts);
  let core = main;
  for (const fork of strike.forks) {
    const p = pts[Math.min(fork.at, pts.length - 1)];
    if (p === undefined) continue;
    let x = p.x;
    let y = p.y;
    core += `M${f(x)} ${f(y)}`;
    for (const s of fork.segs) {
      x += (ux * s.x + nx * s.y) * energy;
      y += (uy * s.x + ny * s.y) * energy;
      core += `L${f(x)} ${f(y)}`;
    }
  }
  return { glow: main, core, faint: strand(strike.second, 1.6) };
}

export function envelope(t: number): number {
  return Math.pow(Math.sin(Math.PI * t), 0.6);
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Point and outward normal at arc length `s` around a rounded rect, clockwise from the
 * start of the top edge. `s` wraps.
 */
export function perimeterPoint(w: number, h: number, r: number, s: number): { p: Vec; n: Vec } {
  const sx = Math.max(0, w - 2 * r);
  const sy = Math.max(0, h - 2 * r);
  const q = (Math.PI * r) / 2;
  const total = 2 * sx + 2 * sy + 4 * q;
  let t = ((s % total) + total) % total;
  const corner = (cx0: number, cy0: number, from: number) => {
    const a = from + (t / q) * (Math.PI / 2);
    const n = { x: Math.cos(a), y: Math.sin(a) };
    return { p: { x: cx0 + n.x * r, y: cy0 + n.y * r }, n };
  };
  if (t < sx) return { p: { x: r + t, y: 0 }, n: { x: 0, y: -1 } };
  t -= sx;
  if (t < q) return corner(w - r, r, -Math.PI / 2);
  t -= q;
  if (t < sy) return { p: { x: w, y: r + t }, n: { x: 1, y: 0 } };
  t -= sy;
  if (t < q) return corner(w - r, h - r, 0);
  t -= q;
  if (t < sx) return { p: { x: w - r - t, y: h }, n: { x: 0, y: 1 } };
  t -= sx;
  if (t < q) return corner(r, h - r, Math.PI / 2);
  t -= q;
  if (t < sy) return { p: { x: 0, y: h - r - t }, n: { x: -1, y: 0 } };
  t -= sy;
  return corner(r, r, Math.PI);
}

/** Arc length on the perimeter for a point sitting on the left or right edge. */
export function perimeterAt(w: number, h: number, r: number, local: Vec): number {
  const sx = Math.max(0, w - 2 * r);
  const sy = Math.max(0, h - 2 * r);
  const q = (Math.PI * r) / 2;
  const y = clamp(local.y, r, h - r) - r;
  return local.x > w / 2 ? sx + q + y : 2 * sx + 2 * sy + 3 * q - y;
}

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
}

export function emitSparks(into: Spark[], at: Vec, count: number, speed = 1): void {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const v = (70 + Math.random() * 220) * speed;
    const max = 0.22 + Math.random() * 0.3;
    into.push({
      x: at.x,
      y: at.y,
      vx: Math.cos(angle) * v,
      vy: Math.sin(angle) * v - 40,
      life: max,
      max,
    });
  }
  if (into.length > 160) into.splice(0, into.length - 160);
}

/** Advances the sparks (gravity, drag) and returns their streaks as one path. */
export function stepSparks(sparks: Spark[], dt: number): string {
  let d = '';
  let kept = 0;
  for (const s of sparks) {
    s.life -= dt;
    if (s.life <= 0) continue;
    s.vy += 520 * dt;
    s.vx *= Math.exp(-dt * 2);
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    const k = (s.life / s.max) * 0.035;
    d += `M${f(s.x)} ${f(s.y)}L${f(s.x - s.vx * k)} ${f(s.y - s.vy * k)}`;
    sparks[kept++] = s;
  }
  sparks.length = kept;
  return d;
}

/**
 * The plug-in shove as keyframes: NodeGraph adds 180 px/s to the node's position spring
 * (k 260, c 26) and 0.35 to its scale spring (k 420, c 19), then lets both settle. Sampled
 * here so the browser can play it on a React Flow node without a frame loop.
 */
export function nudgeKeyframes(dir: 1 | -1, durationS = 0.7): Keyframe[] {
  const dt = 1 / 120;
  let x = 0;
  let vx = dir * 180;
  let s = 1;
  let vs = 0.35;
  const frames: Keyframe[] = [];
  const total = Math.round(durationS / dt);
  for (let i = 0; i <= total; i++) {
    if (i % 4 === 0 || i === total) {
      frames.push({ translate: `${f(x)}px 0`, scale: s.toFixed(4) });
    }
    [x, vx] = stepSpring(x, vx, 0, 260, 26, dt);
    [s, vs] = stepSpring(s, vs, 1, 420, 19, dt);
  }
  frames[frames.length - 1] = { translate: '0px 0', scale: '1' };
  return frames;
}
