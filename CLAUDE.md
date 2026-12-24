# Sreejith & Jestina — wedding website

Single-page wedding site for **Sreejith and Jestina**, **Sunday 10 January 2027, 10:00 am – 3:00 pm IST**,
at **Enchanted Woods, Koovappady P.O., Thottuva, Perumbavoor 683544, Kerala** (resort phone +91 89218 29424,
https://enchantedwoodsresort.in/). Exact map pin: https://maps.app.goo.gl/kFsiCWWuwiRurToF9

Rebuilt from scratch on 3 Dec 2026: physics in **Rust → WebAssembly**, page in **TypeScript + Vite**.

## Two sites (7 Dec)

- **Invitation** `web/index.html` → https://wedding.matteblack.in (this repo's GitHub Pages): everything below.
- **Announcement** `web/with-love.html` → https://wed.matteblack.in (repo SreejuZzz/Wed; its custom domain is set in that
  repo's Pages settings, GoDaddy CNAME `wed` → `sreejuzzz.github.io`), a separate site, for the people the
  couple is not inviting ("just share the joy", English only, no Malayalam): names, "are getting married", the day (Sunday,
  10 January 2027), countdown, the couple story, the table of prints, music and the water drop, a closing "Thanks for
  being happy for us." **It must never carry where or when exactly, or lead to the invitation:** no venue, map,
  QR, programme, time of day, calendar link or blessings shower; every link is in-page (`#…`); `noindex`. The two sites are
  built separately from the same source (`vite build` → `dist/`, `vite build --mode announcement` → `dist-announcement/`, where
  `with-love.html` becomes `index.html`; `SITES` in `vite.config.ts`: the invitation writes its `CNAME`, the announcement has
  no custom domain and ships `deploy/announcement-pages.yml` as `.github/workflows/pages.yml`), so neither site contains the
  other's page. The JS and CSS are shared source, so **no venue text in code**: page-specific words live in each page's HTML (e.g. the countdown's
  "It’s today! See you at Enchanted Woods." is `data-today` on the invitation's `#count-done`). `tests/e2e/announcement.spec.ts` scans the
  announcement HTML, every asset it loads, its visible text and every text file in `dist-announcement/` for the venue, address,
  map/calendar links and the times, and checks `dist/` has no `with-love.html`.
  Modules start only if their section exists (`has()` in `main.ts`); the dock reads its sections from its own links
  (`--links` sizes the droplet).
- Deploy: the `announcement` job in `site.yml` force-pushes `dist-announcement/` (built files and the Pages workflow only, never
  the source) as one commit to `main` of `SreejuZzz/Wed` (variable `ANNOUNCEMENT_REPO`), whose workflow publishes it (Pages
  source: GitHub Actions), using the secret `ANNOUNCEMENT_TOKEN` (fine-grained, that repo only, Contents + Workflows read/write);
  without the secret it warns and skips. The old `wedding.matteblack.in/with-love.html` was removed on purpose.
  (marriage.matteblack.in was planned first, then sreejuzzz.github.io/Wed/; wed.matteblack.in since 21 Dec, and the old
  github.io address redirects there. With a workflow-published site GitHub ignores a CNAME file, so the build ships none.)
- Caveat told to the couple: `wed` and `wedding` look alike, so someone with the announcement link could guess the invitation.

## Layout of this repo

- `web/index.html` — all of the invitation's content (`web/with-love.html`: the announcement, see above). Placeholders `{{MAPS_URL}}`, `{{MAPS_URL_ENCODED}}`, `{{QR_SVG}}`, `{{ML_TEXT}}` are filled
  by the Vite plugin in `vite.config.ts` (QR as inline SVG from `qrcode`; `ML_TEXT` = every character of the `lang="ml"` text, so
  the Manjari request carries only those glyphs). The plugin also makes `web/public/photos/thumb/*.jpg` (520 px, `sharp`, only
  when the source changed; `sources.json` keeps hashes) and fails the build on any missing photo.
- `web/src/` — TypeScript, one module per thing on the page:
  - `core/` — `ticker` (the one frame loop), `geometry` (cached rects), `physics` (WebAssembly bridge + `Spring`), `pointer`,
    `motion` (tilt), `visibility`, `page` (`Page.ready` / `Page.shown`), `time` (countdown and programme clock, unit-tested), `env`, `guard`.
  - `water/` — WebGL2 fluid (`fluid.ts`), its GLSL (`shaders.ts`), and the page API `Water.splat / Water.ripple` (`index.ts`).
  - `ui/` — `loader`, `hero` (names, floating orbs), `nav` (top bar, dock, in-page scrolling), `marquee`, `countdown`, `couple`,
    `programme`, `table` + `lightbox`, `venue` (QR tilt and lift), `petals`, `drops` (the water drops), `refraction` (Snell through the drop → displacement map), `mirror` (the
    Safari/Firefox lens's live page copy) + `flatten`,
    `bubbles` (the soap bubbles), `overlay` (the canvas shared by petals, the wet trail and bubble spray), `music`, `light`, `plates`, `drawdrop` (2D drop painters: the loader's drop, and the page drops' rim + glint).
  - `glass/` — the WebGL2 glass layer: `index.ts` (canvas, textures, draws drops then bubbles once per frame, only when
    something changed), `shaders.ts` (room, drop, bubble), `film.ts` (thin-film colours, unit-tested), `light.ts` (room light,
    screen gravity).
  - `styles/base.css` (tokens, glass, buttons, fixed layers), `styles/sections.css` (every section).
- `physics/` — Rust crate (`no_std` on wasm32, only dependency `libm`): `spring` (spring pool), `scroll` (time-filtered scroll
  speed/acceleration), `drop` (Rayleigh-mode surface + the loader's drop), `pond` (the page's drops: pinning, sliding,
  splitting, bridging, merging; per-drop optics from `drop::optics`, a Young–Laplace solve cached on a 2 px grid), `buoy` (floating orbs), `petals` (falling plates), `table` (rigid prints), `bubbles` (soap bubbles).
  `cargo test` covers each (settling, energy loss, frame-rate independence, area conservation, momentum, no overlap, …).
- `.github/workflows/physics.yml` — on any branch but main, builds physics.wasm and pushes it alone to `wasm/<branch>`
  (`git fetch origin wasm/<branch> && git show FETCH_HEAD:physics.wasm > web/generated/physics.wasm`): how a sandbox without
  the wasm32 target gets it.
- `scripts/build-wasm.mjs` — cargo build to `web/generated/physics.wasm`. Uses the installed wasm32 std if present, otherwise
  rebuilds `core` with `-Zbuild-std` (needs the Rust sources; that is how the offline sandbox builds).
- `deploy/announcement-pages.yml` — the Pages workflow that ships inside the announcement's repo (SreejuZzz/Wed).
- `scripts/music-envelope.py` — the music's loudness in three bands for the sound button (ffmpeg + numpy; run once per track).
- `scripts/perf.mjs` — scrolls with real gestures and prints frame-time percentiles (`PHONE=1` = 390×844 at 4× CPU; `HEADED=1` real GPU).
- `tests/unit/` (Vitest), `tests/e2e/` (Playwright: 13 screen sizes (5 for the announcement), the announcement's privacy, QR decode, QR lift, drop carrying + lens, flick-split (no new layer, every piece a lens) + merge, tilt slides the drop and moves its glint (measured
  on screen with the page hidden, the drop held still) and its rim is dark, bubbles drift in and a tap pops one with no new layer,
  music (first tap, pause stays), couple collapse,
  no new layer on the petal shower, dock, table drag/lightbox/toss, reduced motion). Screenshots go to `screenshots/`.
- `dist/`, `dist-announcement/` — the two deployable sites (generated; not committed). `.github/workflows/site.yml` runs
  `npm run check`, deploys `dist/` to Pages and pushes `dist-announcement/` to the announcement's repo.

Commands: `npm install`, then `npm run dev` (http://localhost:5173), `npm run build` (both sites), `npm run preview` (invitation, :8000),
`npm run preview:announcement` (:8001; in dev it is http://localhost:5173/with-love.html),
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
  - Drop shape and optics (`drop::optics`, `OpticsTable`): the sessile drop is solved from Young–Laplace (Bashforth–Adams:
    dφ/ds = 2/R₀ + z/ℓc² − sin φ/x, RK4 by arc length, R₀ found by bisection so the widest radius seen from above is r) with
    contact angle 105° (oleophobic glass) and capillary length ℓc = 48 px (the page's scale: Bond number ≈ 0.5 for the big
    drop). Small drops come out as spherical caps; big ones flatter (apex radius 36.8 for r = 34). Output: height, apex radius,
    a 64-sample profile, and the paraxial magnification 1/(1 − (n−1)/n·(h + d)/R₀), d = the cover glass as the water it bends
    like (`GLASS` 9.8 px ≈ 0.55 mm at this scale, n = 1.52: d = 9.8·1.333/1.52) (≈ 1.46× for r = 34, more for small beads,
    cap 2.4). Solves (~1 ms) are cached on a 2 px grid of radii and interpolated (within 1 % of a fresh solve).
  - **Refraction (Chromium: Chrome, Samsung Internet, Edge — nearly every Android phone):** each drop is a `.drop-bend` div
    whose `backdrop-filter` is an SVG filter `#drop-bend-i` (`feImage` displacement map → `feDisplacementMap`,
    `color-interpolation-filters="sRGB"`), so the real page behind it (text, photos, water) is bent per pixel. The map
    (`refraction.ts`): the eye's ray (straight down) refracts at the solved surface (Snell, n = 1.333), crosses the water to
    the base, refracts again into the cover glass (n = 1.52, `GLASS` px) and lands on the page under it; R/G = x/y offset, scale = 2·max offset. Made once per drop size (0.25 px steps), encoded with
    `toBlob` off the frame, cached. The div is clipped (`clip-path`) to the drop's live outline (the map stays the round
    drop's; the outline, rim and glint follow the wobble). Spare slots get the first map under the loader: a backdrop filter
    without a map makes no layer, which would then appear on screen at a split.
    **Computers below 1.75 device px per CSS px (24 Dec):** `feDisplacementMap` samples the backdrop at device pixels with no
    filtering, so on a 1× screen magnified text came out in blocks. There the biggest drop (the cursor) gets one extra copy lens
    (same `mirror.ts` copy, its own magnified water canvas underneath, refreshed ≤ 15/s while it moves and 4/s when still: copying
    the WebGL water is a read-back) once the page has not scrolled faster than 30 px/s for 0.15 s; that drop's filter div is
    parked off screen meanwhile (`PARK`). While scrolling it is the filter again (a copy repainted every frame cost ~15 % of
    frames). Phones and 2× screens never use it. Tested in `interactions.spec.ts` ("on a 1× screen …").
  - **Elsewhere (Safari/Firefox ignore SVG backdrop filters):** per slot a `.lens-water` canvas (the water, magnified) and a
    `.lens` div with a live copy of the page (`mirror.ts`: `createMirrors`, one MutationObserver feeding all copies; cloned
    under the loader, ids stripped; layout-changing attributes copied at once, motion only near that lens; sticky elements
    positioned by hand; far parts `visibility: hidden`), magnified by the drop's paraxial m and clipped to its outline. Copy
    rules: nothing inside may become a layer (`flatten`, will-change/backdrop off) and nothing may clip the copy's box
    (overflow, `contain: paint`, an inner clip box: Chrome rebuilt the layer on the couple collapse); 2 % white background.
  - **The light on the water (23 Dec, rebuilt from scratch: "as realistic as a liquid bubble")** is drawn by the **glass
    layer** (`web/src/glass/`): one full-screen WebGL2 canvas `.glass-fx` (z 173, pointer-events none), made and cleared under
    the loader. Per pixel of each drop (`DROP` in `shaders.ts`): the live outline (64 radii, a row of an R16F texture) and the
    solved profile (height/r and slope, RG16F) give the surface normal; exact unpolarised Fresnel (n = 1.333) weighs the
    reflection of a **room** (`room()`: walls lit from the window side, the guest's own head dark straight out, a window with
    glazing bars at ≈10× the screen's white, a lamp at ≈100×, so even water's 2 % head-on shows; below the glass's plane the
    reflection sees the screen at a grazing angle, cos¹ falloff); the page's own light gets through scaled by the screen's
    falloff at the angle that ray leaves the screen (sin θ_air = n_w·sin θ_water: the steep rim goes dark, as on a phone). No
    shadow: the screen makes its own light. Output is premultiplied "keep (1 − a) of the page, add c", encoded before weighting
    (weighting first made a milky haze). `u_light` = `roomLight()` (`glass/light.ts`): phones a distant light from the top left
    swinging with tilt (same as the plates), desktop a point 420 px above the mouse. The `.drop` canvases stay as the finger's
    target (blank); without WebGL2 (`Glass.ok` false) they keep the old 2D painter `paintWaterDrop` (drawdrop.ts, the 7 Dec dew
    bead) and there are no bubbles. All 6 slots (and their filters, lenses, clips) exist from the start, each already clipped and aimed.
  - **Soap bubbles** (`bubbles.rs`, `ui/bubbles.ts`, `BUBBLE` shader; 23 Dec). Scale 1 px = 1 mm (bubbles 1–6 cm across, real sizes
    and speeds). Film weight (ρ_w·4πr²·h, h from 0.6 µm thinning to 0.1 µm) against Schiller–Naumann drag C_D = 24/Re·(1 + 0.15
    Re^0.687); inertia = film + air inside + ½ρV added mass; implicit drag. Air (assumed): a divergence-free draught (stream
    function, 0.05 m/s), an updraft of 0.24 m/s scaled by how upright the screen is (warm air off the person: it about balances a
    fresh film's fall, so bubbles hang ~12 s on a phone; drained films rise), wakes of the mouse/finger. In-plane gravity from the
    phone's absolute attitude (`screenGravity()`: (cos β sin γ, sin β), turned for landscape; desktop (0, 1); no sensor 0.77).
    Outline modes n = 2, 3 at Lamb's ω² = n(n+1)(n−1)(n+2)σ/(((n+1)ρ_in + nρ_out)R³), σ = 2γ, γ = 0.025, air both sides; damping
    4/s (assumed). Contact: approach > 0.55 m/s (assumed) pops the smaller; slower, two free bubbles join a double bubble (centres
    √(r₁² + r₂² − r₁r₂) apart: 120° walls; momentum conserved; a distance constraint after); a paired one bounces; drops (wet)
    push without popping; a pointerdown (finger or click) pops (`bubbles_poke`). Life 12–32 s; burst = the film retracting at
    Taylor–Culick √(2γ/ρh) (ms: drawn as a hole sweeping round from the top over ≥ 2 frames) + spray on the overlay, some specks
    drying on the glass. Count: area/70000 clamped 4–8; radii 13–38 px phones, 18–56 desktop; drift in from above/sides, 30 %
    already joined. Look: thin-film interference per pixel from `film.ts` (Airy R = 2r²(1 − cos δ)/(1 + r⁴ − 2r² cos δ) per
    polarisation, δ = 4πn d cos θ_t/λ, CIE 1931 multi-lobe fit of Wyman–Sloan–Shirley 2013, IEC sRGB matrix, white-balanced;
    a 256×16 RGBA16F table by thickness 0–1200 nm and incidence) of the room, front face and (through it) the back face's
    concave reflection; thickness drains top→bottom (bands across), warped by slow broad swirls (a tileable noise texture), the
    top going black (≈ 25 nm) late in life; a double bubble's spheres stop inside each other and the smaller draws the shared
    wall (sphere of radius r₁r₂/(r₂ − r₁) through the junction circle, bulging into the bigger; flat when equal: a bright line).
    `window.wedBubbles()` lists [x, y, r] for the tests. Reduced motion / no physics: none.
  - Photo table: Rust rigid rectangles (mass ∝ area, table Coulomb friction, SAT + clipping contacts, sequential impulses,
    edges). Dealt from a stack (no collisions while dealing) when the table comes into view. Held prints are pulled at the grab
    point (they turn), thrown on release. Rows: 6+5 desktop, 4+4+3 tablet portrait, 3+3+3+2 phones.
  - Petals: Andersen–Pesavento–Wang plates (angle-of-attack drag, circulation lift, added-mass torque, rotational damping) in
    Rust; the button blows a gust; on desktop the mouse, on phones the drop, stirs the air. Jasmine, kanakambaram, rose.
- Respect `prefers-reduced-motion` everywhere (each module has a still version).

## Page sections (top to bottom)

Loader → nav (+ dock on phones) → hero (names, floating photo orb, facts bar) → marquee → invitation + countdown + Add to calendar
→ "Him / Her / Us" pinned 3D scroll story → programme rail ("How the day goes") → photo table ("A few of our favourites") → venue
(name, map button, QR card) → finale with "Send your blessings" → footer.

**Wording (21 Dec):** the couple found the old copy "so AI"; everything is now short, plain and warm, as both of them ("we"),
the way they talk. No bamboo forest or river (they called it irrelevant), no invented story details, no flowery lines.
Keep new copy in that voice.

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
- **Drop cost** (headless phone 390×844, median of 4 interleaved runs, 7 Dec, refraction drop vs the earlier WebGL drop): frames
  over a full scroll 338 vs 291 (1× CPU), 167 vs 148 (4×), 145 vs 125 (6×, a budget phone); JS 485 vs 2797 ms. (Those WebGL
  drops were dropped: `transferToImageBitmap` blocked the main thread.)
- **Glass layer cost** (23 Dec, `scripts/perf.mjs`, headless = software WebGL, vs the 21 Dec site): phone 4× CPU ≈ 328 vs 344
  frames over the full scroll (worst frame 67 vs 83 ms); without bubbles 313 vs 330; desktop 1366 px ≈ 345 vs 405 (software
  drawing of up to 8 bubbles; a real GPU does it in well under a ms). It stays cheap because: one on-screen canvas (no
  readback, no transfer), redraw only on change (a still drop over a scrolling page is not redrawn), phones at 1.5 px/CSS px,
  and when frames average slower than 1/50 s it drops to 1× and redraws drifting bubbles ≤ 30/s (a held drop every frame).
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
