'use client';

import React from 'react';
import FluxLines from './FluxLines';
import { FLUX_PRESETS, type BrandzyBackdropMode } from './flux-lines-config';

export type { BrandzyBackdropMode };
export { FLUX_PRESETS };

/**
 * BrandzyBackdrop — single shared WebGL2 FluxLines background renderer.
 * Reuses authoritative landing and workspace presets from flux-lines-config.ts.
 */
export const BrandzyBackdrop: React.FC<{ mode?: BrandzyBackdropMode }> = ({ mode = 'landing' }) => (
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
    <FluxLines {...FLUX_PRESETS[mode]} />
  </div>
);

export default BrandzyBackdrop;
