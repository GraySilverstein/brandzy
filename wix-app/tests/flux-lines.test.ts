import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clampFlux,
  FLUX_MAX_COLORS,
  FLUX_PRESETS,
  resolveFluxDpr,
} from '../src/components/effects/flux-lines-config';

describe('FluxLines & Brandzy Visual System', () => {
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

  it('exposes MAX_COLORS=8 and neutral white/warm-ivory presets for landing and workspace', () => {
    expect(FLUX_MAX_COLORS).toBe(8);
    expect(FLUX_PRESETS.landing.colors).toEqual(['#ffffff', '#f5f2ec', '#ded9d0']);
    expect(FLUX_PRESETS.workspace.colors).toEqual(['#ffffff', '#f5f2ec', '#ded9d0']);
    expect(FLUX_PRESETS.landing.opacity).toBeGreaterThan(FLUX_PRESETS.workspace.opacity!);
    expect(FLUX_PRESETS.landing.speed).toBeGreaterThan(FLUX_PRESETS.workspace.speed!);
    expect(FLUX_PRESETS.landing.clickSwirl).toBe(true);
    expect(FLUX_PRESETS.workspace.clickSwirl).toBe(false);
    expect(FLUX_PRESETS.landing.flowDirection).toBe('down');
    expect(FLUX_PRESETS.workspace.mouseStrength).toBe(0.5);
  });

  it('defines authoritative obsidian, warm-stone, and typography tokens in tokens.css', () => {
    const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    expect(tokensCss).toContain('#050407');
    expect(tokensCss).toContain('#d5d0c8');
    expect(tokensCss).toContain('#ede5d8');
    expect(tokensCss).toContain('#987654');
    expect(tokensCss).toContain("'Inter'");
    expect(tokensCss).toContain("'DM Sans'");
    expect(tokensCss).toContain("'Libre Bodoni'");
  });

  it('keeps FluxLines container and canvas non-blocking with reduced-motion and fallback guards', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/components/effects/FluxLines.css'), 'utf8');
    const tsx = readFileSync(resolve(process.cwd(), 'src/components/effects/FluxLines.tsx'), 'utf8');
    expect(css).toContain('pointer-events: none');
    expect(tsx).toContain('prefers-reduced-motion: reduce');
    expect(tsx).toContain('data-flux-webgl');
    expect(tsx).toContain('WEBGL_lose_context');
  });
});
