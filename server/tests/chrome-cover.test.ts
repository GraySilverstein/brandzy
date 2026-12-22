import { describe, it, expect } from 'vitest';
import { coverUV } from '../../src/lib/chrome-cover.js';

describe('chrome cover-fit UV math', () => {
  it('maps identical aspects to the full texture', () => {
    expect(coverUV(1600, 900, 1600, 900)).toEqual({ scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 });
  });

  it('crops vertically for viewports wider than the image', () => {
    const fit = coverUV(1000, 1000, 2000, 1000);
    expect(fit.scaleX).toBe(1);
    expect(fit.scaleY).toBeCloseTo(0.5);
    expect(fit.offsetX).toBe(0);
    expect(fit.offsetY).toBeCloseTo(0.25);
  });

  it('crops horizontally for viewports taller than the image', () => {
    const fit = coverUV(1000, 1000, 500, 1000);
    expect(fit.scaleY).toBe(1);
    expect(fit.scaleX).toBeCloseTo(0.5);
    expect(fit.offsetX).toBeCloseTo(0.25);
    expect(fit.offsetY).toBe(0);
  });

  it('keeps the sampled rect inside 0..1 without stretching', () => {
    for (const [iw, ih, vw, vh] of [[1920, 1080, 390, 844], [1920, 1080, 1366, 768], [800, 1200, 1280, 720]] as const) {
      const fit = coverUV(iw, ih, vw, vh);
      expect(fit.offsetX).toBeGreaterThanOrEqual(0);
      expect(fit.offsetY).toBeGreaterThanOrEqual(0);
      expect(fit.offsetX + fit.scaleX).toBeLessThanOrEqual(1.0001);
      expect(fit.offsetY + fit.scaleY).toBeLessThanOrEqual(1.0001);
    }
  });
});
