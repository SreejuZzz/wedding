import { clamp, FINE_POINTER } from "../core/env";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Glass } from "../glass";
import { roomLight } from "../glass/light";
import { Water } from "../water";
import { paintWaterDrop, tracePath } from "./drawdrop";
import { createMirrors, type Mirror } from "./mirror";
import { Overlay } from "./overlay";
import { displacementMap, type Profile } from "./refraction";

/** the page's drop: all the water there is (splits and merges share it out) */
const RADIUS = 34;
/** box around a drop, as a multiple of its diameter (room for the wobble) */
const PAD = 1.7;
const STRIDE = 12;
const PAPER = "#F7F6F2";
/** one sine of tilt from the phone: Motion's ±1 is ±25° */
const TILT = Math.sin((25 * Math.PI) / 180);
const SVG = "http://www.w3.org/2000/svg";

interface Slot {
  /** refraction (Chromium): an element whose backdrop is bent by this drop's displacement filter */
  refract: HTMLDivElement | null;
  image: SVGFEImageElement | null;
  displace: SVGFEDisplacementMapElement | null;
  /** refraction elsewhere: the water under the drop, and a live copy of the page, magnified */
  under: HTMLCanvasElement | null;
  lens: HTMLDivElement | null;
  /** where the refraction element was last put (it can differ from `pos`: parked under the sharp copy) */
  refractPos: string;
  mirror: Mirror | null;
  /** the rim and the glint; also what a finger touches */
  over: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** what was last written: transform, clip, light, the radius the optics are for, the outline drawn */
  pos: string;
  clip: string;
  light: string;
  radius: number;
  shape: Float32Array;
  drawn: boolean;
  /** the glass layer has this drop's solved profile */
  profiled: boolean;
  needOver: boolean;
  needUnder: boolean;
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
 * film drain together, and drops that touch merge. Each drop stands on the glass in the shape surface tension
 * and its weight give it (Young–Laplace, solved in drop.rs) and bends what is behind it through that shape:
 * on Chromium the page itself is refracted through an SVG displacement filter (Snell's law, per pixel, built
 * once per drop size); elsewhere a live copy of the page is magnified by the drop's paraxial magnification.
 * On top: the dark steep rim, the room reflected at grazing angles, and the light's glint (it follows the
 * phone's tilt, or the mouse). No shadow: the screen makes its own light.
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
  const profileLength = api.drop_profile_len();
  const side = Math.ceil(RADIUS * 2 * PAD);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const touch = !FINE_POINTER;

  // backdrop-filter: url(#svg-filter) bends the page itself; only Chromium applies it (Safari and Firefox
  // ignore the filter, so they get the page copy instead)
  const chromium = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.some((b) => b.brand === "Chromium") === true;
  const bend = chromium && typeof CSS !== "undefined" && CSS.supports("backdrop-filter", "url(#a)");
  // The filter samples the page at its device pixels, nearest, without smoothing: magnified, a screen with few
  // of them (a computer at 1–1.5×) shows them as blocks. There the biggest drop (the one at the mouse) also gets
  // a live page copy on top of its filter, which the browser draws sharp at the magnified size (as Safari and
  // Firefox do for every drop). Only one: keeping a copy per drop in step cost a third of a desktop's frames.
  // While the page scrolls the copy would be repainted every frame (and motion hides the blocks anyway), so it
  // takes over only once the page has been still for a moment; until then the filter shows.
  const sharpen = bend && FINE_POINTER && (window.devicePixelRatio || 1) < 1.75;
  const SETTLE = 0.15;

  /** The solved drop for outline radius r (drop.rs `optics`): its profile and the top's radius of curvature. */
  const solve = (r: number): { profile: Profile; apex: number; magnify: number } => {
    const v = physics.view(api.drop_optics(r), 3 + profileLength);
    return { profile: { r, heights: Float32Array.from(v.subarray(3)) }, apex: v[1] ?? r, magnify: v[2] ?? 1.3 };
  };

  /** A lens: the water under the drop (canvas) and a live copy of the page, both magnified and clipped. */
  function makeLens(): { under: HTMLCanvasElement; lens: HTMLDivElement } {
    const under = document.createElement("canvas");
    under.className = "lens-water";
    under.width = under.height = side;
    under.style.width = under.style.height = `${side}px`;
    under.setAttribute("aria-hidden", "true");
    const uctx = under.getContext("2d");
    uctx?.fillRect(0, 0, 1, 1);
    uctx?.clearRect(0, 0, 1, 1);
    const lens = document.createElement("div");
    lens.className = "lens";
    lens.setAttribute("aria-hidden", "true");
    lens.inert = true;
    lens.style.width = lens.style.height = `${side}px`;
    document.body.append(under, lens);
    return { under, lens };
  }

