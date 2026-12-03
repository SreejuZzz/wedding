import { clamp, FINE_POINTER } from "../core/env";
import { Geometry } from "../core/geometry";
import { Motion } from "../core/motion";
import { Page } from "../core/page";
import { physics, Spring } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { watch } from "../core/visibility";
import { Water } from "../water";

/** Splits the names into letters. With motion, each rises on its own underdamped spring, one after another. */
export function initNames(motion: boolean): void {
  const letters: HTMLElement[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("[data-split]")) {
    const text = el.textContent;
    el.textContent = "";
    for (const ch of text) {
      const s = document.createElement("span");
      s.className = "char";
      s.textContent = ch;
      s.setAttribute("aria-hidden", "true");
      el.append(s);
      letters.push(s);
    }
  }
  if (!motion) {
    for (const s of letters) s.style.transform = "none";
    return;
  }
  void Page.ready.promise.then(() => {
    const springs = letters.map(() => Spring.ratio(150, 0.55, 115, 0.05));
    const start = Frame.now;
    const last: string[] = letters.map(() => "");
    for (const s of letters) s.style.willChange = "transform";
    const job = Ticker.add({
      write() {
        const t = (Frame.now - start) / 1000;
        let all = true;
        for (const [i, s] of letters.entries()) {
          const sp = springs[i] as Spring;
          if (t > 0.12 + i * 0.035) sp.target = 0;
          if (!sp.settled || sp.target !== 0) all = false;
          const v = `translateY(${sp.x.toFixed(1)}%)`;
          if (v !== last[i]) {
            s.style.transform = v;
            last[i] = v;
          }
        }
        // risen: they stay on their layers (dropping a layer on screen can blink it on Android)
        if (all) job.done = true;
      },
    });
  });
}

/**
 * A photo floating on the water: it bobs as a damped buoyancy oscillator (with the water's random motion
 * and the page's acceleration acting on it), leans toward the hand or rolls downhill with the phone's tilt,
 * and stretches with its speed like held water. The hero orb sends rings into the water as it bobs.
 */
export function initOrb(orb: HTMLElement, rangeX: number, rangeY: number, makesWaves: boolean): void {
  const id = physics.api.buoy_add(orb.id.length * 977 + 13);
  if (id < 0) return;
  const out = physics.view(physics.api.buoys_out_ptr(), 8);
  const x = Spring.ratio(70, 0.54, 0, 0.01);
  const y = Spring.ratio(70, 0.54, 0, 0.01);
  const seen = watch(orb);
  Geometry.track(orb);
  let last = "";
  Ticker.add({
    // still under the loader until it is gone, so the drop lands exactly on it
    active: () => seen.visible && Page.shown.done,
    write(dt: number) {
      if (FINE_POINTER && Pointer.active) {
        x.target = (Pointer.x / Frame.vw - 0.5) * rangeX;
        y.target = (Pointer.y / Frame.vh - 0.5) * rangeY;
      } else {
        x.target = Motion.x * rangeX * 0.6;
        y.target = Motion.y * rangeY * 0.6;
      }
      const bob = out[id * 2] ?? 0;
      const bobV = out[id * 2 + 1] ?? 0;
      const vx = x.v;
      const vy = y.v + bobV;
      const stretch = clamp(Math.hypot(vx, vy) / 900, 0, 0.08);
      const angle = Math.atan2(vy, vx);
      const t = `translate3d(${x.x.toFixed(2)}px, ${(y.x + bob).toFixed(2)}px, 0) rotate(${angle.toFixed(3)}rad) scale(${(1 + stretch).toFixed(4)}, ${(1 - stretch).toFixed(4)}) rotate(${(-angle).toFixed(3)}rad)`;
      if (t !== last) {
        orb.style.transform = t;
        last = t;
      }
      if (makesWaves && Math.abs(bobV) > 1.5) {
        const r = Geometry.get(orb);
        if (r) Water.ripple(r.left + r.width / 2 + x.x, r.top - Frame.scrollY + r.height / 2 + y.x + bob, clamp(bobV * dt * 0.08, -0.06, 0.06), 14, r.width / 2);
      }
    },
  });
}

/** Steps every orb's buoyancy once per frame. */
export function initBuoys(): void {
  Ticker.add({
    write(dt: number) {
      physics.api.buoys_step(dt, Frame.accel, 1);
    },
  });
}
