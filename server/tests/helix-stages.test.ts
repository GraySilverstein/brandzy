import { describe, it, expect } from 'vitest';
import {
  STAGES,
  HELIX_HERO_POSE,
  poseAt,
  clampProgress,
  motionGains,
  smoothstep,
} from '../../src/lib/helix-stages.js';

const NUMERIC_FIELDS = [
  'x',
  'y',
  'scale',
  'camZ',
  'rotY',
  'rotX',
  'gold',
  'travel',
] as const;

describe('Helix journey stage timeline', () => {
  it('has seven knots for six narrative stages, strictly increasing from 0', () => {
    expect(STAGES.knots).toHaveLength(7);
    expect(STAGES.keys).toHaveLength(7);
    expect(STAGES.knots[0]).toBe(0);
    for (let i = 1; i < STAGES.knots.length; i++) {
      expect(STAGES.knots[i]).toBeGreaterThan(STAGES.knots[i - 1]);
      expect(STAGES.knots[i]).toBeLessThanOrEqual(1);
    }
  });

  it('holds the exact verified hero composition at progress 0', () => {
    const pose = poseAt(STAGES.knots, STAGES.keys, 0);
    for (const field of NUMERIC_FIELDS) {
      expect(pose[field]).toBeCloseTo(HELIX_HERO_POSE[field], 10);
    }
  });

  it('returns exact keyframe poses at every knot (no snapping)', () => {
    for (let i = 0; i < STAGES.knots.length; i++) {
      const pose = poseAt(STAGES.knots, STAGES.keys, STAGES.knots[i]);
      for (const field of NUMERIC_FIELDS) {
        expect(pose[field]).toBeCloseTo(STAGES.keys[i][field], 10);
      }
    }
  });

  it('clamps progress outside [0, 1] to the end poses', () => {
    expect(poseAt(STAGES.knots, STAGES.keys, -0.5).x).toBeCloseTo(STAGES.keys[0].x, 10);
    const last = STAGES.keys[STAGES.keys.length - 1];
    expect(poseAt(STAGES.knots, STAGES.keys, 1.5).x).toBeCloseTo(last.x, 10);
  });

  it('interpolates continuously: dense sampling never jumps (reversible scroll)', () => {
    // Analytic bound: smoothstep peak slope is 1.5x the segment average.
    // A preset-switch regression would jump by ~the full key delta (≥0.2).
    const steps = 400;
    const maxDelta = (get: (i: number) => number): number => {
      let worst = 0;
      for (let i = 0; i < STAGES.knots.length - 1; i++) {
        const gap = STAGES.knots[i + 1] - STAGES.knots[i] || 1;
        worst = Math.max(worst, (1.5 * Math.abs(get(i + 1) - get(i))) / gap / steps);
      }
      return worst * 1.1;
    };
    const bounds: Record<string, number> = {
      x: maxDelta((i) => STAGES.keys[i].x),
      y: maxDelta((i) => STAGES.keys[i].y),
      scale: maxDelta((i) => STAGES.keys[i].scale),
      camZ: maxDelta((i) => STAGES.keys[i].camZ),
      rotY: maxDelta((i) => STAGES.keys[i].rotY),
      rotX: maxDelta((i) => STAGES.keys[i].rotX),
      gold: maxDelta((i) => STAGES.keys[i].gold),
      travel: maxDelta((i) => STAGES.keys[i].travel),
    };
    let prev = poseAt(STAGES.knots, STAGES.keys, 0);
    for (let s = 1; s <= steps; s++) {
      const next = poseAt(STAGES.knots, STAGES.keys, s / steps);
      for (const field of NUMERIC_FIELDS) {
        expect(Math.abs(next[field] - prev[field])).toBeLessThan(bounds[field]);
      }
      prev = next;
    }
  });

  it('never rotates backwards: rotY is non-decreasing across the journey', () => {
    let prevY = -Infinity;
    for (let s = 0; s <= 200; s++) {
      const y = poseAt(STAGES.knots, STAGES.keys, s / 200).rotY;
      expect(y).toBeGreaterThanOrEqual(prevY - 1e-9);
      prevY = y;
    }
  });

  it('keeps the helix right-of-centre at or below resting scale (no text overlap)', () => {
    for (let s = 0; s <= 200; s++) {
      const pose = poseAt(STAGES.knots, STAGES.keys, s / 200);
      expect(pose.x).toBeGreaterThanOrEqual(1.2);
      expect(pose.scale).toBeLessThanOrEqual(1.0);
      expect(pose.scale).toBeGreaterThan(0);
      expect(pose.camZ).toBeGreaterThanOrEqual(8.0);
    }
  });

  it('recedes the finale: Unity is smaller, dimmer and deeper than the hero', () => {
    const unity = STAGES.keys[STAGES.keys.length - 1];
    expect(unity.scale).toBeLessThan(HELIX_HERO_POSE.scale);
    expect(unity.camZ).toBeGreaterThan(HELIX_HERO_POSE.camZ);
    expect(unity.gold).toBeLessThan(HELIX_HERO_POSE.gold);
  });

  it('only runs the travelling light around the Intelligence window', () => {
    expect(STAGES.keys[3].travel).toBe(1);
    expect(STAGES.keys[0].travel).toBe(0);
    expect(STAGES.keys[1].travel).toBe(0);
    expect(STAGES.keys[STAGES.keys.length - 1].travel).toBe(0);
  });
});

describe('Helix scroll + reduced-motion policy', () => {
  it('clamps scroll progress into [0, 1]', () => {
    expect(clampProgress(0.42)).toBeCloseTo(0.42, 10);
    expect(clampProgress(-2)).toBe(0);
    expect(clampProgress(4)).toBe(1);
  });

  it('stills autonomous motion under reduced motion but keeps scroll mapping', () => {
    expect(motionGains(true)).toEqual({ idle: 0, mouse: 0, travel: 0 });
    expect(motionGains(false)).toEqual({ idle: 1, mouse: 1, travel: 1 });
    // Scroll still maps: the journey pose at p=0.5 differs from the hero pose.
    const mid = poseAt(STAGES.knots, STAGES.keys, clampProgress(0.5));
    expect(mid.x).not.toBeCloseTo(HELIX_HERO_POSE.x, 2);
  });

  it('smoothstep eases both ends of each segment', () => {
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(smoothstep(0.5)).toBeCloseTo(0.5, 10);
  });
});
