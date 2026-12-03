# Sreejith & Jestina

The wedding website of Sreejith and Jestina: Sunday, 10 January 2027, 10 am to 3 pm, at Enchanted Woods, Thottuva, Perumbavoor.

Light liquid glass floating on watercolour water. Every motion on the page runs on a physical model: the water is a
WebGL2 fluid simulation with Kubelka–Munk paint, and the springs, the water drop, the floating photos, the falling petals
and the table of prints run in a small Rust physics engine compiled to WebAssembly. The page is TypeScript, built with Vite.

## Run it

```sh
rustup target add wasm32-unknown-unknown
npm install
npx playwright install chromium
npm run dev        # http://localhost:5173
npm run check      # types, lint, Clippy, physics + unit tests, build, browser tests on 13 screen sizes
```

`main` deploys to GitHub Pages through `.github/workflows/site.yml`. See `CLAUDE.md` for how everything fits together.
