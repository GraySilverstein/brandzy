import type { CSSProperties, ReactNode } from 'react';
import { useRevealClass } from '../lib/reveal';

interface RevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

/**
 * Scroll-triggered editorial reveal. Uses IntersectionObserver through the
 * shared hook, runs once, and stays visible if JavaScript or motion fails.
 */
export function Reveal({ children, className, delay = 0 }: RevealProps) {
  const ref = useRevealClass<HTMLDivElement>();
  const style = { '--reveal-delay': `${Math.round(delay * 1000)}ms` } as CSSProperties;

  return (
    <div ref={ref} className={`reveal${className ? ` ${className}` : ''}`} style={style}>
      {children}
    </div>
  );
}
