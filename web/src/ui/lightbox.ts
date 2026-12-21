import { $, $as } from "../core/env";
import { physics, Spring } from "../core/physics";
import { Ticker } from "../core/ticker";

/** A print opens in a dialog: the photo flies from where the print lies to the centre on springs. */
export function initLightbox(motion: boolean): (print: HTMLElement) => void {
  const dialog = $as("lightbox", HTMLDialogElement);
  const img = $as("lightbox-img", HTMLImageElement);
  // the flight needs the physics; without it (or with reduced motion) the photo simply appears
  const fly = motion && physics.ready;
  const x = fly ? Spring.ratio(140, 0.82, 0, 0.1) : null;
  const y = fly ? Spring.ratio(140, 0.82, 0, 0.1) : null;
  const s = fly ? Spring.ratio(140, 0.82, 1, 0.0005) : null;
  let flying = false;
  /** waiting for the full photo, to measure where it will sit */
  let pending = false;
  /** when the wait began: past GIVE_UP (a slow network) the photo just shows, loading in place */
  let since = 0;
  const GIVE_UP = 2500;
  let from: DOMRect | null = null;
  let last = "";

  $("lightbox-close").addEventListener("click", () => dialog.close());
  // a click on the backdrop (outside the photo and the button) closes it
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    flying = false;
    pending = false;
    img.style.transform = "";
  });

  /** Where the photo will sit, from its layout box: it waits at scale(0), so its on-screen box has no size (only its centre). */
  const place = (): boolean => {
    if (!from || !x || !y || !s) return true;
    const to = img.getBoundingClientRect();
    const width = img.offsetWidth;
    if (width === 0) return false;
    // start exactly over the print, then let the springs bring it home
    x.set(from.left + from.width / 2 - (to.left + to.width / 2));
    y.set(from.top + from.height / 2 - (to.top + to.height / 2));
    s.set(from.width / width);
    x.target = 0;
    y.target = 0;
    s.target = 1;
    flying = true;
    return true;
  };
  /** Shows the photo where it is, without a flight. */
  const settle = (): void => {
    pending = false;
    flying = false;
    img.style.transform = "";
    last = "";
  };
  // a photo that fails to load must not stay hidden at scale(0)
  img.addEventListener("error", () => {
    if (pending) settle();
  });

  Ticker.add({
    active: () => flying || pending,
    read() {
      if (!pending) return;
      if (img.complete && img.naturalWidth > 0 && place()) pending = false;
      else if (performance.now() - since > GIVE_UP) settle();
    },
    write() {
      if (!flying || !x || !y || !s) return;
      const t = `translate3d(${x.x.toFixed(1)}px, ${y.x.toFixed(1)}px, 0) scale(${s.x.toFixed(4)})`;
      if (t !== last) {
        img.style.transform = t;
        last = t;
      }
      if (x.settled && y.settled && s.settled) {
        flying = false;
        img.style.transform = "";
        last = "";
      }
    },
  });

  return (print: HTMLElement) => {
    const thumb = print.querySelector("img");
    const full = print.dataset.full;
    if (!full || !thumb) return;
    from = thumb.getBoundingClientRect();
    img.alt = thumb.alt;
    img.src = full;
    dialog.showModal();
    if (!fly) return;
    img.style.transform = "scale(0)";
    pending = true;
    since = performance.now();
  };
}
