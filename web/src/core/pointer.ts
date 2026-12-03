import { FINE_POINTER } from "./env";

/**
 * The guest's hand, in viewport coordinates. On touch the browser cancels pointer events once it starts
 * scrolling, so a finger is followed with (passive) touch events: the water follows it while it scrolls.
 */
export const Pointer = { x: -9999, y: -9999, active: false, touch: !FINE_POINTER, jumped: true };

window.addEventListener(
  "pointermove",
  (e) => {
    if (e.pointerType !== "mouse") return;
    if (!Pointer.active) Pointer.jumped = true;
    Pointer.x = e.clientX;
    Pointer.y = e.clientY;
    Pointer.active = true;
    Pointer.touch = false;
  },
  { passive: true },
);
document.documentElement.addEventListener("pointerleave", () => {
  Pointer.active = false;
});

const follow = (e: TouchEvent): void => {
  const t = e.touches[0];
  if (!t) return;
  if (!Pointer.active) Pointer.jumped = true;
  Pointer.x = t.clientX;
  Pointer.y = t.clientY;
  Pointer.active = true;
  Pointer.touch = true;
};
const end = (e: TouchEvent): void => {
  if (e.touches.length === 0) Pointer.active = false;
};
window.addEventListener("touchstart", follow, { passive: true });
window.addEventListener("touchmove", follow, { passive: true });
window.addEventListener("touchend", end, { passive: true });
window.addEventListener("touchcancel", end, { passive: true });
