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

  const place = (): void => {
    if (!from || !x || !y || !s) return;
    const to = img.getBoundingClientRect();
    if (to.width === 0) return;
    // start exactly over the print, then let the springs bring it home
    x.set(from.left + from.width / 2 - (to.left + to.width / 2));
    y.set(from.top + from.height / 2 - (to.top + to.height / 2));
    s.set(from.width / to.width);
    x.target = 0;
    y.target = 0;
    s.target = 1;
    flying = true;
  };

  Ticker.add({
    active: () => flying || pending,
    read() {
      if (pending && img.complete && img.naturalWidth > 0) {
        pending = false;
        place();
      }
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
  };
}
