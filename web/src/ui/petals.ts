import { $, $as, FINE_POINTER } from "../core/env";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Ticker } from "../core/ticker";

/** jasmine, kanakambaram, rose: the face and the back of each petal */
const COLOURS = [
  ["#FFFFFF", "#E6E1CF"],
  ["#EA8540", "#C9622A"],
  ["#B8303F", "#8C1F2E"],
] as const;
const STRIDE = 8;

/**
 * "Shower your blessings": petals thrown up on a gust from the button, each a falling plate in the physics
 * engine (they flutter and tumble by themselves), drawn as discs projected from their 3-D planes. On desktop
 * the moving hand stirs the air they fall through.
 */
export function initPetals(motion: boolean): void {
  const canvas = $as("petals", HTMLCanvasElement);
  const button = $("bless-btn");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let w = 0;
  let h = 0;
  const resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (cw === w && ch === h) return;
    w = cw;
    h = ch;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    // a canvas becomes its own screen-sized layer on its first draw: draw now, under the loader, so the first
    // shower doesn't add a layer on screen (Android shows new layers a frame or two late, which flashes)
    ctx.fillRect(0, 0, 1, 1);
    ctx.clearRect(0, 0, 1, 1);
    if (motion) physics.api.petals_screen(w, h);
  };
  resize();
  window.addEventListener("resize", resize);

  let count = 0;
  let drawn = false;
  let hand = { x: 0, y: 0, seen: false };
  button.addEventListener("click", () => {
    const r = button.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (!motion) {
      stillShower(x, y);
      return;
    }
    physics.api.petals_burst(x, y, FINE_POINTER ? 110 : 80, (Math.random() * 1e9) >>> 0);
    count = 1;
  });

  if (!motion) return;
  const out = physics.view(physics.api.petals_out_ptr(), 240 * STRIDE);
  Ticker.add({
    active: () => count > 0 || drawn,
    write(dt: number) {
      if (FINE_POINTER && Pointer.active) {
        const vx = hand.seen ? (Pointer.x - hand.x) / Math.max(dt, 1e-3) : 0;
        const vy = hand.seen ? (Pointer.y - hand.y) / Math.max(dt, 1e-3) : 0;
        physics.api.petals_stir(Pointer.x, Pointer.y, vx, vy, 80);
        hand = { x: Pointer.x, y: Pointer.y, seen: true };
      } else if (FINE_POINTER) {
        physics.api.petals_stir(0, 0, 0, 0, 0);
        hand.seen = false;
      }
      // on touch the resting drop stirs the air (see drop.ts)
      count = physics.api.petals_step(dt);
      const dpr = canvas.width / Math.max(1, w);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = count > 0;
      for (let i = 0; i < count; i++) {
        const o = i * STRIDE;
        const kind = COLOURS[out[o + 6] ?? 0] ?? COLOURS[0];
        ctx.setTransform((out[o + 2] ?? 0) * dpr, (out[o + 3] ?? 0) * dpr, (out[o + 4] ?? 0) * dpr, (out[o + 5] ?? 0) * dpr, (out[o] ?? 0) * dpr, (out[o + 1] ?? 0) * dpr);
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, Math.PI * 2);
        ctx.fillStyle = (out[o + 7] ?? 1) > 0 ? kind[0] : kind[1];
        ctx.fill();
      }
    },
  });

  /** Reduced motion: a still scatter of petals around the button, cleared after a moment. */
  function stillShower(x: number, y: number): void {
    const dpr = canvas.width / Math.max(1, w);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const d = 40 + ((i * 37) % 120);
      const kind = COLOURS[i % 3] ?? COLOURS[0];
      if (!ctx) return;
      ctx.fillStyle = kind[0];
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * d * 1.6, y + Math.sin(a) * d - 60, 8, 4, a, 0, Math.PI * 2);
      ctx.fill();
    }
    window.setTimeout(() => {
      ctx?.setTransform(1, 0, 0, 1, 0, 0);
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }, 2500);
  }
}
