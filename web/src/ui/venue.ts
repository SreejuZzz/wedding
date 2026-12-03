import { $, $as, FINE_POINTER, media } from "../core/env";
import { Motion } from "../core/motion";
import { physics, Spring } from "../core/physics";
import { Ticker } from "../core/ticker";
import { watch } from "../core/visibility";

/**
 * The QR card. On wide screens it is a pane of glass that tilts toward the mouse (or with the phone's tilt
 * on tablets), on springs. On phones it waits as a compact row; tapping it lifts a large copy to the centre
 * of the screen on a spring, over a veil, for someone to scan; a tap or Escape puts it back.
 */
export function initVenue(wantsMotion: boolean): void {
  // the springs live in the physics engine; without it the QR still lifts, just without the flight
  const motion = wantsMotion && physics.ready;
  const card = $as("qr-card", HTMLAnchorElement);
  const qr = $("qr");
  const lift = $as("qr-lift", HTMLButtonElement);
  const big = $("qr-big");
  const veil = $("qr-veil");
  let compact = false;
  media("(max-width: 760px), (max-height: 500px)", (m) => {
    compact = m;
    card.style.transform = "";
  });

  // tilting pane (wide layouts)
  const seen = watch(card);
  let hovering = false;
  const rx = motion ? Spring.ratio(120, 0.65, 0, 0.01) : null;
  const ry = motion ? Spring.ratio(120, 0.65, 0, 0.01) : null;
  if (FINE_POINTER && rx && ry) {
    card.addEventListener("pointermove", (e) => {
      const r = card.getBoundingClientRect();
      ry.target = ((e.clientX - r.left) / r.width - 0.5) * 20;
      rx.target = (0.5 - (e.clientY - r.top) / r.height) * 20;
      hovering = true;
    });
    card.addEventListener("pointerleave", () => {
      rx.target = 0;
      ry.target = 0;
      hovering = false;
    });
  }
  let lastTilt = "";
  if (rx && ry) {
    Ticker.add({
      active: () => seen.visible && !compact && (hovering || Motion.live || !rx.settled || !ry.settled),
      write() {
        if (!FINE_POINTER && Motion.live) {
          ry.target = Motion.x * 14;
          rx.target = -Motion.y * 14;
        }
        const t = `rotateX(${rx.x.toFixed(2)}deg) rotateY(${ry.x.toFixed(2)}deg)`;
        if (t !== lastTilt) {
          card.style.transform = t;
          lastTilt = t;
        }
      },
    });
  }

  // lifting the QR (phones)
  const svg = qr.querySelector("svg");
  if (svg) big.append(svg.cloneNode(true));
  const lx = motion ? Spring.ratio(170, 0.82, 0, 0.1) : null;
  const ly = motion ? Spring.ratio(170, 0.82, 0, 0.1) : null;
  const ls = motion ? Spring.ratio(170, 0.82, 1, 0.0005) : null;
  const lv = motion ? Spring.critical(170, 0, 0.002) : null;
  let up = false;
  let animating = false;
  let lastLift = "";

  const fromCard = (): void => {
    if (!lx || !ly || !ls) return;
    const a = qr.getBoundingClientRect();
    const b = big.getBoundingClientRect();
    lx.target = a.left + a.width / 2 - (b.left + b.width / 2);
    ly.target = a.top + a.height / 2 - (b.top + b.height / 2);
    ls.target = a.width / b.width;
  };
  const open = (): void => {
    up = true;
    lift.hidden = false;
    card.classList.add("is-lifted");
    if (lx && ly && ls && lv) {
      fromCard();
      lx.snap();
      ly.snap();
      ls.snap();
      lv.set(0);
      lx.target = 0;
      ly.target = 0;
      ls.target = 1;
      lv.target = 1;
      animating = true;
    } else finishLift();
    lift.focus({ preventScroll: true });
  };
  const close = (): void => {
    if (!up) return;
    up = false;
    if (lv) {
      fromCard();
      lv.target = 0;
      animating = true;
    } else finishLift();
    card.focus({ preventScroll: true });
  };
  function finishLift(): void {
    if (up) {
      big.style.transform = "";
      veil.style.opacity = "1";
    } else {
      lift.hidden = true;
      card.classList.remove("is-lifted");
    }
  }
  card.addEventListener("click", (e) => {
    if (!compact) return; // wide screens: the card is a link to the map
    e.preventDefault();
    open();
  });
  lift.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  Ticker.add({
    active: () => animating,
    write() {
      if (!lx || !ly || !ls || !lv) return;
      const t = `translate3d(${lx.x.toFixed(1)}px, ${ly.x.toFixed(1)}px, 0) scale(${ls.x.toFixed(4)})`;
      if (t !== lastLift) {
        big.style.transform = t;
        lastLift = t;
      }
      veil.style.opacity = lv.x.toFixed(3);
      if (lx.settled && ly.settled && ls.settled && lv.settled) {
        animating = false;
        lastLift = "";
        finishLift();
      }
    },
  });
}
