import { FINE_POINTER, REDUCED } from "../core/env";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Fluid, type FluidSettings } from "./fluid";

/** Paint amounts: [sap green, cadmium orange, titanium white]. Strong pigments, so splats stay thin (≤ 0.2). */
type Paint = readonly [number, number, number];
const GREEN: Paint = [0.16, 0, 0];
const ORANGE: Paint = [0, 0.14, 0];
const WHITE: Paint = [0, 0, 0.2];
/** ambient drops: sage, olive, peach, rust and the pure pigments */
const SHADES: readonly Paint[] = [GREEN, ORANGE, [0.06, 0, 0.12], [0.08, 0.05, 0], [0, 0.06, 0.12], [0.04, 0.09, 0], [0.12, 0, 0.04]];
/** the page's paper, #F7F6F2, in linear light */
const PAPER = [0.930, 0.922, 0.888] as const;
/** all GPU work at most every 10.5 ms: every frame at 60/90 Hz, every other frame at 120 Hz */
const GPU_MIN_INTERVAL = 0.0105;

interface Disturbance {
  kind: "splat" | "plop";
  x: number;
  y: number;
  a: number;
  b: number;
  paint: Paint;
  radius: number;
  ring: number;
}

const queue: Disturbance[] = [];
let alive = false;
let readyResolve: (ok: boolean) => void = () => {};

/** The page's water. Coordinates are viewport pixels. Calls before the water exists are simply dropped. */
export const Water = {
  /**
   * What the water last drew, for things that show it magnified (the drops): the canvas, a counter that
   * goes up each time it is redrawn (the drawing buffer is only readable in the frame it was drawn), and the
   * CSS size it covers.
   */
  view: { canvas: null as HTMLCanvasElement | null, frame: 0, cssW: 1, cssH: 1 },
  ready: new Promise<boolean>((r) => (readyResolve = r)),
  /** Pushes the water (px/s) and drops paint, as a Gaussian of `radiusPx`. */
  splat(x: number, y: number, vx: number, vy: number, paint: Paint, radiusPx: number): void {
    if (alive && queue.length < 64) queue.push({ kind: "splat", x, y, a: vx, b: vy, paint, radius: radiusPx, ring: 0 });
  },
  /** Disturbs the surface: a bump of `radiusPx`, or with `ringPx` > 0 a ring of that radius. */
  ripple(x: number, y: number, amount: number, radiusPx: number, ringPx = 0): void {
    if (alive && queue.length < 64) queue.push({ kind: "plop", x, y, a: amount, b: 0, paint: WHITE, radius: radiusPx, ring: ringPx });
  },
};

