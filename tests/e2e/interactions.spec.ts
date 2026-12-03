import { expect, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { DESKTOP, MAPS_URL, open, PHONE, scrollToId, watchErrors } from "./helpers";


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

  test("the resting drop appears and can be carried", async ({ page }) => {
    await open(page);
    await page.waitForFunction(() => document.documentElement.classList.contains("has-drop"), null, { timeout: 8000 });
    const box = await page.locator("#drop").boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number): Promise<void> => {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    };
    await touch("touchStart", cx, cy);
    for (let i = 1; i <= 12; i++) {
      await touch("touchMove", cx - i * 12, cy + i * 4);
      await page.waitForTimeout(30);
    }
    await touch("touchEnd", 0, 0);
    await page.waitForTimeout(600);
    const after = await page.locator("#drop").boundingBox();
    expect(after && Math.abs(after.x - box.x)).toBeGreaterThan(60);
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
    await page.locator('.dock-row:not(.dock-inverse) a[href="#programme"]').tap();
    await page.waitForTimeout(2500);
    const top = await page.evaluate(() => document.getElementById("programme")!.getBoundingClientRect().top);
    expect(Math.abs(top - 96)).toBeLessThan(4);
    const pill = await page.locator("#dock-pill").boundingBox();
    const link = await page.locator('.dock-row:not(.dock-inverse) a[href="#programme"]').boundingBox();
    expect(pill && link && Math.abs(pill.x + pill.width / 2 - (link.x + link.width / 2))).toBeLessThan(3);
  });
});

test.describe("desktop", () => {
  test.use(DESKTOP);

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
    const print = page.locator(".print").nth(10);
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
    const c = await page.locator(".print").nth(0).boundingBox();
    if (!c) return;
    await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
    await expect(page.locator("#lightbox")).toBeVisible();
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
    await scrollToId(page, "venue", 40);
    await page.locator("#qr-card").tap();
    await expect(page.locator("#qr-lift")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#qr-lift")).toBeHidden();
    expect(errors).toEqual([]);
  });
});
