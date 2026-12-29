import { useState } from 'react';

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

const ARCS: ArcEdge[] = (() => {
  const seen = new Set<string>();
  const edges: ArcEdge[] = [];
  CAPABILITIES.forEach((capability) => {
    capability.related.forEach((relatedId) => {
      const other = CAPABILITIES.find((item) => item.id === relatedId);
      if (!other) return;
      const key = [capability.id, other.id].sort().join('--');
      if (seen.has(key)) return;
      seen.add(key);
      edges.push({ key, a: capability, b: other, d: arcPath(capability, other) });
    });
  });
  return edges;
})();

export function EcosystemOrbit() {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = hoverId || selectedId;
  const active = CAPABILITIES.find((node) => node.id === activeId) || null;
  const relatedIds = new Set(active ? active.related : []);
  const growth = CAPABILITIES[CAPABILITIES.length - 1];

  return (
    <div
      className="hm-eco"
      data-active={activeId || 'none'}
      style={{ ['--active-color' as string]: active ? active.colour : 'var(--blue)' }}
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

          {CAPABILITIES.map((capability, index) => {
            const to = anchor(capability);
            const on = activeId === capability.id;
            return (
              <g
                key={capability.id}
                className={`hm-eco__line${on ? ' is-on' : ''}`}
                style={{ ['--d' as string]: index * 70, ['--node' as string]: capability.colour }}
              >
                <path d={spokePath(capability, index)} pathLength={1} />
                <circle cx={to.x} cy={to.y} r="7" />
              </g>
            );
          })}

          <circle className="hm-eco__ring" cx="500" cy="340" r="236" />
          <circle className="hm-eco__ring hm-eco__ring--inner" cx="500" cy="340" r="154" />
          <circle className="hm-eco__ring hm-eco__ring--outer" cx="500" cy="340" r="298" />
        </svg>

        <div className="hm-eco__hub">
          <span className="hm-eco__hub-kicker">One studio</span>
          <span className="hm-eco__hub-mark">Brandzy</span>
          <span className="hm-eco__hub-sub">Eight capabilities</span>
        </div>

        {CAPABILITIES.map((capability, index) => {
          const isActive = activeId === capability.id;
          const isRelated = Boolean(active && relatedIds.has(capability.id));
          return (
            <button
              key={capability.id}
              type="button"
              className={`hm-eco__node${isActive ? ' is-active' : ''}${isRelated ? ' is-related' : ''}`}
              style={{
                left: `${capability.x}%`,
                top: `${capability.y}%`,
                ['--node' as string]: capability.colour,
                ['--i' as string]: index,
                ['--tilt' as string]: `${capability.tilt}deg`,
              }}
              aria-pressed={isActive}
              aria-label={`${capability.label}: ${capability.text}`}
              onMouseEnter={() => setHoverId(capability.id)}
              onMouseLeave={() => setHoverId((current) => (current === capability.id ? null : current))}
              onFocus={() => setHoverId(capability.id)}
              onBlur={() => setHoverId((current) => (current === capability.id ? null : current))}
              onClick={() => setSelectedId((current) => (current === capability.id ? null : capability.id))}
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
        })}
      </div>

      <div className="hm-eco__panel" aria-live="polite" data-reveal style={{ ['--reveal-delay' as string]: '140ms' }}>
        <div className="hm-eco__console">
          <span key={active?.id || 'idle'} className="hm-eco__console-art" aria-hidden="true">
            <EcoGlyph id={active?.id || 'brandzy'} />
          </span>
          <div className="hm-eco__console-copy">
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
        <p key={active?.id || 'idle'} className="hm-eco__panel-text">
          {active
            ? active.text
            : 'Hover, tap or focus a capability module to light its paths and reveal how it connects to the rest of the system.'}
        </p>

        {active ? (
          <div className="hm-eco__links">
            <p className="hm-eco__links-label">Connects with</p>
            <ul className="hm-eco__legend">
              {active.related.map((relatedId) => {
                const related = CAPABILITIES.find((item) => item.id === relatedId);
                if (!related) return null;
                return (
                  <li key={relatedId}>
                    <button
                      type="button"
                      className="hm-eco__chip hm-eco__chip--related"
                      style={{ ['--node' as string]: related.colour }}
                      onClick={() => setSelectedId(relatedId)}
                    >
                      {related.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <ul className="hm-eco__legend hm-eco__legend--all" aria-label="All capabilities">
          {CAPABILITIES.map((capability) => (
            <li key={capability.id}>
              <button
                type="button"
                className={`hm-eco__chip${activeId === capability.id ? ' is-active' : ''}${
                  active && relatedIds.has(capability.id) ? ' is-related' : ''
                }`}
                style={{ ['--node' as string]: capability.colour }}
                aria-pressed={activeId === capability.id}
                onClick={() => setSelectedId((current) => (current === capability.id ? null : capability.id))}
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
          <EcoGlyph id={active?.id || 'brandzy'} />
        </span>
      </div>
    </div>
  );
}
