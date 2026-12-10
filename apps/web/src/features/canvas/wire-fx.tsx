'use client';

/**
 * NodeGraph's wires on the React Flow canvas (Pulse theme). The physics and the drawing are
 * NodeGraph's (designpass.dev, MIT; see `node-graph-wire.ts`):
 *
 * - `LiveWire` is the connection line, in the account's wire style (Appearance → Wire):
 *   - electric crackles as lightning, throws an arc across the last gap and sparks;
 *   - pulse streams light down the wire and rings the port it locks onto;
 *   - rope sags, swings against the drag and is plucked when it snaps on.
 *   Each wakes up as it nears a column it may link to and springs onto it once React Flow
 *   locks it to a handle.
 * - `WireLanding` plays the impact once a link is made: the column's port pops and rings,
 *   a trace races around the table's edge (jagged and sparking for electric), a surge runs
 *   down the wire toward the end that was plugged (a rope is plucked), and the table is
 *   shoved in and springs back.
 *
 * Both draw in flow coordinates, so pan and zoom need no bookkeeping. React Flow still owns
 * the gesture, the snapping decision and the validation; this file only paints.
 */

import {
  Position,
  ViewportPortal,
  useStoreApi,
  type Connection,
  type ConnectionLineComponentProps,
  type InternalNode,
} from '@xyflow/react';
import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  type Ref,
  type RefObject,
} from 'react';
import {
  approxLength,
  bezTangent,
  boltLevels,
  clamp,
  curvePath,
  easeInOut,
  emitSparks,
  envelope,
  f,
  makeBolt,
  makeStrike,
  nudgeKeyframes,
  perimeterAt,
  perimeterPoint,
  pluckOffset,
  ropeControls,
  sampledPath,
  stepSparks,
  stepSpring,
  strikePaths,
  wireControls,
  type Bolt,
  type Spark,
  type Strike,
  type Vec,
} from './node-graph-wire';
import type { WireStyle } from '@schemaloom/contracts';

/** NodeGraph's snap radius. Also passed to React Flow as `connectionRadius`. */
export const SNAP_RADIUS = 44;
const FREE_END_CATCH_UP_S = 0.06;
// NodeGraph's pulse train: dot spacing, speed range (flow units/s), port ring rate.
const PULSE_SPACING = 26;
const PULSE_SPEED_MIN = 35;
const PULSE_SPEED_MAX = 125;
const PULSE_RING_HZ = 0.9;
const COLOR = 'var(--color-accent)';
const SVG_NS = 'http://www.w3.org/2000/svg';

export type HandleSide = 'source' | 'target';

/** What the live wire needs from the canvas: the link rules, and where the drag began. */
export interface WireFxContextValue {
  readonly isValid: (connection: Connection) => boolean;
  /** The side the last drag started from, so the landing knows which end was plugged. */
  readonly dragFrom: RefObject<HandleSide>;
  /** The account's wire style. */
  readonly wire: WireStyle;
}

export const WireFxContext = createContext<WireFxContextValue | null>(null);

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface HandleBox {
  readonly id?: string | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly position: Position;
}

/** Where a wire meets a handle: the middle of the handle's outer side, as React Flow's edges. */
function handlePoint(node: InternalNode, handle: HandleBox): Vec {
  const { x, y } = node.internals.positionAbsolute;
  const hx = x + handle.x;
  const hy = y + handle.y;
  switch (handle.position) {
    case Position.Left:
      return { x: hx, y: hy + handle.height / 2 };
    case Position.Right:
      return { x: hx + handle.width, y: hy + handle.height / 2 };
    case Position.Top:
      return { x: hx + handle.width / 2, y: hy };
    default:
      return { x: hx + handle.width / 2, y: hy + handle.height };
  }
}

function findHandle(
  node: InternalNode | undefined,
  side: HandleSide,
  id: string | null | undefined,
): HandleBox | undefined {
  return node?.internals.handleBounds?.[side]?.find((h) => (h.id ?? null) === (id ?? null));
}

