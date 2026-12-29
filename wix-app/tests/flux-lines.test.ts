import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clampFlux,
  FLUX_MAX_COLORS,
  FLUX_PRESETS,
  resolveFluxDpr,
} from '../src/components/effects/flux-lines-config';

describe('FluxLines (Official React Bits TS-TW) & Pure Black Visual System', () => {
  it('caps DPR on mobile viewports to avoid GPU saturation', () => {
    expect(resolveFluxDpr(undefined, 3, 390)).toBe(1.5);
    expect(resolveFluxDpr(2, 2, 767)).toBe(1.5);
    expect(resolveFluxDpr(1, 2, 360)).toBe(1);
    expect(resolveFluxDpr(undefined, 3, 1440)).toBe(2);
    expect(resolveFluxDpr(undefined, 1, 1920)).toBe(1);
    expect(resolveFluxDpr(undefined, 0, 1440)).toBe(1);
  });

  it('clamps numeric parameters within expected bounds', () => {
    expect(clampFlux(-0.5, 0, 1)).toBe(0);
    expect(clampFlux(1.8, 0, 1)).toBe(1);
    expect(clampFlux(0.45, 0, 1)).toBe(0.45);
  });

  it('tunes official React Bits FluxLines for calm atmospheric restraint on #000000', () => {
    expect(FLUX_MAX_COLORS).toBe(8);
    expect(FLUX_PRESETS.landing).toMatchObject({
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
      mouseInteraction: true,
      mouseStrength: 0.85,
      mouseRadius: 0.35,
      mouseDampening: 0.15,
      clickSwirl: true,
      backgroundColor: '#000000',
      paused: false,
    });
    expect(FLUX_PRESETS.landing.opacity).toBeLessThanOrEqual(0.6);
    expect(FLUX_PRESETS.workspace.paused).toBe(false);
    expect(FLUX_PRESETS.workspace.speed).toBeGreaterThan(0.25);
    expect(FLUX_PRESETS.workspace.shimmer).toBeGreaterThanOrEqual(1);
    expect(FLUX_PRESETS.workspace.backgroundColor).toBe('#000000');
    expect(FLUX_PRESETS.landing.opacity).toBeGreaterThan(FLUX_PRESETS.workspace.opacity);
    expect(FLUX_PRESETS.workspace.clickSwirl).toBe(false);
  });

  it('enforces pure #000000 ground with zero purple/blue/violet ambient glows', () => {
    const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const effectsCss = readFileSync(resolve(process.cwd(), 'src/styles/effects.css'), 'utf8');
    const globalCss = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');

    expect(tokensCss).toContain('--bz-black: #000000;');
    expect(tokensCss).not.toContain('#050407');
    expect(globalCss).toContain('--color-background: #000000;');
    expect(globalCss).not.toContain('#050407');
    expect(effectsCss).not.toContain('74, 104, 182');
    expect(effectsCss).not.toContain('96, 78, 168');
    expect(effectsCss).not.toContain('150, 168, 214');
    expect(effectsCss).not.toContain('152, 118, 84');
    expect(effectsCss).not.toContain('bz-ambient');
  });

  it('keeps FluxLines non-blocking with reduced-motion, motion telemetry, and fallback guards', () => {
    const tsx = readFileSync(resolve(process.cwd(), 'src/components/effects/FluxLines.tsx'), 'utf8');
    expect(tsx).toContain('pointer-events-none');
    expect(tsx).toContain('prefers-reduced-motion: reduce');
    expect(tsx).toContain('data-flux-webgl');
    expect(tsx).toContain('data-flux-motion');
    expect(tsx).toContain('WEBGL_lose_context');
    expect(tsx).toContain('[0, 0, 0]');
  });
});
