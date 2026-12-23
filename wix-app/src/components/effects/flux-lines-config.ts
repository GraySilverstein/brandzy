/**
 * Pure TypeScript configuration & math helpers for Brandzy's FluxLines WebGL2
 * background renderer — aligned directly with the official React Bits
 * @react-bits/FluxLines-TS-TW defaults, adapted solely to Brandzy's neutral
 * white / warm ivory / muted stone palette over pure #000000 black.
 */

export type FluxLinesFlow = 'up' | 'down' | 'left' | 'right';
export type BrandzyBackdropMode = 'landing' | 'workspace';

export interface FluxPresetConfig {
  colors: string[];
  speed: number;
  scale: number;
  turbulence: number;
  fluidity: number;
  rimWidth: number;
  sharpness: number;
  shimmer: number;
  glow: number;
  lineWidth: number;
  flowDirection: FluxLinesFlow;
  opacity: number;
  mouseInteraction: boolean;
  mouseStrength: number;
  mouseRadius: number;
  mouseDampening: number;
  clickSwirl: boolean;
  intro: boolean;
  lightMode: boolean;
  transparent: boolean;
  backgroundColor: string;
  paused: boolean;
}

export const FLUX_MAX_COLORS = 8;

export const clampFlux = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Cap DPR conservatively on mobile viewports (< 768px) to prevent excessive GPU load. */
export function resolveFluxDpr(
  requestedDpr: number | undefined,
  devicePixelRatio: number,
  viewportWidth: number
): number {
  const cap = viewportWidth < 768 ? 1.5 : 2;
  return Math.min(requestedDpr || devicePixelRatio || 1, cap);
}

/**
 * Official React Bits FluxLines-TS-TW dynamics paired with Brandzy's
 * restrained neutral palette (#FFFFFF, #F5F2EC, #DED9D0) on pure #000000.
 *
 *  - landing:   official React Bits FluxLines shader tuned for atmospheric
 *               restraint — lower opacity, softer glow, finer hairlines, and
 *               higher scale (wider, sparser sweeping contours) so text stays
 *               effortlessly readable while continuous motion remains visible.
 *  - workspace: quiet ambient motion behind smoked-glass panels.
 */
export const FLUX_PRESETS: Record<BrandzyBackdropMode, FluxPresetConfig> = {
  landing: {
    colors: ['#FFFFFF', '#F5F2EC', '#DED9D0'],
    speed: 0.45,
    scale: 2.15,
    turbulence: 0.85,
    fluidity: 0.12,
    rimWidth: 0.18,
    sharpness: 3.1,
    shimmer: 1.45,
    glow: 1.15,
    lineWidth: 0.85,
    flowDirection: 'down',
    opacity: 0.5,
    mouseInteraction: true,
    mouseStrength: 0.85,
    mouseRadius: 0.35,
    mouseDampening: 0.15,
    clickSwirl: true,
    intro: true,
    lightMode: false,
    transparent: true,
    backgroundColor: '#000000',
    paused: false,
  },
  workspace: {
    colors: ['#FFFFFF', '#F5F2EC', '#DED9D0'],
    speed: 0.35,
    scale: 2.15,
    turbulence: 0.8,
    fluidity: 0.12,
    rimWidth: 0.18,
    sharpness: 3.1,
    shimmer: 1.35,
    glow: 1.0,
    lineWidth: 0.85,
    flowDirection: 'down',
    opacity: 0.28,
    mouseInteraction: true,
    mouseStrength: 0.6,
    mouseRadius: 0.35,
    mouseDampening: 0.15,
    clickSwirl: false,
    intro: true,
    lightMode: false,
    transparent: true,
    backgroundColor: '#000000',
    paused: false,
  },
};
