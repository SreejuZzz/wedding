import { $ } from "../core/env";
import { Spring } from "../core/physics";
import { Ticker } from "../core/ticker";
import { watch } from "../core/visibility";
import { countdown } from "../core/time";

type Unit = "days" | "hours" | "minutes" | "seconds";

interface Column {
  el: HTMLElement;
  spring: Spring | null;
  last: string;
}

/** An odometer: each digit is a wheel on a spring (slightly underdamped), rolling to the next number. */
export function initCountdown(motion: boolean): void {
  const odometer = $("odometer");
  const done = $("count-done");
  const units = new Map<Unit, { box: HTMLElement; cols: Column[] }>();
  for (const box of odometer.querySelectorAll<HTMLElement>("[data-unit]")) units.set(box.dataset.unit as Unit, { box, cols: [] });
  const seen = watch(odometer);

  const ensure = (unit: { box: HTMLElement; cols: Column[] }, n: number): void => {
    while (unit.cols.length < n) {
      const el = document.createElement("span");
      el.className = "odo-col";
      for (let d = 0; d <= 9; d++) {
        const s = document.createElement("span");
        s.textContent = String(d);
        el.append(s);
      }
      unit.box.prepend(el);
      unit.cols.unshift({ el, spring: motion ? Spring.ratio(210, 0.66, 0, 0.001) : null, last: "" });
    }
  };

  const set = (name: Unit, value: number): void => {
    const unit = units.get(name);
    if (!unit) return;
    const text = String(value).padStart(2, "0");
    ensure(unit, text.length);
    const offset = unit.cols.length - text.length;
    unit.cols.forEach((col, i) => {
      const digit = i < offset ? 0 : Number(text[i - offset]);
      if (col.spring) col.spring.target = digit;
      else write(col, digit);
    });
  };

  const write = (col: Column, y: number): void => {
    const t = `translate3d(0, ${(-y).toFixed(3)}em, 0)`;
    if (t !== col.last) {
      col.el.style.transform = t;
      col.last = t;
    }
  };

  let second = -1;
  const tick = (): void => {
    const c = countdown(Date.now());
    if (c.kind !== "before") {
      odometer.hidden = true;
      done.hidden = false;
      done.textContent = done.dataset[c.kind] ?? c.text;
      return;
    }
    set("days", c.days);
    set("hours", c.hours);
    set("minutes", c.minutes);
    set("seconds", c.seconds);
    odometer.setAttribute("aria-label", `${c.days} days until the wedding`);
  };
  tick();
  for (const unit of units.values()) for (const col of unit.cols) col.spring?.snap();

  Ticker.add({
    active: () => seen.visible,
    write() {
      const now = Math.floor(Date.now() / 1000);
      if (now !== second) {
        second = now;
        tick();
      }
      for (const unit of units.values()) for (const col of unit.cols) if (col.spring) write(col, col.spring.x);
    },
  });
}
