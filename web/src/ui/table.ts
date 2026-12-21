import { $, clamp } from "../core/env";
import { physics, Spring } from "../core/physics";
import { Ticker } from "../core/ticker";
import { watch } from "../core/visibility";
import { mulberry } from "../water";

/**
 * A table of prints seen from above (rigid bodies in the physics engine: table friction, collisions, edges).
 * They are dealt from a stack when the table first comes into view. A print can be picked up anywhere and
 * dragged (it turns about the point it is held by) or thrown; a tap opens it. On touch a vertical swipe
 * scrolls the page and a sideways one throws the print.
 */
export function initTable(openPhoto: (print: HTMLElement) => void, motion: boolean): void {
  const desk = $("desk");
  const prints = [...desk.querySelectorAll<HTMLElement>(".print")];
  // A print opens on its click: a keyboard press (no pointer: detail 0), any click without the live table, or the click
  // that follows a short, still press (`tapped`, set on pointerup). Never on pointerup itself: on a phone the click
  // that follows a tap would then land on the open dialog's backdrop and close it at once.
  let tapped = -1;
  prints.forEach((p, i) =>
    p.addEventListener("click", (e) => {
      if (!motion || e.detail === 0 || tapped === i) openPhoto(p);
      tapped = -1;
    }),
  );
  if (!motion || prints.length === 0) return;

  const api = physics.api;
  const out = physics.view(api.table_out_ptr(), prints.length * 3);
  const lifts = prints.map(() => Spring.ratio(260, 0.7, 0, 0.002));
  const last = prints.map(() => "");
  const lastLift = prints.map(() => "");
  let pw = prints[0]?.offsetWidth ?? 120;
  let ph = prints[0]?.offsetHeight ?? 160;
  let deskW = desk.clientWidth;
  let deskH = 0;
  let awake = 2;
  let dealt = false;
  let z = 10;

  /** Resting places: rows balanced (6+5, 4+4+3, 3+3+3+2), each print nudged and turned a little. */
  function layout(): Array<{ x: number; y: number; a: number }> {
    const rand = mulberry(7);
    const n = prints.length;
    // as many across as fit with a little air: 6 on desktops, 4 on portrait tablets, 3 on phones
    const fit = clamp(Math.floor(deskW / (pw * 1.05)), 2, n);
    const rows = Math.ceil(n / fit);
    const cols = Math.ceil(n / rows);
    const cellW = deskW / cols;
    const cellH = ph * 1.12;
    deskH = Math.round(rows * cellH + ph * 0.18);
    desk.style.setProperty("--desk-h", `${deskH}px`);
    const tilt = clamp(Math.min((cellW - pw) / ph, (cellH - ph) / pw), 0.04, 0.22);
    return prints.map((_, i) => {
      const row = Math.floor(i / cols);
      const inRow = row === rows - 1 ? n - cols * (rows - 1) : cols;
      const col = i % cols;
      const offset = (cols - inRow) * cellW * 0.5; // a short last row sits in the middle
      return {
        x: clamp(offset + cellW * (col + 0.5) + (rand() - 0.5) * Math.max(0, cellW - pw) * 0.4, pw / 2 + 8, deskW - pw / 2 - 8),
        y: clamp(ph * 0.09 + cellH * (row + 0.5) + (rand() - 0.5) * Math.max(0, cellH - ph) * 0.6, ph / 2 + 8, deskH - ph / 2 - 8),
        a: (rand() - 0.5) * tilt,
      };
    });
  }

  let homes = layout();
  desk.classList.add("is-live");
  api.table_size(deskW, deskH);
  prints.forEach((_, i) => api.table_add(deskW / 2 + (i - prints.length / 2) * 2, deskH / 2 + i * 1.5, (rand2(i) - 0.5) * 0.2, pw / 2, ph / 2));
  homes.forEach((h, i) => api.table_home(i, h.x, h.y, h.a, pw / 2, ph / 2));
  sync();

  new ResizeObserver(() => {
    const w = desk.clientWidth;
    if (Math.abs(w - deskW) < 1) return;
    deskW = w;
    pw = prints[0]?.offsetWidth ?? pw;
    ph = prints[0]?.offsetHeight ?? ph;
    homes = layout();
    api.table_size(deskW, deskH);
    homes.forEach((h, i) => api.table_home(i, h.x, h.y, h.a, pw / 2, ph / 2));
    if (dealt) api.table_settle();
    awake = 2;
  }).observe(desk);

  const near = watch(desk, "0px 0px -25% 0px");
  let held = -1;
  let start = { x: 0, y: 0, t: 0 };
  let moved = 0;
  const local = (e: PointerEvent): { x: number; y: number } => {
    const r = desk.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  prints.forEach((el, i) => {
    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const p = local(e);
      held = i;
      moved = 0;
      start = { x: p.x, y: p.y, t: performance.now() };
      api.table_grab(i, p.x, p.y);
      el.classList.add("is-held");
      el.style.zIndex = String(++z);
      el.setPointerCapture(e.pointerId);
      awake = 2;
    });
    el.addEventListener("pointermove", (e) => {
      if (held !== i) return;
      const p = local(e);
      moved = Math.max(moved, Math.hypot(p.x - start.x, p.y - start.y));
      api.table_pointer(p.x, p.y);
    });
    const release = (e: PointerEvent): void => {
      if (held !== i) return;
      held = -1;
      api.table_release();
      el.classList.remove("is-held");
      tapped = e.type === "pointerup" && moved < 8 && performance.now() - start.t < 450 ? i : -1;
      awake = 2;
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
  });

  $("toss-btn").addEventListener("click", () => {
    api.table_toss((Math.random() * 1e9) >>> 0);
    awake = 2;
  });

  Ticker.add({
    active: () => awake > 0 || held >= 0 || lifts.some((s) => !s.settled),
    write(dt: number) {
      if (!dealt && near.visible) {
        dealt = true;
        api.table_arrange();
        awake = 2;
      }
      if (!dealt) return;
      lifts.forEach((s, i) => (s.target = i === held ? 1 : 0));
      const moving = api.table_step(dt);
      // one more frame after the table comes to rest, so the last positions are written
      awake = moving ? 2 : awake - 1;
      sync();
    },
  });

  function sync(): void {
    prints.forEach((el, i) => {
      const lift = lifts[i]?.x ?? 0;
      const x = (out[i * 3] ?? 0) - pw / 2;
      const y = (out[i * 3 + 1] ?? 0) - ph / 2;
      const a = out[i * 3 + 2] ?? 0;
      const t = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${a.toFixed(4)}rad) scale(${(1 + lift * 0.06).toFixed(4)})`;
      if (t !== last[i]) {
        el.style.transform = t;
        last[i] = t;
      }
      const l = lift.toFixed(2);
      if (l !== lastLift[i]) {
        el.style.setProperty("--lift", l);
        lastLift[i] = l;
      }
    });
  }
}

function rand2(i: number): number {
  return mulberry(31 + i)();
}
