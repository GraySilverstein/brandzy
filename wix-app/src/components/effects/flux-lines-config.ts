/**
 * Pure TypeScript configuration & math helpers for Brandzy's FluxLines WebGL2
 * background renderer. Shared cleanly by FluxLines.tsx, BrandzyBackdrop.tsx,
 * and unit tests without pulling CSS/JSX into Node environments.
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
  mouseStrength?: number;
  clickSwirl: boolean;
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
 * Authoritative neutral white -> warm ivory presets tuned over #050407 ground:
 *  - landing:   full flowing contour field, mouse magnet + click swirl.
 *  - workspace: slower and dimmer behind smoked-glass panels.
 */
export const FLUX_PRESETS: Record<BrandzyBackdropMode, FluxPresetConfig> = {
  landing: {
    colors: ['#ffffff', '#f5f2ec', '#ded9d0'],
    speed: 0.4,
    scale: 1.9,
    turbulence: 1,
    fluidity: 0.1,
    rimWidth: 0.24,
    sharpness: 2.4,
    shimmer: 0.45,
    glow: 0.85,
    lineWidth: 1.8,
    flowDirection: 'down',
    opacity: 0.8,
    mouseInteraction: true,
    clickSwirl: true,
  },
  workspace: {
    colors: ['#ffffff', '#f5f2ec', '#ded9d0'],
    speed: 0.14,
    scale: 1.35,
    turbulence: 0.6,
    fluidity: 0.12,
    rimWidth: 0.28,
    sharpness: 2.4,
    shimmer: 0.25,
    glow: 0.6,
    lineWidth: 1.5,
    flowDirection: 'down',
    opacity: 0.3,
    mouseInteraction: true,
    mouseStrength: 0.5,
    clickSwirl: false,
  },
};
