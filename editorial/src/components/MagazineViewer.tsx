import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getMagazine, type Magazine, type MagPage } from './magazineData';
import { ArrowUpRight } from './Icons';

interface Props {
  magazineId: string | null;
  onClose: () => void;
}

function isMobile() {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

export function MagazineViewer({ magazineId, onClose }: Props) {
  const mag = magazineId ? getMagazine(magazineId) : null;
  const [mobile, setMobile] = useState(isMobile());
  const [spread, setSpread] = useState(0);
  const [turning, setTurning] = useState<null | 'next' | 'prev'>(null);
  const [turnKey, setTurnKey] = useState(0);
  const lockRef = useRef(false);
  const dragStartX = useRef<number | null>(null);

  useEffect(() => {
    const onResize = () => setMobile(isMobile());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!mag) return;
    setSpread(0);
    setTurning(null);
    lockRef.current = false;
  }, [mag]);

  useEffect(() => {
    if (!mag) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mag, spread, mobile]);

  if (!mag) return null;

  const spreadsCount = mobile
    ? mag.pages.length
    : Math.ceil(mag.pages.length / 2);

  const getPage = (i: number): MagPage | null =>
    i >= 0 && i < mag.pages.length ? mag.pages[i] : null;

  const leftIndex = mobile ? spread : spread * 2;
  const rightIndex = mobile ? -1 : spread * 2 + 1;
  const leftPage = getPage(leftIndex);
  const rightPage = getPage(rightIndex);

  const nextLeftIndex = mobile ? spread + 1 : (spread + 1) * 2;

  const prevLeftIndex = mobile ? spread - 1 : (spread - 1) * 2;
  const prevRightIndex = mobile ? -1 : (spread - 1) * 2 + 1;

  const canNext = spread < spreadsCount - 1;
  const canPrev = spread > 0;

  const next = () => {
    if (!canNext || lockRef.current) return;
    lockRef.current = true;
    setTurning('next');
    setTurnKey((k) => k + 1);
    window.setTimeout(() => {
      setSpread((s) => s + 1);
      setTurning(null);
      lockRef.current = false;
    }, 460);
  };

  const prev = () => {
    if (!canPrev || lockRef.current) return;
    lockRef.current = true;
    setTurning('prev');
    setTurnKey((k) => k + 1);
    window.setTimeout(() => {
      setSpread((s) => s - 1);
      setTurning(null);
      lockRef.current = false;
    }, 460);
  };

  return createPortal(
    <div className="hm-magviewer" role="dialog" aria-modal="true" aria-label={`${mag.title} magazine`}>
      <div className="hm-magviewer__backdrop" onClick={onClose} />
      <div className="hm-magviewer__stage">
        <button className="hm-magviewer__close" onClick={onClose} aria-label="Close magazine">
          Close <ArrowUpRight />
        </button>

        <div
          className={`hm-magbook ${mobile ? 'is-mobile' : ''}`}
          onPointerDown={(e) => { dragStartX.current = e.clientX; }}
          onPointerUp={(e) => {
            if (dragStartX.current !== null) {
              const dx = e.clientX - dragStartX.current;
              if (dx < -50) next();
              else if (dx > 50) prev();
            }
            dragStartX.current = null;
          }}
          onPointerCancel={() => { dragStartX.current = null; }} style={{ ['--mag-cover' as string]: mag.cover, ['--mag-spine' as string]: mag.spine, ['--mag-ink' as string]: mag.ink }}>
          <div className="hm-magbook__spine" />
          <div className="hm-magbook__pages">
            <div className="hm-magbook__left">
              {leftPage && <MagPageView page={leftPage} side="left" mag={mag} />}
            </div>
            {!mobile && (
              <div className="hm-magbook__right">
                {rightPage && <MagPageView page={rightPage} side="right" mag={mag} />}
              </div>
            )}
          </div>

          {/* turning sheet */}
          {turning && (
            <div
              key={turnKey}
              className={`hm-magbook__sheet is-${turning}`}
            >
              <div className="hm-magbook__sheet-front">
                {turning === 'next'
                  ? (mobile ? leftPage : rightPage) && <MagPageView page={(mobile ? leftPage! : rightPage!)} side={mobile ? 'left' : 'right'} mag={mag} />
                  : (mobile ? leftPage : leftPage) && <MagPageView page={leftPage!} side="left" mag={mag} />
                }
              </div>
              <div className="hm-magbook__sheet-back">
                {turning === 'next'
                  ? (mobile ? getPage(nextLeftIndex) : getPage(nextLeftIndex)) && <MagPageView page={getPage(nextLeftIndex)!} side="left" mag={mag} />
                  : (mobile ? getPage(prevLeftIndex) : getPage(prevRightIndex)) && <MagPageView page={(mobile ? getPage(prevLeftIndex)! : getPage(prevRightIndex)!)} side={mobile ? 'left' : 'right'} mag={mag} />
                }
              </div>
              <span className="hm-magbook__sheet-curl" />
            </div>
          )}
        </div>

        <div className="hm-magviewer__controls">
          <button onClick={prev} disabled={!canPrev || !!turning} aria-label="Previous page">Prev</button>
          <span className="hm-magviewer__counter">
            {mobile
              ? `${spread + 1} / ${spreadsCount}`
              : `${spread + 1} / ${spreadsCount}`}
          </span>
          <button onClick={next} disabled={!canNext || !!turning} aria-label="Next page">Next</button>
        </div>
        <p className="hm-magviewer__hint">Drag or click a page corner to turn. Arrow keys and Esc supported.</p>
      </div>
    </div>,
    document.body
  );
}

function MagPageView({ page, side, mag }: { page: MagPage; side: 'left' | 'right'; mag: Magazine }) {
  return (
    <article className={`hm-magpage hm-magpage--${side}`}>
      <div className="hm-magpage__inner">
        <p className="hm-magpage__kicker">{page.kicker}</p>
        <h3 className="hm-magpage__title">{page.title}</h3>
        {page.big && <div className="hm-magpage__big">{page.big}</div>}
        {page.art && (
          <div className="hm-magpage__art">
            <img
              src={`/editorial/hero-${page.art === 'aether' ? 'duo' : page.art === 'nexus' ? 'sweep' : 'team'}.webp`}
              alt=""
              loading="lazy"
            />
          </div>
        )}
        <div className="hm-magpage__body">
          {page.body.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {page.stat && (
          <dl className="hm-magpage__stats">
            {page.stat.map((s) => (
              <div key={s.label}>
                <dt>{s.label}</dt>
                <dd>{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="hm-magpage__foot">Brandzy Studio / {mag.issue}</p>
      </div>
    </article>
  );
}
