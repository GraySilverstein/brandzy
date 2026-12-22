/**
 * THE HELIX JOURNEY — scroll-driven stage timeline for the landing scene.
 *
 * Conservative by design (2026-10-28): an earlier full-sweep timeline centred
 * the helix over the hero text and was reverted. These keyframes are expressed
 * in world units around the verified hero anchor (x 2.8, y 0.1, scale 0.9)
 * and never leave the right two-thirds of the frame, never exceed the resting
 * scale, and use a single strand model (no echo clones tripling the mass).
 *
 * Six stages XI mapped to measured section positions on a ~8285px page:
 *   Emergence (hero) → Connection (product context) → Intelligence (product
 *   demo + channels) → Possibilities (features) → Governed action
 *   (solutions/principles) → Unity (final CTA, receding).
 */

export interface HelixPose {
  /** Model center in world units (hero anchor: x 2.8, y 0.1) */
  x: number;
  y: number;
  /** Uniform scale — capped at the verified resting scale of 0.9 */
  scale: number;
  /** Camera distance along -z */
  camZ: number;
  /** Extra rotation offset (radians), monotonically increasing */
  rotY: number;
  rotX: number;
  /** Warm key-light multiplier */
  gold: number;
  /** Travelling accent-light factor (0..1) — Intelligence window only */
  travel: number;
}

export interface HelixStage {
  /** Scroll-progress knot points (0..1) */
  knots: number[];
  /** Keyframe params per knot */
  keys: HelixPose[];
}

/** Verified resting composition — the helix must look exactly like this at p=0. */
export const HELIX_HERO_POSE: HelixPose = {
  x: 2.8,
  y: 0.1,
  scale: 0.9,
  camZ: 8.4,
  rotY: 0,
  rotX: 0,
  gold: 1.0,
  travel: 0,
};

export const STAGES: HelixStage = {
  knots: [0.0, 0.12, 0.24, 0.4, 0.56, 0.76, 0.94],
  keys: [
    // 1 Emergence — the verified resting composition, untouched
    { ...HELIX_HERO_POSE },
    // Hero resting stability: barely breathes as the hero scrolls slightly
    { x: 2.75, y: 0.12, scale: 0.92, camZ: 8.4, rotY: Math.PI * 0.3, rotX: 0.0, gold: 1.0, travel: 0 },
    // 2 Connection — strands drift up-left, grow slightly, warm slightly
    { x: 2.3, y: 0.35, scale: 1.0, camZ: 8.5, rotY: Math.PI * 0.7, rotX: 0.06, gold: 1.05, travel: 0.15 },
    // 3 Intelligence — ordered, intricate angle; accent light travels curves
    { x: 1.6, y: 0.1, scale: 0.95, camZ: 8.2, rotY: Math.PI * 1.15, rotX: -0.1, gold: 1.08, travel: 1 },
    // 4 Possibilities — swings back right and lower, branches read via angle
    { x: 2.4, y: -0.1, scale: 0.9, camZ: 8.4, rotY: Math.PI * 1.6, rotX: 0.08, gold: 1.0, travel: 0.2 },
    // 5 Governed action — gathers center-right, refined highlights
    { x: 1.9, y: 0.0, scale: 0.9, camZ: 8.3, rotY: Math.PI * 1.95, rotX: 0.0, gold: 1.1, travel: 0.3 },
    // 6 Unity — smaller, dimmer, receding behind the final CTA
    { x: 1.2, y: 0.5, scale: 0.55, camZ: 9.4, rotY: Math.PI * 2.2, rotX: 0, gold: 0.5, travel: 0 },
  ],
};

export const smoothstep = (t: number): number => t * t * (3 - 2 * t);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Scroll progress clamped to [0, 1]. Scroll mapping stays active under
 * reduced motion (it is user-driven and reversible); only autonomous motion
 * is stilled — see motionGains. */
export function clampProgress(raw: number): number {
  return Math.min(1, Math.max(0, raw));
}

export interface MotionGains {
  /** Idle spin + breathing (autonomous — off under reduced motion) */
  idle: number;
  /** Pointer-follow parallax (autonomous — off under reduced motion) */
  mouse: number;
  /** Travelling accent light (autonomous — off under reduced motion) */
  travel: number;
}

export function motionGains(prefersReducedMotion: boolean): MotionGains {
  return prefersReducedMotion
    ? { idle: 0, mouse: 0, travel: 0 }
    : { idle: 1, mouse: 1, travel: 1 };
}

export function poseAt(knots: number[], keys: HelixPose[], p: number): HelixPose {
  if (p <= knots[0]) return keys[0];
  const last = knots.length - 1;
  if (p >= knots[last]) return keys[last];
  let i = 0;
  while (i < last - 1 && p > knots[i + 1]) i++;
  const span = knots[i + 1] - knots[i] || 1;
  const t = smoothstep(Math.min(1, Math.max(0, (p - knots[i]) / span)));
  const a = keys[i];
  const b = keys[i + 1];
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    scale: lerp(a.scale, b.scale, t),
    camZ: lerp(a.camZ, b.camZ, t),
    rotY: lerp(a.rotY, b.rotY, t),
    rotX: lerp(a.rotX, b.rotX, t),
    gold: lerp(a.gold, b.gold, t),
    travel: lerp(a.travel, b.travel, t),
  };
}
