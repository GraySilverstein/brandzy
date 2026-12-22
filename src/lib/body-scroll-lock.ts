/**
 * Shared body scroll lock with a nesting counter.
 *
 * Multiple overlays (auth modal, legal windows) can be open at once; the
 * page behind them must stay locked until the LAST overlay closes, then
 * normal scrolling is restored exactly as it was.
 */

let lockCount = 0;
let previousOverflow: string | null = null;

/** DOM access without requiring the DOM lib (server typecheck compatibility). */
function bodyStyle(): { overflow: string } | null {
  const doc = (globalThis as Record<string, unknown>).document as
    | { body?: { style?: { overflow: string } } }
    | undefined;
  const style = doc?.body?.style;
  return style ?? null;
}

export function lockBodyScroll(): void {
  const style = bodyStyle();
  if (!style) return;
  if (lockCount === 0) {
    previousOverflow = style.overflow;
    style.overflow = 'hidden';
  }
  lockCount += 1;
}

export function unlockBodyScroll(): void {
  const style = bodyStyle();
  if (!style) return;
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0 && previousOverflow !== null) {
    style.overflow = previousOverflow;
    previousOverflow = null;
  }
}

/** Test/introspection helper. */
export function bodyLockCount(): number {
  return lockCount;
}
