import React,
{
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ScrollLockCounter,
  TalosWindowStack,
  focusableWithin,
  nextFocusIndex,
  type WindowDepth,
} from './talos-window-stack';
import './TalosWindow.css';

/**
 * Brandzy Floating Window System.
 *
 * One interaction language for every focused task in Brandzy: sign-in, language
 * selection, business onboarding, plan comparison, approvals. The window is a
 * composition of slots, not a component with thirty boolean props:
 *
 *   <TalosFloatingWindow title=… description=… onClose=…>
 *     <TalosWindowContent>…</TalosWindowContent>
 *     <TalosWindowFooter>…</TalosWindowFooter>
 *   </TalosFloatingWindow>
 *
 * Behaviour that is easy to get wrong lives in talos-window-stack.ts (ordering,
 * escape, focus traversal, scroll locking) and is unit-tested without a DOM.
 */

interface WindowRegistryEntry {
  id: string;
  blocking: boolean;
  depth: WindowDepth;
  onClose: () => void;
  panelRef: React.RefObject<HTMLDivElement | null>;
}

interface WindowContextValue {
  register: (entry: WindowRegistryEntry) => void;
  unregister: (id: string) => void;
  topId: string | null;
  stack: TalosWindowStack;
  scrollLock: ScrollLockCounter;
}

const WindowContext = createContext<WindowContextValue | null>(null);

