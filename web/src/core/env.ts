/** What the device can do and what the guest asked for. Read once at start; media queries notify on change. */
export const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const FINE_POINTER = matchMedia("(hover: hover) and (pointer: fine)").matches;

/** Calls `fn` now and whenever the query's answer changes (never polled per frame). */
export function media(query: string, fn: (matches: boolean) => void): () => boolean {
  const mq = matchMedia(query);
  fn(mq.matches);
  mq.addEventListener("change", () => fn(mq.matches));
  return () => mq.matches;
}

export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return el;
}

/** The element with this id, checked to be of the given kind (e.g. HTMLCanvasElement). */
export function $as<T extends HTMLElement>(id: string, kind: new () => T): T {
  const el = $(id);
  if (!(el instanceof kind)) throw new Error(`#${id} is not a ${kind.name}`);
  return el;
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0 → 1 as x goes from a to b (clamped). */
export const span = (x: number, a: number, b: number): number => (b === a ? (x >= b ? 1 : 0) : clamp((x - a) / (b - a), 0, 1));
/** Smooth ease for mapping progress to positions (a curve, not a motion: the motion itself always comes from springs). */
export const ease = (t: number): number => t * t * (3 - 2 * t);
