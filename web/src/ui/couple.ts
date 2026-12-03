import { $, clamp, ease, lerp, span } from "../core/env";
import { Geometry } from "../core/geometry";
import { Spring } from "../core/physics";
import { Pointer } from "../core/pointer";
import { Frame, Ticker } from "../core/ticker";

/**
 * "Him", "Her", "Us": a pinned scroll story. The two portraits start apart, turned toward each other in 3-D;
 * as you scroll they glide to the centre, straighten and grow to the size of the "together" card, landing
 * almost on top of each other, and dissolve completely as the together card fades up in their place.
 * Each figure follows the scroll through its own spring (different masses, so each arrives with its own
 * inertia). The story only moves forward: once they are together they stay together. Once merged and the
 * page is at rest, the long pinned track shrinks to one screen, and the scroll position moves by exactly
 * the height removed above the viewport, so nothing on screen moves and scrolling back up takes no time.
 */
export function initCouple(motion: boolean): void {
  const section = $("couple");
  const track = Geometry.track($("duo-track"));
  const stage = $("duo-stage");
  const groom = $("duo-groom");
  const bride = $("duo-bride");
  const together = $("duo-together");
  const bar = $("duo-progress");
  const word = (el: HTMLElement): HTMLElement => el.querySelector(".duo-word") as HTMLElement;
  const caption = (el: HTMLElement): HTMLElement => el.querySelector("figcaption") as HTMLElement;
  const parts = {
    g: { el: groom, word: word(groom), caption: caption(groom), last: "" },
    b: { el: bride, word: word(bride), caption: caption(bride), last: "" },
  };
  const tParts = { word: word(together), caption: caption(together), last: "" };

  let cardWidth = groom.offsetWidth;
  let merged = false;
  new ResizeObserver(() => {
    cardWidth = groom.offsetWidth;
    if (merged) render(1, 1, 1, 1);
  }).observe(groom);

  function portrait(p: (typeof parts)["g"], q: number, side: number, startX: number, endScale: number): void {
    // "Him" / "Her" and the names leave first, so nothing written overlaps while the cards meet
    const early = (1 - ease(span(q, 0.28, 0.48))).toFixed(3);
    p.caption.style.opacity = early;
    p.word.style.opacity = early;
    const move = ease(span(q, 0.04, 0.6));
    const fade = ease(span(q, 0.44, 0.72));
    const x = side * lerp(startX, cardWidth * 0.07, move);
    const turn = lerp(34, 0, move);
    const roll = lerp(8, 0, move);
    const depth = lerp(-160, 0, move);
    const scale = lerp(1, endScale * 0.97, move);
    const t = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, 0, ${depth.toFixed(1)}px) rotateY(${(-side * turn).toFixed(2)}deg) rotateZ(${(side * roll).toFixed(2)}deg) scale(${scale.toFixed(4)})`;
    if (t !== p.last) {
      p.el.style.transform = t;
      p.last = t;
    }
    // fully faded cards stay painted (at opacity 0, on their own layers): hiding them would rebuild the layers on screen
    p.el.style.opacity = (1 - fade).toFixed(3);
  }

  function render(g: number, b: number, t: number, progress: number): void {
    const vw = Frame.vw;
    const narrow = vw < 760;
    const startX = Math.min(vw * (narrow ? 0.24 : 0.3), 560);
    const endScale = narrow ? 1.22 : 1.12;
    portrait(parts.g, g, -1, startX, endScale);
    portrait(parts.b, b, 1, startX, endScale);
    const reveal = ease(span(t, 0.46, 0.8));
    together.style.opacity = reveal.toFixed(3);
    tParts.caption.style.opacity = ease(span(t, 0.64, 0.86)).toFixed(3);
    tParts.word.style.opacity = ease(span(t, 0.56, 0.82)).toFixed(3);
    const tt = `translate(-50%, -50%) translate3d(0, ${lerp(12, 0, reveal).toFixed(1)}px, ${lerp(-60, 0, reveal).toFixed(1)}px) scale(${lerp(endScale * 0.95, endScale, reveal).toFixed(4)})`;
    if (tt !== tParts.last) {
      together.style.transform = tt;
      tParts.last = tt;
    }
    bar.style.transform = `scaleX(${clamp(progress, 0, 1).toFixed(4)})`;
  }

  if (!motion) {
    section.classList.add("is-static");
    for (const el of [groom, bride, together]) el.style.transform = "none";
    return;
  }

  render(0, 0, 0, 0);
  const springs = { g: new Spring(60, 14, 0, 0.0005), b: new Spring(46, 12.5, 0, 0.0005), t: new Spring(80, 17, 0, 0.0005), bar: new Spring(220, 30, 0, 0.0005) };
  const all = Object.values(springs);
  let reached = 0;
  let still = 0;
  let lastKey = -1;

  // shrinks the finished story to one screen without moving anything on screen
  function collapse(): void {
    const y0 = window.scrollY;
    const r = track.getBoundingClientRect();
    const top = r.top + y0;
    const removed = r.height - stage.offsetHeight;
    merged = true;
    section.classList.add("is-merged");
    render(1, 1, 1, 1);
    window.scrollTo({ top: y0 - clamp(y0 - top, 0, removed), behavior: "instant" });
    Ticker.rebase(window.scrollY);
    Geometry.measure();
    job.done = true;
  }

  const job = Ticker.add({
    read(dt: number) {
      const resting = reached === 1 && all.every((s) => s.settled) && Math.abs(Frame.speed) < 2 && !(Pointer.active && Pointer.touch);
      still = resting ? still + dt : 0;
      if (still > 0.3) collapse();
    },
    write() {
      const r = Geometry.get(track);
      if (!r || merged) return;
      reached = Math.max(reached, span(Frame.scrollY - r.top, 0, r.height - Frame.vh));
      if (reached > 0.9) reached = 1; // the last tenth only fills the bar: from there the story completes itself
      // far off screen (a jump from the menu) there is nothing to watch, so the springs just arrive
      const offstage = Frame.scrollY + Frame.vh < r.top - 200 || Frame.scrollY > r.top + r.height + 200;
      for (const s of all) {
        s.target = reached;
        if (offstage) s.snap();
      }
      const key = Math.round(springs.g.x * 4000) + Math.round(springs.b.x * 4000) * 7 + Math.round(springs.t.x * 4000) * 13 + Math.round(springs.bar.x * 4000) * 17;
      if (key === lastKey) return;
      lastKey = key;
      render(springs.g.x, springs.b.x, springs.t.x, springs.bar.x);
    },
  });
}