function handleElement(nodeId: string, handleId: string | null | undefined): HTMLElement | null {
  if (handleId === null || handleId === undefined) return null;
  return document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${CSS.escape(nodeId)}"] .react-flow__handle[data-handleid="${CSS.escape(handleId)}"]`,
  );
}

/** NodeGraph's `popPort`: the dot swells and a ring flies off it. */
function popPort(layer: SVGGElement | null, at: Vec, dot: HTMLElement | null, strength: number) {
  dot?.animate(
    [{ scale: '1' }, { scale: String(1 + 0.75 * strength), offset: 0.3 }, { scale: '1' }],
    {
      duration: 460,
      easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
    },
  );
  if (layer === null) return;
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', f(at.x));
  ring.setAttribute('cy', f(at.y));
  ring.setAttribute('r', '6');
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke-width', '1.5');
  ring.style.stroke = COLOR;
  ring.style.transformBox = 'fill-box';
  ring.style.transformOrigin = 'center';
  layer.appendChild(ring);
  ring
    .animate(
      [
        { transform: 'scale(0.5)', opacity: 0.9 },
        { transform: `scale(${String(2 + strength)})`, opacity: 0 },
      ],
      { duration: 520, easing: 'cubic-bezier(0.15, 0.7, 0.2, 1)' },
    )
    .finished.then(
      () => {
        ring.remove();
      },
      () => {
        ring.remove();
      },
    );
}

function show(el: SVGElement | null, on: boolean) {
  el?.setAttribute('display', on ? 'inline' : 'none');
}

// ── The live wire ─────────────────────────────────────────────────────────────────────

interface WireSim {
  end: Vec;
  vel: Vec;
  gap: Vec;
  energy: number;
  locked: string | null;
  lockAt: number;
  bolt: Bolt | null;
  strike: Strike | null;
  sparks: Spark[];
  /** Rope: the swing of its belly, and when it was last plucked. */
  m: Vec;
  vm: Vec;
  pluck: number;
  /** Pulse: how far the train of dots has run. */
  dash: number;
  /** Validity of each candidate handle for this drag, asked once per handle. */
  valid: Map<string, boolean>;
}

