import { useEffect, useState, type ReactNode } from 'react';

interface PageTurnProps {
  children: ReactNode;
  reducedMotion: boolean;
  animate: boolean;
}

/**
 * Magazine page-turn wrapper for route changes. Pure CSS 3D transforms:
 * desktop swings the next page in from the left spine with perspective depth;
 * mobile gets a short directional reveal; reduced motion gets no transition
 * class at all (and no animation). The first page load paints immediately with
 * no entrance animation, so the hero is never delayed or covered.
 */
export function PageTurn({ children, reducedMotion, animate }: PageTurnProps) {
  if (reducedMotion) {
    return <div className="page-shell">{children}</div>;
  }

  const narrow =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches;

  return (
    <div
      className="page-shell page-transition"
      data-page-turn={narrow ? 'reveal' : 'turn'}
      data-enter={animate ? 'animate' : 'idle'}
    >
      {children}
    </div>
  );
}

interface PageTurnSheetProps {
  token: string;
  reducedMotion: boolean;
}

/**
 * The visible turning paper sheet with a shaded page edge. It animates away
 * around the left spine with CSS keyframes, then unmounts. It is fixed,
 * non-interactive and removed after 760ms, so it never blocks scrolling,
 * links or keyboard access.
 */
export function PageTurnSheet({ token, reducedMotion }: PageTurnSheetProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 760);
    return () => window.clearTimeout(timer);
  }, [token]);

  if (reducedMotion || !visible) return null;

  return (
    <div className="page-turn__sheet" aria-hidden="true">
      <span className="page-turn__sheet-face" />
      <span className="page-turn__sheet-edge" />
    </div>
  );
}
