/**
 * Page geometry in document coordinates, measured only when the layout can have changed (resize, fonts,
 * images, body size), never per frame. Positions on screen are these minus Frame.scrollY.
 */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const rects = new Map<Element, Rect | null>();
const listeners: Array<() => void> = [];
let queued = false;

function measure(): void {
  queued = false;
  const sx = window.scrollX;
  const sy = window.scrollY;
  for (const el of rects.keys()) {
    const r = el.getBoundingClientRect();
    rects.set(el, { left: r.left + sx, top: r.top + sy, width: r.width, height: r.height });
  }
  for (const fn of listeners) fn();
}

function schedule(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(measure);
}

window.addEventListener("resize", schedule);
window.addEventListener("load", schedule);
void document.fonts.ready.then(schedule);
new ResizeObserver(schedule).observe(document.body);
document.addEventListener("load", (e) => (e.target instanceof HTMLImageElement ? schedule() : undefined), true);

export const Geometry = {
  track<T extends Element>(el: T): T {
    if (!rects.has(el)) {
      rects.set(el, null);
      schedule();
    }
    return el;
  },
  get(el: Element): Rect | null {
    return rects.get(el) ?? null;
  },
  onMeasure(fn: () => void): void {
    listeners.push(fn);
  },
  /** Re-measures now (a one-off layout read, e.g. right after the page changed its own height). */
  measure,
  schedule,
};
