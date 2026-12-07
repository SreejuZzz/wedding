import { clamp } from "../core/env";
import { Geometry, type Rect } from "../core/geometry";
import { Frame } from "../core/ticker";
import { flatten } from "./flatten";

/**
 * A live copy of the page for the lens: a real drop on glass magnifies what is under it, text included.
 *
 * The copy is built once, under the loader. To keep it light and never flash:
 * - nothing inside it is a layer: animated transforms are copied as flat 2-D ones (3-D turns become
 *   foreshortening, translate3d becomes translate), and will-change and backdrop blur are off in the copy;
 * - it is kept in step with the page by a MutationObserver, but a changed element is only copied when its
 *   part of the page is near the lens; the rest waits until the lens gets there;
 * - the two sticky elements are positioned by hand (a copy that does not scroll cannot stick).
 */
export interface Mirror {
  page: HTMLElement;
  fixed: HTMLElement;
  /** Points the copy at the page under (cx, cy) in viewport px, magnified `m` times, centred in a box of `side`. */
  aim(cx: number, cy: number, m: number, side: number): void;
}

interface Entry {
  clone: Node;
  /** which part of the page it belongs to (an index into `parts`), or -1 for the fixed bars */
  part: number;
}

interface Sticky {
  original: HTMLElement;
  clone: HTMLElement;
  top: number;
  natural: number;
  limit: number;
  on: boolean;
  /** the offset last applied ("" = none yet) */
  last: string;
}

const STICKY = [".duo-stage", ".programme-intro"];
const SYNCED = ["style", "class", "hidden", "src", "alt", "datetime", "aria-label"];

function flatStyle(style: string): string {
  return style.includes("transform") ? style.replace(/transform:\s*([^;]+)/, (_, t: string) => `transform: ${flatten(t)}`) : style;
}

/** What every copy shares: the page's blocks, its parts, and one MutationObserver feeding all the copies. */
interface Hub {
  main: Element | null;
  blocks: HTMLElement[];
  bars: HTMLElement[];
  parts: HTMLElement[];
  listeners: ((records: MutationRecord[]) => void)[];
}

/** One live copy of the page per lens (every drop on the glass is a lens), all fed by a single observer. */
export function createMirrors(lenses: HTMLElement[]): Mirror[] {
  const main = document.querySelector("body > main");
  const blocks = [document.querySelector("body > header"), document.querySelector("body > .marquee"), main, document.querySelector("body > footer")].filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  const bars = [document.getElementById("nav"), document.getElementById("dock")].filter((el): el is HTMLElement => el !== null);
  // the parts of the page, for deciding what is near a lens: the hero, the marquee, each section, the footer
  const parts: HTMLElement[] = [];
  for (const b of blocks) {
    if (b === main) for (const s of b.children) parts.push(Geometry.track(s as HTMLElement));
    else parts.push(Geometry.track(b));
  }
  const hub: Hub = { main, blocks, bars, parts, listeners: [] };
  const mirrors = lenses.map((lens) => createMirror(lens, hub));
  const observer = new MutationObserver((records) => {
    for (const listen of hub.listeners) listen(records);
  });
  for (const root of [...blocks, ...bars]) {
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: SYNCED });
  }
  return mirrors;
}

