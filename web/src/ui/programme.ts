import { $, clamp } from "../core/env";
import { Geometry } from "../core/geometry";
import { Spring } from "../core/physics";
import { programmePosition } from "../core/time";
import { Frame, Ticker } from "../core/ticker";
import { watch } from "../core/visibility";

/**
 * The day as one rail. Each time is a node, spaced by the minutes until the next. A black bead (a mass on the
 * rail, on a damped spring to the reading line) feels the page's pseudo-force −m·a, so it lags and swings
 * when the page is flicked, and stretches with its speed (area kept). The rail behind it is inked, and each
 * node it passes fills. On the wedding day itself, between 10:00 and 15:00 IST, it follows the clock instead.
 */
export function initProgramme(motion: boolean): void {
  const panel = Geometry.track($("programme-panel"));
  const items = [...panel.querySelectorAll<HTMLLIElement>("li")];
  const nodes = items.map((li) => li.querySelector(".prog-node") as HTMLElement);
  const rail = panel.querySelector(".prog-rail") as HTMLElement;
  const fill = panel.querySelector(".prog-fill") as HTMLElement;
  const bead = panel.querySelector(".prog-bead") as HTMLElement;
  const times = items.map((li) => Date.parse(li.querySelector("time")?.getAttribute("datetime") ?? ""));
  const seen = watch(panel, "50% 0px");

  // node centres relative to the panel (measured when the layout changes, never per frame)
  let ys: number[] = [];
  let x = 0;
  let lastFill = "";
  let lastBead = "";
  const measure = (): void => {
    const box = panel.getBoundingClientRect();
    ys = nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return r.top + r.height / 2 - box.top;
    });
    const first = nodes[0]?.getBoundingClientRect();
    x = first ? first.left + first.width / 2 - box.left : 0;
    const top = ys[0] ?? 0;
    const length = (ys[ys.length - 1] ?? 0) - top;
    const place = `translate3d(${x.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    rail.style.transform = place;
    rail.style.height = `${length}px`;
    fill.style.height = `${length}px`;
    lastFill = "";
    lastBead = "";
  };
  new ResizeObserver(measure).observe(panel);
  measure();

  const pos = Spring.ratio(95, 0.55, ys[0] ?? 0, 0.05);
  const passed = items.map(() => false);

  Ticker.add({
    active: () => seen.visible,
    write() {
      const r = Geometry.get(panel);
      if (!r || ys.length === 0) return;
      const top = ys[0] as number;
      const bottom = ys[ys.length - 1] as number;
      const clock = programmePosition(Date.now(), times);
      let target: number;
      if (clock !== null) {
        const i = Math.floor(clock);
        const a = ys[i] ?? bottom;
        const b = ys[i + 1] ?? bottom;
        target = a + (b - a) * (clock - i);
      } else {
        // the reading line, 45% down the screen, in the panel's own coordinates
        target = Frame.scrollY + Frame.vh * 0.45 - r.top;
      }
      pos.target = clamp(target, top, bottom);
      // the page accelerating carries the bead the other way (a mass on the rail)
      const a = Math.abs(Frame.accel) < 600 ? 0 : clamp(Frame.accel, -8000, 8000);
      pos.force = motion ? -a * 0.9 : 0;
      if (!motion) pos.snap();
      const y = clamp(pos.x, top - 12, bottom + 12);
      const progress = clamp((y - top) / Math.max(1, bottom - top), 0, 1);
      const stretch = motion ? clamp(Math.abs(pos.v) / 2400, 0, 0.35) : 0;
      const b = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${(1 / Math.sqrt(1 + stretch)).toFixed(3)}, ${Math.sqrt(1 + stretch).toFixed(3)})`;
      if (b !== lastBead) {
        bead.style.transform = b;
        lastBead = b;
      }
      const f = `translate3d(${x.toFixed(1)}px, ${top.toFixed(1)}px, 0) scaleY(${progress.toFixed(4)})`;
      if (f !== lastFill) {
        fill.style.transform = f;
        lastFill = f;
      }
      ys.forEach((ny, i) => {
        const on = y >= ny - 1;
        if (on !== passed[i]) {
          passed[i] = on;
          items[i]?.classList.toggle("is-passed", on);
        }
      });
    },
  });
}
