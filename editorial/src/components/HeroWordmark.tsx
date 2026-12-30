interface HeroWordmarkProps {
  text?: string;
}

/**
 * Oversized editorial BRANDZY wordmark for the blue hero.
 * One solid warm-white typographic layer: Manrope ExtraBold with tight,
 * optically balanced kerning. No extrusion, outlines, gradients or glow —
 * the chrome sculpture supplies the three-dimensional spectacle.
 */
export function HeroWordmark({ text = 'BRANDZY' }: HeroWordmarkProps) {
  return (
    <div className="hm-hero__word" aria-hidden="true">
      <span className="hm-hero__word-text">{text}</span>
    </div>
  );
}
