import { useLayoutEffect, useRef } from 'react';

export interface RevealObserverOptions {
  threshold?: number;
  rootMargin?: string;
  fallbackMs?: number;
}

const DEFAULT_THRESHOLD = 0.12;
const DEFAULT_ROOT_MARGIN = '0px 0px -40px 0px';
const DEFAULT_FALLBACK_MS = 2600;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Adds a temporary pending class before paint, then reveals the element once
 * it enters the viewport. Content is visible by default if JavaScript,
 * IntersectionObserver or the animation fails. Reduced-motion visitors get
 * the final state immediately.
 */
export function useRevealClass<T extends HTMLElement>({
  threshold = DEFAULT_THRESHOLD,
  rootMargin = DEFAULT_ROOT_MARGIN,
  fallbackMs = DEFAULT_FALLBACK_MS,
}: RevealObserverOptions = {}) {
  const ref = useRef<T>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (prefersReducedMotion() || typeof window.IntersectionObserver === 'undefined') {
      return undefined;
    }

    let done = false;
    let observer: IntersectionObserver | null = null;
    let fallback = 0;

    const reveal = () => {
      if (done) return;
      done = true;
      observer?.disconnect();
      window.clearTimeout(fallback);
      node.classList.remove('reveal-pending');
      node.classList.add('is-inview');
    };

    node.classList.add('reveal-pending');
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) reveal();
      },
      { threshold, rootMargin },
    );
    observer.observe(node);

    // Safety net: never leave content hidden if the observer never fires.
    fallback = window.setTimeout(reveal, fallbackMs);

    return () => {
      observer?.disconnect();
      window.clearTimeout(fallback);
    };
  }, [threshold, rootMargin, fallbackMs]);

  return ref;
}
