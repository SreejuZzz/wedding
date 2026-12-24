import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { DESKTOP, MAPS_URL, open, PHONE, scrollToId, watchErrors } from "./helpers";

/** The open viewer's photo: its on-screen width once it has flown in (0 while it waits at scale(0)). */
const shownWidth = (page: Page): Promise<number> => page.evaluate(() => document.getElementById("lightbox-img")!.getBoundingClientRect().width);

type Touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => Promise<void>;

/** Raw touch input (Playwright's own tap cannot drag). */
async function toucher(page: import("@playwright/test").Page): Promise<Touch> {
  const cdp = await page.context().newCDPSession(page);
  return async (type, x, y) => {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  };
}

/** Centres of the drops on screen (each drop is a canvas moved into place; spare ones wait off screen). */
async function visibleDrops(page: import("@playwright/test").Page): Promise<Array<{ x: number; y: number }>> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".drop")]
      .filter((c) => !c.style.transform.includes("-9999"))
      .map((c) => {
        const r = c.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }),
  );
}

/** Layers (that draw) added while `act` runs, by element name. */
async function layersAddedDuring(page: import("@playwright/test").Page, act: () => Promise<void>): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  let layers: Array<{ layerId: string; drawsContent: boolean; backendNodeId?: number }> = [];
  cdp.on("LayerTree.layerTreeDidChange", (e) => {
    if (e.layers) layers = e.layers;
  });
  await cdp.send("LayerTree.enable");
  await page.waitForTimeout(400);
  const before = new Set(layers.filter((l) => l.drawsContent).map((l) => l.layerId));
  await act();
  await page.waitForTimeout(300);
  const added = layers.filter((l) => l.drawsContent && !before.has(l.layerId));
  return Promise.all(added.map(async (l) => (l.backendNodeId ? (await cdp.send("DOM.describeNode", { backendNodeId: l.backendNodeId })).node.localName : "?")));
}

/**
 * Hides the page behind a plain colour, leaving only the glass layer (the light on the drops and bubbles), so
 * what the drop itself adds can be measured on screen. The drops keep moving; the page is not restored.
 */
async function isolateGlass(page: Page, colour: string): Promise<void> {
  await page.evaluate((c) => {
    document.documentElement.style.background = c;
    document.body.style.background = c;
    for (const el of [...document.body.children]) if (el instanceof HTMLElement && !el.classList.contains("glass-fx")) el.style.visibility = "hidden";
  }, colour);
  await page.waitForTimeout(200);
}

/** A screenshot of the square of half-side `half` (CSS px) around (x, y), decoded: luminance per CSS-px sample. */
async function around(page: Page, x: number, y: number, half: number): Promise<{ at: (dx: number, dy: number) => number; scale: number; size: number; data: Buffer }> {
  const shot = PNG.sync.read(await page.screenshot({ clip: { x: x - half, y: y - half, width: half * 2, height: half * 2 } }));
  const scale = shot.width / (half * 2);
  const at = (dx: number, dy: number): number => {
    const px = Math.min(shot.width - 1, Math.max(0, Math.round((dx + half) * scale)));
    const py = Math.min(shot.height - 1, Math.max(0, Math.round((dy + half) * scale)));
    const k = (py * shot.width + px) * 4;
    return 0.2126 * (shot.data[k] ?? 0) + 0.7152 * (shot.data[k + 1] ?? 0) + 0.0722 * (shot.data[k + 2] ?? 0);
  };
  return { at, scale, size: shot.width, data: shot.data };
}

/**
 * Where the window's glint is on the drop, relative to its centre (CSS px), with the page hidden behind black.
 * It lies where the surface normal halves the angle between the light and the eye: well inside the steep rim
 * (the rim itself mirrors the screen around the drop, so it is left out).
 */
async function glint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const half = 40;
  const s = await around(page, x, y, half);
  const cx = 0;
  const cy = 0;
  let best = -1;
  let bx = 0;
  let by = 0;
  for (let dy = -34; dy <= 34; dy += 0.5) {
    for (let dx = -34; dx <= 34; dx += 0.5) {
      if (Math.hypot(dx, dy) > 24) continue;
      const v = s.at(cx + dx, cy + dy);
      if (v > best) {
        best = v;
        bx = dx;
        by = dy;
      }
    }
  }
  return { x: bx, y: by };
}

