import type { Page } from "@playwright/test";

export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } as const;
export const DESKTOP = { viewport: { width: 1366, height: 860 } } as const;
export const MAPS_URL = "https://maps.app.goo.gl/kFsiCWWuwiRurToF9";
/** The announcement is its own site (marriage.matteblack.in); `vite preview --mode announcement` serves it here. */
export const ANNOUNCEMENT = "http://localhost:8001/";

/** Collects page errors, console errors and warnings, and failed requests (fonts from Google excepted: CI may be offline). */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  const benign = (text: string): boolean => text.includes("fonts.g") || text.includes("GL Driver Message") || text.includes("ERR_TUNNEL") || text.includes("ERR_NAME_NOT_RESOLVED") || text.includes("ERR_INTERNET_DISCONNECTED");
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if ((m.type() === "error" || m.type() === "warning") && !benign(m.text())) errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on("requestfailed", (r) => {
    if (!benign(r.url()) && !benign(r.failure()?.errorText ?? "")) errors.push(`requestfailed: ${r.url()}`);
  });
  return errors;
}

/** Opens the page and waits for the loader to finish. */
export async function open(page: Page, path = "/"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => !document.getElementById("loader"), null, { timeout: 30_000 });
}

export async function scrollToId(page: Page, id: string, offset = 0): Promise<void> {
  await page.evaluate(
    ([id, offset]) => {
      const el = document.getElementById(id);
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: "instant" });
    },
    [id, offset] as const,
  );
}
