import { useState } from 'react';

interface EcosystemNode {
  id: string;
  label: string;
  colour: string;
  text: string;
  x: number;
  y: number;
}

const NODES: EcosystemNode[] = [
  { id: 'strategy', label: 'Strategy', colour: 'var(--blue)', text: 'Clear goals, audience and priorities before any work starts.', x: 50, y: 8 },
  { id: 'branding', label: 'Branding', colour: 'var(--orange)', text: 'Identity, voice and art direction that make you recognisable.', x: 82, y: 24 },
  { id: 'content', label: 'Content', colour: 'var(--cyan)', text: 'Stories, pages and campaigns built around real questions.', x: 90, y: 58 },
  { id: 'web', label: 'Web', colour: 'var(--green)', text: 'Fast, accessible websites that turn interest into action.', x: 69, y: 87 },
  { id: 'search', label: 'Search', colour: 'var(--yellow)', text: 'Be found when people look for what you offer.', x: 31, y: 87 },
  { id: 'analytics', label: 'Analytics', colour: 'var(--red)', text: 'Tracking that answers plain business questions.', x: 10, y: 58 },
  { id: 'performance', label: 'Performance', colour: 'var(--cyan)', text: 'Paid growth measured against clear outcomes.', x: 18, y: 24 },
  { id: 'growth', label: 'Growth', colour: 'var(--blue)', text: 'A plan that keeps improving from evidence, not guesswork.', x: 50, y: 50 },
];

// Growth sits in the centre as the joined-up outcome; the others orbit it.
const ORBIT = NODES.filter((node) => node.id !== 'growth');
const GROWTH = NODES[NODES.length - 1];

export function EcosystemOrbit() {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = hoverId || selectedId;
  const active = NODES.find((node) => node.id === activeId) || null;

  return (
    <div className="hm-eco" data-active={activeId || 'none'}>
      <div className="hm-eco__stage" data-reveal>
        <svg className="hm-eco__lines" viewBox="0 0 1000 660" preserveAspectRatio="none" aria-hidden="true">
          {ORBIT.map((node) => {
            const nx = (node.x / 100) * 1000;
            const ny = (node.y / 100) * 660;
            const on = activeId === node.id;
            const delay = ORBIT.indexOf(node) * 70;
            return (
              <g key={node.id} className={`hm-eco__line${on ? ' is-on' : ''}`} style={{ ['--d' as string]: delay }}>
                <line x1="500" y1="330" x2={nx} y2={ny} pathLength={1} />
                <circle cx={nx} cy={ny} r="5" />
              </g>
            );
          })}
          <circle className="hm-eco__ring" cx="500" cy="330" r="210" />
          <circle className="hm-eco__ring hm-eco__ring--inner" cx="500" cy="330" r="120" />
        </svg>

        <div className="hm-eco__hub" data-accent="blue">
          <span className="hm-eco__hub-mark">Brandzy</span>
          <span className="hm-eco__hub-sub">One studio</span>
        </div>

        {ORBIT.map((node, index) => (
          <button
            key={node.id}
            type="button"
            className={`hm-eco__node${activeId === node.id ? ' is-active' : ''}`}
            style={{ left: `${node.x}%`, top: `${node.y}%`, ['--node' as string]: node.colour, ['--i' as string]: index }}
            aria-pressed={activeId === node.id}
            aria-label={`${node.label}: ${node.text}`}
            onMouseEnter={() => setHoverId(node.id)}
            onMouseLeave={() => setHoverId((current) => (current === node.id ? null : current))}
            onFocus={() => setHoverId(node.id)}
            onBlur={() => setHoverId((current) => (current === node.id ? null : current))}
            onClick={() => setSelectedId((current) => (current === node.id ? null : node.id))}
          >
            <span className="hm-eco__dot" aria-hidden="true">
              <i />
            </span>
            <span className="hm-eco__label">{node.label}</span>
            <span className="hm-eco__num" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
          </button>
        ))}
      </div>

      <div className="hm-eco__panel" aria-live="polite" data-reveal style={{ ['--reveal-delay' as string]: '140ms' }}>
        <p className="hm-eco__panel-kicker">{active ? `Capability / ${active.label}` : 'Select a capability'}</p>
        <p key={active?.id || 'idle'} className="hm-eco__panel-text">
          {active
            ? active.text
            : 'Hover, tap or focus a node to see how it connects to the rest of the system.'}
        </p>
        <ul className="hm-eco__legend">
          {ORBIT.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                className={`hm-eco__chip${activeId === node.id ? ' is-active' : ''}`}
                style={{ ['--node' as string]: node.colour }}
                aria-pressed={activeId === node.id}
                onClick={() => setSelectedId((current) => (current === node.id ? null : node.id))}
              >
                {node.label}
              </button>
            </li>
          ))}
        </ul>
        <p className="hm-eco__growth">
          <span className="hm-eco__growth-dot" aria-hidden="true" />
          {GROWTH.label} sits at the centre: {GROWTH.text.toLowerCase()}
        </p>
      </div>
    </div>
  );
}
