import { describe, expect, it } from 'vitest';
import {
  emitSparks,
  fractalOffsets,
  nudgeKeyframes,
  perimeterAt,
  perimeterPoint,
  pluckOffset,
  ropeControls,
  stepSparks,
  wireControls,
  type Spark,
} from './node-graph-wire';

describe('NodeGraph wire helpers', () => {
  it('pins a bolt to the wire at both ends', () => {
    const offsets = fractalOffsets(5);
    expect(offsets).toHaveLength(33);
    expect(offsets[0]).toBe(0);
    expect(offsets[32]).toBe(0);
  });

  it('starts the arc at the port it was plugged into', () => {
    // A port on the left edge of a 200x120 card with 16px corners.
    const s = perimeterAt(200, 120, 16, { x: 0, y: 60 });
    const at = perimeterPoint(200, 120, 16, s);
    expect(at.p.x).toBeCloseTo(0);
    expect(at.p.y).toBeCloseTo(60);
    expect(at.n).toEqual({ x: -1, y: 0 });
  });

  it('leaves outputs rightward and enters inputs from the left', () => {
    const [c1, c2] = wireControls({ x: 0, y: 0 }, { x: 300, y: 80 });
    expect(c1.x).toBeGreaterThan(0);
    expect(c2.x).toBeLessThan(300);
  });

  it('springs a shoved table back to rest', () => {
    const frames = nudgeKeyframes(1);
    expect(frames.at(-1)).toEqual({ translate: '0px 0', scale: '1' });
    const peak = Math.max(...frames.map((k) => parseFloat(String(k.translate))));
    expect(peak).toBeGreaterThan(2);
    expect(peak).toBeLessThan(8);
  });

  it('drops sparks once they burn out', () => {
    const sparks: Spark[] = [];
    emitSparks(sparks, { x: 0, y: 0 }, 5);
    expect(stepSparks(sparks, 0.01)).not.toBe('');
    expect(stepSparks(sparks, 1)).toBe('');
    expect(sparks).toHaveLength(0);
  });

  it('hangs a rope below the straight wire, more for a longer span', () => {
    const short = ropeControls({ x: 0, y: 0 }, { x: 100, y: 0 });
    const long = ropeControls({ x: 0, y: 0 }, { x: 600, y: 0 });
    expect(short[0].y).toBeGreaterThan(0);
    expect(long[0].y).toBeGreaterThan(short[0].y);
    expect(long[1].y).toBe(64); // capped
  });

  it('plucks a rope with pinned ends, then lets it ring out', () => {
    const wave = pluckOffset(0.05);
    expect(wave?.(0)).toBeCloseTo(0);
    expect(wave?.(1)).toBeCloseTo(0);
    expect(Math.abs(wave?.(0.5) ?? 0)).toBeGreaterThan(1);
    expect(pluckOffset(1.3)).toBeNull();
  });
});
