import { clamp } from "../core/env";
import { Motion } from "../core/motion";
import { Spring } from "../core/physics";
import { Frame, Ticker } from "../core/ticker";
import { watch, type Seen } from "../core/visibility";

interface Plate {
  el: HTMLElement;
  seen: Seen;
  x: Spring;
  y: Spring;
  press: Spring;
  pressing: boolean;
  last: string;
}

/**
 * The glass plates have mass. Each hangs on a spring: the page's acceleration (the pseudo-force −m·a) makes it
 * lag a few pixels behind a flick, the phone's tilt slides it downhill a little, and a press sinks it. Steady
 * scrolling (|a| < 600 px/s²) is ignored; real flicks are 5000 px/s² and more. Every plate is a layer from
 * the start (CSS), and its transform always has the same form, so nothing is rebuilt on screen.
 */
export function initPlates(): void {
  const plates: Plate[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(".plate")) {
    const p: Plate = {
      el,
      seen: watch(el, "50% 0px"),
      x: Spring.ratio(121, 0.5, 0, 0.02),
      y: Spring.ratio(121, 0.5, 0, 0.02),
      press: Spring.ratio(260, 0.62, 0, 0.0002),
      pressing: false,
      last: "",
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if ((e.target as Element).closest(".qr-card, .print")) return; // those have physics of their own
      p.pressing = true;
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) el.addEventListener(type, () => (p.pressing = false));
    plates.push(p);
  }
  Ticker.add({
    write() {
      const raw = clamp(Frame.accel, -8000, 8000);
      const a = Math.abs(raw) < 600 ? 0 : raw;
      const scrolling = Math.abs(Frame.speed) > 40;
      for (const p of plates) {
        if (!p.seen.visible) continue;
        if (scrolling) p.pressing = false; // a press ends when the page starts to move
        p.y.force = -a * 0.0008 * 121;
        p.x.target = Motion.live ? Motion.x * 2.5 : 0;
        p.y.target = Motion.live ? Motion.y * 2.5 : 0;
        p.press.target = p.pressing ? 1 : 0;
        const s = 1 - p.press.x * 0.012;
        const t = `translate3d(${p.x.x.toFixed(1)}px, ${p.y.x.toFixed(1)}px, 0) scale(${s.toFixed(4)})`;
        if (t !== p.last) {
          p.el.style.transform = t;
          p.last = t;
        }
      }
    },
  });
}
