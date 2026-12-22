/**
 * Brandzy Floating Window System — layering logic.
 *
 * Kept as plain data structures on purpose: window ordering, escape resolution,
 * focus restoration and scroll-lock accounting are the parts that go wrong, and
 * they are all testable without a DOM. React only renders what this decides.
 *
 * Rules encoded here:
 *  - Windows form a stack. The newest window is on top and owns Escape.
 *  - A non-blocking window (a popover anchored to the page) never steals Escape
 *    from a blocking one; a blocking window never lets a page action fire.
 *  - Closing restores focus to whatever had it before that window opened.
 *  - Scroll locking is reference-counted, so a nested window closing early does
 *    not unlock the page under the window that is still open.
 */

export type WindowDepth = 'base' | 'raised' | 'popover';

export interface WindowEntry {
  id: string;
  /** A blocking window traps focus and dims the app behind it. */
  blocking: boolean;
  depth: WindowDepth;
  /** Element id to restore focus to, or null when nothing had focus. */
  returnFocusTo: string | null;
  openedAt: number;
}

export interface OpenWindowInput {
  id: string;
  blocking?: boolean;
  depth?: WindowDepth;
  returnFocusTo?: string | null;
}

/**
 * Base z-index for the window layer. Windows sit above every landing surface —
 * the fixed header (999999), the mobile drawer (1000000) and the legacy modal
 * overlay (2000000) — so a blocking window always dims the page behind it and
 * no navigation element can paint through it. Legal modals (3100000) stay
 * above windows because a window can open one (Terms from signup). The skip
 * link (9999999) stays topmost for accessibility.
 */
export const WINDOW_Z_BASE = 3000000;
export const WINDOW_Z_STEP = 10;

export class TalosWindowStack {
  private entries: WindowEntry[] = [];
  private sequence = 0;

  open(input: OpenWindowInput): WindowEntry {
    const existing = this.entries.findIndex((e) => e.id === input.id);
    if (existing >= 0) this.entries.splice(existing, 1);
    const entry: WindowEntry = {
      id: input.id,
      blocking: input.blocking ?? true,
      depth: input.depth ?? 'base',
      returnFocusTo: input.returnFocusTo ?? null,
      openedAt: ++this.sequence,
    };
    this.entries.push(entry);
    return entry;
  }

  close(id: string): { removed: WindowEntry | null; top: WindowEntry | null; restoreFocusTo: string | null } {
    const index = this.entries.findIndex((e) => e.id === id);
    if (index < 0) return { removed: null, top: this.top(), restoreFocusTo: null };
    const [removed] = this.entries.splice(index, 1);
    return { removed, top: this.top(), restoreFocusTo: removed.returnFocusTo };
  }

  top(): WindowEntry | null {
    return this.entries.length === 0 ? null : this.entries[this.entries.length - 1];
  }

  isTop(id: string): boolean {
    return this.top()?.id === id;
  }

  /** Newest blocking window below `id`, if any. Used to decide what Escape closes. */
  topBlocking(): WindowEntry | null {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (this.entries[i].blocking) return this.entries[i];
    }
    return null;
  }

  hasBlocking(): boolean {
    return this.entries.some((e) => e.blocking);
  }

  /**
   * Which window should close on Escape. Only the topmost window responds, so a
   * single key press never dismisses two layers.
   */
  escapeTarget(): string | null {
    return this.top()?.id ?? null;
  }

  /**
   * Z-index for a window. Blocking windows stack in open order; popovers always
   * render above the window that owns them.
   */
  zIndexFor(id: string): number {
    const index = this.entries.findIndex((e) => e.id === id);
    if (index < 0) return WINDOW_Z_BASE;
    const depthOffset = this.entries[index].depth === 'popover' ? 5 : 0;
    return WINDOW_Z_BASE + index * WINDOW_Z_STEP + depthOffset;
  }

  /** Lowest z-index currently in use, so the backdrop never covers a window. */
  backdropZIndex(): number {
    return WINDOW_Z_BASE - 1;
  }

  ids(): string[] {
    return this.entries.map((e) => e.id);
  }

  depth(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries = [];
  }
}

/** Reference-counted body scroll lock shared by every open window. */
export class ScrollLockCounter {
  private count = 0;
  private savedOverflow: string | null = null;

  lock(body: HTMLElement | null): void {
    if (!body) return;
    if (this.count === 0) {
      this.savedOverflow = body.style.overflow;
      body.style.overflow = 'hidden';
    }
    this.count += 1;
  }

  unlock(body: HTMLElement | null): void {
    if (this.count === 0) return;
    this.count -= 1;
    if (this.count === 0 && body) {
      body.style.overflow = this.savedOverflow ?? '';
      this.savedOverflow = null;
    }
  }

  active(): number {
    return this.count;
  }

  reset(): void {
    this.count = 0;
    this.savedOverflow = null;
  }
}

/** Focusable elements inside a container, in document order. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function focusableWithin(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el.getClientRects().length > 0
  );
}

/**
 * Next focus target for Tab / Shift+Tab, wrapping inside the window so focus can
 * never escape into the app behind it.
 */
export function nextFocusIndex(
  count: number,
  currentIndex: number,
  direction: 'forward' | 'backward'
): number {
  if (count === 0) return -1;
  if (currentIndex < 0) return direction === 'forward' ? 0 : count - 1;
  const delta = direction === 'forward' ? 1 : -1;
  return (currentIndex + delta + count) % count;
}
