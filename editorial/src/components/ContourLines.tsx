import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../lib/reveal';

interface ContourLinesProps {
  className?: string;
}

/**
 * Restrained blue contour lines used as a quiet editorial signature.
 * Purely decorative; colour is inherited from the surrounding component.
 * Lines draw once when they enter the viewport. Without motion or with
 * reduced motion they are rendered fully visible.
 */
export function ContourLines({ className = '' }: ContourLinesProps) {
  const ref = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (prefersReducedMotion() || typeof window.IntersectionObserver === 'undefined') {
      return undefined;
    }

    let done = false;
    let observer: IntersectionObserver | null = null;
    let fallback = 0;

    const draw = () => {
      if (done) return;
      done = true;
      observer?.disconnect();
      window.clearTimeout(fallback);
      node.classList.add('is-drawn');
    };

    node.classList.add('contour-lines--draw');
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) draw();
      },
      { threshold: 0.12 },
    );
    observer.observe(node);
    fallback = window.setTimeout(draw, 2200);

    return () => {
      observer?.disconnect();
      window.clearTimeout(fallback);
      node.classList.remove('contour-lines--draw');
    };
  }, []);

  return (
    <svg
      ref={ref}
      className={`contour-lines${className ? ` ${className}` : ''}`}
      viewBox="0 0 1200 640"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke">
        <path
          d="M-40 520 C 170 320 330 610 530 420 C 700 262 820 120 1240 250"
          opacity="0.5"
          pathLength="1"
        />
        <path
          d="M-40 556 C 180 356 335 646 545 456 C 720 297 850 165 1240 290"
          opacity="0.36"
          pathLength="1"
        />
        <path
          d="M-40 592 C 190 392 340 682 560 492 C 740 333 880 210 1240 330"
          opacity="0.26"
          pathLength="1"
        />
        <path
          d="M-40 628 C 200 428 345 718 575 528 C 760 369 910 255 1240 370"
          opacity="0.18"
          pathLength="1"
        />
        <path
          d="M-40 484 C 160 286 325 574 515 386 C 685 222 790 82 1240 212"
          opacity="0.32"
          pathLength="1"
        />
      </g>
    </svg>
  );
}
