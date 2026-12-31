# Brandzy hero, navigation and magazine refinement — QA record

Date: 2026-12-31
Preview server: http://127.0.0.1:4173 (production was not published)

## Reference study (ref-a, ~10 s)

| Ref time | Stage | Scroll progress (`--hp`) mapping |
| --- | --- | --- |
| 0.0–1.5 s | Empty electric-blue hero, black nav, `#0062F5`, sparkles, `BRANDZY / 2026` | 0.00–0.06 |
| 1.5–3.5 s | Giant 3D cream BRANDZY rises out of the blue, tilted back, letters reveal one by one | 0.04–0.36 |
| 2.8–4.2 s | Headline “Your brand deserves / more than attention.” enters | 0.22–0.39 |
| 4.0–6.2 s | Giant yellow ATTENTION swells under the headline and draws its yellow swoosh | 0.38–0.80 |
| 4.2–7.0 s | Editorial collage enters from the lower right, layers resolve inward | 0.40–0.73 |
| 7.2–10 s | Final settled composition: headline, yellow underline, deck, CTAs, collage | 0.80–1.00 |

The hero is a pinned sticky stage (78svh scroll distance desktop, 68svh <= 920px). `--hp`
is written synchronously from scroll position and drives every stage; scrolling up
reverses the whole sequence; the hero releases after `--hp` reaches 1. Reduced motion
keeps the same scroll fade order with transforms removed.

## Navigation

`Masthead` tracks scroll direction with an 8px threshold and a 96px top zone:
down -> `is-header-hidden` translates the sticky header fully above the viewport;
up -> returns; top -> initial state. Menus keep the bar visible. Only one header renders.

## Magazines

- Closed covers: portrait 3:4 physical objects (~162×223 at 1440) on a dark studio
  stage, with spine, fore-edge page stack, layered edges, shadow, paper grain, cover art,
  issue number, tag, title and volume metadata.
- Viewer: 1000×666 spread max (`min(1000px, 78vw, 118vh)`), centred with breathing room.
  Page-turn sheet uses six nested bending strips with moving shade (620ms); opening
  cover leaf uses the same bent geometry (560ms) showing the front cover, then the
  inside cover/contents before revealing spread 1.
- Interiors: six layouts (`feature`, `immersive`, `quote`, `data`, `index`, `closing`)
  per publication, with page numbers, folios and variant artwork:
  Aether = headphones/audio, Nexus = charts/data, Kinetic = automotive.
- Controls: Prev/Next, counter, drag, clickable folded page corners, arrow keys, Esc,
  backdrop click, body scroll lock; one viewer only.
- Mobile (<768px): single-page portrait reader (335×447 at 390), 8 pages, same layouts.

## Browser QA artifacts

- `shots/` — 82 JPEG screenshots at 390, 768, 1440 and 1920:
  - `hero-<w>-00-initial` … `hero-<w>-05-final-nav`
  - `nav-<w>-01-top`, `-02-hidden`, `-03-revealed`, `-04-top-again`
  - `mag-<w>-01-closed-aether` (all three at >=1200; individual at 768/390)
  - `mag-<w>-spread{1..4}-aether`, `mag-<w>-spread{1..2}-nexus`, `mag-<w>-spread{1..2}-kinetic`
  - `mag-1440-opening-cover.jpg`, `mag-1440-opening-inside.jpg` (frames from the recording)
- `recordings/` — WebM recordings for every width:
  - `hero-<w>.webm` (forward + reverse scroll sequence)
  - `nav-<w>.webm` (hide on down, reveal on up, return to top)
  - `magazines-<w>.webm` (three covers, opening, page turns, close; mobile reader at 390)
  Recordings are scaled (720px wide at 1440/1920, 480px at 768, native 390) to keep the
  checkpoint small.
- `verify-ui.log` — full automated suite output.

## Automated verification

`node scripts/verify-ui.mjs` — **161/161 checks passed** (run 2026-12-31, EXIT 0).
Covers palette, all 12 routes at 390/768/1024/1440/1920, typography/contrast audit,
hero wordmark contract, reduced motion, magazine closed/open/turn/mobile contracts,
iframe embed, forms and ecosystem stability.

## Notes / remaining limitations

- The hero collage reuses the existing Brandzy vector collage artwork, recomposed by
  choreography, parallax and scroll timing.
- 3D wordmark depth is per-letter stacked extrusion shadows plus a whole-word 3D tilt.
- No new raster imagery was generated (image tool limit reached); magazine artwork is
  the original Brandzy vector WorkArtwork set, redesigned into editorial plates.
- At 768 the spread is a smaller physical object; interior type steps down (10.5px
  body) to keep every page inside the paper.
- Opening the cover waits two animation frames before starting so first-paint cost does
  not shorten the motion; on software-rendered headless Chromium this adds a short hold.
