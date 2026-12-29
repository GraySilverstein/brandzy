import type { CSSProperties, ReactNode, Ref } from 'react';
import { useRevealClass } from '../lib/reveal';

interface RevealGroupProps {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'ol' | 'ul';
  delay?: number;
  stagger?: number;
}

/**
 * Staggered reveal for editorial lists and grids. Children remain visible by
 * default and animate in once when the group enters the viewport.
 */
export function RevealGroup({
  children,
  className,
  as = 'div',
  delay = 0,
  stagger = 55,
}: RevealGroupProps) {
  const ref = useRevealClass<HTMLElement>({
    threshold: 0.08,
    rootMargin: '0px 0px -30px 0px',
  });
  const style = {
    '--group-delay': `${Math.round(delay)}ms`,
    '--group-stagger': `${Math.round(stagger)}ms`,
  } as CSSProperties;
  const classes = `reveal-group${className ? ` ${className}` : ''}`;

  if (as === 'ol') {
    return (
      <ol ref={ref as unknown as Ref<HTMLOListElement>} className={classes} style={style}>
        {children}
      </ol>
    );
  }

  if (as === 'ul') {
    return (
      <ul ref={ref as unknown as Ref<HTMLUListElement>} className={classes} style={style}>
        {children}
      </ul>
    );
  }

  return (
    <div ref={ref as unknown as Ref<HTMLDivElement>} className={classes} style={style}>
      {children}
    </div>
  );
}

/** Sets the reveal order for a direct child of RevealGroup. */
export function staggerItemStyle(index: number): CSSProperties {
  return { '--stagger': index } as CSSProperties;
}
