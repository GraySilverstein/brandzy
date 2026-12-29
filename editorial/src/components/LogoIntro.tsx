import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Opening logo introduction for the homepage, sampled from the reference video:
 * the wordmark builds left to right in staggered kinetic slices, settles, then
 * a full-width electric-blue layer wipes down and hands over to the site.
 *
 * The mark is always the original official Brandzy logo asset; the slice
 * groups clip that single image so at rest the complete asset is shown
 * unmodified. `mix-blend-mode: lighten` removes its black background on the
 * ink stage without changing any colour of the mark.
 */
const LETTER_SLICES: Array<[number, number]> = [
  [0, 286],
  [278, 512],
  [504, 730],
  [722, 924],
  [916, 1114],
  [1106, 1304],
  [1296, 1552],
];

const RULE_COLOURS = ['#0062f5', '#009bf9', '#2ab625', '#fdc503', '#fd7303', '#f92514'];

const INTRO_FALLBACK_MS = 3200;

interface LogoIntroProps {
  onDone: () => void;
}

export function LogoIntro({ onDone }: LogoIntroProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [logoHref] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth <= 640
      ? '/brand/brandzy-logo-official-420.png'
      : '/brand/brandzy-logo-official.png',
  );

  // Match the final ink strip to the real header height (76px desktop, 66px mobile).
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const header = document.querySelector<HTMLElement>('.site-header');
    const height = header ? Math.round(header.getBoundingClientRect().height) : 76;
    root.style.setProperty('--bz-intro-bar', `${height}px`);
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onDone();
      return undefined;
    }
    // Safety net if the CSS animation never fires; normally onAnimationEnd
    // removes the overlay on the exact final frame of the timeline.
    const timer = window.setTimeout(onDone, INTRO_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);

  return (
    <div
      className="bz-intro"
      ref={rootRef}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === 'bz-intro-out') onDone();
      }}
    >
      <div className="bz-intro__aura" />
      <div className="bz-intro__stage">
        <span className="bz-intro__star bz-intro__star--1" />
        <span className="bz-intro__star bz-intro__star--2" />
        <span className="bz-intro__star bz-intro__star--3" />
        <span className="bz-intro__star bz-intro__star--4" />
        <svg
          className="bz-intro__logo"
          viewBox="0 150 1552 640"
          role="presentation"
          focusable="false"
        >
          <defs>
            <image
              id="bz-intro-img"
              href={logoHref}
              x="0"
              y="0"
              width="1552"
              height="1013"
              preserveAspectRatio="none"
            />
            {LETTER_SLICES.map(([from, to], index) => (
              <clipPath id={`bz-intro-clip-${index}`} key={index}>
                <rect x={from} y="0" width={to - from} height="1013" />
              </clipPath>
            ))}
          </defs>

          {LETTER_SLICES.map((_, index) => (
            <g
              key={index}
              className="bz-intro__slice"
              clipPath={`url(#bz-intro-clip-${index})`}
              style={{ ['--i' as string]: index }}
            >
              <use href="#bz-intro-img" />
            </g>
          ))}

          <use href="#bz-intro-img" className="bz-intro__settle" />

          <g className="bz-intro__rule">
            {RULE_COLOURS.map((colour, index) => (
              <rect
                key={colour}
                x={691 + index * 28.333}
                y="748"
                width="28.333"
                height="7"
                rx="3.5"
                fill={colour}
              />
            ))}
          </g>
        </svg>
      </div>
      <div className="bz-intro__wipe" />
      <div className="bz-intro__bar" />
    </div>
  );
}
