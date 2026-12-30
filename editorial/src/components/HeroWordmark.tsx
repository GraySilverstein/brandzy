interface HeroWordmarkProps {
  text?: string;
}

/**
 * Oversized editorial BRANDZY wordmark for the blue hero.
 * Each letter is a separate span so scroll-driven CSS transforms
 * can reveal and rotate them in 3D space.
 */
export function HeroWordmark({ text = 'BRANDZY' }: HeroWordmarkProps) {
  return (
    <div className="hm-hero__word" aria-hidden="true">
      <span className="hm-hero__word-text">
        {text.split('').map((ch, i) => (
          <span
            key={i}
            className="hm-hero__word-letter"
            style={{ ['--letter-index' as string]: i }}
          >
            {ch}
          </span>
        ))}
      </span>
    </div>
  );
}
