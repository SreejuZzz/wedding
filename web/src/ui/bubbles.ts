import { clamp, FINE_POINTER } from "../core/env";
import { physics } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { Glass, type BubbleJob, type Vec3 } from "../glass";
import { roomLight, screenGravity } from "../glass/light";
import { Overlay } from "./overlay";

const STRIDE = 12;
const POP_STRIDE = 6;
const DROP_STRIDE = 12;

interface Burst {
  x: number;
  y: number;
  r: number;
  up: Vec3;
  t0: number;
  dur: number;
  seed: number;
}

interface Spray {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  born: number;
  life: number;
  /** landed on the glass: a tiny bead that evaporates */
  bead: boolean;
}

declare global {
  interface Window {
    /** the bubbles on the screen now, as [x, y, r] (CSS px): read by the browser tests */
    wedBubbles?: () => Array<[number, number, number]>;
  }
}

/**
 * Soap bubbles drifting in front of the page (the physics is `bubbles.rs`; the light on them is the glass
 * layer's bubble shader). They come in on the breeze, sink slowly against an updraft, wobble when something
 * hits them, join into double bubbles on a gentle touch and burst on a hard one, bounce off the water drops,
 * and pop under a finger (or a click). A burst sprays droplets; some land on the glass and dry.
 */
