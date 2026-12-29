interface HeroWordmarkProps {
  text?: string;
}

/**
 * Dimensional 3D BRANDZY wordmark for the blue hero.
 * Each letter is built from four stacked text layers:
 *  - depth: stepped metallic blue extrusion (text-shadow list in home-v3.css)
 *  - bevel: bright gradient rim behind the face
 *  - face: polished cream-white gradient
 *  - sheen: staggered light sweep clipped to the glyph
 * Only CSS 3D transforms are used. Pointer tilt reads the hero's --px/--py
 * variables set by usePointerParallax, so no animation loop runs here.
 */
export function HeroWordmark({ text = 'BRANDZY' }: HeroWordmarkProps) {
  const letters = Array.from(text);
  return (
    <div className="hm-hero__word" aria-hidden="true">
      <span className="hm-word3d__shadow" />
      <div className="hm-word3d__stage">
        <div className="hm-word3d">
          {letters.map((letter, index) => (
            <span
              key={`${letter}-${index}`}
              className="hm-word3d__char"
              style={{ ['--char-index' as string]: index }}
            >
              <span className="hm-word3d__depth">{letter}</span>
              <span className="hm-word3d__bevel">{letter}</span>
              <span className="hm-word3d__face">{letter}</span>
              <span className="hm-word3d__sheen">{letter}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
