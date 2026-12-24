import { useEffect, useRef } from 'react';

/**
 * Restrained pointer-responsive ambient light for selected hero/editorial
 * sections. Desktop fine-pointer only, and never when reduced motion is on.
 * Updates two CSS custom properties at most once per animation frame.
 */
export function usePointerGlow<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;

    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!finePointer.matches || reduceMotion.matches) return undefined;

    node.classList.add('has-pointer-glow');
    let frame = 0;
    let nextX = 68;
    let nextY = 34;

    const apply = () => {
      frame = 0;
      node.style.setProperty('--glow-x', `${nextX.toFixed(1)}%`);
      node.style.setProperty('--glow-y', `${nextY.toFixed(1)}%`);
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      nextX = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
      nextY = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100));
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const onLeave = () => {
      nextX = 68;
      nextY = 34;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    node.addEventListener('pointermove', onMove, { passive: true });
    node.addEventListener('pointerleave', onLeave);

    return () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerleave', onLeave);
      if (frame) window.cancelAnimationFrame(frame);
      node.classList.remove('has-pointer-glow');
      node.style.removeProperty('--glow-x');
      node.style.removeProperty('--glow-y');
    };
  }, []);

  return ref;
}