  // every element is made now, under the loader, and only ever moved: no layer appears later
  const filters = bend ? document.createElementNS(SVG, "svg") : null;
  if (filters) {
    filters.setAttribute("width", "0");
    filters.setAttribute("height", "0");
    filters.setAttribute("aria-hidden", "true");
    filters.style.position = "absolute";
    document.body.append(filters);
  }
  const slots: Slot[] = [];
  const lenses: HTMLDivElement[] = [];
  for (let i = 0; i < capacity; i++) {
    const over = document.createElement("canvas");
    over.className = "drop";
    over.width = over.height = Math.round(side * dpr);
    over.style.width = over.style.height = `${side}px`;
    over.setAttribute("aria-hidden", "true");
    over.dataset.drop = String(i);
    if (touch) over.classList.add("is-touchable");
    const ctx = over.getContext("2d");
    if (!ctx) return;
    // something drawn from the start, so the canvas is a layer before the loader lifts
    ctx.fillRect(0, 0, 1, 1);
    ctx.clearRect(0, 0, 1, 1);
    const slot: Slot = { refract: null, image: null, displace: null, under: null, lens: null, mirror: null, over, ctx, pos: "", refractPos: "", clip: "", light: "", radius: -1, shape: new Float32Array(outlineLength), drawn: false, profiled: false, needOver: true, needUnder: true };
    if (filters) {
      const filter = document.createElementNS(SVG, "filter");
      filter.id = `drop-bend-${i}`;
      for (const [k, v] of [["filterUnits", "userSpaceOnUse"], ["x", "0"], ["y", "0"], ["width", String(side)], ["height", String(side)], ["color-interpolation-filters", "sRGB"]]) filter.setAttribute(k as string, v as string);
      const image = document.createElementNS(SVG, "feImage");
      for (const [k, v] of [["x", "0"], ["y", "0"], ["width", String(side)], ["height", String(side)], ["preserveAspectRatio", "none"], ["result", "map"]]) image.setAttribute(k as string, v as string);
      const displace = document.createElementNS(SVG, "feDisplacementMap");
      for (const [k, v] of [["in", "SourceGraphic"], ["in2", "map"], ["scale", "0"], ["xChannelSelector", "R"], ["yChannelSelector", "G"]]) displace.setAttribute(k as string, v as string);
      filter.append(image, displace);
      filters.append(filter);
      const refract = document.createElement("div");
      refract.className = "drop-bend";
      refract.setAttribute("aria-hidden", "true");
      refract.style.width = refract.style.height = `${side}px`;
      refract.style.setProperty("backdrop-filter", `url(#drop-bend-${i})`);
      document.body.append(refract);
      Object.assign(slot, { refract, image, displace });
    } else {
      const { under, lens } = makeLens();
      lenses.push(lens);
      Object.assign(slot, { under, lens });
    }
    document.body.append(over);
    slots.push(slot);
  }
  // the biggest drop's sharp copy on a coarse screen (made now too, and only moved)
  const sharp: { under: HTMLCanvasElement; lens: HTMLDivElement; mirror: Mirror | null; pos: string; clip: string; watered: number; moved: boolean } | null = sharpen
    ? { ...makeLens(), mirror: null, pos: "", clip: "", watered: -Infinity, moved: true }
    : null;
  if (sharp) lenses.push(sharp.lens);
  if (lenses.length) {
    try {
      createMirrors(lenses).forEach((m, i) => {
        const slot = slots[i];
        if (!bend && slot) slot.mirror = m;
        else if (sharp) sharp.mirror = m;
      });
    } catch (error) {
      console.error("[lens]", error);
    }
  }

  const clipPath = (outline: ArrayLike<number>, scale: number): string => {
    let path = "";
    for (let k = 0; k < outlineLength; k++) {
      const th = (k / outlineLength) * Math.PI * 2;
      const rr = (outline[k] ?? 0) * scale;
      path += `${k ? "L" : "M"}${(side / 2 + Math.cos(th) * rr).toFixed(1)} ${(side / 2 + Math.sin(th) * rr).toFixed(1)}`;
    }
    return `path("${path}Z")`;
  };
  // every refraction element and lens is clipped (and every copy aimed) from the start: an unclipped one is a
  // large layer that Chrome swaps for a drop-sized one (a new layer) the first time it is used
  for (const s of slots) {
    s.clip = clipPath(new Float32Array(outlineLength).fill(RADIUS), 1);
    if (s.refract) s.refract.style.clipPath = s.clip;
    if (s.lens) s.lens.style.clipPath = s.clip;
    s.mirror?.aim(-side, -side, 1.3, side);
  }
  if (sharp) {
    sharp.clip = slots[0]?.clip ?? "";
    sharp.lens.style.clipPath = sharp.clip;
    sharp.mirror?.aim(-side, -side, 1.3, side);
  }