export const TalosWindowProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const stackRef = useRef(new TalosWindowStack());
  const scrollLockRef = useRef(new ScrollLockCounter());
  const registry = useRef(new Map<string, WindowRegistryEntry>());
  const [topId, setTopId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const syncTop = useCallback(() => {
    setTopId(stackRef.current.top()?.id ?? null);
    setVersion((v) => v + 1);
  }, []);

  const register = useCallback(
    (entry: WindowRegistryEntry) => {
      registry.current.set(entry.id, entry);
      const previous = document.activeElement as HTMLElement | null;
      stackRef.current.open({ id: entry.id, blocking: entry.blocking, depth: entry.depth });
      if (entry.blocking) {
        scrollLockRef.current.lock(document.body);
        // Focus the first control inside the window once it has mounted.
        window.requestAnimationFrame(() => {
          const target = focusableWithin(entry.panelRef.current)[0];
          (target ?? entry.panelRef.current)?.focus();
        });
      }
      (entry as WindowRegistryEntry & { returnFocusElement?: HTMLElement | null }).returnFocusElement = previous;
      syncTop();
    },
    [syncTop]
  );

  const unregister = useCallback(
    (id: string) => {
      const entry = registry.current.get(id);
      const result = stackRef.current.close(id);
      if (entry?.blocking) scrollLockRef.current.unlock(document.body);
      registry.current.delete(id);
      syncTop();
      if (result.removed) {
        const returnTo =
          (entry as (WindowRegistryEntry & { returnFocusElement?: HTMLElement | null }) | undefined)
            ?.returnFocusElement ?? null;
        const parentPanel =
          (stackRef.current.top() && registry.current.get(stackRef.current.top()!.id)?.panelRef.current) ||
          null;
        // Focus returns to the page only once the last blocking window has
        // closed. While a parent window is still open, focus belongs inside it:
        // closing a popover must hand focus back to the control that opened it,
        // not drop it on <body> because that control was unmounted.
        if (
          returnTo &&
          document.contains(returnTo) &&
          (!stackRef.current.hasBlocking() || Boolean(parentPanel?.contains(returnTo)))
        ) {
          returnTo.focus?.();
        } else if (parentPanel && document.contains(parentPanel)) {
          // The opener lived outside the parent window; keep focus inside it.
          parentPanel.focus();
        }
      }
    },
    [syncTop]
  );

  useEffect(() => {
    // Escape belongs to the topmost window only: one press, one dismissal.
    // While a legal document is open above a window (body.talos-legal-open),
    // the legal layer owns Escape so one press never dismisses two layers.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (typeof document !== 'undefined' && document.body.classList.contains('talos-legal-open')) return;
      const top = stackRef.current.top();
      if (!top) return;
      const entry = registry.current.get(top.id);
      if (!entry) return;
      event.stopPropagation();
      entry.onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const value = useMemo<WindowContextValue>(
    () => ({ register, unregister, topId, stack: stackRef.current, scrollLock: scrollLockRef.current }),
    [register, unregister, topId, version]
  );

  return <WindowContext.Provider value={value}>{children}</WindowContext.Provider>;
};

function useWindowContext(): WindowContextValue {
  const ctx = useContext(WindowContext);
  if (!ctx) throw new Error('Brandzy floating windows must be rendered inside <TalosWindowProvider>.');
  return ctx;
}

/** True when this window is the one Escape and focus trapping belong to. */
export function useIsTopWindow(id: string): boolean {
  const { topId } = useWindowContext();
  return topId === id;
}

export const TalosWindowBackdrop: React.FC<{
  onClick?: () => void;
  dismissible?: boolean;
  zIndex?: number;
}> = ({ onClick, dismissible = true, zIndex }) => (
  <div
    className="talos-window-backdrop"
    style={zIndex ? { zIndex } : undefined}
    onClick={dismissible ? onClick : undefined}
    aria-hidden="true"
    data-dismissible={dismissible ? 'true' : 'false'}
  />
);

export interface TalosFloatingWindowProps {
  id?: string;
  title: string;
  description?: string;
  eyebrow?: string;
  /** Content-driven sizing by default; a variant sets a comfortable bound. */
  size?: 'compact' | 'standard' | 'wide' | 'conversation';
  blocking?: boolean;
  depth?: WindowDepth;
  dismissible?: boolean;
  onClose: () => void;
  /** Optional footer navigation, rendered by TalosWindowFooter. */
  children: React.ReactNode;
  className?: string;
  /** Rendered inside the panel above the header, e.g. a stepper. */
  headerAddon?: React.ReactNode;
}

const SIZE_CLASS: Record<NonNullable<TalosFloatingWindowProps['size']>, string> = {
  compact: 'talos-window--compact',
  standard: 'talos-window--standard',
  wide: 'talos-window--wide',
  conversation: 'talos-window--conversation',
};

export const TalosFloatingWindow: React.FC<TalosFloatingWindowProps> = ({
  id,
  title,
  description,
  eyebrow,
  size = 'standard',
  blocking = true,
  depth = 'base',
  dismissible = true,
  onClose,
  children,
  className,
  headerAddon,
}) => {
  const generatedId = useId();
  const windowId = id ?? `talos-window-${generatedId}`;
  const { register, unregister, stack } = useWindowContext();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = `${windowId}-title`;
  const descriptionId = `${windowId}-description`;
  const prefersReducedMotion = useReducedMotion();

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    register({
      id: windowId,
      blocking,
      depth,
      onClose: () => closeRef.current(),
      panelRef,
    });
    return () => unregister(windowId);
    // Registration is deliberately mount-scoped: re-registering on every render
    // would reorder the stack and re-run focus transfer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowId]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !blocking) return;
    const focusable = focusableWithin(panelRef.current);
    if (focusable.length === 0) {
      event.preventDefault();
      panelRef.current?.focus();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const currentIndex = active ? focusable.indexOf(active) : -1;
    // Focus that has escaped the window is pulled back in.
    if (currentIndex === -1) {
      event.preventDefault();
      focusable[0].focus();
      return;
    }
    const atEdge =
      (event.shiftKey && currentIndex === 0) || (!event.shiftKey && currentIndex === focusable.length - 1);
    if (!atEdge) return;
    event.preventDefault();
    const next = nextFocusIndex(focusable.length, currentIndex, event.shiftKey ? 'backward' : 'forward');
    focusable[next]?.focus();
  };

  const zIndex = stack.zIndexFor(windowId);

  // Viewport-level surface: the backdrop and layer mount on document.body so
  // no ancestor transform, filter or stacking context can trap
  // position:fixed or compress the window beneath the header. Focus trapping,
  // Escape ownership and scroll locking are element/document-scoped and work
  // unchanged from a portal.
  const surface = (
    <>
      {blocking && (
        <TalosWindowBackdrop
          onClick={dismissible ? onClose : undefined}
          dismissible={dismissible}
          zIndex={stack.backdropZIndex()}
        />
      )}
      <div
        className="talos-window-layer"
        style={{ zIndex }}
        data-depth={depth}
        onKeyDown={handleKeyDown}
      >
        <motion.div
          ref={panelRef}
          className={`talos-window ${SIZE_CLASS[size]} ${className ?? ''}`.trim()}
          role="dialog"
          aria-modal={blocking ? true : undefined}
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14, scale: 0.985 }}
          animate={prefersReducedMotion ? {} : { opacity: 1, y: 0, scale: 1 }}
          exit={prefersReducedMotion ? {} : { opacity: 0, y: 8, scale: 0.99 }}
          transition={{ duration: 0.24, ease: [0.22, 0.61, 0.36, 1] }}
        >
          {headerAddon}
          <TalosWindowHeader
            title={title}
            titleId={titleId}
            description={description}
            descriptionId={descriptionId}
            eyebrow={eyebrow}
            onClose={dismissible ? onClose : undefined}
          />
          {children}
        </motion.div>
      </div>
    </>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(surface, document.body);
  }
  return surface;
};

