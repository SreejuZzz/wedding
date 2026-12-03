import { $, clamp } from "../core/env";
import { Spring } from "../core/physics";
import { Frame, Ticker } from "../core/ticker";
import { watch } from "../core/visibility";

/**
 * The marquee is a belt with mass: its speed follows a drive (a slow walk plus the page's scroll speed)
 * through a spring, and the belt shears (skews) under its own acceleration, settling back on a spring.
 */
export function initMarquee(): void {
  const track = $("marquee-track");
  const item = track.firstElementChild as HTMLElement | null;
  if (!item) return;
  for (let i = 0; i < 3; i++) track.append(item.cloneNode(true));
  let width = item.offsetWidth;
  new ResizeObserver(() => (width = item.offsetWidth)).observe(item);
  const speed = Spring.critical(9, 40, 0.01);
  const shear = Spring.ratio(120, 0.6, 0, 0.0005);
  const seen = watch(track.parentElement as HTMLElement);
  let offset = 0;
  let lastSpeed = 40;
  let last = "";
  Ticker.add({
    active: () => seen.visible,
    write(dt: number) {
      speed.target = 40 + clamp(Math.abs(Frame.speed) * 0.3, 0, 900);
      const accel = (speed.x - lastSpeed) / Math.max(dt, 1e-3);
      lastSpeed = speed.x;
      shear.force = clamp(-accel * 0.0004, -60, 60);
      offset = (offset + speed.x * dt) % Math.max(1, width);
      const t = `translate3d(${(-offset).toFixed(1)}px, 0, 0) skewX(${clamp(shear.x, -8, 8).toFixed(2)}deg)`;
      if (t !== last) {
        track.style.transform = t;
        last = t;
      }
    },
  });
}
