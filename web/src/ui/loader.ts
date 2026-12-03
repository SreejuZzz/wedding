import { $, $as, clamp, lerp } from "../core/env";
import { Page } from "../core/page";
import { physics, Spring } from "../core/physics";
import { Ticker } from "../core/ticker";
import { Water } from "../water";
import { paintDrop, tracePath } from "./drawdrop";

/**
 * The loading screen. Two drops of water (him and her) condense on either side, their radii overshooting on
 * springs, and slide together as the page loads, each wobbling from its own acceleration. On contact they
 * coalesce into one drop of the summed area (R = √(r₁² + r₂²)) that rings in its two-lobed mode. The drop
 * then flies to the hero photo on a 2-D spring, swelling to the photo's size; inside it the paper is gone,
 * so it lands showing the photo. The paper then opens from there as a front that starts from rest and runs
 * at constant speed, a ring goes into the water, and the names rise as the front uncovers them.
 */
type Phase = "gather" | "merge" | "fly" | "open";

const MIN_GATHER = 0.9;
/** the loader's own drop in the physics engine (the page's resting drop is 0) */
const LOADER_DROP = 1;
const PAPER = "#F7F6F2";

interface Bead {
  x: Spring;
  r: Spring;
  mode: Spring;
  lastV: number;
}

