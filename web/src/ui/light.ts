import { FINE_POINTER } from "../core/env";
import { Geometry } from "../core/geometry";
import { Motion } from "../core/motion";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";
import { watch, type Seen } from "../core/visibility";

interface Lit {
  el: HTMLElement;
  light: HTMLElement;
  seen: Seen;
  last: string;
}

/**
 * One light for the whole page. On desktop it is a point light at the mouse; on phones a distant light from
 * the top left that swings with the phone's tilt. Each glass plate carries a `.light` layer: a sheen centred
 * where the light falls and a rim that is bright toward the light and dark opposite. Only the light layer
 * repaints when the light moves, at most 30 times a second, and only when it moved visibly.
 */
export function initLight(): void {
  const lit: Lit[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(".plate")) {
    const light = document.createElement("span");
    light.className = "light";
    light.setAttribute("aria-hidden", "true");
    el.prepend(light);
    lit.push({ el: Geometry.track(el), light, seen: watch(el, "0px"), last: "" });
  }
  let clock = 0;
  Ticker.add({
    write(dt: number) {
      clock += dt;
      if (clock < 1 / 30) return;
      clock = 0;
      for (const p of lit) {
        if (!p.seen.visible) continue;
        const r = Geometry.get(p.el);
        if (!r) continue;
        let lx: number;
        let ly: number;
        if (FINE_POINTER && Pointer.active) {
          lx = (Pointer.x - r.left) / r.width;
          ly = (Pointer.y - (r.top - Frame.scrollY)) / r.height;
        } else {
          // distant light: where it falls on each plate depends on the tilt only, not on scrolling
          lx = 0.18 + Motion.x * 0.35;
          ly = 0.08 + Motion.y * 0.35;
        }
        // positions in 2% steps, angles in 3° steps: smaller changes are not visible
        const px = Math.round(Math.max(-0.3, Math.min(1.3, lx)) * 50) * 2;
        const py = Math.round(Math.max(-0.3, Math.min(1.3, ly)) * 50) * 2;
        const angle = Math.round(((Math.atan2(ly - 0.5, lx - 0.5) * 180) / Math.PI + 90) / 3) * 3;
        const key = `${px},${py},${angle}`;
        if (key === p.last) continue;
        p.last = key;
        p.light.style.setProperty("--lx", `${px}%`);
        p.light.style.setProperty("--ly", `${py}%`);
        p.light.style.setProperty("--la", `${angle}deg`);
      }
    },
  });
}