function createMirror(lens: HTMLElement, hub: Hub): Mirror {
  const page = document.createElement("div");
  page.className = "lens-page";
  const fixed = document.createElement("div");
  fixed.className = "lens-fixed";
  lens.append(page, fixed);
  const { main, blocks, bars, parts } = hub;

  const map = new WeakMap<Node, Entry>();
  const partOf = (el: Node): number => {
    for (let i = 0; i < parts.length; i++) if (parts[i]?.contains(el)) return i;
    return -1;
  };
  /** Records original → copy for a subtree, stripping ids (getElementById must never find a copy). */
  const pair = (original: Node, clone: Node, part: number): void => {
    map.set(original, { clone, part });
    if (clone instanceof HTMLElement) {
      clone.removeAttribute("id");
      if (clone.hasAttribute("style")) clone.setAttribute("style", flatStyle(clone.getAttribute("style") ?? ""));
    }
    const a = original.childNodes;
    const b = clone.childNodes;
    for (let i = 0; i < a.length; i++) {
      const o = a[i];
      const c = b[i];
      if (o && c) pair(o, c, part);
    }
  };

  for (const b of blocks) {
    const copy = b.cloneNode(true);
    page.append(copy);
    if (b === main) {
      map.set(b, { clone: copy, part: -1 });
      const a = b.childNodes;
      for (let i = 0; i < a.length; i++) {
        const o = a[i];
        const c = copy.childNodes[i];
        if (o && c) pair(o, c, partOf(o));
      }
    } else pair(b, copy, partOf(b));
  }
  for (const bar of bars) {
    const copy = bar.cloneNode(true);
    fixed.append(copy);
    pair(bar, copy, -1);
  }

  // what changed on the page, waiting to be copied
  const dirty = new Set<Node>();
  const reshaped = new Set<Node>();
  // changes that move things around (a class, hidden, a size) reach the copy at once, wherever they are: the
  // copy must keep the page's layout. Motion (transforms, opacity, the light) waits until the lens is near.
  const urgent = new Set<Node>();
  const LAYOUT = /(^|;)\s*(height|width|min-height|display|top|left|margin|padding|--desk-h)\s*:/;
  hub.listeners.push((records) => {
    for (const r of records) {
      if (r.type === "childList") reshaped.add(r.target);
      else if (r.type === "attributes" && (r.attributeName !== "style" || LAYOUT.test((r.target as Element).getAttribute("style") ?? ""))) urgent.add(r.target);
      else dirty.add(r.target);
    }
  });

  /** Copies the synced attributes (or text); true when the copy's style attribute was rewritten. */
  const copyNode = (original: Node, entry: Entry): boolean => {
    let styled = false;
    if (original instanceof Element && entry.clone instanceof Element) {
      for (const name of SYNCED) {
        const v = original.getAttribute(name);
        const want = v !== null && name === "style" ? flatStyle(v) : v;
        if (want === entry.clone.getAttribute(name)) continue; // an unchanged attribute set again still restyles
        if (want === null) entry.clone.removeAttribute(name);
        else entry.clone.setAttribute(name, want);
        if (name === "style") styled = true;
      }
    } else if (original instanceof CharacterData && entry.clone instanceof CharacterData && entry.clone.data !== original.data) {
      entry.clone.data = original.data;
    }
    return styled;
  };
  const rebuild = (original: Node, entry: Entry): void => {
    const copy = original.cloneNode(true);
    entry.clone.parentNode?.replaceChild(copy, entry.clone);
    pair(original, copy, entry.part);
  };

  const near = (part: number, top: number, bottom: number): boolean => {
    if (part < 0) return true;
    const r: Rect | null = Geometry.get(parts[part] as HTMLElement);
    return !r || (r.top < bottom && r.top + r.height > top);
  };

  // sticky elements: where they would stick, measured on the copy (which never sticks)
  const stickies: Sticky[] = [];
  for (const sel of STICKY) {
    const original = document.querySelector<HTMLElement>(sel);
    const entry = original ? map.get(original) : undefined;
    if (original && entry?.clone instanceof HTMLElement) stickies.push({ original, clone: entry.clone, top: 0, natural: 0, limit: 0, on: false, last: "" });
  }
  const offsetTop = (el: HTMLElement): number => {
    let y = 0;
    let n: HTMLElement | null = el;
    while (n && n !== page) {
      y += n.offsetTop;
      n = n.offsetParent as HTMLElement | null;
    }
    return y;
  };
  const measureSticky = (): void => {
    for (const s of stickies) {
      const cs = getComputedStyle(s.original);
      s.on = cs.position === "sticky";
      s.top = parseFloat(cs.top) || 0;
      const parent = s.clone.parentElement;
      // offsetTop ignores the `translate` we stick it with, so this is always the unstuck position
      s.natural = offsetTop(s.clone);
      s.limit = parent ? offsetTop(parent) + parent.offsetHeight - s.clone.offsetHeight : s.natural;
    }
  };
  // the copy is laid out at the page's own width, so it wraps exactly like the page
  const size = (): void => {
    page.style.width = `${document.documentElement.clientWidth}px`;
    fixed.style.width = `${document.documentElement.clientWidth}px`;
    fixed.style.height = `${window.innerHeight}px`;
  };
  size();
  window.addEventListener("resize", size);
  new ResizeObserver(measureSticky).observe(page);
  measureSticky();

  // parts far from the lens are not painted (visibility: hidden keeps their layout), so the copy's layer
  // stays small; the part the lens is over, and the ones next to it, always are
  const copies = parts.map((p) => {
    const c = map.get(p)?.clone;
    return c instanceof HTMLElement ? c : null;
  });
  const shown = parts.map(() => true);
  /** A rewritten style attribute drops a sticky copy's offset and a part's visibility: apply them again. */
  const restyled = (clone: Node): void => {
    for (const s of stickies) if (s.clone === clone) s.last = "";
    const part = copies.indexOf(clone as HTMLElement);
    if (part >= 0) shown[part] = true;
  };
  let lastPage = "";
  let lastFixed = "";
  return {
    page,
    fixed,
    aim(cx, cy, m, side) {
      const half = side / (2 * m);
      const top = Frame.scrollY + cy - half - 200;
      const bottom = Frame.scrollY + cy + half + 200;
      for (const node of urgent) {
        const entry = map.get(node);
        if (entry && copyNode(node, entry)) restyled(entry.clone);
        dirty.delete(node);
      }
      urgent.clear();
      for (const node of reshaped) {
        const entry = map.get(node);
        if (!entry) reshaped.delete(node);
        else if (near(entry.part, top, bottom)) {
          rebuild(node, entry);
          reshaped.delete(node);
        }
      }
      for (const node of dirty) {
        const entry = map.get(node);
        if (!entry) dirty.delete(node);
        else if (near(entry.part, top, bottom)) {
          dirty.delete(node);
          if (copyNode(node, entry)) restyled(entry.clone);
        }
      }
      const reach = Frame.vh * 0.75;
      for (let i = 0; i < parts.length; i++) {
        const want = near(i, Frame.scrollY + cy - reach, Frame.scrollY + cy + reach);
        const copy = copies[i];
        if (copy && want !== shown[i]) {
          copy.style.visibility = want ? "" : "hidden";
          shown[i] = want;
        }
      }
      for (const s of stickies) {
        const off = s.on ? clamp(Frame.scrollY + s.top - s.natural, 0, Math.max(0, s.limit - s.natural)) : 0;
        const t = `0px ${off.toFixed(1)}px`;
        if (t !== s.last) {
          s.clone.style.translate = t;
          s.last = t;
        }
      }
      const tp = `translate(${(side / 2 - m * (cx + Frame.scrollX)).toFixed(2)}px, ${(side / 2 - m * (cy + Frame.scrollY)).toFixed(2)}px) scale(${m})`;
      if (tp !== lastPage) {
        page.style.transform = tp;
        lastPage = tp;
      }
      const tf = `translate(${(side / 2 - m * cx).toFixed(2)}px, ${(side / 2 - m * cy).toFixed(2)}px) scale(${m})`;
      if (tf !== lastFixed) {
        fixed.style.transform = tf;
        lastFixed = tf;
      }
    },
  };
}
