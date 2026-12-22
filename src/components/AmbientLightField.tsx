import React from 'react';

/**
 * Brandzy ambient atmosphere — three large light fields drifting slowly
 * behind the interface ("obsidian glass above a distant, shifting
 * celestial atmosphere").
 *
 * Constraints encoded here:
 * - App-level layer, NOT per-card effects (cards never animate their own glow).
 * - Sits behind all application content (z-index 0, first in DOM order).
 * - Pure decoration: aria-hidden and pointer-events: none (CSS), so it never
 *   intercepts scroll, clicks or focus.
 * - Motion lives entirely in CSS keyframe transforms/opacity (GPU-friendly),
 *   over long, non-obvious loops; no canvas, WebGL rAF loop, or JS timers.
 * - prefers-reduced-motion freezes the drift (handled in index.css).
 */
export const AmbientLightField: React.FC<{ className?: string }> = ({
  className,
}) => (
  <div className={className ? `talos-ambient ${className}` : 'talos-ambient'} aria-hidden="true">
    <div className="talos-ambient__field talos-ambient__field--a" />
    <div className="talos-ambient__field talos-ambient__field--b" />
    <div className="talos-ambient__field talos-ambient__field--c" />
    <div className="talos-ambient__field talos-ambient__field--d" />
  </div>
);

export default AmbientLightField;
