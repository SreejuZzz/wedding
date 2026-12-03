import { $as, clamp, FINE_POINTER } from "../core/env";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Water } from "../water";
import { paintDrop } from "./drawdrop";

const RADIUS = 34;
/** the page's drop in the physics engine (the loader's is 1) */
const PAGE_DROP = 0;
const PAD = 1.7;

/**
 * A water drop on the glass (the physics engine's drop: a mass on a spring when carried, rolling downhill
 * with the phone's tilt when free, its outline ringing in the Rayleigh modes). On desktop it follows the
 * mouse. On phones it rests on the screen: touching it lifts it 100 px above the finger and it follows until
 * released (a quick tap only jiggles it); a press-and-hold anywhere else calls it to the finger.
 */
export function initDrop(): void {
  const canvas = $as("drop", HTMLCanvasElement);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const api = physics.api;
  const state = physics.view(api.drop_state_ptr(PAGE_DROP), 6);
  const outline = physics.view(api.drop_outline_ptr(PAGE_DROP), api.drop_outline_len());
  const side = Math.ceil(RADIUS * 2 * PAD);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(side * dpr);
  canvas.height = Math.round(side * dpr);
  canvas.style.width = `${side}px`;
  canvas.style.height = `${side}px`;
  const touch = !FINE_POINTER;
  if (touch) {
    canvas.style.pointerEvents = "auto";
    canvas.style.touchAction = "none";
  } else {
    // the drop becomes the cursor once the page is shown (the loader keeps the ordinary one)
    void Page.shown.promise.then(() => document.documentElement.classList.add("drop-cursor"));
  }

  const screen = (): void => api.drop_screen(PAGE_DROP, window.innerWidth, window.innerHeight);
  screen();
  window.addEventListener("resize", screen);
  // it starts at the lower right, just above the dock, clear of the names
  const home = { x: window.innerWidth - 52, y: window.innerHeight - 160 };
  api.drop_init(PAGE_DROP, RADIUS, touch ? home.x : -200, touch ? home.y : -200);
  api.drop_hold(PAGE_DROP, touch ? 0 : 1, home.x, home.y);
  document.documentElement.classList.add("has-drop");

  // phones: carrying and calling the drop
  let carrying = false;
  let pending: { id: number; x: number; y: number; t: number } | null = null;
  const carryTo = (x: number, y: number): void => {
    api.drop_hold(PAGE_DROP, 1, clamp(x, RADIUS, window.innerWidth - RADIUS), clamp(y - 100, RADIUS, window.innerHeight - RADIUS));
  };
  if (touch) {
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      pending = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (pending && (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 8 || performance.now() - pending.t > 200)) {
        pending = null;
        carrying = true;
      }
      if (carrying) carryTo(e.clientX, e.clientY);
    });
    const letGo = (): void => {
      if (pending) api.drop_jiggle(PAGE_DROP, 0.12, Math.random() * Math.PI * 2);
      pending = null;
      carrying = false;
      api.drop_hold(PAGE_DROP, 0, 0, 0);
    };
    canvas.addEventListener("pointerup", letGo);
    canvas.addEventListener("pointercancel", letGo);

    // press and hold anywhere else (380 ms, finger still) calls the drop to the finger
    let hold = 0;
    let summoned = false;
    let start = { x: 0, y: 0 };
    window.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches[0];
        if (!t || e.touches.length > 1 || e.target === canvas) return;
        start = { x: t.clientX, y: t.clientY };
        window.clearTimeout(hold);
        hold = window.setTimeout(() => {
          summoned = true;
          carryTo(Pointer.x, Pointer.y);
        }, 380);
      },
      { passive: true },
    );
    window.addEventListener(
      "touchmove",
      (e) => {
        const t = e.touches[0];
        if (!t) return;
        if (summoned) carryTo(t.clientX, t.clientY);
        else if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) window.clearTimeout(hold);
      },
      { passive: true },
    );
    const end = (): void => {
      window.clearTimeout(hold);
      if (summoned) api.drop_hold(PAGE_DROP, 0, 0, 0);
      summoned = false;
    };
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", end, { passive: true });
  }

  let visible = touch;
  let lastPos = "";
  let redraw = true;
  Ticker.add({
    write(dt: number) {
      if (!touch) {
        if (Pointer.active && !visible) {
          visible = true;
          api.drop_place(PAGE_DROP, Pointer.x, Pointer.y);
        }
        if (!Pointer.active) visible = false;
        if (visible) api.drop_hold(PAGE_DROP, 1, Pointer.x, Pointer.y);
      } else {
        api.drop_tilt(PAGE_DROP, Motion.live ? Motion.x * 0.5 : 0, Motion.live ? Motion.y * 0.5 : 0);
      }
      // the page beneath accelerating is felt by the surface only
      const a = Math.abs(Frame.accel) < 600 ? 0 : clamp(Frame.accel, -8000, 8000);
      api.drop_frame_accel(PAGE_DROP, 0, -a * 0.35);
      const moving = api.drop_step(PAGE_DROP, dt) === 1;
      const x = state[0] ?? 0;
      const y = state[1] ?? 0;
      const vx = state[2] ?? 0;
      const vy = state[3] ?? 0;
      const pos = visible ? `translate3d(${(x - side / 2).toFixed(1)}px, ${(y - side / 2).toFixed(1)}px, 0)` : "translate3d(-9999px, 0, 0)";
      if (pos !== lastPos) {
        canvas.style.transform = pos;
        lastPos = pos;
      }
      const speed = Math.hypot(vx, vy);
      if (speed > 260) Water.ripple(x, y, clamp(speed / 6000, 0, 0.12), 10, 0);
      if (touch) api.petals_stir(x, y, vx, vy, speed > 30 ? RADIUS * 1.5 : 0);
      if (!moving && !redraw) return;
      redraw = moving;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintDrop(ctx, side / 2, side / 2, outline, RADIUS, 1, false);
    },
  });
}
