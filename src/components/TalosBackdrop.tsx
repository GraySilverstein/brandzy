import React from 'react';
import FluxLines from './FluxLines';

/**
 * TalosBackdrop — the ONE shared WebGL background renderer.
 *
 * A single fixed full-viewport FluxLines instance sits behind all content
 * (pointer-events:none, aria-hidden). `mode` adapts intensity without
 * remounting the GL context:
 *  - landing:   full effect — flowing silver filaments, travelling highlights,
 *               mouse magnet + click swirl.
 *  - workspace: same silver system, slower and much dimmer, visible through
 *               the translucent smoked-glass windows.
 * The canvas is transparent; the page's black ground shows through it, so the
 * lines read as light moving through darkness. Under prefers-reduced-motion
 * the FluxLines core renders one static frame and stops; WebGL2 absence
 * leaves a transparent canvas over the CSS ambient field.
 *
 * Parameter semantics (after the fine-line refinement):
 *  - lineWidth   core thickness in CSS px (the filament itself)
 *  - rimWidth    halo radius multiplier — how far the soft glow reaches
 *  - sharpness   halo falloff steepness (higher = tighter atmosphere)
 *  - glow        overall luminous gain
 *  - shimmer     depth of the travelling brightness variation along a line
 */
export type TalosBackdropMode = 'landing' | 'workspace';

const LANDSCAPE: Record<TalosBackdropMode, React.ComponentProps<typeof FluxLines>> = {
  landing: {
    // Neutral white→ivory: the halo keeps a warm silvercast tint instead of
    // the blue-grey that read as violet over the black ground. Intensity is
    // tuned to sit behind content: fine cores, restrained glow, never
    // competing with card text.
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
    // Same neutral filament family as landing — no blue/grey tint — only
    // dimmer and slower so windows stay readable.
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

export const TalosBackdrop: React.FC<{ mode: TalosBackdropMode }> = ({ mode }) => (
  <div
    aria-hidden="true"
    style={{
      position: 'fixed',
      inset: 0,
      zIndex: 0,
      pointerEvents: 'none',
      overflow: 'hidden',
    }}
  >
    <FluxLines {...LANDSCAPE[mode]} />
  </div>
);

export default TalosBackdrop;
