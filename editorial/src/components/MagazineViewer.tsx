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

/* Number of vertical strips used to bend a turning page. Four strips read as
   a smooth curl without a heavy 3D mesh. */
const CURL_SEGS = 6;
const CURL_MAX = 7.5;
const TURN_MS = 620;

export function MagazineViewer({ magazineId, onClose }: Props) {
  const mag = magazineId ? getMagazine(magazineId) : null;
  const [mobile, setMobile] = useState(isMobile());
  const [spread, setSpread] = useState(0);
  const [turning, setTurning] = useState<null | 'next' | 'prev'>(null);
  const [turnKey, setTurnKey] = useState(0);
  const lockRef = useRef(false);
  const dragStartX = useRef<number | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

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

  /* Drive the page-turn progress with requestAnimationFrame so the nested
     strips can bend as the sheet rotates. Pure scroll/timer-free interaction:
     this only runs after the visitor asks for the next or previous page. */
  useEffect(() => {
    if (!turning) return undefined;
    const sheet = sheetRef.current;
    if (!sheet) return undefined;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const finish = () => {
      setSpread((s) => s + (turning === 'next' ? 1 : -1));
      setTurning(null);
      lockRef.current = false;
    };

    if (reduce) {
      finish();
      return undefined;
    }

    const from = turning === 'next' ? 0 : 1;
    const to = turning === 'next' ? 1 : 0;
    const startTime = performance.now();
    let raf = 0;

    const setVars = (p: number) => {
      sheet.style.setProperty('--turn', p.toFixed(4));
      const curl = Math.sin(Math.PI * p);
      sheet.style.setProperty('--curl', (curl * CURL_MAX).toFixed(2));
      sheet.style.setProperty('--shade', (curl * 0.55).toFixed(3));
    };

    setVars(from);

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / TURN_MS);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      setVars(from + (to - from) * ease);
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        finish();
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turning, turnKey]);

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
  };

  const prev = () => {
    if (!canPrev || lockRef.current) return;
    lockRef.current = true;
    setTurning('prev');
    setTurnKey((k) => k + 1);
  };

  // The turning sheet is always hinged on the left (spine) edge. A previous
  // turn plays the same geometry in reverse: it starts flat on the left side
  // (showing its back) and rotates back to flat on the right (showing its front).
  let sheetFront: MagPage | null = null;
  let sheetBack: MagPage | null = null;
  if (turning === 'next') {
    sheetFront = mobile ? leftPage : rightPage;
    sheetBack = getPage(nextLeftIndex);
  } else if (turning === 'prev') {
    sheetFront = mobile ? getPage(prevLeftIndex) : getPage(prevRightIndex);
    sheetBack = leftPage;
  }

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
          onPointerCancel={() => { dragStartX.current = null; }}
          style={{ ['--mag-cover' as string]: mag.cover, ['--mag-spine' as string]: mag.spine, ['--mag-ink' as string]: mag.ink }}
        >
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

          {/* turning sheet: nested strips bend as one page */}
          {turning && (
            <div
              key={turnKey}
              ref={sheetRef}
              className={`hm-magbook__sheet is-${turning}`}
              style={{ ['--segs' as string]: CURL_SEGS }}
            >
              <PageSegments level={0} front={sheetFront} back={sheetBack} mag={mag} />
            </div>
          )}
        </div>

        <div className="hm-magviewer__controls">
          <button onClick={prev} disabled={!canPrev || !!turning} aria-label="Previous page">Prev</button>
          <span className="hm-magviewer__counter">
            {spread + 1} / {spreadsCount}
          </span>
          <button onClick={next} disabled={!canNext || !!turning} aria-label="Next page">Next</button>
        </div>
        <p className="hm-magviewer__hint">Drag or click a page corner to turn. Arrow keys and Esc supported.</p>
      </div>
    </div>,
    document.body
  );
}

/* One nested strip of the turning page. The child strip attaches to the right
   edge of its parent, so each rotateY bends the sheet around the previous one. */
function PageSegments({
  level,
  front,
  back,
  mag,
}: {
  level: number;
  front: MagPage | null;
  back: MagPage | null;
  mag: Magazine;
}) {
  const leaf = level >= CURL_SEGS - 1;
  return (
    <div className="hm-magbook__seg" data-level={level}>
      <div className="hm-magbook__face hm-magbook__face--front">
        {front && (
          <PageSlice
            page={front}
            side="right"
            mag={mag}
            segIndex={level}
            total={CURL_SEGS}
            mirrored={false}
          />
        )}
        <span className="hm-magbook__face-shade" />
      </div>
      <div className="hm-magbook__face hm-magbook__face--back">
        {back && (
          <PageSlice
            page={back}
            side="left"
            mag={mag}
            segIndex={level}
            total={CURL_SEGS}
            mirrored
          />
        )}
        <span className="hm-magbook__face-shade" />
      </div>
      {!leaf && (
        <PageSegments level={level + 1} front={front} back={back} mag={mag} />
      )}
    </div>
  );
}

function PageSlice({
  page,
  side,
  mag,
  segIndex,
  total,
  mirrored,
}: {
  page: MagPage;
  side: 'left' | 'right';
  mag: Magazine;
  segIndex: number;
  total: number;
  mirrored: boolean;
}) {
  const slice = mirrored ? total - 1 - segIndex : segIndex;
  const shift = slice * (100 / total);
  return (
    <div
      className="hm-magbook__slice"
      style={{ width: `${total * 100}%`, transform: `translateX(-${shift}%)` }}
    >
      <MagPageView page={page} side={side} mag={mag} />
    </div>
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