export function runLoader(tasks: Array<Promise<unknown>>, motion: boolean): Promise<void> {
  const root = $("loader");
  const canvas = $as("loader-canvas", HTMLCanvasElement);
  const text = $("loader-text");
  const heroImg = $as("hero-img", HTMLImageElement);
  const finished = Promise.all(tasks.map((t) => t.catch(() => undefined)));

  const finish = (): void => {
    root.remove();
    Page.ready.resolve();
    Page.shown.resolve();
  };

  if (!motion) {
    // one still screen: paper and names, removed as soon as the page is ready
    return finished.then(finish);
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return finished.then(finish);
  let done = 0;
  for (const t of tasks) void t.catch(() => undefined).then(() => done++);

  let dpr = 1;
  let w = 0;
  let h = 0;
  const size = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  };
  size();
  window.addEventListener("resize", size);

  const r0 = clamp(Math.min(w, h) * 0.05, 14, 24);
  const bead = (side: number): Bead => ({
    x: Spring.ratio(38, 0.75, side * Math.min(w * 0.3, 150)),
    r: Spring.ratio(170, 0.32, 0),
    mode: Spring.ratio((Math.PI * 2 * 3.6) ** 2, 0.14, 0),
    lastV: 0,
  });
  const beads = [bead(-1), bead(1)] as const;
  for (const b of beads) b.r.target = r0;

  const shade = Spring.critical(60, 1, 0.002);
  const grow = Spring.ratio(70, 0.8, 0, 0.05);
  let phase: Phase = "gather";
  let clock = 0;
  let phaseClock = 0;
  const cx = w / 2;
  const cy = h / 2 - 30;
  let tx = cx;
  let ty = cy;
  let photoR = 0;
  let front = 0;
  let frontSpeed = 0;
  let frontMax = 0;
  let textBox = { left: 0, top: 0 };
  let resolveShown: () => void = () => {};
  const shown = new Promise<void>((r) => (resolveShown = r));
  const outline = physics.view(physics.api.drop_outline_ptr(LOADER_DROP), physics.api.drop_outline_len());
  const state = physics.view(physics.api.drop_state_ptr(LOADER_DROP), 6);
  const ellipse = new Float32Array(48);

  const job = Ticker.add({
    read() {
      if (phase === "merge" && phaseClock === 0) {
        // where the photo is now (a one-off layout read, in the read phase)
        const r = heroImg.getBoundingClientRect();
        const onScreen = r.bottom > 0 && r.top < h && r.width > 0;
        tx = onScreen ? r.left + r.width / 2 : cx;
        ty = onScreen ? r.top + r.height / 2 : cy;
        photoR = onScreen ? r.width / 2 : Math.sqrt(2) * r0;
      }
      if (phase === "open" && phaseClock === 0) {
        const r = text.getBoundingClientRect();
        textBox = { left: r.left, top: r.top };
      }
    },
    write(dt: number) {
      clock += dt;
      phaseClock += dt;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);
      if (phase !== "open") {
        ctx.fillStyle = PAPER;
        ctx.fillRect(0, 0, w, h);
      }
      root.classList.add("is-drawn");

      if (phase === "gather") {
        const progress = done / tasks.length;
        const time = clamp(clock / MIN_GATHER, 0, 1);
        const reach = Math.min(progress, time);
        // the gap closes with loading; at reach = 1 the drops are pressed together
        const gap = lerp(Math.min(w * 0.3, 150), r0 * 0.9, reach);
        beads[0].x.target = -gap;
        beads[1].x.target = gap;
        for (const [i, b] of beads.entries()) {
          const accel = (b.x.v - b.lastV) / Math.max(dt, 1e-3);
          b.lastV = b.x.v;
          b.mode.force = -clamp(accel, -4000, 4000) * 0.00012 * (i === 0 ? 1 : -1);
          drawBead(b);
        }
        const touching = beads[1].x.x - beads[0].x.x <= beads[0].r.x + beads[1].r.x;
        if (touching && reach >= 1) {
          phase = "merge";
          phaseClock = 0;
          const rr = Math.hypot(beads[0].r.x, beads[1].r.x);
          const mx = cx + (beads[0].x.x + beads[1].x.x) / 2;
          physics.api.drop_screen(LOADER_DROP, w, h);
          physics.api.drop_init(LOADER_DROP, rr, mx, cy);
          // a soft flight (ζ = 0.85) and a gentle surface: it swells and sways, it doesn't splash
          physics.api.drop_spring(LOADER_DROP, 70, 2 * 0.85 * Math.sqrt(70), 0.3);
          physics.api.drop_hold(LOADER_DROP, 1, mx, cy);
          physics.api.drop_jiggle(LOADER_DROP, 0.22, 0); // two lobes, along the line they met on
          grow.set(rr);
        }
        return;
      }

      physics.api.drop_step(LOADER_DROP, dt);
      const x = state[0] ?? cx;
      const y = state[1] ?? cy;
      const radius = state[5] ?? r0;

      if (phase === "merge") {
        drawWindowDrop(x, y, radius, false);
        if (phaseClock > 0.45) {
          phase = "fly";
          phaseClock = 0;
          physics.api.drop_hold(LOADER_DROP, 1, tx, ty);
          grow.target = photoR;
        }
        return;
      }

      if (phase === "fly") {
        physics.api.drop_radius(LOADER_DROP, Math.max(1, grow.x));
        drawWindowDrop(x, y, radius, true);
        const arrived = Math.hypot(x - tx, y - ty) < 2 && Math.abs(grow.x - photoR) < 2;
        if (arrived || phaseClock > 1.4) {
          phase = "open";
          phaseClock = 0;
          front = Math.max(radius, photoR);
          frontMax = Math.max(Math.hypot(tx, ty), Math.hypot(w - tx, ty), Math.hypot(tx, h - ty), Math.hypot(w - tx, h - ty)) + 40;
          shade.target = 0;
          root.classList.add("is-open");
          Water.ripple(tx, ty, 0.5, 16, photoR);
          Page.ready.resolve();
        }
        return;
      }

      // open: the front starts from rest and runs at constant speed
      const vmax = frontMax / 0.55;
      frontSpeed = vmax * (1 - Math.exp(-phaseClock / 0.12));
      front += frontSpeed * dt;
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.arc(tx, ty, front, 0, Math.PI * 2, true);
      ctx.fill("evenodd");
      // the meniscus: a bright lip and a soft shadow just inside the front
      const lip = ctx.createRadialGradient(tx, ty, Math.max(0, front - 16), tx, ty, front + 2);
      lip.addColorStop(0, "rgba(0,0,0,0)");
      lip.addColorStop(0.8, "rgba(0,0,0,0.10)");
      lip.addColorStop(0.97, "rgba(255,255,255,0.9)");
      lip.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = lip;
      ctx.beginPath();
      ctx.arc(tx, ty, front + 2, 0, Math.PI * 2);
      ctx.arc(tx, ty, Math.max(0, front - 16), 0, Math.PI * 2, true);
      ctx.fill("evenodd");
      paintDrop(ctx, x, y, outline, radius, shade.x, false);
      const mx = tx - textBox.left;
      const my = ty - textBox.top;
      const mask = `radial-gradient(circle at ${mx.toFixed(1)}px ${my.toFixed(1)}px, transparent ${front.toFixed(1)}px, #000 ${(front + 1).toFixed(1)}px)`;
      text.style.setProperty("mask-image", mask);
      text.style.setProperty("-webkit-mask-image", mask);
      if (front > frontMax) {
        job.done = true;
        window.removeEventListener("resize", size);
        root.remove();
        Page.shown.resolve();
        resolveShown();
      }
    },
  });

  function drawBead(b: Bead): void {
    const r = Math.max(0, b.r.x);
    if (r < 0.5) return;
    const e = clamp(b.mode.x, -0.3, 0.3);
    // n = 2 mode: stretched along the line of travel, area kept (a·b = r²)
    for (let i = 0; i < ellipse.length; i++) {
      const th = (i / ellipse.length) * Math.PI * 2;
      ellipse[i] = r * (1 + e * Math.cos(2 * th)) / Math.sqrt(1 + (e * e) / 2);
    }
    paintDrop(ctx as CanvasRenderingContext2D, cx + b.x.x, cy, ellipse, r, 1, true);
  }

  /** The merged drop: inside it the paper is gone (a window onto the page), optics painted over. */
  function drawWindowDrop(x: number, y: number, radius: number, see: boolean): void {
    const c = ctx as CanvasRenderingContext2D;
    if (see) {
      c.globalCompositeOperation = "destination-out";
      tracePath(c, x, y, outline);
      c.fill();
      c.globalCompositeOperation = "source-over";
    }
    paintDrop(c, x, y, outline, radius, shade.x, !see);
  }

  return shown;
}