export function initWater(canvas: HTMLCanvasElement): void {
  const phone = !FINE_POINTER;
  // the water is soft, so it is simulated and drawn well below screen resolution and scaled up by the GPU
  const settings: FluidSettings = { simCells: phone ? 80 : 112, dyeCells: phone ? 320 : 512, surfaceCells: phone ? 120 : 160, pressureIterations: phone ? 10 : 14 };
  /** canvas pixels per CSS pixel: the water is soft, so it is drawn small and the GPU scales it up */
  let drawScale = phone ? 0.5 : 0.6;
  const fluid = Fluid.create(canvas, settings);
  if (!fluid) {
    document.documentElement.classList.add("no-water");
    readyResolve(false);
    return;
  }
  alive = true;
  Water.view.canvas = canvas;

  let cssW = 0;
  let cssH = 0;
  const resize = (): void => {
    const w = window.innerWidth;
    // the large viewport height, so the address bar coming and going doesn't reallocate anything
    const h = Math.max(window.innerHeight, document.documentElement.clientHeight);
    if (w === cssW && Math.abs(h - cssH) < 120 && cssW) return;
    cssW = w;
    cssH = h;
    Water.view.cssW = w;
    Water.view.cssH = h;
    canvas.width = Math.max(2, Math.round(w * drawScale));
    canvas.height = Math.max(2, Math.round(h * drawScale));
    fluid.allocate(w, h);
    seed();
  };

  const toU = (x: number): number => x / cssW;
  const toV = (y: number): number => 1 - y / cssH;
  const simPerPx = (): number => settings.simCells / Math.min(cssW, cssH);

  let colourTurn = 0;
  const nextPaint = (): Paint => [GREEN, ORANGE, WHITE][colourTurn++ % 3] as Paint;

  function seed(): void {
    // a few drops so the page never opens on bare paper
    const rand = mulberry(11);
    for (let i = 0; i < 7; i++) {
      const shade = SHADES[i % SHADES.length] as Paint;
      queue.push({ kind: "splat", x: rand() * cssW, y: rand() * cssH, a: (rand() - 0.5) * 300, b: (rand() - 0.5) * 300, paint: shade, radius: 70 + rand() * 60, ring: 0 });
    }
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    alive = false;
    job.done = true;
    document.documentElement.classList.add("no-water");
  });

  // clicks and taps drop green or orange and make rings
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (REDUCED) return;
      const paint = colourTurn++ % 2 ? ORANGE : GREEN;
      Water.splat(e.clientX, e.clientY, 0, 0, paint, 26);
      Water.ripple(e.clientX, e.clientY, 0.35, 10, 0);
    },
    { passive: true },
  );

  resize();
  window.addEventListener("resize", resize);

  let gpuDt = 0;
  let ambient = 1.5;
  let lastX = 0;
  let lastY = 0;
  let paintClock = 0;
  let firstFrame = true;
  // frame-rate watch: after the page is shown, slow frames lower the drawing resolution, then the solver's
  const slow = { time: 0, frames: 0, sum: 0, steps: 0 };

  const job = Ticker.add({
    write(frameDt: number) {
      if (!alive) return;
      // the hand stirs the water (mouse; on touch, the finger while it scrolls)
      if (Pointer.active && !REDUCED) {
        if (!Pointer.jumped) {
          const dx = Pointer.x - lastX;
          const dy = Pointer.y - lastY;
          if (dx * dx + dy * dy > 1) {
            paintClock += frameDt;
            const k = simPerPx() / Math.max(frameDt, 1 / 240);
            // the hand lays a thin trail of paint, green, orange and white in turn
            let paint: Paint = [0, 0, 0];
            if (paintClock > 0.05) {
              paintClock = 0;
              paint = scale(nextPaint(), 0.25);
            }
            Water.splat(Pointer.x, Pointer.y, dx * k * 0.6, dy * k * 0.6, paint, 30);
          }
        }
        Pointer.jumped = false;
        lastX = Pointer.x;
        lastY = Pointer.y;
      }

      gpuDt += frameDt;
      if (gpuDt < GPU_MIN_INTERVAL) return;
      const dt = Math.min(gpuDt, 0.05);
      gpuDt = 0;

      if (!REDUCED) {
        ambient -= dt;
        if (ambient <= 0) {
          ambient = 2.2 + Math.random() * 2.4;
          const shade = SHADES[Math.floor(Math.random() * SHADES.length)] as Paint;
          const x = Math.random() * cssW;
          const y = Math.random() * cssH;
          Water.splat(x, y, (Math.random() - 0.5) * 500, (Math.random() - 0.5) * 500, shade, 50 + Math.random() * 50);
          Water.ripple(x, y, 0.22, 14, 0);
        }
      }

      for (const d of queue) {
        if (d.kind === "splat") {
          const k = simPerPx();
          fluid.splat(toU(d.x), toV(d.y), d.a * k, -d.b * k, d.paint, (d.radius / cssH) ** 2);
        } else {
          fluid.plop(toU(d.x), toV(d.y), d.a, d.radius / cssH, d.ring / cssH);
        }
      }
      queue.length = 0;

      if (!REDUCED) {
        // paint is denser than water: with the phone tilted it sinks downhill (Boussinesq)
        const g = Motion.live ? 60 : 0;
        fluid.step(dt, [Motion.x * g, -Motion.y * g]);
      }
      fluid.render(PAPER);
      Water.view.frame++;
      if (firstFrame) {
        firstFrame = false;
        readyResolve(true);
      }

      if (Page.shown.done && slow.steps < 3) {
        slow.time += dt;
        slow.frames++;
        slow.sum += Frame.dt;
        if (slow.time > 2.5) {
          const average = slow.sum / slow.frames;
          if (average > 1 / 42) {
            slow.steps++;
            // first draw smaller, then simulate on coarser grids
            if (slow.steps === 1) {
              drawScale = Math.min(drawScale, 0.4);
              fluid.setPressureIterations(8);
            } else {
              settings.simCells = 64;
              settings.dyeCells = Math.min(settings.dyeCells, 256);
              settings.surfaceCells = 100;
            }
            cssW = 0;
            resize();
          }
          slow.time = slow.frames = slow.sum = 0;
        }
      }
    },
  });
  if (REDUCED) {
    // one still picture of the paint, then the water rests
    void Page.shown.promise.then(() => (job.done = true));
  }

}

function scale(p: Paint, k: number): Paint {
  return [p[0] * k, p[1] * k, p[2] * k];
}

/** Small seeded random numbers (the opening paint is the same every visit). */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