/**
 * Scrolls the whole page and returns every layer that was added or removed on the way. Checked on phones, where
 * a layer appearing on screen flashes (Android paints new layers late). Desktop Chrome culls content a few
 * thousand pixels off screen and re-adds it on approach, far from view, so it is not checked there.
 */
async function layerChurn(page: import("@playwright/test").Page): Promise<string[]> {
  await page.waitForTimeout(1500); // the names have risen
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  const seen = new Set<string>();
  const changes: string[] = [];
  let first = true;
  cdp.on("LayerTree.layerTreeDidChange", (e) => {
    if (!e.layers) return;
    const ids = new Set(e.layers.filter((l) => l.drawsContent).map((l) => l.layerId));
    if (first) {
      for (const id of ids) seen.add(id);
      first = false;
      return;
    }
    for (const id of ids) if (!seen.has(id)) changes.push(`added ${id}`);
    for (const id of seen) if (!ids.has(id)) changes.push(`removed ${id}`);
    seen.clear();
    for (const id of ids) seen.add(id);
  });
  await cdp.send("LayerTree.enable");
  await page.waitForTimeout(300);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 300) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(1500); // includes the couple collapse
  return changes;
}

test.describe("phone", () => {
  test.use(PHONE);

  test("the QR code lifts to the centre, decodes to the venue pin, and goes back", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await scrollToId(page, "venue", 40);
    await page.waitForTimeout(500);
    await page.locator("#qr-card").tap();
    await page.waitForTimeout(1200);
    await expect(page.locator("#qr-lift")).toBeVisible();
    const png = PNG.sync.read(await page.locator("#qr-big").screenshot());
    expect(jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data).toBe(MAPS_URL);
    await page.locator("#qr-lift").tap();
    await page.waitForTimeout(1200);
    await expect(page.locator("#qr-lift")).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the drop can be carried, and its lens shows the page under it, magnified", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await page.waitForFunction(() => document.documentElement.classList.contains("has-drop"), null, { timeout: 8000 });
    await scrollToId(page, "invitation", 150);
    await page.waitForTimeout(400);
    const touch = await toucher(page);
    const [drop] = await visibleDrops(page);
    expect(drop).toBeDefined();
    if (!drop) return;
    // carry it over the invitation's statement (it rides 100 px above the finger)
    const text = await page.locator("#invite-title").boundingBox();
    if (!text) return;
    const goal = { x: text.x + text.width * 0.35, y: text.y + text.height * 0.45 };
    await touch("touchStart", drop.x, drop.y);
    for (let i = 1; i <= 30; i++) {
      await touch("touchMove", drop.x + ((goal.x - drop.x) * i) / 30, drop.y + ((goal.y + 100 - drop.y) * i) / 30);
      await page.waitForTimeout(30);
    }
    await touch("touchEnd", 0, 0);
    await page.waitForTimeout(800);
    const [moved] = await visibleDrops(page);
    // released while still moving, it slides a little before the glass grips it
    expect(moved && Math.hypot(moved.x - goal.x, moved.y - goal.y)).toBeLessThan(30);
    // the page behind the drop is bent by the drop's own displacement filter, riding with the drop
    const bend = await page.evaluate(async () => {
      const el = document.querySelector<HTMLElement>(".drop-bend")!;
      const drop = document.querySelector<HTMLElement>(".drop")!;
      const image = document.querySelector("#drop-bend-0 feImage")!;
      const displace = document.querySelector("#drop-bend-0 feDisplacementMap")!;
      for (let i = 0; i < 50 && !image.getAttribute("href"); i++) await new Promise((r) => setTimeout(r, 50));
      const box = el.getBoundingClientRect();
      return {
        filter: el.style.getPropertyValue("backdrop-filter"),
        same: el.style.transform === drop.style.transform,
        map: image.getAttribute("href") ?? "",
        scale: Number(displace.getAttribute("scale")),
        cx: box.x + box.width / 2,
        cy: box.y + box.height / 2,
      };
    });
    expect(bend.filter).toContain("#drop-bend-0");
    expect(bend.same).toBe(true);
    expect(bend.map).toMatch(/^blob:/);
    expect(bend.scale).toBeGreaterThan(4);
    const aim = { cx: bend.cx, cy: bend.cy };
    // and it shows that text: dark ink inside the drop
    const png = PNG.sync.read(await page.screenshot({ clip: { x: aim.cx - 22, y: aim.cy - 22, width: 44, height: 44 } }));
    let ink = 0;
    for (let i = 0; i < png.data.length; i += 4) if ((png.data[i] ?? 255) + (png.data[i + 1] ?? 255) + (png.data[i + 2] ?? 255) < 240) ink++;
    expect(ink / (png.data.length / 4)).toBeGreaterThan(0.04);
    expect(errors).toEqual([]);
  });

  test("a hard flick breaks the drop, and drops that touch merge back into one", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await page.waitForFunction(() => document.documentElement.classList.contains("has-drop"), null, { timeout: 8000 });
    const touch = await toucher(page);
    const [drop] = await visibleDrops(page);
    if (!drop) throw new Error("no drop");
    await touch("touchStart", drop.x, drop.y);
    for (let i = 1; i <= 6; i++) {
      await touch("touchMove", drop.x - i * 3, drop.y + 100 - i * 4);
      await page.waitForTimeout(16);
    }
    // a sharp flick: three big steps with no pause (a real flick is 2000–5000 px/s; this is faster)
    const added = await layersAddedDuring(page, async () => {
      for (let i = 1; i <= 3; i++) await touch("touchMove", drop.x - 18 - i * 50, drop.y + 76 - i * 190);
      await touch("touchEnd", 0, 0);
      await page.waitForTimeout(1200);
    });
    expect((await visibleDrops(page)).length).toBeGreaterThan(1);
    // the pieces' canvases and refraction elements were there all along: splitting adds no layer
    expect(added).toEqual([]);
    // every piece bends the page behind it through a map made for its own size
    await page.waitForTimeout(300);
    const pieces = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".drop-bend")]
        .map((el, i) => ({ el, i }))
        .filter(({ el }) => !el.style.transform.includes("-9999"))
        .map(({ el, i }) => {
          const drop = document.querySelector<HTMLElement>(`.drop[data-drop="${i}"]`)!;
          return {
            same: el.style.transform === drop.style.transform,
            map: document.querySelector(`#drop-bend-${i} feImage`)!.getAttribute("href") ?? "",
            scale: Number(document.querySelector(`#drop-bend-${i} feDisplacementMap`)!.getAttribute("scale")),
          };
        }),
    );
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) {
      expect(p.same).toBe(true);
      expect(p.map).toMatch(/^blob:/);
      expect(p.scale).toBeGreaterThan(2);
    }
    // pieces of different sizes bend differently
    expect(new Set(pieces.map((p) => p.map)).size).toBeGreaterThan(1);
    // carry the drops onto each other until one is left
    for (let k = 0; k < 6; k++) {
      const all = await visibleDrops(page);
      if (all.length < 2) break;
      const [a, b] = all;
      if (!a || !b) break;
      await touch("touchStart", a.x, a.y);
      for (let i = 1; i <= 25; i++) {
        await touch("touchMove", a.x + ((b.x - a.x) * i) / 25, a.y + ((b.y + 100 - a.y) * i) / 25);
        await page.waitForTimeout(30);
      }
      await touch("touchEnd", 0, 0);
      await page.waitForTimeout(600);
    }
    expect((await visibleDrops(page)).length).toBe(1);
    expect(errors).toEqual([]);
  });

  test("tilting the phone slides the drop; its reflections follow the light, and its steep rim is dark", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await page.waitForFunction(() => document.documentElement.classList.contains("has-drop"), null, { timeout: 8000 });
    const orient = (beta: number, gamma: number): Promise<void> =>
      page.evaluate(([b, g]) => {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: b, gamma: g }));
      }, [beta, gamma] as const);
    await orient(10, 0);
    await page.waitForTimeout(400);
    const [start] = await visibleDrops(page);
    if (!start) throw new Error("no drop");
    // on a plain white page: the clear middle lets the page through; the steep rim, where little of the
    // screen's light gets out and the glass reflects instead, is darker
    await isolateGlass(page, "#fff");
    const white = await around(page, start.x, start.y, 40);
    const ring = (lo: number, hi: number): number => {
      let sum = 0;
      let n = 0;
      for (let a = 0; a < Math.PI * 2; a += 0.05) for (let r = lo; r <= hi; r += 0.5) {
        sum += white.at(Math.cos(a) * r, Math.sin(a) * r);
        n++;
      }
      return sum / n;
    };
    const middle = ring(0, 12);
    const rim = ring(29, 33);
    expect(middle).toBeGreaterThan(225);
    expect(rim).toBeLessThan(middle - 15);
    // on black only the reflections are left. A finger holds the drop still (it rides 100 px above the
    // finger and ignores the tilt) while the light is measured: from the top left, its glint is up and left
    // (the page is shown again first: a hidden drop cannot be touched)
    await page.evaluate(() => {
      for (const el of [...document.body.children]) if (el instanceof HTMLElement) el.style.visibility = "";
    });
    const touch = await toucher(page);
    await touch("touchStart", start.x, start.y);
    for (let i = 1; i <= 6; i++) {
      await touch("touchMove", start.x, start.y + i * 4);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(700);
    await isolateGlass(page, "#000");
    const [held] = await visibleDrops(page);
    if (!held) throw new Error("no drop");
    const before = await glint(page, held.x, held.y);
    expect(before.x).toBeLessThan(-2);
    expect(before.y).toBeLessThan(-2);
    // tip the phone to the left by 30°: the light swings left, and the glint with it
    await orient(10, -30);
    // the tilt pulls the held drop a little against the finger's spring: measured once it is at rest there
    // (the tilt's baseline drifts back only slowly, τ = 4 s)
    await page.waitForTimeout(900);
    const [still] = await visibleDrops(page);
    if (!still) throw new Error("no drop");
    const after = await glint(page, still.x, still.y);
    expect(after.x).toBeLessThan(before.x - 2);
    // let go: the glass slopes down to the left, and the drop slides
    await touch("touchEnd", 0, 0);
    await page.waitForTimeout(900);
    const [end] = await visibleDrops(page);
    expect(end && still.x - end.x).toBeGreaterThan(20);
    expect(errors).toEqual([]);
  });

  test("soap bubbles drift in, a finger pops one, and the burst adds no layer", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await expect(page.locator("canvas.glass-fx")).toHaveCount(1);
    // they come in on the breeze within a few seconds
    await expect.poll(() => page.evaluate(() => (window.wedBubbles?.() ?? []).filter(([x, y, r]) => x > r && x < innerWidth - r && y > r && y < innerHeight - r).length), { timeout: 15000 }).toBeGreaterThan(0);
    const before = await page.evaluate(() => (window.wedBubbles?.() ?? []).length);
    const added = await layersAddedDuring(page, async () => {
      // a fingertip on one (the event a tap starts with, where the bubble is at that moment)
      const hit = await page.evaluate(() => {
        const b = (window.wedBubbles?.() ?? []).find(([x, y, r]) => x > r && x < innerWidth - r && y > r && y < innerHeight - r);
        if (!b) return false;
        window.dispatchEvent(new PointerEvent("pointerdown", { clientX: b[0], clientY: b[1], pointerType: "touch", bubbles: true }));
        return true;
      });
      expect(hit).toBe(true);
      await page.waitForTimeout(400);
    });
    expect(added).toEqual([]);
    expect(await page.evaluate(() => (window.wedBubbles?.() ?? []).length)).toBeLessThan(before + 1);
    expect(errors).toEqual([]);
  });

  test("music starts with the first tap, the sound button pauses it, and it stays paused", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    const pressed = (): Promise<string | null> => page.locator("#sound").getAttribute("aria-pressed");
    expect(await pressed()).toBe("false");
    await page.touchscreen.tap(195, 420);
    await expect.poll(pressed).toBe("true");
    // the bars move with the music
    await expect.poll(() => page.locator("#sound i").first().evaluate((el) => el.style.transform), { timeout: 4000 }).not.toBe("scaleY(0.280)");
    await page.locator("#sound").tap();
    await expect.poll(pressed).toBe("false");
    await page.touchscreen.tap(195, 420);
    await page.waitForTimeout(500);
    expect(await pressed()).toBe("false");
    // and the button brings it back
    await page.locator("#sound").tap();
    await expect.poll(pressed).toBe("true");
    expect(errors).toEqual([]);
  });

  test("the couple merge is one-way and then takes no scroll at all", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    const top = await page.evaluate(() => document.getElementById("couple")!.getBoundingClientRect().top + window.scrollY);
    for (let i = 0; i <= 24; i++) {
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top + (i * 844 * 2) / 24);
      await page.waitForTimeout(40);
    }
    const programmeBefore = await page.evaluate(() => document.getElementById("programme")!.getBoundingClientRect().top);
    await page.waitForFunction(() => document.getElementById("couple")!.classList.contains("is-merged"), null, { timeout: 5000 });
    // the page shrank by two screens, and nothing on screen moved
    const programmeAfter = await page.evaluate(() => document.getElementById("programme")!.getBoundingClientRect().top);
    expect(Math.abs(programmeAfter - programmeBefore)).toBeLessThan(1);
    expect(await page.evaluate(() => document.getElementById("duo-track")!.getBoundingClientRect().height)).toBeLessThan(900);
    // scrolling back up shows them merged
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
    await page.waitForTimeout(300);
    expect(Number(await page.locator("#duo-together").evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.99);
    expect(errors).toEqual([]);
  });

  test("blessings: petals fall, and the shower adds no layer on screen", async ({ page }) => {
    await open(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    let layers: Array<{ layerId: string; drawsContent: boolean; backendNodeId?: number }> = [];
    cdp.on("LayerTree.layerTreeDidChange", (e) => {
      if (e.layers) layers = e.layers;
    });
    await cdp.send("LayerTree.enable");
    await scrollToId(page, "bless-btn", 400);
    await page.waitForTimeout(1200);
    const before = new Set(layers.filter((l) => l.drawsContent).map((l) => l.layerId));
    await page.locator("#bless-btn").tap();
    await page.waitForTimeout(400);
    const added = layers.filter((l) => l.drawsContent && !before.has(l.layerId));
    const names = await Promise.all(
      added.map(async (l) => (l.backendNodeId ? (await cdp.send("DOM.describeNode", { backendNodeId: l.backendNodeId })).node.localName : "?")),
    );
    expect(names).toEqual([]);
    // petals are on the canvas: some pixels are no longer transparent
    const painted = await page.evaluate(() => {
      const c = document.getElementById("petals") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4 * 7) if ((d[i] ?? 0) > 0) n++;
      return n;
    });
    expect(painted).toBeGreaterThan(50);
  });

  test("scrolling the whole page adds and removes no layers", async ({ page }) => {
    await open(page);
    expect(await layerChurn(page)).toEqual([]);
  });

  test("the dock's droplet follows the section on screen and its links scroll there", async ({ page }) => {
    await open(page);
    await page.locator('#dock .dock-row:not(.dock-inverse) a[href="#programme"]').tap();
    // the scroll rides a spring: wait for it to arrive (headless frames are slow), then it must be exact
    await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById("programme")!.getBoundingClientRect().top - 96)), { timeout: 6000 }).toBeLessThan(4);
    const pill = await page.locator("#dock-pill").boundingBox();
    const link = await page.locator('#dock .dock-row:not(.dock-inverse) a[href="#programme"]').boundingBox();
    expect(pill && link && Math.abs(pill.x + pill.width / 2 - (link.x + link.width / 2))).toBeLessThan(3);
  });

  test("a tap on a print opens it and it stays open; a drag does not open it", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await scrollToId(page, "moments", 20);
    await page.waitForTimeout(2500);
    const centre = async (n: number): Promise<[number, number]> => {
      const b = await page.locator("#desk .print").nth(n).boundingBox();
      if (!b) throw new Error("print not laid out");
      return [b.x + b.width / 2, b.y + b.height / 2];
    };
    // a finger tap: the click that follows it must not land on the dialog's backdrop and close it
    const [x, y] = await centre(1);
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(1000);
    await expect(page.locator("#lightbox")).toBeVisible();
    // and the photo itself flies in to full size (it once stayed at scale(0): an empty, washed-out screen)
    await expect.poll(() => shownWidth(page), { timeout: 5000 }).toBeGreaterThan(300);
    await page.locator("#lightbox-close").tap();
    await expect(page.locator("#lightbox")).toBeHidden();
    // a sideways drag throws the print instead
    const [dx, dy] = await centre(2);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: dx, y: dy }] });
    for (let k = 1; k <= 8; k++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: dx + k * 12, y: dy }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    await expect(page.locator("#lightbox")).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("desktop", () => {
  test.use(DESKTOP);

  test("on a 1× screen the drop at the mouse shows a sharp copy of the page once it is still, the filter while scrolling", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await scrollToId(page, "invitation", 0);
    const title = await page.locator("#invite-title").boundingBox();
    if (!title) throw new Error("no title");
    for (let k = 0; k <= 8; k++) {
      await page.mouse.move(title.x + 80 + k * 4, title.y + 30);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(600);
    const state = (): Promise<{ lens: boolean; filters: number }> =>
      page.evaluate(() => {
        const shown = (el: Element): boolean => !(el as HTMLElement).style.transform.includes("-9999");
        return { lens: [...document.querySelectorAll(".lens")].some(shown), filters: [...document.querySelectorAll(".drop-bend")].filter(shown).length };
      });
    // still: the copy is over the drop, and that drop's own filter has stepped aside
    expect(await state()).toEqual({ lens: true, filters: 0 });
    // scrolling: the filter again (the copy would be repainted every frame)
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(40);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(40);
    expect(await state()).toEqual({ lens: false, filters: 1 });
    await page.waitForTimeout(900);
    expect((await state()).lens).toBe(true);
    expect(errors).toEqual([]);
  });

  test("the QR card links to the venue pin and decodes to it", async ({ page }) => {
    await open(page);
    await scrollToId(page, "venue", 40);
    await page.waitForTimeout(500);
    await expect(page.locator("#qr-card")).toHaveAttribute("href", MAPS_URL);
    const png = PNG.sync.read(await page.locator("#qr svg").screenshot());
    expect(jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data).toBe(MAPS_URL);
  });

  test("prints are dealt, can be dragged, tossed, and opened", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await scrollToId(page, "moments", 20);
    await page.waitForTimeout(2500);
    const print = page.locator("#desk .print").nth(10);
    const a = await print.boundingBox();
    expect(a).not.toBeNull();
    if (!a) return;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 160, a.y + a.height / 2 - 40, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const b = await print.boundingBox();
    expect(b && Math.abs(b.x - a.x)).toBeGreaterThan(80);
    // a click opens the full photo; Escape closes it
    const c = await page.locator("#desk .print").nth(0).boundingBox();
    if (!c) return;
    await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
    await expect(page.locator("#lightbox")).toBeVisible();
    await expect.poll(() => shownWidth(page), { timeout: 5000 }).toBeGreaterThan(400);
    await page.waitForTimeout(800);
    await page.keyboard.press("Escape");
    await expect(page.locator("#lightbox")).toBeHidden();
    await page.locator("#toss-btn").click();
    await page.waitForTimeout(2500);
    expect(errors).toEqual([]);
  });
});

test.describe("reduced motion", () => {
  test.use({ ...PHONE, reducedMotion: "reduce" });

  test("everything is still and readable", async ({ page }) => {
    const errors = watchErrors(page);
    await open(page);
    await expect(page.locator("#couple")).toHaveClass(/is-static/);
    // all three cards stand side by side, fully shown
    for (const id of ["duo-groom", "duo-bride", "duo-together"]) {
      const card = page.locator(`#${id}`);
      await expect(card).toBeVisible();
      expect(await card.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    }
    const hidden = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".names .char")].filter((c) => getComputedStyle(c).transform !== "none").length);
    expect(hidden).toBe(0);
    // no drops, no bubbles, no glass layer
    await expect(page.locator("canvas.glass-fx")).toHaveCount(0);
    expect(await page.evaluate(() => window.wedBubbles)).toBeUndefined();
    await scrollToId(page, "venue", 40);
    await page.locator("#qr-card").tap();
    await expect(page.locator("#qr-lift")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#qr-lift")).toBeHidden();
    expect(errors).toEqual([]);
  });
});