export const TalosWindowHeader: React.FC<{
  eyebrow?: string;
  title: string;
  titleId: string;
  description?: string;
  descriptionId?: string;
  onClose?: () => void;
}> = ({ eyebrow, title, titleId, description, descriptionId, onClose }) => (
  <header className="talos-window-header">
    <div className="talos-window-heading">
      {eyebrow && <p className="talos-window-eyebrow">{eyebrow}</p>}
      <h2 className="talos-window-title" id={titleId}>
        {title}
      </h2>
      {description && (
        <p className="talos-window-description" id={descriptionId}>
          {description}
        </p>
      )}
    </div>
    {onClose && (
      <button
        type="button"
        className="talos-window-close"
        onClick={onClose}
        aria-label={`Close ${title}`}
      >
        <span aria-hidden="true">×</span>
      </button>
    )}
  </header>
);

export const TalosWindowContent: React.FC<{
  children: React.ReactNode;
  scrollable?: boolean;
  className?: string;
}> = ({ children, scrollable = false, className }) => (
  <div
    className={`talos-window-content ${scrollable ? 'talos-window-content--scroll' : ''} ${className ?? ''}`.trim()}
  >
    {children}
  </div>
);

export const TalosWindowFooter: React.FC<{
  children: React.ReactNode;
  /** Two-up navigation: back on the left, primary on the right. */
  layout?: 'stack' | 'split';
  className?: string;
}> = ({ children, layout = 'stack', className }) => (
  <footer className={`talos-window-footer talos-window-footer--${layout} ${className ?? ''}`.trim()}>
    {children}
  </footer>
);

export const TalosWindowNote: React.FC<{ children: React.ReactNode; tone?: 'neutral' | 'warning' }> = ({
  children,
  tone = 'neutral',
}) => (
  <p className={`talos-window-note talos-window-note--${tone}`} role={tone === 'warning' ? 'alert' : undefined}>
    {children}
  </p>
);

/** A quiet state block for loading and empty states inside a window. */
export const TalosWindowState: React.FC<{ title: string; description?: string; busy?: boolean }> = ({
  title,
  description,
  busy = false,
}) => (
  <div className="talos-window-state" role="status" aria-live="polite" aria-busy={busy}>
    <p className="talos-window-state-title">{title}</p>
    {description && <p className="talos-window-state-description">{description}</p>}
  </div>
);

/** Nested dialog for a confirmation inside a window, layered above its parent. */
export const TalosConfirmWindow: React.FC<{
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Optional fields the confirmation needs, e.g. the value being recorded. */
  children?: React.ReactNode;
}> = ({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
  children,
}) => (
  <TalosFloatingWindow
    title={title}
    description={description}
    size="compact"
    depth="popover"
    onClose={onCancel}
    className="talos-window--nested"
  >
    {children}
    <TalosWindowFooter layout="split">
      <button type="button" className="talos-window-button talos-window-button--ghost" onClick={onCancel}>
        {cancelLabel}
      </button>
      <button
        type="button"
        className={`talos-window-button ${destructive ? 'talos-window-button--danger' : 'talos-window-button--primary'}`}
        onClick={onConfirm}
        disabled={busy}
        aria-busy={busy}
      >
        {busy ? 'Working…' : confirmLabel}
      </button>
    </TalosWindowFooter>
  </TalosFloatingWindow>
);
