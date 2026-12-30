import {
  memo,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { EcoGlyph, EcoStageDecor } from './EcosystemArt';

interface Capability {
  id: string;
  num: string;
  label: string;
  colour: string;
  text: string;
  tag: string;
  x: number;
  y: number;
  tilt: number;
  related: string[];
}

const CAPABILITIES: Capability[] = [
  {
    id: 'strategy',
    num: '01',
    label: 'Strategy',
    colour: 'var(--blue)',
    text: 'Clear goals, audience and priorities before any work starts.',
    tag: 'Direction',
    x: 19,
    y: 22,
    tilt: -5,
    related: ['branding', 'content', 'search', 'growth'],
  },
  {
    id: 'branding',
    num: '02',
    label: 'Branding',
    colour: 'var(--orange)',
    text: 'Identity, voice and art direction that make you recognisable.',
    tag: 'Identity',
    x: 50,
    y: 17,
    tilt: 3,
    related: ['strategy', 'content', 'web', 'growth'],
  },
  {
    id: 'content',
    num: '03',
    label: 'Content',
    colour: 'var(--cyan)',
    text: 'Stories, pages and campaigns built around real questions.',
    tag: 'Stories',
    x: 81,
    y: 22,
    tilt: 5,
    related: ['strategy', 'branding', 'search', 'web'],
  },
  {
    id: 'web',
    num: '04',
    label: 'Web',
    colour: 'var(--green)',
    text: 'Fast, accessible websites that turn interest into action.',
    tag: 'Experience',
    x: 86,
    y: 50,
    tilt: -4,
    related: ['branding', 'content', 'analytics', 'performance'],
  },
  {
    id: 'search',
    num: '05',
    label: 'Search',
    colour: 'var(--yellow)',
    text: 'Be found when people look for what you offer.',
    tag: 'Visibility',
    x: 81,
    y: 79,
    tilt: 4,
    related: ['strategy', 'content', 'analytics', 'performance'],
  },
  {
    id: 'analytics',
    num: '06',
    label: 'Analytics',
    colour: 'var(--red)',
    text: 'Tracking that answers plain business questions.',
    tag: 'Evidence',
    x: 50,
    y: 83,
    tilt: -3,
    related: ['web', 'search', 'performance', 'growth'],
  },
  {
    id: 'performance',
    num: '07',
    label: 'Performance',
    colour: 'var(--blue)',
    text: 'Paid growth measured against clear outcomes.',
    tag: 'Momentum',
    x: 19,
    y: 79,
    tilt: 5,
    related: ['web', 'search', 'analytics', 'growth'],
  },
  {
    id: 'growth',
    num: '08',
    label: 'Growth',
    colour: 'var(--green)',
    text: 'A plan that keeps improving from evidence, not guesswork.',
    tag: 'Compounding',
    x: 14,
    y: 50,
    tilt: -6,
    related: ['strategy', 'branding', 'analytics', 'performance'],
  },
];

const CENTRE = { x: 500, y: 340 };
const VIEW = { w: 1000, h: 680 };
const IDLE_TEXT =
  'Hover, tap or focus a capability module to light its paths and reveal how it connects to the rest of the system.';
const EMPTY_SET: ReadonlySet<string> = new Set();
const FADE_TARGETS = '[data-eco-swap]';

const BY_ID: Record<string, Capability> = Object.fromEntries(
  CAPABILITIES.map((capability) => [capability.id, capability]),
);

const RELATED_SETS: Record<string, ReadonlySet<string>> = Object.fromEntries(
  CAPABILITIES.map((capability) => [capability.id, new Set(capability.related)]),
);

function anchor(capability: Capability) {
  return {
    x: (capability.x / 100) * VIEW.w,
    y: (capability.y / 100) * VIEW.h,
  };
}

/** Gentle curved spoke from the Brandzy core to each capability module. */
function spokePath(capability: Capability, index: number) {
  const to = anchor(capability);
  const dx = to.x - CENTRE.x;
  const dy = to.y - CENTRE.y;
  const length = Math.hypot(dx, dy) || 1;
  const bow = (index % 2 === 0 ? 1 : -1) * 46;
  const mx = CENTRE.x + dx * 0.52 + (-dy / length) * bow;
  const my = CENTRE.y + dy * 0.52 + (dx / length) * bow;
  return `M ${CENTRE.x} ${CENTRE.y} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

/** Arc between two connected capabilities, bowed away from the centre. */
function arcPath(a: Capability, b: Capability) {
  const from = anchor(a);
  const to = anchor(b);
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const controlX = CENTRE.x + (midX - CENTRE.x) * 1.38;
  const controlY = CENTRE.y + (midY - CENTRE.y) * 1.38;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${controlX.toFixed(1)} ${controlY.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

interface ArcEdge {
  key: string;
  a: Capability;
  b: Capability;
  d: string;
}

/** All geometry is computed once at module load, never during interaction. */
const ARCS: ArcEdge[] = (() => {
  const seen = new Set<string>();
  const edges: ArcEdge[] = [];
  CAPABILITIES.forEach((capability) => {
    capability.related.forEach((relatedId) => {
      const other = BY_ID[relatedId];
      if (!other) return;
      const key = [capability.id, other.id].sort().join('--');
      if (seen.has(key)) return;
      seen.add(key);
      edges.push({ key, a: capability, b: other, d: arcPath(capability, other) });
    });
  });
  return edges;
})();

const SPOKES = CAPABILITIES.map((capability, index) => {
  const to = anchor(capability);
  return {
    id: capability.id,
    d: spokePath(capability, index),
    x: to.x,
    y: to.y,
    style: { ['--d' as string]: index * 70, ['--node' as string]: capability.colour } as CSSProperties,
  };
});

const NODE_STYLES = CAPABILITIES.map(
  (capability, index) =>
    ({
      left: `${capability.x}%`,
      top: `${capability.y}%`,
      ['--node' as string]: capability.colour,
      ['--i' as string]: index,
      ['--tilt' as string]: `${capability.tilt}deg`,
    }) as CSSProperties,
);

interface EcoNodeProps {
  capability: Capability;
  style: CSSProperties;
  isActive: boolean;
  isRelated: boolean;
  isSelected: boolean;
}

/** Memoised capability module: re-renders only when its own state changes. */
const EcoNode = memo(function EcoNode({
  capability,
  style,
  isActive,
  isRelated,
  isSelected,
}: EcoNodeProps) {
  return (
    <button
      type="button"
      className={`hm-eco__node${isActive ? ' is-active' : ''}${isRelated ? ' is-related' : ''}`}
      style={style}
      data-capability={capability.id}
      aria-pressed={isSelected}
      aria-label={`${capability.label}: ${capability.text}`}
    >
      <span className="hm-eco__tag" aria-hidden="true">
        {capability.tag}
      </span>
      <span className="hm-eco__card">
        <span className="hm-eco__dot" aria-hidden="true" />
        <span className="hm-eco__num" aria-hidden="true">
          {capability.num}
        </span>
        <span className="hm-eco__glyph" aria-hidden="true">
          <EcoGlyph id={capability.id} />
        </span>
      </span>
      <span className="hm-eco__label">{capability.label}</span>
    </button>
  );
});

/**
 * One source of truth for the ecosystem. `pinnedId` is the clicked/keyboard
 * selection. `hoverId` and `focusId` are transient previews. Only one input
 * action can own the preview at a time; the newest action clears the others.
 * `suppressHoverId` stops a just-unpinned node from previewing again until the
 * pointer leaves it, so clicking the active node really returns to default.
 */
interface EcoState {
  pinnedId: string | null;
  hoverId: string | null;
  focusId: string | null;
  suppressHoverId: string | null;
}

type EcoAction =
  | { type: 'hover'; id: string | null }
  | { type: 'focus'; id: string }
  | { type: 'blur'; id: string }
  | { type: 'toggle'; id: string; fromNode: boolean }
  | { type: 'pin'; id: string };

const INITIAL_ECO_STATE: EcoState = {
  pinnedId: null,
  hoverId: null,
  focusId: null,
  suppressHoverId: null,
};

function ecoReducer(state: EcoState, action: EcoAction): EcoState {
  switch (action.type) {
    case 'hover': {
      if (action.id === null) {
        if (state.hoverId === null && state.suppressHoverId === null) return state;
        return { ...state, hoverId: null, suppressHoverId: null };
      }
      if (state.suppressHoverId === action.id) return state;
      if (state.hoverId === action.id && state.focusId === null && state.suppressHoverId === null) return state;
      return { ...state, hoverId: action.id, focusId: null, suppressHoverId: null };
    }
    case 'focus': {
      if (state.focusId === action.id && state.hoverId === null && state.suppressHoverId === null) return state;
      return { ...state, focusId: action.id, hoverId: null, suppressHoverId: null };
    }
    case 'blur': {
      if (state.focusId !== action.id) return state;
      return { ...state, focusId: null };
    }
    case 'toggle': {
      const wasPinned = state.pinnedId === action.id;
      return {
        pinnedId: wasPinned ? null : action.id,
        hoverId: null,
        focusId: null,
        suppressHoverId: wasPinned && action.fromNode ? action.id : null,
      };
    }
    case 'pin': {
      if (state.pinnedId === action.id && state.hoverId === null && state.focusId === null && state.suppressHoverId === null) {
        return state;
      }
      return { pinnedId: action.id, hoverId: null, focusId: null, suppressHoverId: null };
    }
    default:
      return state;
  }
}

export function EcosystemOrbit() {
  const [state, dispatch] = useReducer(ecoReducer, INITIAL_ECO_STATE);
  const { pinnedId, hoverId, focusId } = state;
  const activeId = hoverId ?? focusId ?? pinnedId;
  const active = activeId ? BY_ID[activeId] || null : null;
  const relatedIds = activeId ? RELATED_SETS[activeId] || EMPTY_SET : EMPTY_SET;
  const growth = CAPABILITIES[CAPABILITIES.length - 1];

  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef(0);
  const pendingHoverRef = useRef<string | null>(null);
  const lastHoverRef = useRef<string | null>(null);
  const pointerDownRef = useRef(false);
  // Keep the last related set in place while its layer fades out on idle.
  const lastRelatedRef = useRef<Capability[]>([]);

  const cancelPendingHover = useCallback(() => {
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    pendingHoverRef.current = null;
    lastHoverRef.current = null;
  }, []);

  // Pointer previews are coalesced to one state update per animation frame.
  const scheduleHover = useCallback((id: string | null) => {
    if (id === lastHoverRef.current && frameRef.current === 0) return;
    lastHoverRef.current = id;
    pendingHoverRef.current = id;
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      dispatch({ type: 'hover', id: pendingHoverRef.current });
    });
  }, []);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  // Pause every decorative loop while the installation is outside the viewport.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          root.classList.toggle('is-offscreen', !entry.isIntersecting);
        });
      },
      { rootMargin: '80px 0px', threshold: 0 },
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  // Panel copy and console fade with the Web Animations API on the same
  // mounted DOM nodes. Previous fades are cancelled so the newest selection wins.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    root.querySelectorAll<HTMLElement>(FADE_TARGETS).forEach((el) => {
      el.getAnimations().forEach((animation) => animation.cancel());
      el.animate(
        [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    });
  }, [activeId]);

  const handlePointerDown = useCallback(() => {
    pointerDownRef.current = true;
    // Safety reset in case pointerup happens outside the ecosystem bounds.
    window.setTimeout(() => {
      pointerDownRef.current = false;
    }, 0);
  }, []);

  const handlePointerUp = useCallback(() => {
    pointerDownRef.current = false;
  }, []);

  const handlePointerOver = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'touch') return;
      const node = (event.target as Element).closest<HTMLElement>('.hm-eco__node');
      scheduleHover(node?.dataset.capability ?? null);
    },
    [scheduleHover],
  );

  const handlePointerLeave = useCallback(() => {
    pointerDownRef.current = false;
    scheduleHover(null);
  }, [scheduleHover]);

  // Keyboard focus previews the focused node. Mouse/touch focus never previews.
  const handleFocus = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      const node = (event.target as Element).closest<HTMLElement>('.hm-eco__node');
      if (!node || pointerDownRef.current) return;
      let keyboard = true;
      try {
        keyboard = node.matches(':focus-visible');
      } catch {
        keyboard = true;
      }
      if (!keyboard) return;
      cancelPendingHover();
      dispatch({ type: 'focus', id: node.dataset.capability || '' });
    },
    [cancelPendingHover],
  );

  const handleBlur = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      const node = (event.target as Element).closest<HTMLElement>('.hm-eco__node');
      if (!node) return;
      const next = event.relatedTarget as Element | null;
      if (next && next.closest('.hm-eco__node')) return;
      cancelPendingHover();
      dispatch({ type: 'blur', id: node.dataset.capability || '' });
    },
    [cancelPendingHover],
  );

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const trigger = (event.target as Element).closest<HTMLElement>('[data-capability]');
      if (!trigger) return;
      const id = trigger.dataset.capability;
      if (!id) return;
      cancelPendingHover();
      if (trigger.dataset.select === 'pin') {
        dispatch({ type: 'pin', id });
      } else {
        dispatch({ type: 'toggle', id, fromNode: trigger.classList.contains('hm-eco__node') });
      }
    },
    [cancelPendingHover],
  );

  const relatedSlots = active ? active.related.map((relatedId) => BY_ID[relatedId]) : lastRelatedRef.current;
  if (active) lastRelatedRef.current = relatedSlots;

  return (
    <div
      className="hm-eco"
      ref={rootRef}
      data-active={activeId || 'none'}
      data-pinned={pinnedId || 'none'}
      style={{ ['--active-color' as string]: active ? active.colour : 'var(--blue)' }}
      onPointerDownCapture={handlePointerDown}
      onPointerUpCapture={handlePointerUp}
      onPointerCancelCapture={handlePointerUp}
      onPointerOver={handlePointerOver}
      onPointerLeave={handlePointerLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onClick={handleClick}
    >
      <div className="hm-eco__stage" data-reveal>
        <EcoStageDecor />

        <svg className="hm-eco__lines" viewBox="0 0 1000 680" preserveAspectRatio="none" aria-hidden="true">
          <g className="hm-eco__arcs">
            {ARCS.map((edge) => {
              const lit = active ? edge.a.id === active.id || edge.b.id === active.id : false;
              const colourSource = active
                ? edge.a.id === active.id
                  ? edge.b.colour
                  : edge.a.colour
                : edge.a.colour;
              return (
                <path
                  key={edge.key}
                  className={`hm-eco__arc${lit ? ' is-lit' : ''}`}
                  d={edge.d}
                  pathLength={1}
                  style={{ ['--arc' as string]: colourSource }}
                />
              );
            })}
          </g>

          {SPOKES.map((spoke) => (
            <g
              key={spoke.id}
              className={`hm-eco__line${activeId === spoke.id ? ' is-on' : ''}`}
              style={spoke.style}
            >
              <path d={spoke.d} pathLength={1} />
              <circle cx={spoke.x} cy={spoke.y} r="7" />
            </g>
          ))}

        </svg>

        <div className="hm-eco__rings" aria-hidden="true">
          <svg className="hm-eco__ring" viewBox="0 0 472 472" focusable="false">
            <circle className="hm-eco__ring-line" cx="236" cy="236" r="236" />
          </svg>
          <svg className="hm-eco__ring hm-eco__ring--inner" viewBox="0 0 308 308" focusable="false">
            <circle className="hm-eco__ring-line" cx="154" cy="154" r="154" />
          </svg>
          <svg className="hm-eco__ring hm-eco__ring--outer" viewBox="0 0 596 596" focusable="false">
            <circle className="hm-eco__ring-line" cx="298" cy="298" r="298" />
          </svg>
        </div>

        <div className="hm-eco__hub">
          <span className="hm-eco__hub-kicker">One studio</span>
          <span className="hm-eco__hub-mark">Brandzy</span>
          <span className="hm-eco__hub-sub">Eight capabilities</span>
        </div>
        <span className={`hm-eco__hub-glow${activeId ? ' is-on' : ''}`} aria-hidden="true" />

        {CAPABILITIES.map((capability, index) => {
          const isSelected = pinnedId === capability.id;
          const isActive = activeId === capability.id;
          const isRelated = Boolean(active && relatedIds.has(capability.id));
          return (
            <EcoNode
              key={capability.id}
              capability={capability}
              style={NODE_STYLES[index]}
              isActive={isActive}
              isRelated={isRelated}
              isSelected={isSelected}
            />
          );
        })}
      </div>

      <div className="hm-eco__panel" aria-live="polite" data-reveal style={{ ['--reveal-delay' as string]: '140ms' }}>
        <div className="hm-eco__console">
          <span className="hm-eco__console-art" aria-hidden="true" data-eco-swap>
            <EcoGlyph id={activeId || 'brandzy'} />
          </span>
          <div className="hm-eco__console-copy" data-eco-swap>
            <p className="hm-eco__panel-kicker">
              {active ? `Capability ${active.num} / ${active.tag}` : 'Interactive installation'}
            </p>
            <p className="hm-eco__panel-title">{active ? active.label : 'Explore the ecosystem'}</p>
          </div>
        </div>
        <div className="hm-eco__signal" aria-hidden="true">
          {CAPABILITIES.map((capability, index) => (
            <span
              key={capability.id}
              className={
                activeId === capability.id ? 'is-on' : active && relatedIds.has(capability.id) ? 'is-related' : undefined
              }
              style={{
                ['--node' as string]: capability.colour,
                ['--i' as string]: index,
                ['--h' as string]: `${38 + ((index * 19) % 50)}%`,
              }}
            />
          ))}
        </div>
        <div className="hm-eco__copy">
          <p className="hm-eco__panel-text" data-eco-swap>
            {active ? active.text : IDLE_TEXT}
          </p>
        </div>

        <div className="hm-eco__links" data-has-active={active ? 'true' : 'false'}>
          <div className="hm-eco__links-related" aria-hidden={!active}>
            <p className="hm-eco__links-label">Connects with</p>
            <ul className="hm-eco__legend">
              {[0, 1, 2, 3].map((slot) => {
                const related = relatedSlots[slot];
                return (
                  <li key={slot}>
                    <button
                      type="button"
                      className="hm-eco__chip hm-eco__chip--related"
                      style={{ ['--node' as string]: related ? related.colour : 'var(--turq)' }}
                      data-capability={related ? related.id : undefined}
                      data-select="pin"
                      disabled={!active || !related}
                      tabIndex={active && related ? 0 : -1}
                    >
                      {related ? related.label : ''}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="hm-eco__links-hint" aria-hidden={Boolean(active)}>
            Select a capability to see what it connects with.
          </p>
        </div>

        <ul className="hm-eco__legend hm-eco__legend--all" aria-label="All capabilities">
          {CAPABILITIES.map((capability) => (
            <li key={capability.id}>
              <button
                type="button"
                className={`hm-eco__chip${activeId === capability.id ? ' is-active' : ''}${
                  active && relatedIds.has(capability.id) ? ' is-related' : ''
                }`}
                style={{ ['--node' as string]: capability.colour }}
                data-capability={capability.id}
                aria-pressed={pinnedId === capability.id}
              >
                {capability.label}
              </button>
            </li>
          ))}
        </ul>

        <p className="hm-eco__growth">
          <span className="hm-eco__growth-dot" aria-hidden="true" />
          {growth.label} joins every capability: {growth.text.toLowerCase()}
        </p>
        <span className="hm-eco__panel-watermark" aria-hidden="true">
          <EcoGlyph id={activeId || 'brandzy'} />
        </span>
      </div>
    </div>
  );
}