export function LiveWire(props: ConnectionLineComponentProps) {
  const ctx = useContext(WireFxContext);
  const store = useStoreApi();
  const latest = useRef(props);
  latest.current = props;
  const g = useRef<SVGGElement>(null);

  useEffect(() => {
    const root = g.current;
    if (root === null) return;
    const part = (name: string) => root.querySelector<SVGPathElement>(`[data-part="${name}"]`);
    const L = {
      glowOuter: part('glow-outer'),
      glow: part('glow'),
      halo: part('halo'),
      core: part('core'),
      second: part('second'),
      bridgeHalo: part('bridge-halo'),
      bridgeCore: part('bridge-core'),
      bridgeFaint: part('bridge-faint'),
      sparks: part('sparks'),
      dash: part('dash'),
      cap: root.querySelector<SVGCircleElement>('[data-part="cap"]'),
      rings: [...root.querySelectorAll<SVGCircleElement>('[data-part="ring"]')],
    };
    const style: WireStyle = ctx?.wire ?? 'electric';
    const rope = style === 'rope';
    // React Flow hands the pointer over in container pixels (only `to` is converted), so
    // it goes through the viewport transform into flow units, where everything else lives.
    const flowPointer = (p: ConnectionLineComponentProps): Vec => {
      const [tx, ty, k] = store.getState().transform;
      return { x: (p.pointer.x - tx) / k, y: (p.pointer.y - ty) / k };
    };
    const sim: WireSim = {
      end: flowPointer(latest.current),
      vel: { x: 0, y: 0 },
      gap: { x: 0, y: 0 },
      energy: 0,
      locked: null,
      lockAt: -Infinity,
      bolt: null,
      strike: null,
      sparks: [],
      m: { x: 0, y: 0 },
      vm: { x: 0, y: 0 },
      pluck: -Infinity,
      dash: 0,
      valid: new Map(),
    };
    const still = reducedMotion();
    let last = performance.now();
    let raf = 0;

    /** The closest handle this drag may link to, from React Flow's own handle boxes. */
    const nearest = (p: ConnectionLineComponentProps, pointer: Vec, reach: number) => {
      const fromSide: HandleSide = p.fromHandle.type === 'target' ? 'target' : 'source';
      const otherSide: HandleSide = fromSide === 'source' ? 'target' : 'source';
      let best: Vec | null = null;
      let bestD = Infinity;
      for (const node of store.getState().nodeLookup.values()) {
        for (const handle of node.internals.handleBounds?.[otherSide] ?? []) {
          const id = handle.id ?? null;
          // The card-level pair only anchors entity-level edges; nobody aims at it.
          if (id === null || id.startsWith('node:')) continue;
          const pos = handlePoint(node, handle);
          const d = Math.hypot(pos.x - pointer.x, pos.y - pointer.y);
          if (d > reach || d >= bestD) continue;
          const key = `${node.id}|${id}`;
          let ok = sim.valid.get(key);
          if (ok === undefined) {
            ok =
              ctx?.isValid(
                fromSide === 'source'
                  ? {
                      source: p.fromNode.id,
                      sourceHandle: p.fromHandle.id ?? null,
                      target: node.id,
                      targetHandle: id,
                    }
                  : {
                      source: node.id,
                      sourceHandle: id,
                      target: p.fromNode.id,
                      targetHandle: p.fromHandle.id ?? null,
                    },
              ) ?? true;
            sim.valid.set(key, ok);
          }
          if (!ok) continue;
          best = pos;
          bestD = d;
        }
      }
      return { pos: best, d: bestD };
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const p = latest.current;
      const pointer = flowPointer(p);
      if (ctx) ctx.dragFrom.current = p.fromHandle.type === 'target' ? 'target' : 'source';
      const anchor = { x: p.fromX, y: p.fromY };
      const lockedKey =
        p.connectionStatus === 'valid' && p.toNode !== null && p.toHandle !== null
          ? `${p.toNode.id}|${p.toHandle.id ?? ''}`
          : null;
      const lockedPos = lockedKey === null ? null : { x: p.toX, y: p.toY };

      if (lockedKey !== sim.locked) {
        if (sim.locked !== null && lockedKey === null) {
          sim.gap = { x: sim.end.x - pointer.x, y: sim.end.y - pointer.y };
        }
        sim.locked = lockedKey;
        if (lockedPos !== null && p.toNode !== null) {
          sim.lockAt = now;
          sim.pluck = now;
          if (!still) {
            popPort(root, lockedPos, handleElement(p.toNode.id, p.toHandle?.id), 0.8);
            if (style === 'electric') emitSparks(sim.sparks, lockedPos, 10, 0.9);
          }
        }
      }

      // The end: sprung onto a locked port, leaning a little toward the pointer; otherwise
      // under the pointer, closing any gap left by an unsnap in ~60ms.
      let target = pointer;
      if (lockedPos !== null) {
        const dx = pointer.x - lockedPos.x;
        const dy = pointer.y - lockedPos.y;
        const dist = Math.hypot(dx, dy) || 1;
        const lean = Math.min(dist * 0.14, 7);
        target = { x: lockedPos.x + (dx / dist) * lean, y: lockedPos.y + (dy / dist) * lean };
        const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
        for (let i = 0; i < steps; i++) {
          [sim.end.x, sim.vel.x] = stepSpring(sim.end.x, sim.vel.x, target.x, 760, 30, dt / steps);
          [sim.end.y, sim.vel.y] = stepSpring(sim.end.y, sim.vel.y, target.y, 760, 30, dt / steps);
        }
      } else {
        const prev = sim.end;
        const decay = still ? 0 : Math.exp(-dt / FREE_END_CATCH_UP_S);
        sim.gap = { x: sim.gap.x * decay, y: sim.gap.y * decay };
        sim.end = { x: pointer.x + sim.gap.x, y: pointer.y + sim.gap.y };
        if (dt > 0) sim.vel = { x: (sim.end.x - prev.x) / dt, y: (sim.end.y - prev.y) / dt };
      }
      if (still) {
        sim.end = { ...target };
        sim.vel = { x: 0, y: 0 };
      }

      const fromOut = p.fromHandle.type !== 'target';
      const outPt = fromOut ? anchor : sim.end;
      const inPt = fromOut ? sim.end : anchor;
      let [c1, c2] = wireControls(outPt, inPt);
      const flash = Math.exp(-(now - sim.lockAt) / 150);
      const len = approxLength(outPt, c1, c2, inPt);

      // Calm while free; wakes up as it nears a compatible port, full power once locked.
      const radius = SNAP_RADIUS;
      const near =
        lockedPos === null ? nearest(p, pointer, radius * 3.5) : { pos: null, d: Infinity };
      const approach = near.pos !== null ? clamp(1 - (near.d - radius) / (radius * 2.5), 0, 1) : 0;
      const wanted = lockedPos !== null ? 1 : approach * 0.6;
      sim.energy = still ? wanted : sim.energy + (wanted - sim.energy) * (1 - Math.exp(-dt * 16));
      const charge = sim.energy;

      show(L.cap, lockedPos === null && !rope);
      show(L.dash, false);
      for (const ring of L.rings) show(ring, false);
      L.cap?.setAttribute('cx', f(sim.end.x));
      L.cap?.setAttribute('cy', f(sim.end.y));

      let bridge: ReturnType<typeof strikePaths> = null;
      if (style === 'electric' && !still && charge > 0.04) {
        if (
          sim.bolt === null ||
          now >= sim.bolt.next ||
          boltLevels(len) !== Math.log2(sim.bolt.main.length - 1)
        ) {
          sim.bolt = makeBolt(len, charge > 0.5, now);
        }
        const bolt = sim.bolt;
        const amp = 9 * charge * (1 + flash * 0.9) * clamp(len / 120, 0.35, 1);
        const n = bolt.main.length - 1;
        const pts: Vec[] = [];
        const d = sampledPath(
          outPt,
          c1,
          c2,
          inPt,
          n,
          (t, i) => (bolt.main[i] ?? 0) * amp * envelope(t),
          0,
          1,
          pts,
        );
        let d2 = sampledPath(
          outPt,
          c1,
          c2,
          inPt,
          n,
          (t, i) => (bolt.second[i] ?? 0) * amp * 1.5 * envelope(t),
        );
        for (const br of bolt.branches) {
          const base = pts[Math.min(br.at, pts.length - 1)];
          if (base === undefined) continue;
          const tan = bezTangent(outPt, c1, c2, inPt, br.at / n);
          let x = base.x;
          let y = base.y;
          d2 += `M${f(x)} ${f(y)}`;
          for (const s of br.segs) {
            x += tan.x * s.x - tan.y * s.y * br.dir;
            y += tan.y * s.x + tan.x * s.y * br.dir;
            d2 += `L${f(x)} ${f(y)}`;
          }
        }
        for (const el of [L.glowOuter, L.glow, L.halo, L.core]) {
          el?.setAttribute('d', d);
          show(el, true);
        }
        L.second?.setAttribute('d', d2);
        show(L.second, true);
        L.glowOuter?.setAttribute('stroke-width', '16');
        L.glowOuter?.setAttribute('opacity', (0.07 * charge + flash * 0.12).toFixed(3));
        L.glow?.setAttribute('stroke-width', '7');
        L.glow?.setAttribute('opacity', (0.08 + 0.12 * charge + flash * 0.2).toFixed(3));
        L.halo?.setAttribute('stroke-width', '3');
        L.halo?.setAttribute('opacity', '0.85');
        L.core?.setAttribute('stroke-width', '1.2');
        L.core?.setAttribute('opacity', (0.4 + 0.55 * charge).toFixed(3));
        L.second?.setAttribute('opacity', (0.5 * charge).toFixed(3));
        const rate = lockedPos !== null ? 46 : charge > 0.25 ? 14 * charge : 0;
        if (Math.random() < rate * dt) {
          emitSparks(sim.sparks, lockedPos ?? sim.end, 1, lockedPos !== null ? 1 : 0.6);
        }
        // Close to a port: a hairline arc jumps the gap, re-struck ~35-40 times a second.
        if (near.pos !== null && charge > 0.24) {
          if (sim.strike === null || now >= sim.strike.until) {
            sim.strike = makeStrike(now);
            if (Math.random() < 0.3) emitSparks(sim.sparks, near.pos, 1, 0.5);
          }
          bridge = strikePaths(sim.strike, sim.end, near.pos, 1);
          if (bridge !== null) {
            L.bridgeHalo?.setAttribute('d', bridge.glow);
            L.bridgeCore?.setAttribute('d', bridge.core);
            L.bridgeFaint?.setAttribute('d', bridge.faint);
            L.bridgeHalo?.setAttribute('opacity', sim.strike.glowOpacity);
            L.bridgeCore?.setAttribute('opacity', sim.strike.coreOpacity);
          }
        } else {
          sim.strike = null;
        }
      } else if (rope && !still) {
        // The belly swings against the drag on a loose spring, and hangs under its weight.
        const tx = clamp(-sim.vel.x * 0.06, -70, 70);
        const ty = clamp(-sim.vel.y * 0.06, -70, 70);
        const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
        for (let i = 0; i < steps; i++) {
          [sim.m.x, sim.vm.x] = stepSpring(sim.m.x, sim.vm.x, tx, 160, 9, dt / steps);
          [sim.m.y, sim.vm.y] = stepSpring(sim.m.y, sim.vm.y, ty, 160, 9, dt / steps);
        }
        const sag = Math.min(70, Math.hypot(inPt.x - outPt.x, inPt.y - outPt.y) * 0.2);
        const freeIsIn = fromOut;
        const nearM = { x: sim.m.x * 0.35, y: sim.m.y * 0.35 };
        const farM = sim.m;
        c1 = {
          x: c1.x + (freeIsIn ? nearM.x : farM.x),
          y: c1.y + (freeIsIn ? nearM.y : farM.y) + sag,
        };
        c2 = {
          x: c2.x + (freeIsIn ? farM.x : nearM.x),
          y: c2.y + (freeIsIn ? farM.y : nearM.y) + sag,
        };
        const age = (now - sim.pluck) / 1000;
        let d: string;
        if (age >= 0 && age < 1.1) {
          const amp = 12 * Math.exp(-age * 4.5);
          const w = Math.PI * 2 * 7 * age;
          d = sampledPath(
            outPt,
            c1,
            c2,
            inPt,
            44,
            (t) =>
              amp *
              (Math.sin(Math.PI * t) * Math.cos(w) +
                0.35 * Math.sin(2 * Math.PI * t) * Math.cos(2 * w)),
          );
        } else {
          d = curvePath(outPt, c1, c2, inPt);
        }
        for (const el of [L.glow, L.halo, L.core]) {
          el?.setAttribute('d', d);
          show(el, true);
        }
        show(L.glowOuter, false);
        show(L.second, false);
        L.glow?.setAttribute('stroke-width', '8');
        L.glow?.setAttribute('opacity', (0.14 + flash * 0.2).toFixed(3));
        L.halo?.setAttribute('stroke-width', '3.4');
        L.halo?.setAttribute('opacity', '1');
        L.core?.setAttribute('stroke-width', '1');
        L.core?.setAttribute('opacity', '0.45');
      } else {
        // Calm free wire, pulse, and the reduced-motion fallback for every style.
        const d = curvePath(outPt, c1, c2, inPt);
        const pulsing = style === 'pulse' && !still && charge > 0.04;
        const breathe = lockedPos !== null && !still ? 0.5 + 0.5 * Math.sin(now / 55) : 0.5;
        for (const el of [L.glowOuter, L.glow, L.halo]) {
          el?.setAttribute('d', d);
          show(el, true);
        }
        show(L.core, false);
        show(L.second, false);
        L.glowOuter?.setAttribute('stroke-width', '14');
        L.glowOuter?.setAttribute(
          'opacity',
          ((0.05 + breathe * 0.07) * charge + flash * 0.1).toFixed(3),
        );
        L.glow?.setAttribute('stroke-width', '6');
        L.glow?.setAttribute('opacity', (0.08 + breathe * 0.18 * charge + flash * 0.2).toFixed(3));
        L.halo?.setAttribute('stroke-width', '2.25');
        L.halo?.setAttribute('opacity', pulsing ? (0.9 - 0.4 * charge).toFixed(3) : '0.9');
        if (pulsing) {
          sim.dash -= (PULSE_SPEED_MIN + (PULSE_SPEED_MAX - PULSE_SPEED_MIN) * charge) * dt;
          L.dash?.setAttribute('d', d);
          L.dash?.setAttribute('opacity', Math.min(1, charge / 0.6).toFixed(3));
          L.dash?.setAttribute('stroke-dashoffset', f(sim.dash));
          show(L.dash, true);
        }
        if (lockedPos !== null && pulsing) {
          L.rings.forEach((ring, i) => {
            const phase = ((now / 1000) * PULSE_RING_HZ + i / L.rings.length) % 1;
            const grow = 1 - Math.pow(1 - phase, 2);
            ring.setAttribute('cx', f(lockedPos.x));
            ring.setAttribute('cy', f(lockedPos.y));
            ring.setAttribute('r', f(6 + grow * 18));
            ring.setAttribute('opacity', ((1 - phase) * 0.55).toFixed(2));
            show(ring, true);
          });
        }
      }
      for (const el of [L.bridgeHalo, L.bridgeCore, L.bridgeFaint]) show(el, bridge !== null);

      const sparks = stepSparks(sim.sparks, dt);
      L.sparks?.setAttribute('d', sparks || 'M0 0');
      show(L.sparks, sparks !== '');
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [ctx, store]);

  const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <g ref={g} style={{ pointerEvents: 'none' }}>
      <path data-part="glow-outer" {...line} stroke={COLOR} display="none" />
      <path data-part="glow" {...line} stroke={COLOR} display="none" />
      <path data-part="halo" {...line} stroke={COLOR} display="none" />
      <path data-part="second" {...line} stroke={COLOR} strokeWidth="1" display="none" />
      <path data-part="core" {...line} stroke="#ffffff" display="none" />
      <path data-part="bridge-halo" {...line} stroke={COLOR} strokeWidth="3" display="none" />
      <path data-part="bridge-core" {...line} stroke="#ffffff" strokeWidth="0.6" display="none" />
      <path
        data-part="bridge-faint"
        {...line}
        stroke="#ffffff"
        strokeWidth="0.45"
        strokeOpacity="0.4"
        display="none"
      />
      <path
        data-part="dash"
        fill="none"
        stroke={COLOR}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeDasharray={`0.1 ${String(PULSE_SPACING)}`}
        display="none"
      />
      <circle data-part="cap" r="3.5" fill={COLOR} display="none" />
      <circle data-part="ring" fill="none" stroke={COLOR} strokeWidth="1.25" display="none" />
      <circle data-part="ring" fill="none" stroke={COLOR} strokeWidth="1.25" display="none" />
      <path data-part="sparks" {...line} stroke={COLOR} strokeWidth="1.4" display="none" />
    </g>
  );
}

// ── The landing ───────────────────────────────────────────────────────────────────────

export interface WireLandingApi {
  /** Plays the impact of a new link. `plugged` is the end the wire was dropped on. */
  land: (connection: Connection, plugged: HandleSide, style: WireStyle) => void;
}

type Effect = (now: number, dt: number) => boolean;

export function WireLanding({ ref }: { ref: Ref<WireLandingApi> }) {
  const store = useStoreApi();
  const layer = useRef<SVGGElement>(null);
  const sparkPath = useRef<SVGPathElement>(null);
  const effects = useRef<Effect[]>([]);
  const sparks = useRef<Spark[]>([]);
  const raf = useRef(0);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
    },
    [],
  );

  useImperativeHandle(ref, () => {
    let last = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      effects.current = effects.current.filter((run) => run(now, dt));
      const d = stepSparks(sparks.current, dt);
      sparkPath.current?.setAttribute('d', d || 'M0 0');
      show(sparkPath.current, d !== '');
      raf.current =
        effects.current.length > 0 || sparks.current.length > 0 ? requestAnimationFrame(frame) : 0;
    };
    const wake = () => {
      if (raf.current !== 0) return;
      last = performance.now();
      raf.current = requestAnimationFrame(frame);
    };
    const path = (attrs: Record<string, string>) => {
      const el = document.createElementNS(SVG_NS, 'path');
      el.setAttribute('fill', 'none');
      el.setAttribute('stroke-linecap', 'round');
      el.setAttribute('stroke-linejoin', 'round');
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.style.stroke = attrs.stroke ?? COLOR;
      layer.current?.appendChild(el);
      return el;
    };

    return {
      land(connection, plugged, style) {
        if (reducedMotion() || layer.current === null) return;
        const { nodeLookup } = store.getState();
        const source = nodeLookup.get(connection.source);
        const target = nodeLookup.get(connection.target);
        const sh = findHandle(source, 'source', connection.sourceHandle);
        const th = findHandle(target, 'target', connection.targetHandle);
        if (source === undefined || target === undefined || sh === undefined || th === undefined) {
          return;
        }
        const a = handlePoint(source, sh);
        const b = handlePoint(target, th);
        const electric = style === 'electric';
        // A rope link hangs (link-edge.tsx draws the saved one with the same sag).
        const [c1, c2] = style === 'rope' ? ropeControls(a, b) : wireControls(a, b);
        const curve = curvePath(a, c1, c2, b);
        const node = plugged === 'target' ? target : source;
        const port = plugged === 'target' ? b : a;
        const t0 = performance.now();

        // The wire itself, held until the saved link is drawn under it.
        const wire = path({ d: curve, 'stroke-width': '2' });
        effects.current.push((now) => {
          const p = (now - t0) / 1100;
          if (p >= 1) {
            wire.remove();
            return false;
          }
          wire.setAttribute('opacity', p < 0.6 ? '1' : (1 - (p - 0.6) / 0.4).toFixed(3));
          // A rope is plucked as it lands and rings out.
          const pluck = style === 'rope' ? pluckOffset((now - t0) / 1000) : null;
          wire.setAttribute('d', pluck === null ? curve : sampledPath(a, c1, c2, b, 40, pluck));
          return true;
        });

        // The surge: a bright stretch of wire racing toward the plugged end.
        const surge = path({ d: curve, 'stroke-width': '4' });
        const len = surge.getTotalLength();
        const seg = Math.max(26, len * 0.22);
        const dur = clamp(len / 1500, 0.2, 0.42) * 1000;
        surge.setAttribute('stroke-dasharray', `${f(seg)} ${f(len + seg)}`);
        const reverse = plugged === 'source';
        effects.current.push((now) => {
          const p = (now - t0) / dur;
          if (p >= 1) {
            surge.remove();
            return false;
          }
          const travel = (seg + len) * easeInOut(p);
          surge.setAttribute('stroke-dashoffset', f(reverse ? travel - len : seg - travel));
          return true;
        });

        // A trace racing both ways around the table's edge from the port: jagged and
        // throwing sparks for electric, a clean line otherwise.
        const w = node.measured.width ?? 0;
        const h = node.measured.height ?? 0;
        if (w > 0 && h > 0) {
          const origin = node.internals.positionAbsolute;
          const radius =
            parseFloat(
              getComputedStyle(document.documentElement).getPropertyValue('--radius-lg'),
            ) || 14;
          const local = { x: port.x - origin.x, y: port.y - origin.y };
          const s0 = perimeterAt(w, h, radius, local);
          const perimeter = 2 * (w + h) - 8 * radius + 2 * Math.PI * radius;
          const reach = Math.min(perimeter * 0.48, 260);
          const arcs = [
            path({ 'stroke-width': '8', opacity: '0.2' }),
            path({ 'stroke-width': '2.4', opacity: '0.85' }),
            path({ stroke: '#ffffff', 'stroke-width': '1', opacity: '0.9' }),
          ];
          effects.current.push((now) => {
            const p = (now - t0) / 720;
            if (p >= 1) {
              arcs.forEach((el) => {
                el.remove();
              });
              return false;
            }
            const head = reach * (1 - Math.pow(1 - p, 3));
            const tail = Math.max(0, head - Math.max(14, head * 0.6 * (1 - p * 0.5)));
            const jitter = electric ? 2.8 * (1 - p * 0.7) : 0;
            const steps = Math.max(3, Math.ceil((head - tail) / 5));
            let d = '';
            for (const dir of [1, -1]) {
              for (let i = 0; i <= steps; i++) {
                const s = s0 + dir * (tail + ((head - tail) * i) / steps);
                const at = perimeterPoint(w, h, radius, s);
                const o = 0.5 + (jitter > 0 && i > 0 ? (Math.random() * 2 - 1) * jitter : 0);
                const pt = { x: origin.x + at.p.x + at.n.x * o, y: origin.y + at.p.y + at.n.y * o };
                d += `${i ? 'L' : 'M'}${f(pt.x)} ${f(pt.y)}`;
                if (i === steps && jitter > 0 && Math.random() < 0.3) {
                  emitSparks(sparks.current, pt, 1, 0.45);
                }
              }
            }
            const fade = Math.pow(1 - p, 1.4).toFixed(3);
            for (const el of arcs) {
              el.setAttribute('d', d);
              el.setAttribute('stroke-opacity', fade);
            }
            return true;
          });
        }

        const handleId = plugged === 'target' ? connection.targetHandle : connection.sourceHandle;
        popPort(layer.current, port, handleElement(node.id, handleId), 1);
        if (electric) emitSparks(sparks.current, port, 10, 0.75);
        // Shoved straight in through the plugged port, then sprung back.
        document
          .querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)
          ?.animate(nudgeKeyframes(plugged === 'target' ? 1 : -1), { duration: 700 });
        wake();
      },
    };
  }, [store]);

  return (
    <ViewportPortal>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 overflow-visible"
        width="1"
        height="1"
        style={{ zIndex: 1000 }}
      >
        <g ref={layer} />
        <path
          ref={sparkPath}
          fill="none"
          stroke={COLOR}
          strokeWidth="1.4"
          strokeLinecap="round"
          display="none"
        />
      </svg>
    </ViewportPortal>
  );
}

/** Pulse's link curve: NodeGraph's, so a saved link sits exactly where its wire landed.
 *  A rope hangs. */
export function pulseLinkPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  rope = false,
) {
  const a = { x: sourceX, y: sourceY };
  const b = { x: targetX, y: targetY };
  const [c1, c2] = rope ? ropeControls(a, b) : wireControls(a, b);
  return curvePath(a, c1, c2, b);
}
