import { clamp, FINE_POINTER } from "../core/env";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Water } from "../water";
import { paintDrop, tracePath } from "./drawdrop";
import { createMirror, type Mirror } from "./mirror";
import { Overlay } from "./overlay";

/** the page's drop: all the water there is (splits and merges share it out) */
const RADIUS = 34;
/** canvas box around a drop, as a multiple of its diameter (room for the wobble and the shadow) */
const PAD = 1.7;
const STRIDE = 8;
/** the lens magnifies 1.8×; text stays sharp because the copy is laid out, not scaled as pixels */
const MAGNIFY = 1.8;
const PAPER = "#F7F6F2";
/** one sine of tilt from the phone: Motion's ±1 is ±25° */
const TILT = Math.sin((25 * Math.PI) / 180);

interface Bead {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  last: string;
  drawn: boolean;
  /** the outline it was last drawn with: a redraw only when the shape moved visibly (> 0.2 px) */
  shape: Float32Array;
}

interface Wet {
  x: number;
  y: number;
  r: number;
  born: number;
  life: number;
  bead: boolean;
}

/**
 * Real water drops on the glass of the screen (the physics is `pond.rs`): they cling until the phone is
 * tilted enough, then slide and leave a wet trail that dries; they sag toward the low side; thrown hard they
 * break up, dragged too fast they shed a bead, and drops that touch merge. The biggest drop is a lens: it
 * shows the page under it magnified (a live copy of the page) over the magnified water; the smaller beads
 * magnify the water. On desktop the biggest drop follows the mouse. On phones a drop is carried by touching
 * it (it rides 100 px above the finger, so the finger never hides it), a quick tap only jiggles it, and a
 * press-and-hold anywhere else calls the biggest drop to the finger.
 */
