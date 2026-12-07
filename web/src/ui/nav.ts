import { $, media, REDUCED } from "../core/env";
import { Geometry } from "../core/geometry";
import { Spring } from "../core/physics";
import { Frame, Ticker } from "../core/ticker";

/** the droplet's leading and trailing edge stiffness (1/s²), each critically damped */
const LEAD = 420;
const TRAIL = 140;

/** Phones: the top bar slides away while scrolling down and returns on the way up (a spring, not a fade). */
export function initTopBar(): void {
  const nav = $("nav");
  const offset = Spring.critical(160, 0, 0.05);
  let narrow = false;
  media("(max-width: 860px) and (min-height: 501px)", (m) => (narrow = m));
  let last = "";
  Ticker.add({
    write() {
      const down = Frame.speed > 120 && Frame.scrollY > 140;
      const up = Frame.speed < -60 || Frame.scrollY < 140;
      if (!narrow) offset.target = 0;
      else if (down) offset.target = -110;
      else if (up) offset.target = 0;
      const t = `translate3d(0, ${offset.x.toFixed(1)}px, 0)`;
      if (t !== last) {
        nav.style.transform = t;
        last = t;
      }
    },
  });
}

/**
 * The dock's droplet: a black pill whose two edges are separate springs (the leading edge stiffer than the
 * trailing one), so it stretches as it travels and settles back like a drop dragged across glass. The white
 * labels are a copy of the row clipped to the droplet.
 */
export function initDock(): void {
  const dock = $("dock");
  const pill = $("dock-pill");
  const inverse = $("dock-inverse");
  // the sections are whatever the dock links to (each page has its own)
  const links = [...dock.querySelectorAll<HTMLAnchorElement>(".dock-row:not(.dock-inverse) a")];
  const sections = links.map((a) => Geometry.track($(a.hash.slice(1))));
  dock.style.setProperty("--links", String(links.length));
  let on = false;
  media("(max-width: 860px) and (min-height: 501px)", (m) => (on = m));
  let cell = 0;
  new ResizeObserver(() => {
    cell = (dock.clientWidth - 12) / sections.length;
  }).observe(dock);
  const left = Spring.critical(260, 0, 0.05);
  const right = Spring.critical(260, 0, 0.05);
  const shown = Spring.critical(120, 0, 0.002);
  let active = -1;
  let lastT = "";
  let lastClip = "";
  let lastO = "";
  Ticker.add({
    active: () => on,
    write() {
      const line = Frame.scrollY + Frame.vh * 0.4;
      let index = -1;
      sections.forEach((el, i) => {
        const r = Geometry.get(el);
        if (r && r.top <= line) index = i;
      });
      if (index !== active && index >= 0 && cell > 0) {
        // the edge moving forward leads (stiffer), the one behind follows (softer), so the droplet stretches
        const goingRight = index * cell > left.x;
        (goingRight ? right : left).tune(LEAD, 2 * Math.sqrt(LEAD));
        (goingRight ? left : right).tune(TRAIL, 2 * Math.sqrt(TRAIL));
      }
      active = index;
      if (index >= 0 && cell > 0) {
        left.target = index * cell;
        right.target = (index + 1) * cell;
        if (REDUCED) {
          left.snap();
          right.snap();
        }
      }
      shown.target = index >= 0 ? 1 : 0;
      const width = Math.max(1, right.x - left.x);
      const t = `translate3d(${left.x.toFixed(1)}px, 0, 0) scaleX(${(width / Math.max(1, cell)).toFixed(4)})`;
      if (t !== lastT) {
        pill.style.transform = t;
        lastT = t;
      }
      const o = shown.x.toFixed(3);
      if (o !== lastO) {
        pill.style.opacity = o;
        lastO = o;
      }
      const total = cell * sections.length;
      const clip = shown.x < 0.5 ? "inset(0 100% 0 0)" : `inset(0 ${(total - right.x).toFixed(1)}px 0 ${left.x.toFixed(1)}px round 999px)`;
      if (clip !== lastClip) {
        inverse.style.clipPath = clip;
        lastClip = clip;
      }
    },
  });
}


/**
 * In-page links scroll on a critically damped spring. The guest's own scrolling (wheel, touch, keys) takes
 * over at once.
 */
export function initAnchorScroll(): void {
  const y = Spring.critical(48, 0, 0.5);
  let driving = false;
  const stop = (): void => {
    driving = false;
  };
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"] as const) window.addEventListener(type, stop, { passive: true });
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute("href")?.slice(1) ?? "";
    const target = id === "top" ? document.body : document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    const margin = id === "top" ? 0 : parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const dest = Math.max(0, Math.min(max, id === "top" ? 0 : target.getBoundingClientRect().top + window.scrollY - margin));
    if (REDUCED) {
      window.scrollTo({ top: dest, behavior: "instant" });
      return;
    }
    y.set(window.scrollY);
    y.target = dest;
    driving = true;
  });
  Ticker.add({
    active: () => driving,
    write() {
      window.scrollTo({ top: y.x, behavior: "instant" });
      if (y.settled) driving = false;
    },
  });
}
