import { $as } from "../core/env";
import { Ticker } from "../core/ticker";

/** Something drawn on the overlay (petals, the drops' wet trails), in CSS pixels. */
export interface Drawer {
  active(): boolean;
  draw(ctx: CanvasRenderingContext2D): void;
}

const drawers: Drawer[] = [];

export const Overlay = {
  add(d: Drawer): void {
    drawers.push(d);
  },
  width: 0,
  height: 0,
};

/**
 * One screen-sized canvas above the page for everything that falls or dries on the glass. It is drawn once
 * at load (under the loader), so it is a layer from the start and nothing adds one on screen later (Android
 * shows new layers a frame or two late, which flashes). It is sized to the large viewport, so the address
 * bar coming and going never reallocates it. Each frame something is active it is cleared and redrawn;
 * once everything is done it is cleared one last time and sleeps.
 */
export function initOverlay(): void {
  const canvas = $as("petals", HTMLCanvasElement);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let dpr = 1;
  const resize = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === Overlay.width && h === Overlay.height) return;
    Overlay.width = w;
    Overlay.height = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.fillRect(0, 0, 1, 1);
    ctx.clearRect(0, 0, 1, 1);
  };
  resize();
  window.addEventListener("resize", resize);
  let dirty = false;
  Ticker.add({
    active: () => dirty || drawers.some((d) => d.active()),
    write() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      dirty = false;
      for (const d of drawers) {
        if (!d.active()) continue;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        d.draw(ctx);
        dirty = true;
      }
    },
  });
}

/** For still pictures (reduced motion): draws once now, and clears after `ms`. */
export function drawOnce(paint: (ctx: CanvasRenderingContext2D) => void, ms: number): void {
  const canvas = $as("petals", HTMLCanvasElement);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = canvas.width / Math.max(1, canvas.clientWidth);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  paint(ctx);
  window.setTimeout(() => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, ms);
}
