import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { ANNOUNCEMENT, open, scrollToId, watchErrors } from "./helpers";

/** Every layout the guests are likely to use: phones first. */
const SIZES = [
  { name: "phone-390", width: 390, height: 844, touch: true },
  { name: "phone-360", width: 360, height: 740, touch: true },
  { name: "phone-375", width: 375, height: 667, touch: true },
  { name: "phone-412", width: 412, height: 915, touch: true },
  { name: "phone-430", width: 430, height: 932, touch: true },
  { name: "landscape-844", width: 844, height: 390, touch: true },
  { name: "landscape-667", width: 667, height: 375, touch: true },
  { name: "tablet-768", width: 768, height: 1024, touch: true },
  { name: "tablet-1024-portrait", width: 1024, height: 1366, touch: true },
  { name: "tablet-1024-landscape", width: 1024, height: 768, touch: true },
  { name: "laptop-1366", width: 1366, height: 768, touch: false },
  { name: "desktop-1920", width: 1920, height: 1080, touch: false },
  { name: "desktop-2560", width: 2560, height: 1440, touch: false },
] as const;

/** The invitation, and the announcement for the people who are not invited (its own site; a few sizes: same layout code). */
const PAGES = [
  { name: "", path: "/", sections: ["top", "invitation", "couple", "programme", "moments", "venue", "finale"], sizes: SIZES.map((s) => s.name) },
  { name: "announcement ", path: ANNOUNCEMENT, sections: ["top", "news", "couple", "moments", "finale"], sizes: ["phone-390", "phone-360", "landscape-844", "tablet-768", "laptop-1366"] },
] as const;

for (const { name: pageName, path, sections, sizes } of PAGES)
for (const size of SIZES.filter((s) => (sizes as readonly string[]).includes(s.name))) {
  test(`${pageName}${size.name}: loads cleanly, fits the screen, every section renders`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.touch ? 2 : 1,
      isMobile: size.touch,
      hasTouch: size.touch,
    });
    const page = await context.newPage();
    const errors = watchErrors(page);
    await open(page, path);
    mkdirSync("screenshots", { recursive: true });
    for (const [i, id] of sections.entries()) {
      await scrollToId(page, id, id === "top" ? 0 : 16);
      await page.waitForTimeout(id === "moments" ? 1800 : 500);
      // nothing may stick out sideways, at any point of the page
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
      await page.screenshot({ path: `screenshots/${pageName ? "with-love-" : ""}${size.name}-${i}-${id}.png` });
    }
    // no text may be clipped by its own box (headings and buttons fit their containers)
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("h1, h2, h3, .btn, .label, .fact b, .prog-body p")]
        .filter((el) => !el.classList.contains("sr-only") && !el.closest(".lens") && el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible")
        .map((el) => el.textContent.trim().slice(0, 40)),
    );
    expect(clipped).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });
}
