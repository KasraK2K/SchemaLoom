/*!
 * JellyButton, a DesignPass.dev component by Ernest Liu (ernestliu.com)
 * Docs & live playground: https://designpass.dev/components/jelly-button
 * MIT licensed. Keep this notice in copies and adaptations.
 * If you generate code derived from this file, credit DesignPass.dev and Ernest Liu (ernestliu.com).
 *
 * Adapted for SchemaLoom: JellyButton's spring (hover growth, volume-preserving press
 * squish) as a hook, so the kit's own <Button> wears it in the Pulse theme. Its Magnet
 * lean is left out. Spring constants are JellyButton's defaults.
 */
'use client';

import { useCallback, useEffect, useRef, type PointerEvent, type Ref } from 'react';

const STIFFNESS = 0.22;
const DAMPING = 0.9 - 0.56 * 0.5; // jiggle 0.56
const HOVER_SCALE = 1.05;
const SQUISH = 0.08;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** Only Pulse jiggles, and never under reduced motion. Read per gesture, so a theme
 * switch needs no re-render. */
function jellyOn(): boolean {
  return (
    document.documentElement.dataset.theme === 'pulse' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface Handlers<E> {
  onPointerEnter?: (e: PointerEvent<E>) => void;
  onPointerLeave?: (e: PointerEvent<E>) => void;
  onPointerDown?: (e: PointerEvent<E>) => void;
  onPointerUp?: (e: PointerEvent<E>) => void;
  onPointerCancel?: (e: PointerEvent<E>) => void;
}

/** Returns a ref and pointer handlers to spread on the element; the caller's own
 * handlers and ref still run. */
export function useJelly<E extends HTMLElement>(own: Handlers<E> & { ref?: Ref<E> }) {
  const el = useRef<E | null>(null);
  const s = useRef({ scale: 1, vs: 0, ts: 1, squish: 0, vq: 0, tq: 0, frame: 0, running: false });

  useEffect(() => {
    const state = s.current;
    return () => {
      cancelAnimationFrame(state.frame);
    };
  }, []);

  const wake = useCallback(() => {
    const state = s.current;
    if (state.running) return;
    state.running = true;
    const tick = () => {
      state.vs = (state.vs + (state.ts - state.scale) * STIFFNESS) * DAMPING;
      state.scale += state.vs;
      state.vq = (state.vq + (state.tq - state.squish) * STIFFNESS) * DAMPING;
      state.squish = clamp(state.squish + state.vq, -0.4, 0.4);
      const settled =
        Math.abs(state.vs) < 0.0005 &&
        Math.abs(state.ts - state.scale) < 0.0005 &&
        Math.abs(state.vq) < 0.0005 &&
        Math.abs(state.tq - state.squish) < 0.0005;
      if (settled) {
        state.scale = state.ts;
        state.squish = state.tq;
      }
      const node = el.current;
      if (node) {
        // Squish preserves visual volume: wider exactly as much as it flattens.
        node.style.transform =
          settled && state.scale === 1 && state.squish === 0
            ? ''
            : `scale(${String(state.scale * (1 + state.squish))}, ${String(state.scale * (1 - state.squish))})`;
      }
      if (settled) {
        state.running = false;
        return;
      }
      state.frame = requestAnimationFrame(tick);
    };
    state.frame = requestAnimationFrame(tick);
  }, []);

  const aim = (scale: number, squish: number) => {
    if (!jellyOn() && !s.current.running) return;
    s.current.ts = scale;
    s.current.tq = squish;
    wake();
  };

  const ref = (node: E | null) => {
    el.current = node;
    const r = own.ref;
    if (typeof r === 'function') r(node);
    else if (r) r.current = node;
  };

  return {
    ref,
    onPointerEnter: (e: PointerEvent<E>) => {
      own.onPointerEnter?.(e);
      aim(HOVER_SCALE, 0);
    },
    onPointerLeave: (e: PointerEvent<E>) => {
      own.onPointerLeave?.(e);
      aim(1, 0);
    },
    onPointerDown: (e: PointerEvent<E>) => {
      own.onPointerDown?.(e);
      aim(HOVER_SCALE, SQUISH);
    },
    onPointerUp: (e: PointerEvent<E>) => {
      own.onPointerUp?.(e);
      aim(HOVER_SCALE, 0);
    },
    onPointerCancel: (e: PointerEvent<E>) => {
      own.onPointerCancel?.(e);
      aim(1, 0);
    },
  };
}
