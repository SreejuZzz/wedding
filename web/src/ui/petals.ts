import { $, FINE_POINTER } from "../core/env";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Ticker } from "../core/ticker";
import { drawOnce, Overlay } from "./overlay";

/** jasmine, kanakambaram, rose: the face and the back of each petal */
const COLOURS = [
  ["#FFFFFF", "#E6E1CF"],
  ["#EA8540", "#C9622A"],
  ["#B8303F", "#8C1F2E"],
] as const;
const STRIDE = 8;

/**
 * "Shower your blessings": petals thrown up on a gust from the button, each a falling plate in the physics
 * engine (they flutter and tumble by themselves), drawn as discs projected from their 3-D planes on the
 * overlay. On desktop the moving hand stirs the air they fall through (on phones, the drops do).
 */
export function initPetals(motion: boolean): void {
  const button = $("bless-btn");
  button.addEventListener("click", () => {
    const r = button.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (motion) {
      physics.api.petals_burst(x, y, FINE_POINTER ? 110 : 80, (Math.random() * 1e9) >>> 0);
      count = 1;
    } else {
      drawOnce((ctx) => stillShower(ctx, x, y), 2500);
    }
  });
  let count = 0;
  if (!motion) return;

  const out = physics.view(physics.api.petals_out_ptr(), 240 * STRIDE);
  let hand = { x: 0, y: 0, seen: false };
  let sized = { w: 0, h: 0 };
  Ticker.add({
    active: () => count > 0,
    write(dt: number) {
      if (Overlay.width !== sized.w || Overlay.height !== sized.h) {
        sized = { w: Overlay.width, h: Overlay.height };
        physics.api.petals_screen(sized.w, sized.h);
      }
      if (FINE_POINTER && Pointer.active) {
        const vx = hand.seen ? (Pointer.x - hand.x) / Math.max(dt, 1e-3) : 0;
        const vy = hand.seen ? (Pointer.y - hand.y) / Math.max(dt, 1e-3) : 0;
        physics.api.petals_stir(Pointer.x, Pointer.y, vx, vy, 80);
        hand = { x: Pointer.x, y: Pointer.y, seen: true };
      } else if (FINE_POINTER) {
        physics.api.petals_stir(0, 0, 0, 0, 0);
        hand.seen = false;
      }
      count = physics.api.petals_step(dt);
    },
  });
  Overlay.add({
    active: () => count > 0,
    draw(ctx) {
      for (let i = 0; i < count; i++) {
        const o = i * STRIDE;
        const kind = COLOURS[out[o + 6] ?? 0] ?? COLOURS[0];
        const t = ctx.getTransform();
        ctx.transform(out[o + 2] ?? 0, out[o + 3] ?? 0, out[o + 4] ?? 0, out[o + 5] ?? 0, out[o] ?? 0, out[o + 1] ?? 0);
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, Math.PI * 2);
        ctx.fillStyle = (out[o + 7] ?? 1) > 0 ? kind[0] : kind[1];
        ctx.fill();
        ctx.setTransform(t);
      }
    },
  });
}

/** Reduced motion: a still scatter of petals around the button. */
function stillShower(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const d = 40 + ((i * 37) % 120);
    ctx.fillStyle = (COLOURS[i % 3] ?? COLOURS[0])[0];
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * d * 1.6, y + Math.sin(a) * d - 60, 8, 4, a, 0, Math.PI * 2);
    ctx.fill();
  }
}