export function initDrops(): void {
  const api = physics.api;
  const capacity = api.pond_capacity();
  const out = physics.view(api.pond_out_ptr(), capacity * STRIDE);
  const outlineLength = api.drop_outline_len();
  const outlines = physics.view(api.pond_outlines_ptr(), capacity * outlineLength);
  const side = Math.ceil(RADIUS * 2 * PAD);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const touch = !FINE_POINTER;

  // every canvas and the lens are made now, under the loader, and only ever moved: no layer appears later
  const beads: Bead[] = [];
  for (let i = 0; i < capacity; i++) {
    const canvas = document.createElement("canvas");
    canvas.className = "drop";
    canvas.width = canvas.height = Math.round(side * dpr);
    canvas.style.width = canvas.style.height = `${side}px`;
    canvas.dataset.drop = String(i);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillRect(0, 0, 1, 1);
    ctx.clearRect(0, 0, 1, 1);
    if (touch) canvas.classList.add("is-touchable");
    document.body.append(canvas);
    beads.push({ canvas, ctx, last: "", drawn: false, shape: new Float32Array(api.drop_outline_len()) });
  }
  const lens = document.createElement("div");
  lens.className = "lens";
  lens.setAttribute("aria-hidden", "true");
  lens.inert = true;
  lens.style.width = lens.style.height = `${side}px`;
  const lensWater = document.createElement("canvas");
  lensWater.className = "lens-water";
  lensWater.setAttribute("aria-hidden", "true");
  // the water is soft (drawn at half resolution, then magnified): one canvas pixel per CSS pixel is plenty
  lensWater.width = lensWater.height = side;
  lensWater.style.width = lensWater.style.height = `${side}px`;
  const lensCtx = lensWater.getContext("2d");
  document.body.append(lensWater, lens);
  let mirror: Mirror | null = null;
  try {
    mirror = createMirror(lens);
  } catch (error) {
    console.error("[lens]", error);
  }

  const screen = (): void => api.pond_screen(window.innerWidth, window.innerHeight);
  screen();
  window.addEventListener("resize", screen);
  api.pond_reset(touch ? window.innerWidth - 52 : -200, touch ? window.innerHeight - 160 : -200, RADIUS);
  // a finger holds the drop firmly (it moves with the finger, so a flick throws it at the finger's speed);
  // as the cursor it trails the mouse a little, like a drop dragged across glass
  const carry = touch ? 1100 : 300;
  api.pond_spring(carry, 2 * 0.75 * Math.sqrt(carry));
  document.documentElement.classList.add("has-drop");
  if (!touch) void Page.shown.promise.then(() => document.documentElement.classList.add("drop-cursor"));

  const alive = (i: number): boolean => (out[i * STRIDE] ?? 0) > 0;
  /** True (and remembered) when drop `i`'s outline differs visibly from `seen`. */
  const reshaped = (i: number, seen: Float32Array): boolean => {
    const base = i * outlineLength;
    let changed = false;
    for (let k = 0; k < outlineLength; k++) {
      if (Math.abs((outlines[base + k] ?? 0) - (seen[k] ?? 0)) > 0.2) {
        changed = true;
        break;
      }
    }
    if (changed) seen.set(outlines.subarray(base, base + outlineLength));
    return changed;
  };
  const lensShape = new Float32Array(outlineLength);
  const largest = (): number => api.pond_largest();

  // ---- the hand ----
  let held = -1;
  let pending: { id: number; x: number; y: number; t: number } | null = null;
  const carryTo = (x: number, y: number): void => {
    api.pond_target(clamp(x, RADIUS, window.innerWidth - RADIUS), clamp(y - 100, RADIUS, window.innerHeight - RADIUS));
  };
  if (touch) {
    for (const [i, b] of beads.entries()) {
      b.canvas.addEventListener("pointerdown", (e) => {
        if (!alive(i)) return;
        b.canvas.setPointerCapture(e.pointerId);
        pending = { id: i, x: e.clientX, y: e.clientY, t: performance.now() };
      });
      b.canvas.addEventListener("pointermove", (e) => {
        if (pending?.id === i && (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 8 || performance.now() - pending.t > 200)) {
          pending = null;
          held = i;
          api.pond_grab(i, e.clientX, e.clientY - 100);
        }
        if (held === i) carryTo(e.clientX, e.clientY);
      });
      const letGo = (): void => {
        if (pending?.id === i) api.pond_jiggle(i, 0.12, Math.random() * Math.PI * 2);
        pending = null;
        if (held === i) {
          held = -1;
          api.pond_release(); // it keeps its speed: thrown hard enough, it breaks up
        }
      };
      b.canvas.addEventListener("pointerup", letGo);
      b.canvas.addEventListener("pointercancel", letGo);
    }

    // press and hold anywhere else (380 ms, finger still) calls the biggest drop to the finger
    let timer = 0;
    let summoned = false;
    let start = { x: 0, y: 0 };
    window.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches[0];
        if (!t || e.touches.length > 1 || (e.target instanceof HTMLElement && e.target.dataset.drop !== undefined)) return;
        start = { x: t.clientX, y: t.clientY };
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          const id = largest();
          if (id < 0) return;
          summoned = true;
          held = id;
          api.pond_grab(id, Pointer.x, Pointer.y - 100);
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
        else if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) window.clearTimeout(timer);
      },
      { passive: true },
    );
    const end = (): void => {
      window.clearTimeout(timer);
      if (summoned) {
        summoned = false;
        held = -1;
        api.pond_release();
      }
    };
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", end, { passive: true });
  }

  // ---- the wet trail: a film that dries, and the odd tiny bead left behind ----
  const wet: Wet[] = [];
  const lastWet = new Map<number, { x: number; y: number; run: number }>();
  Overlay.add({
    active: () => wet.length > 0,
    draw(ctx) {
      const now = Frame.now / 1000;
      for (let i = wet.length - 1; i >= 0; i--) {
        const w = wet[i] as Wet;
        const age = (now - w.born) / w.life;
        if (age >= 1) {
          wet.splice(i, 1);
          continue;
        }
        const left = 1 - age;
        if (w.bead) {
          // a tiny drop: it evaporates, shrinking (r ∝ remaining volume^⅓)
          const r = w.r * Math.cbrt(left);
          ctx.fillStyle = "rgba(0,0,0,0.10)";
          ctx.beginPath();
          ctx.arc(w.x + r * 0.2, w.y + r * 0.3, r * 1.05, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(255,255,255,0.85)";
          ctx.beginPath();
          ctx.arc(w.x - r * 0.3, w.y - r * 0.35, r * 0.35, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // the film: a little brighter than the glass, with a faint edge, thinning as it dries
          const r = w.r * (0.5 + 0.5 * left);
          ctx.fillStyle = `rgba(255,255,255,${(0.16 * left).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
  });

  // copying the water into the drops is a GPU copy on most phones; if it turns out slow here, stop doing it
  let copyWater = Water.view.canvas !== null;
  let copyTime = 0;
  let copyCount = 0;
  let waterFrame = -1;

  const crop = (ctx: CanvasRenderingContext2D, scale: number, cx: number, cy: number, m: number, outline: Float32Array | null, base: number): boolean => {
    const water = Water.view.canvas;
    if (!water || !copyWater) return false;
    const sx = water.width / Water.view.cssW;
    const sy = water.height / Water.view.cssH;
    const half = side / (2 * m);
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (outline) {
      tracePath(ctx, side / 2, side / 2, outline.subarray(base, base + outlineLength));
      ctx.clip();
    }
    ctx.drawImage(water, (cx - half) * sx, (cy - half) * sy, half * 2 * sx, half * 2 * sy, 0, 0, side, side);
    ctx.restore();
    return true;
  };

  let lensOn = -1;
  let pointerWas = false;
  let lastLens = "";
  let lastClip = "";
  Ticker.add({
    write(dt: number) {
      const t0 = performance.now();
      if (!touch) {
        // desktop: the biggest drop is the cursor
        if (Pointer.active) {
          const id = held >= 0 && alive(held) ? held : largest();
          if (id >= 0 && id !== held) {
            // the mouse coming back onto the page brings the drop with it; a drop that merged keeps following
            if (!pointerWas) api.pond_place(id, Pointer.x, Pointer.y);
            held = id;
            api.pond_grab(id, Pointer.x, Pointer.y);
          }
          api.pond_target(Pointer.x, Pointer.y);
        } else if (held >= 0) {
          held = -1;
          api.pond_release();
        }
        pointerWas = Pointer.active;
      } else {
        api.pond_tilt(Motion.live ? Motion.x * TILT : 0, Motion.live ? Motion.y * TILT : 0);
        if (held >= 0 && !alive(held)) held = -1;
      }
      // the page beneath accelerating is felt by the surfaces only
      const a = Math.abs(Frame.accel) < 600 ? 0 : clamp(Frame.accel, -8000, 8000);
      api.pond_frame_accel(0, -a * 0.35);
      api.pond_step(dt);

      const waterNew = Water.view.frame !== waterFrame;
      waterFrame = Water.view.frame;
      const big = largest();
      const now = Frame.now / 1000;
      for (const [i, b] of beads.entries()) {
        const o = i * STRIDE;
        const on = alive(i);
        const x = out[o + 1] ?? 0;
        const y = out[o + 2] ?? 0;
        const r = out[o + 5] ?? 0;
        const hidden = !on || (!touch && !Pointer.active && i === big && held < 0 && x < 0);
        const pos = hidden ? "translate3d(-9999px, 0, 0)" : `translate3d(${(x - side / 2).toFixed(1)}px, ${(y - side / 2).toFixed(1)}px, 0)`;
        if (pos !== b.last) {
          b.canvas.style.transform = pos;
          b.last = pos;
        }
        if (!on) {
          b.drawn = false;
          lastWet.delete(i);
          continue;
        }
        const vx = out[o + 3] ?? 0;
        const vy = out[o + 4] ?? 0;
        const speed = Math.hypot(vx, vy);
        const isHeld = (out[o + 7] ?? 0) > 0;
        // a sliding drop wets the glass behind it
        if (!isHeld && speed > 15) {
          const prev = lastWet.get(i);
          if (!prev || Math.hypot(x - prev.x, y - prev.y) > 3) {
            const run = (prev?.run ?? 0) + (prev ? Math.hypot(x - prev.x, y - prev.y) : 0);
            if (wet.length < 700) wet.push({ x, y, r: r * 0.42, born: now, life: 2.8, bead: false });
            if (run > 45 && wet.length < 700) {
              wet.push({ x: x - (vx / speed) * r * 0.9, y: y - (vy / speed) * r * 0.9, r: 1.5 + Math.random() * 1.6, born: now, life: 5, bead: true });
              lastWet.set(i, { x, y, run: 0 });
            } else lastWet.set(i, { x, y, run });
          }
        } else lastWet.delete(i);
        if (speed > 260) Water.ripple(x, y, clamp(speed / 6000, 0, 0.12), 10, 0);

        const isLens = i === big && mirror !== null;
        const changed = reshaped(i, b.shape);
        const needs = !b.drawn || changed || (!isLens && waterNew && copyWater) || (isLens && lensOn !== i);
        if (!needs) continue;
        b.drawn = true;
        b.ctx.setTransform(1, 0, 0, 1, 0, 0);
        b.ctx.clearRect(0, 0, b.canvas.width, b.canvas.height);
        // the small beads show the water under them, magnified; the lens drop's water is behind the page copy
        if (!isLens) crop(b.ctx, dpr, x, y, MAGNIFY, outlines, i * outlineLength);
        b.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintDrop(b.ctx, side / 2, side / 2, outlines.subarray(i * outlineLength, (i + 1) * outlineLength), r, 1, false);
      }

      // the lens rides on the biggest drop, clipped to its exact outline
      if (big >= 0 && mirror && lensCtx) {
        const o = big * STRIDE;
        const x = out[o + 1] ?? 0;
        const y = out[o + 2] ?? 0;
        const hidden = !touch && !Pointer.active && held < 0 && x < 0;
        const pos = hidden ? "translate3d(-9999px, 0, 0)" : `translate3d(${(x - side / 2).toFixed(1)}px, ${(y - side / 2).toFixed(1)}px, 0)`;
        if (pos !== lastLens) {
          lens.style.transform = pos;
          lensWater.style.transform = pos;
          lastLens = pos;
        }
        const base = big * outlineLength;
        const lensChanged = reshaped(big, lensShape) || lensOn !== big;
        let path = lastClip;
        if (lensChanged) path = "";
        if (lensChanged) {
          for (let k = 0; k < outlineLength; k++) {
            const th = (k / outlineLength) * Math.PI * 2;
            const rr = (outlines[base + k] ?? 0) * 0.985;
            path += `${k ? "L" : "M"}${(side / 2 + Math.cos(th) * rr).toFixed(1)} ${(side / 2 + Math.sin(th) * rr).toFixed(1)}`;
          }
          path = `path("${path}Z")`;
        }
        const clip = path;
        if (clip !== lastClip) {
          lens.style.clipPath = clip;
          lastClip = clip;
        }
        if (!hidden) {
          mirror.aim(x, y, MAGNIFY, side);
          if (waterNew || lensChanged) {
            lensCtx.setTransform(1, 0, 0, 1, 0, 0);
            lensCtx.clearRect(0, 0, lensWater.width, lensWater.height);
            if (!crop(lensCtx, 1, x, y, MAGNIFY, outlines, base)) {
              // no water to show: the lens shows the page over paper
              lensCtx.setTransform(1, 0, 0, 1, 0, 0);
              tracePath(lensCtx, side / 2, side / 2, outlines.subarray(base, base + outlineLength));
              lensCtx.fillStyle = PAPER;
              lensCtx.fill();
            }
          }
        }
        lensOn = big;
      }

      // drops stir the air the petals fall through (on phones; on desktop the mouse does)
      if (touch && big >= 0) {
        const o = big * STRIDE;
        const s = Math.hypot(out[o + 3] ?? 0, out[o + 4] ?? 0);
        api.petals_stir(out[o + 1] ?? 0, out[o + 2] ?? 0, out[o + 3] ?? 0, out[o + 4] ?? 0, s > 30 ? RADIUS * 1.5 : 0);
      }

      // watch the cost: copying from the water's canvas should be a GPU copy; if it reads back, stop
      if (copyWater && waterNew) {
        copyTime += performance.now() - t0;
        copyCount++;
        if (copyCount === 90) {
          if (copyTime / copyCount > 3) copyWater = false;
          copyTime = 0;
          copyCount = 0;
        }
      }
    },
  });
}
