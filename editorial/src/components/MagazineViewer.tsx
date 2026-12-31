import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { getMagazine, type Magazine, type MagPage } from './magazineData';
import { WorkArtwork } from './HomeArt';
import { ArrowUpRight } from './Icons';

interface Props {
  magazineId: string | null;
  onClose: () => void;
}

function isMobile() {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

/* Number of vertical strips used to bend a turning page. Six strips read as
   a smooth curl without a heavy 3D mesh. */
const CURL_SEGS = 6;
const CURL_MAX = 7.5;
const TURN_MS = 620;
const OPEN_MS = 560;

export function MagazineViewer({ magazineId, onClose }: Props) {
  const mag = magazineId ? getMagazine(magazineId) : null;
  const [mobile, setMobile] = useState(isMobile());
  const [spread, setSpread] = useState(0);
  const [turning, setTurning] = useState<null | 'next' | 'prev'>(null);
  const [turnKey, setTurnKey] = useState(0);
  const [opening, setOpening] = useState(true);
  const lockRef = useRef(false);
  const dragStartX = useRef<number | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bookRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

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
    setOpening(true);
  }, [mag]);

  // Lock the page while a publication is open, and move focus to Close.
  useEffect(() => {
    if (!mag) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
    };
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
  }, [mag, spread, mobile, opening]);

  /* Cover opening: the front cover is a segmented leaf hinged at the spine.
     It lifts, curls around the binding, shows the inside cover on its reverse
     and settles to the left, revealing the first spread beneath it. */
  useEffect(() => {
    if (!mag || !opening) return undefined;
    const book = bookRef.current;
    if (!book) return undefined;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const clear = () => {
      book.style.removeProperty('--turn');
      book.style.removeProperty('--curl');
      book.style.removeProperty('--shade');
    };

    if (reduce) {
      clear();
      setOpening(false);
      return undefined;
    }

    const setVars = (p: number) => {
      book.style.setProperty('--turn', p.toFixed(4));
      const curl = Math.sin(Math.PI * p);
      book.style.setProperty('--curl', (curl * 9).toFixed(2));
      book.style.setProperty('--shade', (curl * 0.5).toFixed(3));
    };

    // Let the viewer mount and paint for two frames, then start the clock on a
    // painted frame so initial raster cost never eats into the cover motion.
    let warmup = 0;
    let startTime = 0;
    let raf = 0;
    setVars(0);
    const tick = (now: number) => {
      if (warmup < 2) {
        warmup += 1;
        raf = window.requestAnimationFrame(tick);
        return;
      }
      if (!startTime) startTime = now;
      const t = Math.max(0, Math.min(1, (now - startTime) / OPEN_MS));
      const ease = 1 - Math.pow(1 - t, 3);
      setVars(ease);
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        clear();
        setOpening(false);
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      clear();
    };
  }, [mag, opening]);

  /* Drive the page-turn progress with requestAnimationFrame so the nested
     strips can bend as the sheet rotates. Pure interaction-driven motion:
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
      const t = Math.max(0, Math.min(1, (now - startTime) / TURN_MS));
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
  const busy = !!turning || opening;

  const next = () => {
    if (!canNext || lockRef.current || opening) return;
    lockRef.current = true;
    setTurning('next');
    setTurnKey((k) => k + 1);
  };

  const prev = () => {
    if (!canPrev || lockRef.current || opening) return;
    lockRef.current = true;
    setTurning('prev');
    setTurnKey((k) => k + 1);
  };

  // The turning sheet is always hinged on the left (spine) edge. A previous
  // turn plays the same geometry in reverse: it starts flat on the left side
  // (showing its back) and rotates back to flat on the right (showing its front).
  let sheetFront: MagPage | null = null;
  let sheetBack: MagPage | null = null;
  let sheetFrontNumber = 1;
  let sheetBackNumber = 2;
  if (turning === 'next') {
    sheetFront = mobile ? leftPage : rightPage;
    sheetBack = getPage(nextLeftIndex);
    sheetFrontNumber = (mobile ? leftIndex : rightIndex) + 1;
    sheetBackNumber = nextLeftIndex + 1;
  } else if (turning === 'prev') {
    sheetFront = mobile ? getPage(prevLeftIndex) : getPage(prevRightIndex);
    sheetBack = leftPage;
    sheetFrontNumber = (mobile ? prevLeftIndex : prevRightIndex) + 1;
    sheetBackNumber = leftIndex + 1;
  }

  return createPortal(
    <div className="hm-magviewer" role="dialog" aria-modal="true" aria-label={`${mag.title} magazine`}>
      <div className="hm-magviewer__backdrop" onClick={onClose} />
      <div className="hm-magviewer__stage">
        <button ref={closeRef} type="button" className="hm-magviewer__close" onClick={onClose} aria-label="Close magazine">
          Close <ArrowUpRight />
        </button>

        <div
          ref={bookRef}
          className={`hm-magbook${mobile ? ' is-mobile' : ''}${opening ? ' is-opening' : ''}`}
          onPointerDown={(e) => {
            if (opening) return;
            dragStartX.current = e.clientX;
          }}
          onPointerUp={(e) => {
            if (dragStartX.current !== null) {
              const dx = e.clientX - dragStartX.current;
              if (dx < -50) next();
              else if (dx > 50) prev();
            }
            dragStartX.current = null;
          }}
          onPointerCancel={() => {
            dragStartX.current = null;
          }}
          style={
            {
              ['--mag-cover' as string]: mag.cover,
              ['--mag-spine' as string]: mag.spine,
              ['--mag-ink' as string]: mag.ink,
            } as CSSProperties
          }
        >
          <div className="hm-magbook__spine" />
          <div className="hm-magbook__pages">
            <div className="hm-magbook__left">
              {leftPage && <MagPageView page={leftPage} side="left" mag={mag} pageNumber={leftIndex + 1} />}
            </div>
            {!mobile && (
              <div className="hm-magbook__right">
                {rightPage && <MagPageView page={rightPage} side="right" mag={mag} pageNumber={rightIndex + 1} />}
              </div>
            )}
          </div>

          {/* Folded page corners: click to turn, or drag the spread. */}
          <button
            type="button"
            className="hm-magbook__corner hm-magbook__corner--prev"
            onClick={(e) => {
              e.stopPropagation();
              prev();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            disabled={!canPrev || busy}
            aria-label="Previous page"
          >
            <span aria-hidden="true" />
          </button>
          <button
            type="button"
            className="hm-magbook__corner hm-magbook__corner--next"
            onClick={(e) => {
              e.stopPropagation();
              next();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            disabled={!canNext || busy}
            aria-label="Next page"
          >
            <span aria-hidden="true" />
          </button>

          {/* turning sheet: nested strips bend as one page */}
          {turning && (
            <div
              key={turnKey}
              ref={sheetRef}
              className={`hm-magbook__sheet is-${turning}`}
              style={{ ['--segs' as string]: CURL_SEGS }}
            >
              <PageSegments
                level={0}
                front={sheetFront}
                back={sheetBack}
                frontNumber={sheetFrontNumber}
                backNumber={sheetBackNumber}
                mag={mag}
              />
            </div>
          )}

          {/* opening cover leaf: same bent-strip geometry, hinged at the spine */}
          {opening && (
            <div className="hm-magbook__sheet hm-magbook__sheet--cover" style={{ ['--segs' as string]: CURL_SEGS }}>
              <CoverSegments level={0} mag={mag} />
            </div>
          )}
        </div>

        <div className="hm-magviewer__controls">
          <button onClick={prev} disabled={!canPrev || busy} aria-label="Previous page">
            Prev
          </button>
          <span className="hm-magviewer__counter">
            {spread + 1} / {spreadsCount}
          </span>
          <button onClick={next} disabled={!canNext || busy} aria-label="Next page">
            Next
          </button>
        </div>
        <p className="hm-magviewer__hint">Drag, click a page corner or use ← → to turn. Esc closes.</p>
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
  frontNumber,
  backNumber,
  mag,
}: {
  level: number;
  front: MagPage | null;
  back: MagPage | null;
  frontNumber: number;
  backNumber: number;
  mag: Magazine;
}) {
  const leaf = level >= CURL_SEGS - 1;
  return (
    <div className="hm-magbook__seg" data-level={level}>
      <div className="hm-magbook__face hm-magbook__face--front">
        {front && (
          <PageSlice
            page={front}
            pageNumber={frontNumber}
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
            pageNumber={backNumber}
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
        <PageSegments
          level={level + 1}
          front={front}
          back={back}
          frontNumber={frontNumber}
          backNumber={backNumber}
          mag={mag}
        />
      )}
    </div>
  );
}

function PageSlice({
  page,
  pageNumber,
  side,
  mag,
  segIndex,
  total,
  mirrored,
}: {
  page: MagPage;
  pageNumber: number;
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
      <MagPageView page={page} side={side} mag={mag} pageNumber={pageNumber} />
    </div>
  );
}

/* Opening cover leaf: front cover on one face, inside cover on the reverse. */
function CoverSegments({ level, mag }: { level: number; mag: Magazine }) {
  const leaf = level >= CURL_SEGS - 1;
  return (
    <div className="hm-magbook__seg" data-level={level}>
      <div className="hm-magbook__face hm-magbook__face--front">
        <CoverSlice side="front" mag={mag} segIndex={level} total={CURL_SEGS} mirrored={false} />
        <span className="hm-magbook__face-shade" />
      </div>
      <div className="hm-magbook__face hm-magbook__face--back">
        <CoverSlice side="back" mag={mag} segIndex={level} total={CURL_SEGS} mirrored />
        <span className="hm-magbook__face-shade" />
      </div>
      {!leaf && <CoverSegments level={level + 1} mag={mag} />}
    </div>
  );
}

function CoverSlice({
  side,
  mag,
  segIndex,
  total,
  mirrored,
}: {
  side: 'front' | 'back';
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
      <CoverFace side={side} mag={mag} />
    </div>
  );
}

function CoverFace({ side, mag }: { side: 'front' | 'back'; mag: Magazine }) {
  if (side === 'front') {
    return (
      <div className="hm-magcover-sheet hm-magcover-sheet--front" style={{ background: mag.cover }}>
        <div className="hm-magcover-sheet__art" aria-hidden="true">
          <WorkArtwork variant={mag.variant} />
        </div>
        <span className="hm-magcover-sheet__shade" />
        <div className="hm-magcover-sheet__top">
          <span>Brandzy Studio</span>
          <span>No. {mag.num}</span>
        </div>
        <div className="hm-magcover-sheet__bottom">
          <span className="hm-magcover-sheet__tag">{mag.tag}</span>
          <strong className="hm-magcover-sheet__title">{mag.shortTitle}</strong>
          <span className="hm-magcover-sheet__issue">{mag.issue} — 2026</span>
        </div>
      </div>
    );
  }
  return (
    <div className="hm-magcover-sheet hm-magcover-sheet--back">
      <span className="hm-magcover-sheet__rule" />
      <span className="hm-magcover-sheet__eyebrow">Inside cover / Contents</span>
      <strong className="hm-magcover-sheet__backtitle">{mag.shortTitle}</strong>
      <span className="hm-magcover-sheet__backissue">
        {mag.issue} — {mag.tag}
      </span>
      <ul className="hm-magcover-sheet__contents">
        {mag.pages.slice(2, 6).map((p, i) => (
          <li key={p.title}>
            <span>{String(i * 2 + 3).padStart(2, '0')}</span>
            {p.kicker} — {p.title}
          </li>
        ))}
      </ul>
      <span className="hm-magcover-sheet__foot">Brandzy Studio / Conceptual publication</span>
    </div>
  );
}

function MagPageView({
  page,
  side,
  mag,
  pageNumber,
}: {
  page: MagPage;
  side: 'left' | 'right';
  mag: Magazine;
  pageNumber: number;
}) {
  const folio = String(pageNumber).padStart(2, '0');
  return (
    <article className={`hm-magpage hm-magpage--${side} hm-magpage--${page.layout}`}>
      {page.layout === 'immersive' && (
        <div className="hm-magpage__art hm-magpage__art--bleed" aria-hidden="true">
          <WorkArtwork variant={mag.variant} />
        </div>
      )}
      <div className="hm-magpage__inner">
        <header className="hm-magpage__folio">
          <span className="hm-magpage__kicker">{page.kicker}</span>
          <span className="hm-magpage__pageno">{folio}</span>
        </header>

        {page.layout === 'feature' && (
          <>
            <h3 className="hm-magpage__title">{page.title}</h3>
            <div className="hm-magpage__art hm-magpage__art--plate" aria-hidden="true">
              <WorkArtwork variant={mag.variant} />
              <span className="hm-magpage__plate-shade" />
            </div>
            <p className="hm-magpage__caption">
              Fig. {folio} — {mag.shortTitle} campaign art
            </p>
            <div className="hm-magpage__body">
              {page.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </>
        )}

        {page.layout === 'immersive' && (
          <>
            <span className="hm-magpage__spacer" />
            <h3 className="hm-magpage__title">{page.title}</h3>
            <p className="hm-magpage__caption hm-magpage__caption--light">
              {mag.tag} / {mag.shortTitle}
            </p>
            <div className="hm-magpage__body">
              {page.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </>
        )}

        {page.layout === 'quote' && (
          <>
            <span className="hm-magpage__big" aria-hidden="true">
              {folio}
            </span>
            <h3 className="hm-magpage__title hm-magpage__title--quote">{page.title}</h3>
            <div className="hm-magpage__body">
              {page.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </>
        )}

        {page.layout === 'data' && (
          <>
            {page.big && (
              <span className="hm-magpage__big" aria-hidden="true">
                {page.big}
              </span>
            )}
            <h3 className="hm-magpage__title">{page.title}</h3>
            <div className="hm-magpage__art hm-magpage__art--strip" aria-hidden="true">
              <WorkArtwork variant={mag.variant} />
            </div>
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
          </>
        )}

        {page.layout === 'index' && (
          <>
            {page.big && (
              <span className="hm-magpage__big" aria-hidden="true">
                {page.big}
              </span>
            )}
            <h3 className="hm-magpage__title">{page.title}</h3>
            {page.list && (
              <ol className="hm-magpage__list">
                {page.list.map((item, i) => (
                  <li key={item}>
                    <span>{String(i + 1).padStart(2, '0')}</span>
                    {item}
                  </li>
                ))}
              </ol>
            )}
            <div className="hm-magpage__body">
              {page.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </>
        )}

        {page.layout === 'closing' && (
          <>
            <span className="hm-magpage__closing-mark" aria-hidden="true">
              {mag.shortTitle}
            </span>
            <h3 className="hm-magpage__title hm-magpage__title--closing">{page.title}</h3>
            <div className="hm-magpage__body">
              {page.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
            <span className="hm-magpage__closing-num" aria-hidden="true">
              {mag.num}
            </span>
          </>
        )}

        <footer className="hm-magpage__foot">
          <span>Brandzy Studio</span>
          <span>{mag.issue}</span>
        </footer>
      </div>
    </article>
  );
}
