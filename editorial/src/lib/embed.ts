import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

export const EMBED_HEIGHT_MESSAGE_TYPE = 'brandzy:embed:height';
export const EMBED_MESSAGE_VERSION = 1;
export const MIN_EMBED_HEIGHT = 320;
export const MAX_EMBED_HEIGHT = 20000;

/**
 * Only exact https origins are trusted for outbound iframe messages.
 * Plain http is accepted only for local 127.0.0.1/localhost test harnesses.
 */
export function normalizeParentOrigin(raw: string): string | null {
  const value = raw.trim();
  if (!value || value === '*' || value === 'null') return null;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    if (parsed.protocol === 'https:') return parsed.origin;
    if (parsed.protocol === 'http:') {
      const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      const pageIsLocalHttp =
        typeof window !== 'undefined' &&
        window.location.protocol === 'http:' &&
        (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
      if (isLocal && pageIsLocalHttp) return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function getParentOrigins(): string[] {
  const raw = import.meta.env.VITE_WIX_PARENT_ORIGINS || '';
  const unique = new Set<string>();
  for (const part of raw.split(',')) {
    const origin = normalizeParentOrigin(part);
    if (origin) unique.add(origin);
  }
  return [...unique];
}

export function clampEmbedHeight(value: number): number {
  if (!Number.isFinite(value)) return MIN_EMBED_HEIGHT;
  return Math.min(MAX_EMBED_HEIGHT, Math.max(MIN_EMBED_HEIGHT, Math.ceil(value)));
}

/**
 * Reports the document height to an allowlisted parent origin when embedded.
 * Does nothing on the standalone site or when no parent origin is configured.
 * Sends only a public height value; never cookies, tokens or form data.
 */
export function useEmbedHeight() {
  const location = useLocation();

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const origins = getParentOrigins();
    if (origins.length === 0) return;

    let frame = 0;
    let cancelled = false;

    const notify = () => {
      if (cancelled) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const bodyHeight = document.body ? document.body.scrollHeight : 0;
        const rootHeight = document.documentElement ? document.documentElement.scrollHeight : 0;
        const height = clampEmbedHeight(Math.max(bodyHeight, rootHeight));
        for (const origin of origins) {
          window.parent.postMessage(
            {
              type: EMBED_HEIGHT_MESSAGE_TYPE,
              version: EMBED_MESSAGE_VERSION,
              height,
            },
            origin,
          );
        }
      });
    };

    const observer = new ResizeObserver(notify);
    if (document.body) observer.observe(document.body);
    observer.observe(document.documentElement);

    window.addEventListener('load', notify);
    window.addEventListener('resize', notify);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(notify).catch(() => {});
    }

    notify();
    const timers = [window.setTimeout(notify, 300), window.setTimeout(notify, 1200)];

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
      observer.disconnect();
      window.removeEventListener('load', notify);
      window.removeEventListener('resize', notify);
    };
  }, [location.pathname, location.search, location.hash]);
}