  // ---- the displacement maps: one per drop size (0.25 px steps), made off the frame's critical path ----
  const maps = new Map<number, { url: string; scale: number } | "pending">();
  const mapCanvas = document.createElement("canvas");
  // two map pixels per CSS px: the bending stays smooth on high-density screens
  const MAP_RES = 2;
  mapCanvas.width = mapCanvas.height = side * MAP_RES;
  const mapCtx = mapCanvas.getContext("2d");
  const applyMap = (s: Slot, key: number): void => {
    const m = maps.get(key);
    if (!m || m === "pending" || !s.image || !s.displace) return;
    s.image.setAttribute("href", m.url);
    s.displace.setAttribute("scale", String(m.scale));
  };
  const requestMap = (s: Slot, r: number): void => {
    const key = Math.round(r * 4) / 4;
    if (maps.has(key)) {
      applyMap(s, key);
      return;
    }
    if (!mapCtx) return;
    maps.set(key, "pending");
    const map = displacementMap(solve(key).profile, side, MAP_RES);
    const pixels = mapCtx.createImageData(map.size, map.size);
    pixels.data.set(map.data);
    mapCtx.putImageData(pixels, 0, 0);
    // encoding happens off the main thread; until then the drop keeps the map it had
    mapCanvas.toBlob((blob) => {
      if (!blob) {
        maps.delete(key);
        return;
      }
      maps.set(key, { url: URL.createObjectURL(blob), scale: map.scale });
      // spare slots take the first map too: a backdrop filter without one makes no layer, and the layer would
      // then appear on screen when a piece splits off
      for (const other of slots) if (other.radius < 0 || Math.round(other.radius * 4) / 4 === key) applyMap(other, key);
    }, "image/png");
  };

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
  // the big drop's map is ready before anything is on screen
  const first = slots[0];
  if (first) {
    first.radius = RADIUS;
    requestMap(first, RADIUS);
  }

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
  // the rim and glint are redrawn at most every 10.4 ms (every other frame at 120 Hz), and only when the
  // outline or the light changed; the refraction itself is the browser's filter and needs no drawing
  const useWater = Water.view.canvas !== null;
  const GAP = 10.4;
  let lastDraw = -Infinity;
  let waterShown = -1;
  const PARK = "translate3d(-9999px, 0, 0)";
  let scrolledAt = -Infinity;

  /** Elsewhere: the water under the drop, magnified `m` times, clipped to the outline. */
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

  const lightAt = roomLight;
  const solved = new Map<number, { profile: Profile; apex: number; magnify: number }>();
  const shapeOf = (r: number): { profile: Profile; apex: number; magnify: number } => {
    const key = Math.round(r * 4) / 4;
    let s = solved.get(key);
    if (!s) {
      s = solve(key);
      solved.set(key, s);
    }
    return s;
  };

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