export function initBubbles(): void {
  if (!Glass.ok) return;
  const api = physics.api;
  const capacity = api.bubbles_capacity();
  const out = physics.view(api.bubbles_out_ptr(), capacity * STRIDE);
  const pops = physics.view(api.bubbles_pops_ptr(), 16 * POP_STRIDE);
  const dropCount = api.pond_capacity();
  const drops = physics.view(api.pond_out_ptr(), dropCount * DROP_STRIDE);

  window.wedBubbles = () => {
    const list: Array<[number, number, number]> = [];
    for (let i = 0; i < capacity; i++) if ((out[i * STRIDE] ?? 0) > 0) list.push([out[i * STRIDE + 1] ?? 0, out[i * STRIDE + 2] ?? 0, out[i * STRIDE + 3] ?? 0]);
    return list;
  };

  const configure = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const small = Math.min(w, h) < 600;
    // a few, more on a big screen; sized like real bubbles at this scale (1 px ≈ 1 mm)
    const target = clamp(Math.round((w * h) / 70000), 4, 8);
    api.bubbles_config(w, h, target, small ? 13 : 18, small ? 38 : 56);
  };
  configure();
  window.addEventListener("resize", configure);

  // a dry fingertip (or a click) pops the bubble it touches; the page still gets the tap
  window.addEventListener(
    "pointerdown",
    (e) => {
      api.bubbles_poke(e.clientX, e.clientY);
    },
    { capture: true, passive: true },
  );

  // what moves through the air drags it along: the mouse, a finger
  let last = { x: Pointer.x, y: Pointer.y, t: performance.now() };

  const bursts: Burst[] = [];
  /** per bubble, what the glass last drew: on, x, y, and two mode amplitudes */
  const seen = new Float32Array(capacity * 5);
  let swirlDrawn = 0;
  const spray: Spray[] = [];
  Overlay.add({
    active: () => spray.length > 0,
    draw(ctx) {
      const now = Frame.now / 1000;
      for (let i = spray.length - 1; i >= 0; i--) {
        const s = spray[i] as Spray;
        const age = (now - s.born) / s.life;
        if (age >= 1) {
          spray.splice(i, 1);
          continue;
        }
        if (s.bead) {
          // a speck of water on the glass, drying (r ∝ remaining volume^⅓)
          const r = s.r * Math.cbrt(1 - age);
          ctx.fillStyle = "rgba(0,0,0,0.16)";
          ctx.beginPath();
          ctx.arc(s.x, s.y, r * 1.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(255,255,255,0.9)";
          ctx.beginPath();
          ctx.arc(s.x - r * 0.3, s.y - r * 0.3, r * 0.45, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(255,255,255,${(0.85 * (1 - age)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
  });

  const upFrom = (g: [number, number]): Vec3 => {
    const inPlane = Math.min(1, Math.hypot(g[0], g[1]));
    const z = Math.sqrt(Math.max(0, 1 - inPlane * inPlane));
    const n = Math.hypot(g[0], g[1], z) || 1;
    return [-g[0] / n, -g[1] / n, z / n];
  };

  const job = (i: number, g: Vec3): BubbleJob | null => {
    const o = i * STRIDE;
    if ((out[o] ?? 0) <= 0) return null;
    const x = out[o + 1] ?? 0;
    const y = out[o + 2] ?? 0;
    const r = out[o + 3] ?? 0;
    const p = out[o + 10] ?? -1;
    let partner: BubbleJob["partner"] = null;
    let wall: BubbleJob["wall"] = null;
    if (p >= 0 && (out[p * STRIDE] ?? 0) > 0) {
      const px = out[p * STRIDE + 1] ?? 0;
      const py = out[p * STRIDE + 2] ?? 0;
      const pr = out[p * STRIDE + 3] ?? 0;
      partner = { dx: px - x, dy: py - y, r: pr };
      // the smaller of the pair draws the shared wall (on a tie, the lower index)
      if (r < pr - 0.01 || (Math.abs(r - pr) <= 0.01 && i < p)) {
        const d = Math.max(Math.hypot(px - x, py - y), 1e-3);
        const ax = (px - x) / d;
        const ay = (py - y) / d;
        // where the three films meet: a circle at `along` from this centre, of radius `half`
        const along = (d * d + r * r - pr * pr) / (2 * d);
        const half = Math.sqrt(Math.max(r * r - along * along, 0));
        if (Math.abs(pr - r) < 0.5) {
          wall = { cx: 0, cy: 0, r: 0, ax, ay, along, half };
        } else {
          // the wall is a sphere of radius r₁r₂/(r₂ − r₁) through that circle, bulging into the bigger bubble
          const rw = (r * pr) / Math.abs(pr - r);
          const at = along - Math.sqrt(Math.max(rw * rw - half * half, 0));
          wall = { cx: ax * at, cy: ay * at, r: rw, ax, ay, along, half };
        }
      }
    }
    return {
      x,
      y,
      r,
      modes: [out[o + 4] ?? 0, out[o + 5] ?? 0, out[o + 6] ?? 0, out[o + 7] ?? 0],
      film: out[o + 8] ?? 500,
      age: out[o + 9] ?? 0,
      seed: out[o + 11] ?? 0,
      up: g,
      light: roomLight(x, y),
      partner,
      wall,
      burst: -1,
    };
  };

  Ticker.add({
    write(dt: number) {
      const now = Frame.now / 1000;
      const g = screenGravity();
      api.bubbles_gravity(g[0], g[1]);
      const up = upFrom(g);
      // the drops are wet: bubbles bounce off them
      for (let k = 0; k < Math.min(dropCount, 6); k++) {
        const o = k * DROP_STRIDE;
        const on = (drops[o] ?? 0) > 0;
        api.bubbles_obstacle(k, drops[o + 1] ?? 0, drops[o + 2] ?? 0, on ? (drops[o + 5] ?? 0) : 0, drops[o + 3] ?? 0, drops[o + 4] ?? 0);
      }
      if (Pointer.active) {
        const t = performance.now();
        const span = Math.max((t - last.t) / 1000, 1 / 240);
        const vx = clamp((Pointer.x - last.x) / span, -3000, 3000);
        const vy = clamp((Pointer.y - last.y) / span, -3000, 3000);
        if (!Pointer.jumped && Math.hypot(vx, vy) > 40) api.bubbles_stir(Pointer.x, Pointer.y, vx, vy, FINE_POINTER ? 36 : 28);
        last = { x: Pointer.x, y: Pointer.y, t };
      }
      const popped = api.bubbles_step(dt);
      for (let k = 0; k < popped; k++) {
        const o = k * POP_STRIDE;
        const x = pops[o] ?? 0;
        const y = pops[o + 1] ?? 0;
        const r = pops[o + 2] ?? 0;
        const vx = pops[o + 3] ?? 0;
        const vy = pops[o + 4] ?? 0;
        const culick = Math.max(pops[o + 5] ?? 5000, 1);
        // the hole's rim runs round the sphere at the Taylor–Culick speed: a few ms, so it is held for two
        // frames to be seen at all
        bursts.push({ x, y, r, up, t0: now, dur: Math.max((Math.PI * r) / culick, 0.034), seed: Math.random() * 100 });
        // the rim breaks into droplets flung outward; some land on the glass
        const count = Math.round(8 + r * 0.35);
        for (let n = 0; n < count; n++) {
          const a = Math.random() * Math.PI * 2;
          const speed = 90 + Math.random() * 220;
          spray.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: vx + Math.cos(a) * speed, vy: vy + Math.sin(a) * speed, r: 0.5 + Math.random() * 0.8, born: now, life: 0.25 + Math.random() * 0.35, bead: false });
        }
      }
      // spray: air drag slows the droplets; when they stop, a few stay on the glass as specks
      for (let i = spray.length - 1; i >= 0; i--) {
        const s = spray[i] as Spray;
        if (s.bead) continue;
        const k = Math.exp(-dt * 6);
        s.vx *= k;
        s.vy *= k;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (now - s.born >= s.life * 0.95 && Math.random() < 0.35) {
          spray[i] = { x: s.x, y: s.y, vx: 0, vy: 0, r: 0.6 + Math.random() * 0.6, born: now, life: 1.5 + Math.random() * 1.5, bead: true };
        }
      }

      Glass.time += dt;
      // the glass redraws only when a bubble moved or wobbled visibly (or one came or went, or a film's slow
      // swirl has moved on), not on every frame
      let changed = bursts.length > 0 || Glass.time - swirlDrawn > 0.4;
      for (let i = 0; i < capacity; i++) {
        const j = job(i, up);
        const o = i * 5;
        if (!j) {
          if (seen[o] !== 0) {
            seen[o] = 0;
            changed = true;
          }
          continue;
        }
        Glass.bubble(j);
        const moved = seen[o] === 0 || Math.abs((seen[o + 1] ?? 0) - j.x) > 0.3 || Math.abs((seen[o + 2] ?? 0) - j.y) > 0.3 || Math.abs((seen[o + 3] ?? 0) - j.modes[0]) > 0.002 || Math.abs((seen[o + 4] ?? 0) - j.modes[1]) > 0.002;
        if (moved) {
          seen.set([1, j.x, j.y, j.modes[0], j.modes[1]], o);
          changed = true;
        }
      }
      if (changed) {
        swirlDrawn = Glass.time;
        Glass.invalidate(bursts.length === 0);
      }
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i] as Burst;
        const t = (now - b.t0) / b.dur;
        if (t >= 1) {
          bursts.splice(i, 1);
          Glass.invalidate();
          continue;
        }
        Glass.bubble({ x: b.x, y: b.y, r: b.r, modes: [0, 0, 0, 0], film: 260, age: 0.95, seed: b.seed, up: b.up, light: roomLight(b.x, b.y), partner: null, wall: null, burst: Math.max(t, 0.25) });
      }
    },
  });
}
