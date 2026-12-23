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
 *  - landing:   exact official React Bits motion/shimmer/glow/lineWidth defaults
 *               (shimmer 1.5 breaks closed loops into living travelling arcs;
 *               speed 0.5 produces smooth continuous organic churning).
 *  - workspace: calm ambient motion behind smoked-glass panels (still visibly alive).
 */
export const FLUX_PRESETS: Record<BrandzyBackdropMode, FluxPresetConfig> = {
  landing: {
    colors: ['#FFFFFF', '#F5F2EC', '#DED9D0'],
    speed: 0.5,
    scale: 1.6,
    turbulence: 1,
    fluidity: 0.1,
    rimWidth: 0.2,
    sharpness: 2.5,
    shimmer: 1.5,
    glow: 2,
    lineWidth: 1,
    flowDirection: 'down',
    opacity: 0.92,
    mouseInteraction: true,
    mouseStrength: 1,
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
    scale: 1.6,
    turbulence: 0.9,
    fluidity: 0.1,
    rimWidth: 0.2,
    sharpness: 2.5,
    shimmer: 1.35,
    glow: 1.5,
    lineWidth: 1,
    flowDirection: 'down',
    opacity: 0.38,
    mouseInteraction: true,
    mouseStrength: 0.65,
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
