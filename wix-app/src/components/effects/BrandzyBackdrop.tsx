'use client';

import React from 'react';
import FluxLines from './FluxLines';
import { FLUX_PRESETS, type BrandzyBackdropMode } from './flux-lines-config';

export type { BrandzyBackdropMode };
export { FLUX_PRESETS };

/**
 * BrandzyBackdrop — single shared WebGL2 FluxLines renderer over pure #000000.
 * Uses the official React Bits FluxLines-TS-TW implementation and presets from
 * flux-lines-config.ts.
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
      backgroundColor: '#000000',
    }}
  >
    <FluxLines {...FLUX_PRESETS[mode]} />
  </div>
);

export default BrandzyBackdrop;
