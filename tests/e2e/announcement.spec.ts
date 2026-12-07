import { expect, test } from "@playwright/test";
import { open, PHONE, watchErrors } from "./helpers";

/** What must never reach someone who is not invited: where, when exactly, and how to get there. */
const PRIVATE = [/enchanted/i, /thottuva/i, /perumbavoor/i, /koovappady/i, /683544/, /maps\.app\.goo\.gl/i, /google\.com\/maps/i, /calendar\.google/i, /10:00|10 am|3:00 pm|3 pm/i];

test.describe("the announcement for people who are not invited", () => {
  test.use(PHONE);

  test("shares the news and nothing about where or when, and never leads to the invitation", async ({ page, request }) => {
    const errors = watchErrors(page);
    await open(page, "/with-love.html");
    // everything the browser was sent: the page, its scripts and styles
    const html = await (await request.get("/with-love.html")).text();
    const assets = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)].map((m) => m[1] as string);
    expect(assets.length).toBeGreaterThan(1);
    for (const text of [html, ...(await Promise.all(assets.map(async (a) => (await request.get(`/${a}`)).text())))]) {
      for (const secret of PRIVATE) expect(text).not.toMatch(secret);
    }
    // what is on screen
    const visible = await page.evaluate(() => document.body.innerText);
    for (const secret of PRIVATE) expect(visible).not.toMatch(secret);
    expect(visible).toContain("getting married");
    expect(visible).toContain("Sunday, 10 January 2027");
    // no venue, programme, calendar, QR or blessings here
    for (const id of ["venue", "programme", "qr-card", "qr-lift", "bless-btn", "invitation"]) expect(await page.locator(`#${id}`).count()).toBe(0);
    // every link stays on this page
    const links = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => a.getAttribute("href") ?? ""));
    for (const href of links) expect(href.startsWith("#")).toBe(true);
    // not for search engines
    expect(await page.locator('meta[name="robots"]').getAttribute("content")).toBe("noindex");
    // the countdown, the music button and the drop work as on the invitation
    await expect(page.locator("#odometer .odo-col").first()).toBeVisible();
    await expect(page.locator("#sound")).toBeVisible();
    expect(await page.locator(".drop").count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("the dock follows this page's own sections", async ({ page }) => {
    await open(page, "/with-love.html");
    await page.locator('#dock .dock-row:not(.dock-inverse) a[href="#moments"]').tap();
    await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById("moments")!.getBoundingClientRect().top - 96)), { timeout: 6000 }).toBeLessThan(4);
    // the droplet rides springs: it arrives a moment after the page does
    const link = await page.locator('#dock .dock-row:not(.dock-inverse) a[href="#moments"]').boundingBox();
    await expect
      .poll(async () => {
        const pill = await page.locator("#dock-pill").boundingBox();
        return pill && link ? Math.abs(pill.x + pill.width / 2 - (link.x + link.width / 2)) : 99;
      }, { timeout: 4000 })
      .toBeLessThan(3);
  });
});
