import React, { useState } from 'react';
import { LiquidChromeCanvas } from './LiquidChromeCanvas';

/**
 * Living liquid-chrome background for the Brandzy landing page.
 *
 * - Supplied silver liquid-metal texture as the visual foundation.
 * - Primary motion is genuine UV deformation in a lightweight fullscreen
 *   WebGL shader (low-frequency warp + travelling highlight sweep, ~24s
 *   broad cycle) — not a sliding flat image.
 * - CSS twin-layer drift sits underneath as the no-WebGL fallback and the
 *   static texture under prefers-reduced-motion; it pauses once the shader
 *   is live so only one atmosphere animates.
 * - Dark vignette + bottom shade keep hero text readable without any opaque
 *   rectangle. Decorative only: aria-hidden, pointer-events none.
 */
export const LiquidChromeBackground: React.FC<{ className?: string }> = ({ className }) => {
  const [webglLive, setWebglLive] = useState(false);
  const cls = ['talos-liquid-chrome'];
  if (webglLive) cls.push('talos-liquid-chrome--webgl');
  if (className) cls.push(className);

  return (
    <div className={cls.join(' ')} aria-hidden="true">
      <div className="talos-liquid-chrome__layer talos-liquid-chrome__layer--base" />
      <div className="talos-liquid-chrome__layer talos-liquid-chrome__layer--flow" />
      <div className="talos-liquid-chrome__glow" />
      <LiquidChromeCanvas onReady={() => setWebglLive(true)} />
      <div className="talos-liquid-chrome__shade" />
    </div>
  );
};

export default LiquidChromeBackground;
