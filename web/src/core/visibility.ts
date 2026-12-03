/** True while the element is on, or within `margin` of, the screen (IntersectionObserver, no per-frame reads). */
export interface Seen {
  visible: boolean;
}

export function watch(el: Element, margin = "150px 0px"): Seen {
  const state: Seen = { visible: false };
  new IntersectionObserver(
    (entries) => {
      for (const e of entries) state.visible = e.isIntersecting;
    },
    { rootMargin: margin },
  ).observe(el);
  return state;
}
