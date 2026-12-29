import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

interface MagneticProps {
  children: ReactNode;
  className?: string;
  strength?: number;
}

/**
 * Small magnetic wrapper for CTAs. Uses pointer position on fine pointers and
 * writes CSS custom properties, so movement stays on the compositor.
 * Touch devices get the normal element, with no pointer tracking.
 */
export function Magnetic({ children, className = '', strength = 12 }: MagneticProps) {
  const ref = useRef<HTMLSpanElement>(null);

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== 'mouse') return;
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = el.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    el.style.setProperty('--mx', `${(x * strength).toFixed(2)}px`);
    el.style.setProperty('--my', `${(y * strength).toFixed(2)}px`);
  };

  const onPointerLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--mx', '0px');
    el.style.setProperty('--my', '0px');
  };

  return (
    <span
      ref={ref}
      className={`magnetic${className ? ` ${className}` : ''}`}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </span>
  );
}
