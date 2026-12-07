import { clamp, FINE_POINTER } from "../core/env";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Water } from "../water";
import { createDropGL, type DropFrame, type DropGL } from "./dropgl";
import { paintLitDrop, tracePath } from "./drawdrop";
import { createMirrors, type Mirror } from "./mirror";
import { Overlay } from "./overlay";

/** the page's drop: all the water there is (splits and merges share it out) */
const RADIUS = 34;
/** canvas box around a drop, as a multiple of its diameter (room for the wobble, the shadow and the caustic) */
const PAD = 1.7;
const STRIDE = 12;
const PAPER = "#F7F6F2";
/** one sine of tilt from the phone: Motion's ±1 is ±25° */
const TILT = Math.sin((25 * Math.PI) / 180);
/** on desktop the light is a point at the mouse, this far above the screen (CSS px) */
const LAMP_HEIGHT = 420;

interface Slot {
  /** what is seen through the drop (refracted water), under the copy of the page */
  under: HTMLCanvasElement;
  /** the drop's copy of the page, magnified, clipped to the drop */
  lens: HTMLDivElement;
  /** reflections, the rim, the shadow and the caustic; it is also what a finger touches */
  over: HTMLCanvasElement;
  underBits: ImageBitmapRenderingContext | null;
  overBits: ImageBitmapRenderingContext | null;
  under2d: CanvasRenderingContext2D | null;
  over2d: CanvasRenderingContext2D | null;
  mirror: Mirror | null;
  /** last transform, clip and light written; the outline last drawn (a redraw only when it moved > 0.2 px) */
  pos: string;
  clip: string;
  light: string;
  shape: Float32Array;
  drawn: boolean;
  /** what needs drawing again, waiting for the next drawing slot */
  needUnder: boolean;
  needOver: boolean;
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
 * tilted enough (small ones need more), then slide and leave a wet trail that dries; they sag toward the low
 * side; thrown hard they break up, dragged too fast they shed a bead; drops close enough to be joined by a
 * film drain together, and drops that touch merge. Every drop is a lens: it shows the page under it
 * magnified by its own optics (small round drops more than the big flattened one), over the water it
 * refracts, with the light's reflection moving with the light (the phone's tilt, or the mouse) and the shape.
 * On desktop the biggest drop follows the mouse. On phones a drop is carried by touching it (it rides 100 px
 * above the finger, so the finger never hides it), a quick tap only jiggles it, and a press-and-hold anywhere
 * else calls the biggest drop to the finger.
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

  // The optics are drawn per pixel on the GPU where WebGL frames reach a canvas without a copy (Chromium:
  // Chrome, Samsung Internet, Edge — nearly every Android phone). Safari and Firefox copy each frame back
  // through the CPU, so there the same optics are worked out where they peak and painted in 2D.
  const chromium = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.some((b) => b.brand === "Chromium") === true;
  let gl: DropGL | null = null;
  try {
    gl = chromium ? createDropGL(side, Math.min(dpr, 1.5)) : null;
  } catch {
    gl = null;
  }

  // every canvas and every lens is made now, under the loader, and only ever moved: no layer appears later
  const canvas = (className: string, size: number): HTMLCanvasElement => {
    const c = document.createElement("canvas");
    c.className = className;
    c.width = c.height = size;
    c.style.width = c.style.height = `${side}px`;
    c.setAttribute("aria-hidden", "true");
    return c;
  };
  const slots: Slot[] = [];
  const lenses: HTMLDivElement[] = [];
  for (let i = 0; i < capacity; i++) {
    const under = canvas("lens-water", gl ? Math.round(side * Math.min(dpr, 1.5)) : side);
    const over = canvas("drop", Math.round(side * (gl ? Math.min(dpr, 1.5) : dpr)));
    over.dataset.drop = String(i);
    if (touch) over.classList.add("is-touchable");
    const lens = document.createElement("div");
    lens.className = "lens";
    lens.setAttribute("aria-hidden", "true");
    lens.inert = true;
    lens.style.width = lens.style.height = `${side}px`;
    const underBits = gl ? under.getContext("bitmaprenderer") : null;
    const overBits = gl ? over.getContext("bitmaprenderer") : null;
    const under2d = gl ? null : under.getContext("2d");
    const over2d = gl ? null : over.getContext("2d");
    // something drawn from the start, so each canvas is a layer before the loader lifts
    for (const ctx of [under2d, over2d]) {
      ctx?.fillRect(0, 0, 1, 1);
      ctx?.clearRect(0, 0, 1, 1);
    }
    document.body.append(under, lens, over);
    lenses.push(lens);
    slots.push({ under, lens, over, underBits, overBits, under2d, over2d, mirror: null, pos: "", clip: "", light: "", shape: new Float32Array(outlineLength), drawn: false, needUnder: true, needOver: true });
  }
  try {
    const mirrors = createMirrors(lenses);
    mirrors.forEach((m, i) => {
      const slot = slots[i];
      if (slot) slot.mirror = m;
    });
  } catch (error) {
    console.error("[lens]", error);
  }
  // a transparent first frame in every slot's canvases, so all of them are layers before the loader lifts
  // (a drop that splits off later must not bring a new layer with it)
  if (gl) {
    const empty: DropFrame = { x: -9999, y: -9999, r: 1, height: 0, exponent: 2, apex: 1, outline: new Float32Array(outlineLength), light: [0, 0, 1] };
    for (const s of slots) {
      s.underBits?.transferFromImageBitmap(gl.render(0, empty));
      s.overBits?.transferFromImageBitmap(gl.render(1, empty));
    }
  }
  // the copy reaches the rim (a hair inside, so it never shows past the drawn edge)
  const clipAt = 0.985;
  const clipPath = (outline: ArrayLike<number>): string => {
    let path = "";
    for (let k = 0; k < outlineLength; k++) {
      const th = (k / outlineLength) * Math.PI * 2;
      const rr = (outline[k] ?? 0) * clipAt;
      path += `${k ? "L" : "M"}${(side / 2 + Math.cos(th) * rr).toFixed(1)} ${(side / 2 + Math.sin(th) * rr).toFixed(1)}`;
    }
    return `path("${path}Z")`;
  };
  // every lens is clipped and aimed from the start: an unclipped copy makes a page-sized layer, which Chrome
  // swaps for a drop-sized one (a new layer) the first time the lens is used
  for (const s of slots) {
    s.clip = clipPath(new Float32Array(outlineLength).fill(RADIUS));
    s.lens.style.clipPath = s.clip;
    s.mirror?.aim(-side, -side, 1.3, side);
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
  const outlineOf = (i: number): Float32Array => outlines.subarray(i * outlineLength, (i + 1) * outlineLength);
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
  const largest = (): number => api.pond_largest();

  // ---- the hand ----
  let held = -1;
  let pending: { id: number; x: number; y: number; t: number } | null = null;
  const carryTo = (x: number, y: number): void => {
    api.pond_target(clamp(x, RADIUS, window.innerWidth - RADIUS), clamp(y - 100, RADIUS, window.innerHeight - RADIUS));
  };
  if (touch) {
    for (const [i, s] of slots.entries()) {
      const target = s.over;
      target.addEventListener("pointerdown", (e) => {
        if (!alive(i)) return;
        target.setPointerCapture(e.pointerId);
        pending = { id: i, x: e.clientX, y: e.clientY, t: performance.now() };
      });
      target.addEventListener("pointermove", (e) => {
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
      target.addEventListener("pointerup", letGo);
      target.addEventListener("pointercancel", letGo);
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

  // ---- drawing ----
  // Drawing budget. The drops are drawn at most every 10.4 ms (like the water: every other frame at 120 Hz),
  // the water they show is refreshed every other water frame (the paint moves slowly), and if drawing them
  // turns out to cost more than 2 ms a time here, they are drawn half as often (down to an eighth).
  const useWater = Water.view.canvas !== null;
  const GAP = 10.4;
  let pace = 1;
  let lastDraw = -Infinity;
  let costTime = 0;
  let costCount = 0;
  let waterShown = -1;
  let waterUploaded = -1;

  /** 2D fallback: the water under the drop, magnified `m` times, clipped to the outline. */
  const crop = (ctx: CanvasRenderingContext2D, cx: number, cy: number, m: number, outline: Float32Array): void => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    tracePath(ctx, side / 2, side / 2, outline);
    const water = Water.view.canvas;
    if (!water || !useWater) {
      ctx.fillStyle = PAPER;
      ctx.fill();
      return;
    }
    ctx.save();
    ctx.clip();
    const sx = water.width / Water.view.cssW;
    const sy = water.height / Water.view.cssH;
    const half = side / (2 * m);
    ctx.drawImage(water, (cx - half) * sx, (cy - half) * sy, half * 2 * sx, half * 2 * sy, 0, 0, side, side);
    ctx.restore();
  };

  /** The direction toward the light for a drop at (x, y): x right, y down, z out of the screen. */
  const lightAt = (x: number, y: number): [number, number, number] => {
    let lx: number;
    let ly: number;
    let lz: number;
    if (!touch && Pointer.active) {
      lx = Pointer.x - x;
      ly = Pointer.y - y;
      lz = LAMP_HEIGHT;
    } else {
      // a distant light from the top left, swinging with the phone's tilt (the glass plates use the same one)
      lx = -0.55 + (Motion.live ? Motion.x : 0) * 0.6;
      ly = -0.7 + (Motion.live ? Motion.y : 0) * 0.6;
      lz = 1;
    }
    const n = Math.hypot(lx, ly, lz);
    return [lx / n, ly / n, lz / n];
  };
  const frame: DropFrame = { x: 0, y: 0, r: 0, height: 0, exponent: 2, apex: 1, outline: new Float32Array(outlineLength), light: [0, 0, 1] };

  let pointerWas = false;
  Ticker.add({
    write(dt: number) {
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

      const due = Frame.now - lastDraw >= GAP * pace - 0.5;
      // the paint under the drops moved on: show it (every other water frame)
      const waterNew = useWater && Water.view.frame - waterShown >= 2;
      let drew = false;
      const t0 = performance.now();
      const big = largest();
      const now = Frame.now / 1000;
      for (const [i, s] of slots.entries()) {
        const o = i * STRIDE;
        const on = alive(i);
        const x = out[o + 1] ?? 0;
        const y = out[o + 2] ?? 0;
        const r = out[o + 5] ?? 0;
        const hidden = !on || (!touch && !Pointer.active && i === big && held < 0 && x < 0);
        const pos = hidden ? "translate3d(-9999px, 0, 0)" : `translate3d(${(x - side / 2).toFixed(1)}px, ${(y - side / 2).toFixed(1)}px, 0)`;
        const moved = pos !== s.pos;
        if (moved) {
          s.under.style.transform = pos;
          s.lens.style.transform = pos;
          s.over.style.transform = pos;
          s.pos = pos;
        }
        if (!on) {
          s.drawn = false;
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
        if (hidden) continue;

        const outline = outlineOf(i);
        const magnify = out[o + 11] ?? 1.3;
        const changed = reshaped(i, s.shape) || !s.drawn;
        // the copy of the page: aimed at what is under this drop, clipped to its outline
        if (s.mirror) {
          s.mirror.aim(x, y, magnify, side);
          if (changed) {
            const clip = clipPath(outline);
            if (clip !== s.clip) {
              s.lens.style.clipPath = clip;
              s.clip = clip;
            }
          }
        }

        const light = lightAt(x, y);
        // the light moving less than ~0.6° is not visible
        const key = `${(light[0] * 100).toFixed(0)},${(light[1] * 100).toFixed(0)}`;
        if (key !== s.light) {
          s.light = key;
          s.needOver = true;
        }
        if (changed || moved) s.needUnder = s.needOver = true;
        if (waterNew) s.needUnder = true;
        if (!due || !(s.needUnder || s.needOver)) continue;
        drew = true;

        if (gl && s.underBits && s.overBits) {
          if (useWater && Water.view.frame !== waterUploaded) {
            gl.water(Water.view.canvas, Water.view.cssW, Water.view.cssH);
            waterUploaded = Water.view.frame;
          } else if (!useWater) gl.water(null, 0, 0);
          frame.x = x;
          frame.y = y;
          frame.r = r;
          frame.height = out[o + 8] ?? r;
          frame.exponent = out[o + 9] ?? 2;
          frame.apex = out[o + 10] ?? r;
          frame.outline.set(outline);
          frame.light = light;
          if (s.needUnder) s.underBits.transferFromImageBitmap(gl.render(0, frame));
          if (s.needOver) s.overBits.transferFromImageBitmap(gl.render(1, frame));
        } else if (s.under2d && s.over2d) {
          if (s.needUnder) crop(s.under2d, x, y, magnify, outline);
          if (s.needOver) {
            const ctx = s.over2d;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            paintLitDrop(ctx, side / 2, side / 2, outline, r, { height: out[o + 8] ?? r, exponent: out[o + 9] ?? 2, apex: out[o + 10] ?? r }, light);
          }
        }
        s.needUnder = s.needOver = false;
        s.drawn = true;
      }

      // drops stir the air the petals fall through (on phones; on desktop the mouse does)
      if (touch && big >= 0) {
        const o = big * STRIDE;
        const sp = Math.hypot(out[o + 3] ?? 0, out[o + 4] ?? 0);
        api.petals_stir(out[o + 1] ?? 0, out[o + 2] ?? 0, out[o + 3] ?? 0, out[o + 4] ?? 0, sp > 30 ? RADIUS * 1.5 : 0);
      }

      if (drew) {
        lastDraw = Frame.now;
        if (waterNew) waterShown = Water.view.frame;
        // watch what drawing costs here: slow, draw half as often; cheap again, more often
        costTime += performance.now() - t0;
        costCount++;
        if (costCount === 20) {
          const cost = costTime / costCount;
          if (cost > 2) pace = Math.min(8, pace * 2);
          else if (cost < 0.7 && pace > 1) pace /= 2;
          costTime = 0;
          costCount = 0;
        }
      }
    },
  });
}