      const due = Frame.now - lastDraw >= GAP - 0.5;
      const waterNew = !bend && useWater && Water.view.frame - waterShown >= 2;
      let drew = false;
      const big = largest();
      const now = Frame.now / 1000;
      let sharpShown = false;
      if (Math.abs(Frame.speed) > 30) scrolledAt = now;
      const settled = now - scrolledAt > SETTLE;
      for (const [i, s] of slots.entries()) {
        const o = i * STRIDE;
        const on = alive(i);
        const x = out[o + 1] ?? 0;
        const y = out[o + 2] ?? 0;
        const r = out[o + 5] ?? 0;
        const hidden = !on || (!touch && !Pointer.active && i === big && held < 0 && x < 0);
        const pos = hidden ? "translate3d(-9999px, 0, 0)" : `translate3d(${(x - side / 2).toFixed(1)}px, ${(y - side / 2).toFixed(1)}px, 0)`;
        const moved = pos !== s.pos;
        // under the sharp copy, the drop's own filter steps aside (moved off, so no layer comes or goes)
        if (s.refract) {
          const at = sharp && settled && i === big && !hidden ? PARK : pos;
          if (at !== s.refractPos) {
            s.refract.style.transform = at;
            s.refractPos = at;
          }
        }
        if (moved) {
          if (s.under) s.under.style.transform = pos;
          if (s.lens) s.lens.style.transform = pos;
          s.over.style.transform = pos;
          s.pos = pos;
        }
        if (!on) {
          if (s.drawn) Glass.invalidate();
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

        // a new size (a split, a merge): its shape, and on Chromium its displacement map
        if (Math.abs(r - s.radius) > 0.125) {
          s.radius = r;
          if (s.refract) requestMap(s, r);
          s.needOver = true;
          s.profiled = false;
        }
        const shape = shapeOf(s.radius);
        if (!s.profiled && Glass.ok) {
          Glass.profile(i, s.radius, shape.profile.heights);
          s.profiled = true;
        }
        const outline = outlineOf(i);
        const changed = reshaped(i, s.shape) || !s.drawn;
        if (changed) {
          const clip = clipPath(outline, s.refract ? 1 : 0.985);
          if (clip !== s.clip) {
            if (s.refract) s.refract.style.clipPath = clip;
            if (s.lens) s.lens.style.clipPath = clip;
            s.clip = clip;
          }
          s.needOver = s.needUnder = true;
        }
        s.mirror?.aim(x, y, shape.magnify, side);
        if (sharp && settled && i === big) {
          sharpShown = true;
          if (sharp.pos !== pos) {
            sharp.under.style.transform = sharp.lens.style.transform = pos;
            sharp.pos = pos;
            sharp.moved = true;
          }
          const clip = clipPath(outline, 0.985);
          if (clip !== sharp.clip) {
            sharp.lens.style.clipPath = clip;
            sharp.clip = clip;
            sharp.moved = true;
          }
          sharp.mirror?.aim(x, y, shape.magnify, side);
          // the magnified watercolour under the copy (the glass panels let what is beneath show through, so
          // without it the real page would ghost): copying the WebGL water is a slow read-back, so it is redone
          // when the drop moves (≤ 15 a second) and otherwise 4 times a second; the paint changes slowly
          const age = Frame.now - sharp.watered;
          if ((sharp.moved && age > 66) || age > 250) {
            const uctx = sharp.under.getContext("2d");
            if (uctx) crop(uctx, x, y, shape.magnify, outline);
            sharp.watered = Frame.now;
            sharp.moved = false;
          }
        }
        const light = lightAt(x, y);
        // the light moving less than ~0.6° is not visible
        const key = `${(light[0] * 100).toFixed(0)},${(light[1] * 100).toFixed(0)}`;
        if (key !== s.light) {
          s.light = key;
          s.needOver = true;
        }
        if (s.under && (moved || waterNew)) s.needUnder = true;
        if (Glass.ok) {
          // the glass layer draws the light on the water, again only when the drop moved, wobbled, changed size
          // or the light moved; the 2D canvas stays blank (cleared once) as the finger's target
          Glass.drop(i, x, y, s.radius, outline, light);
          if (moved || s.needOver) Glass.invalidate();
          if (s.drawn && s.needOver) {
            s.ctx.setTransform(1, 0, 0, 1, 0, 0);
            s.ctx.clearRect(0, 0, s.over.width, s.over.height);
          }
          s.needOver = false;
          s.drawn = true;
          if (!(s.under && s.needUnder && due)) continue;
        }
        if (!due || !(s.needOver || (s.under && s.needUnder))) continue;
        drew = true;
        if (s.under && s.needUnder) {
          const uctx = s.under.getContext("2d");
          if (uctx) crop(uctx, x, y, shape.magnify, outline);
          s.needUnder = false;
        }
        if (s.needOver) {
          s.ctx.setTransform(1, 0, 0, 1, 0, 0);
          s.ctx.clearRect(0, 0, s.over.width, s.over.height);
          s.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          paintWaterDrop(s.ctx, side / 2, side / 2, outline, shape.profile, shape.apex, light);
          s.needOver = false;
        }
        s.drawn = true;
      }
      if (sharp && !sharpShown && sharp.pos !== PARK) {
        sharp.under.style.transform = sharp.lens.style.transform = PARK;
        sharp.pos = PARK;
      }
      if (drew) {
        lastDraw = Frame.now;
        if (waterNew) waterShown = Water.view.frame;
      }

      // drops stir the air the petals fall through (on phones; on desktop the mouse does)
      if (touch && big >= 0) {
        const o = big * STRIDE;
        const sp = Math.hypot(out[o + 3] ?? 0, out[o + 4] ?? 0);
        api.petals_stir(out[o + 1] ?? 0, out[o + 2] ?? 0, out[o + 3] ?? 0, out[o + 4] ?? 0, sp > 30 ? RADIUS * 1.5 : 0);
      }
    },
  });
}
