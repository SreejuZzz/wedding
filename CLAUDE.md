# Sreejith & Jestina — wedding website

Single-page wedding site for **Sreejith and Jestina**, **Sunday 10 January 2027, 10:00 am – 3:00 pm IST**,
at **Enchanted Woods, Koovappady P.O., Thottuva, Perumbavoor 683544, Kerala** (resort phone +91 89218 29424,
https://enchantedwoodsresort.in/). Exact map pin: https://maps.app.goo.gl/kFsiCWWuwiRurToF9

Rebuilt from scratch on 3 Dec 2026: physics in **Rust → WebAssembly**, page in **TypeScript + Vite**.

## Layout of this repo

- `web/index.html` — all content. Placeholders `{{MAPS_URL}}`, `{{MAPS_URL_ENCODED}}`, `{{QR_SVG}}`, `{{ML_TEXT}}` are filled
  by the Vite plugin in `vite.config.ts` (QR as inline SVG from `qrcode`; `ML_TEXT` = every character of the `lang="ml"` text, so
  the Manjari request carries only those glyphs). The plugin also makes `web/public/photos/thumb/*.jpg` (520 px, `sharp`, only
  when the source changed; `sources.json` keeps hashes) and fails the build on any missing photo.
- `web/src/` — TypeScript, one module per thing on the page:
  - `core/` — `ticker` (the one frame loop), `geometry` (cached rects), `physics` (WebAssembly bridge + `Spring`), `pointer`,
    `motion` (tilt), `visibility`, `page` (`Page.ready` / `Page.shown`), `time` (countdown and programme clock, unit-tested), `env`, `guard`.
  - `water/` — WebGL2 fluid (`fluid.ts`), its GLSL (`shaders.ts`), and the page API `Water.splat / Water.ripple` (`index.ts`).
  - `ui/` — `loader`, `hero` (names, floating orbs), `nav` (top bar, dock, in-page scrolling), `marquee`, `countdown`, `couple`,
    `programme`, `table` + `lightbox`, `venue` (QR tilt and lift), `petals`, `drops` (the water drops), `dropgl` (their per-pixel optics), `mirror` (each lens's live page copy) + `flatten`,
    `overlay` (the canvas shared by petals and the wet trail), `music`, `light`, `plates`, `drawdrop` (2D drop painters).
  - `styles/base.css` (tokens, glass, buttons, fixed layers), `styles/sections.css` (every section).
- `physics/` — Rust crate (`no_std` on wasm32, only dependency `libm`): `spring` (spring pool), `scroll` (time-filtered scroll
  speed/acceleration), `drop` (Rayleigh-mode surface + the loader's drop), `pond` (the page's drops: pinning, sliding,
  splitting, bridging, merging; per-drop optics from `drop::optics`), `buoy` (floating orbs), `petals` (falling plates), `table` (rigid prints).
  `cargo test` covers each (settling, energy loss, frame-rate independence, area conservation, momentum, no overlap, …).
- `scripts/build-wasm.mjs` — cargo build to `web/generated/physics.wasm`. Uses the installed wasm32 std if present, otherwise
  rebuilds `core` with `-Zbuild-std` (needs the Rust sources; that is how the offline sandbox builds).
- `scripts/music-envelope.py` — the music's loudness in three bands for the sound button (ffmpeg + numpy; run once per track).
- `scripts/perf.mjs` — scrolls with real gestures and prints frame-time percentiles (`PHONE=1` = 390×844 at 4× CPU; `HEADED=1` real GPU).
- `tests/unit/` (Vitest), `tests/e2e/` (Playwright: 13 screen sizes, QR decode, QR lift, drop carrying + lens, flick-split (no new layer, every piece a lens) + merge, tilt slides the drop and moves its glint,
  music (first tap, pause stays), couple collapse,
  no new layer on the petal shower, dock, table drag/lightbox/toss, reduced motion). Screenshots go to `screenshots/`.
- `dist/` — the deployable site (generated; not committed). `.github/workflows/site.yml` runs `npm run check` and deploys `dist/`.

Commands: `npm install`, then `npm run dev` (http://localhost:5173), `npm run build`, `npm run preview` (:8000),
`npm run check` (typecheck, ESLint, Clippy, cargo test, Vitest, build, Playwright). First time: `npx playwright install chromium`
and `rustup target add wasm32-unknown-unknown`. `CHROME_PATH=/usr/bin/google-chrome` makes Playwright use an installed Chrome.

## Design direction (agreed with the couple — keep it)

- **Light-mode liquid glass floating on water.** Frosted glass panels (`.glass`) over a full-screen watercolour fluid simulation.
- **Accents are pure black and white only.** Buttons solid black, inverting to white with a black ring on hover; countdown tiles black;
  programme bead and inked rail black. Colour comes from the water (greens and oranges), the photos and the petals.
- **Typography:** Instrument Serif (display), Geist (UI/body), Manjari (Malayalam, subset). Google Fonts.
- **Readability:** dark ink on milky glass; body ≥ 16px; labels ≥ 12.5px; never dim text for effect; never put text on photos.
  Glass fill never below 64% white (keeps `--ink-mute` #404040 ≥ 4.5:1 over the darkest paint).
- **Glass is frosted, not live-refracted.** The 2026 rebuild dropped per-panel WebGL refraction (cost and Android flashing).
  Each `.plate` (facts bar, invitation, programme, venue, finale, footer) gets a `.light` layer (`light.ts`): a sheen where the
  light falls and a rim bright toward the light, dark opposite. Desktop: point light at the mouse. Phones: distant light from
  the top left that swings with tilt (so scrolling never repaints it). The light layer repaints only when the light moved visibly, ≤ 30/s.
- **Mobile first: ~99% of guests are on phones.** Check 390×844 screenshots first. Phones get the dock (`initDock`, ≤ 860px wide
  and > 500px tall) whose black droplet slides on two edge springs (leading edge stiffer); the top bar hides while scrolling down;
  tilt (`Motion`, relative to a drifting baseline) moves the light, rolls the orbs and the drop, tilts the QR on tablets and
  makes the paint sink downhill; the water follows the finger while scrolling; water drops (all the water there is = one drop of radius 34)
  sit on the screen: touching one lifts it 100 px above the finger until released (a quick tap jiggles it); press-and-hold
  (380 ms) elsewhere calls the biggest. On desktop the biggest drop is the cursor. iOS needs a tap for motion: a small button appears under the hero only if no motion events arrive within 1.2 s.
- **Music** (`music.ts`): "Lovely Piano Song" (FreePD, CC0; `web/public/music/`, credits there), looped. It starts on the guest's
  first tap/click/key anywhere (a phone allows sound only after a gesture) unless that tap is on the sound button; the sound
  button (black-and-white icon in the top bar, next to Directions, on every layout) plays/pauses; a pause by the guest is final.
  Quiet while the page is hidden. Plain `<audio>` (no Web Audio, so the iPhone silent switch rules); the icon's three bars are
  springs pushed by the precomputed loudness envelope; the volume fades on a spring (not on iOS, whose volume is fixed).
- **No helper or instructional text** beyond that iOS motion button (the sound button is an icon). The couple asked to keep the page clean.
- **"100% real physics":** every motion runs on a physical model, not keyframes (CSS transitions only for hover colours):
  - Water: WebGL2 stable fluids (advection, vorticity confinement, Jacobi pressure) carrying sap green (dye r), cadmium orange (g),
    titanium white (b), drawn with **Kubelka–Munk** over the paper (`PAINT` in `shaders.ts`). Splat thin (≤ 0.2). Surface ripples:
    damped wave equation (leapfrog, fixed 120 Hz, viscous term), shaded from the top-left light; shading is clamped to ±14 % so a
    ripple never darkens paint toward black. `Water.ripple(x, y, amount, radiusPx, ringPx)`: keep amounts ≤ 0.5.
  - Springs (`Spring`, Rust pool, fixed 1/240 s sub-steps; `force` adds an external acceleration, `tune` changes k/c) drive almost
    everything: letters, orbs, odometer, couple story, bead, dock, top bar, marquee belt, lightbox, QR lift/tilt, plates, loader.
  - `Frame.accel` (px/s², filtered in time in Rust) is the page's acceleration; things riding on the page feel −m·a: plates lag
    ≤ ~6 px behind flicks (dead zone 600 px/s²), the programme bead lags and swings, orbs bob, the marquee belt shears.
  - Loader: two drops condense (radius overshoot), slide together with loading, wobble (n = 2 mode spring), coalesce
    (R = √(r₁² + r₂²)), ring in the two-lobed mode, fly on the Rust drop's spring to `#hero-img` while swelling to its radius
    (the paper inside the drop is cut away, so it lands showing the photo), then the paper opens as a front from rest to constant
    speed with a meniscus edge; names are masked by the same circle. `Page.ready` (names rise) when the paper starts opening,
    `Page.shown` when the loader is gone. Reduced motion: still paper, removed when loaded.
  - The drops (`drops.ts` + Rust `pond.rs`, up to 6; the loader has its own drop in `drop.rs`). Carried = spring to the
    finger/mouse. Free: contact-line pinning (clings until tilt beats static pinning: ≈ 5° for the 34 px drop, ∝ 1/R, so a
    14 px bead needs ≈ 12°; the motion sensor reaches 25°), then slides with kinetic pinning + viscous drag; stops at screen
    edges. Breakup: thrown faster than a Weber threshold (∝ √(34/R)) it splits into 2–3 pieces (water and momentum conserved);
    dragged too fast it sheds a 12 % bead. Drops whose edges are within 0.9·(r₁ + r₂) are joined by a film and pull together
    (equal and opposite forces, against pinning), then coalesce on touch (area and momentum conserved, the held/bigger one
    survives, ringing). A sliding drop leaves a wet film that dries and the odd tiny bead that evaporates (`overlay`). Outline
    (`Surface` in `drop.rs`) = Rayleigh modes n = 2, 3, 4, ω ∝ √(n(n−1)(n+2))·R^(−3/2), area conserved, driven by tilt (sag,
    bulging downhill), its own acceleration and sliding drag.
  - Drop optics (`drop::optics`): contact angle 105° (oleophobic glass), capillary length 48 px (the page's scale: Bond number
    (r/ℓc)² ≈ 0.5 for the big drop). Profile z(ρ) = h(1 − ρ^s)^½ with h = cap height limited by puddle height 2ℓc·sin(θ/2) and
    s = 2 + 1.2·Bo (gravity flattens big drops, small ones stay round). Lens magnification = paraxial single-surface
    1/(1 − (n−1)/n·(h + 3 px)/R_apex): ≈ 1.3× for the 34 px drop, 1.7× at 14 px, up to 2.4× (cap).
  - **Every drop is a lens**: per slot a `.lens-water` canvas (what is seen through the drop), a `.lens` div with its own live
    copy of the page (`mirror.ts`: `createMirrors` = one MutationObserver feeding all copies; cloned under the loader, ids
    stripped; layout-changing attributes copied at once, motion only near that lens; sticky elements positioned by hand; parts
    far from the lens `visibility: hidden`), magnified by that drop's m and clipped by `clip-path` to its outline, and a `.drop`
    canvas on top (reflections, rim, shadow, caustic; the touch target). All 6 slots exist from the start, each lens already
    clipped and aimed (an unclipped copy is a page-sized layer that Chrome swaps out on first use = layer churn).
  - Per-pixel optics (`dropgl.ts`, Chromium only — Chrome/Samsung Internet/Edge hand OffscreenCanvas WebGL frames to a
    `bitmaprenderer` canvas without a copy; Safari/Firefox read them back on the CPU): one shared OffscreenCanvas WebGL2 context.
    Under pass: the eye's ray refracts (Snell, n = 1.333) and lands on the page 3 px below the base; the water is sampled there.
    Over pass: Fresnel (Schlick) reflection of the room (bright ceiling, darker walls toward the horizon), of the light (an ~8°
    area light + its core: the glint is the light's reflection) and at grazing angles of the paint around; dark steep rim (what
    is seen there lies in the drop's own shadow); outside: shadow offset by the height away from the light, caustic disc of
    radius R·|1 − h/f| (f = n·R_apex/(n − 1)) with the energy conserved. Light: phones = distant light from the top left
    swinging with tilt (same as the plates); desktop = point light at the mouse, 420 px above the screen. Elsewhere
    `paintLitDrop` (2D) works out the same optics where they peak (glint where N = half-vector, same shadow/caustic) per drop.
  - Drop drawing budget: at most every 10.4 ms; the water they show refreshed every other water frame; the water texture is
    uploaded only when a drop is drawn; if a drawing costs > 2 ms here, they are drawn half as often (down to 1/8). Drawn at
    1.5 bitmap px per CSS px. Copy rules: nothing inside a copy may become a layer (3-D transforms flattened by `flatten`,
    will-change/backdrop off) and nothing may clip the copy's box (overflow, `contain: paint`, an inner clip box): every one of
    those made Chrome rebuild the lens layer when the page height changed (couple collapse). `.lens` keeps a 2 % white background.
  - Photo table: Rust rigid rectangles (mass ∝ area, table Coulomb friction, SAT + clipping contacts, sequential impulses,
    edges). Dealt from a stack (no collisions while dealing) when the table comes into view. Held prints are pulled at the grab
    point (they turn), thrown on release. Rows: 6+5 desktop, 4+4+3 tablet portrait, 3+3+3+2 phones.
  - Petals: Andersen–Pesavento–Wang plates (angle-of-attack drag, circulation lift, added-mass torque, rotational damping) in
    Rust; the button blows a gust; on desktop the mouse, on phones the drop, stirs the air. Jasmine, kanakambaram, rose.
- Respect `prefers-reduced-motion` everywhere (each module has a still version).

## Page sections (top to bottom)

Loader → nav (+ dock on phones) → hero (names, floating photo orb, facts bar) → marquee → invitation + countdown + Add to calendar
→ "Him / Her / Us" pinned 3D scroll story → programme rail → "A table of prints" → venue (name, map button, QR card) → finale with
"Shower your blessings" → footer.

- The couple story is one-way: progress is the furthest point reached; past 90 % it completes itself. Once merged and the page has
  been still 0.3 s (no finger down), the 300vh track collapses to one screen (`.is-merged`) and the scroll position moves by exactly the
  height removed above the viewport (`Ticker.rebase`, `Geometry.measure`), so nothing on screen moves and scrolling up takes no time.
- Programme: nodes spaced by `--mins` (minutes to the next item); bead follows the reading line, or on 10 Jan 2027 10:00–15:00 IST the clock.

## Content status / open items

- **Programme** (20 Nov): 10:30 arrival, 11:00 ceremony, 11:30 blessings & photographs, 12:30 lunch, 14:30 farewell. The event
  window stays 10:00–15:00 (countdown, calendar link, facts bar) — the couple has not confirmed whether to move it to 10:30.
- Venue shows only the name, "Open in Google Maps" and the QR card (address, phone etc. removed on 20 Nov; kept here for reference).
- Music (7 Dec): "Lovely Piano Song" (FreePD, CC0). To use another track: replace `web/public/music/lovely-piano-song.mp3`
  (or change `TRACK`/`ENVELOPE` in `music.ts`), run `scripts/music-envelope.py` on it, update `CREDITS.md`. Only use music
  that is public domain/CC0 or that the couple has the rights to.
- Malayalam lines: "വിവാഹം" and "നിങ്ങളെ സ്നേഹപൂർവ്വം ക്ഷണിക്കുന്നു". No RSVP (removed on purpose).
- Photos in `web/public/photos/`: `hero-bamboo.jpg`, `sreejith-bw.jpg`, `jestina-bw.jpg`, `together-bw.jpg`, `roll-01..05.jpg`,
  `closing.jpg` (Nº 06 and the finale), `roll-07..11.jpg`. Sources ~720×960 (`roll-11.jpg` 439×525); don't show them much larger.

## Performance rules (the couple asked for "smooth")

- **One frame loop** (`Ticker`): all `read`s (layout reads allowed only here, and only one-off), then one physics step, then all
  `write`s (styles/drawing only). Never start another `requestAnimationFrame` loop.
- **No layout reads per frame.** Use `Geometry.track/get` (document coords, re-measured on resize/fonts/images/body resize) + `Frame.scrollY`.
- **Stable layers.** Plates are layers from the start (`.js .plate { will-change: transform }`) with a transform of fixed form
  (`translate3d(…) scale(…)`); the petal canvas is drawn once under the loader so the first shower adds no layer. Never add or
  remove layers on screen (Android paints new layers late → flashes). The drops, the lens and its copy are set up under the loader; the hero letters
  stay layers after rising; the couple's faded cards stay painted at opacity 0 (hiding them rebuilt the stage's layers).
  The e2e tests check that scrolling the whole phone page, and the petal shower, add or remove no layer. (Desktop Chrome
  culls content thousands of pixels off screen and re-adds it on approach; that is not checked.)
- **No backdrop blur on large elements** (only nav pill, chips, orb tag, dock).
- **Drop cost** (headless, 390×844, software GL, median of 4 interleaved runs vs the single-lens build): unthrottled the page
  renders as many frames (378 vs 356, no frame > 50 ms); at 4× CPU ~14 % fewer. Almost all of it is `transferToImageBitmap`
  waiting for SwiftShader to run the drop shader (≈ 8 ms here; a trivial frame is 1.5 ms) because headless Chrome composites
  in software; on a phone GPU this is a handoff. The drawing budget throttles itself if it is ever slow. Check on real phones.
- **Water budget:** sim 112 / dye 512 / surface 160 / 14 pressure iterations on desktop; 80 / 320 / 120 / 10 on phones; drawn at
  0.6× / 0.5× of CSS pixels; GPU work at most every 10.5 ms (every other frame at 120 Hz). After the loader, if frames average
  slower than 1/42 s it draws at 0.4× with 8 iterations, then uses coarser grids. `scripts/perf.mjs` shows that without the water
  every frame is 16.7 ms: the DOM side is clean; keep it that way.
- Scroll speed/acceleration are filtered with time constants (35 ms, 60 ms), never per-frame factors.
- Only write a style when its value changed (`last` caches). Idle modules sleep (`active()`): the table only steps while something moves.
- Nothing per frame may query the DOM; cache elements at init.

## Engineering notes

- Every init runs inside `guard(name, fn)`; zero console errors is a requirement (the e2e tests fail on any error or warning).
- If the WebAssembly fails to load, the page adds `no-physics` and stays usable and still (lightbox and QR lift still work).
  Without WebGL2 half-float targets: `no-water` (a still grey wash). If scripts never start, the head script removes `js` after 8 s.
- On touch, prints use `touch-action: pan-y` (vertical swipes scroll, sideways swipes throw). Never trap vertical scrolling.
- Fixed bars respect `env(safe-area-inset-*)`; the footer leaves room for the dock.
- Test layouts beyond 390×844: 360×740, 375×667, landscape phones (≤ 500px tall: no dock, side-by-side panels), tablets, desktops.
- Headless Chromium draws WebGL in software: judge frame times by comparing runs, and check the real feel on the couple's phones
  (Samsung Galaxy S24 Ultra, Pixel 9; 120 Hz).
