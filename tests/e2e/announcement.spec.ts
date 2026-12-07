import { expect, test } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ANNOUNCEMENT, open, PHONE, watchErrors } from "./helpers";

/** What must never reach someone who is not invited: where, when exactly, and how to get there. */
const PRIVATE = [/enchanted/i, /thottuva/i, /perumbavoor/i, /koovappady/i, /683544/, /maps\.app\.goo\.gl/i, /google\.com\/maps/i, /calendar\.google/i, /10:00|10 am|3:00 pm|3 pm/i];

test.describe("the announcement for people who are not invited", () => {
  test.use(PHONE);

  test("shares the news and nothing about where or when, and never leads to the invitation", async ({ page, request }) => {
    const errors = watchErrors(page);
    await open(page, ANNOUNCEMENT);
    // everything the browser was sent: the page, its scripts and styles
    const html = await (await request.get(ANNOUNCEMENT)).text();
    const assets = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)].map((m) => m[1] as string);
    expect(assets.length).toBeGreaterThan(1);
    for (const text of [html, ...(await Promise.all(assets.map(async (a) => (await request.get(new URL(a, ANNOUNCEMENT).href)).text())))]) {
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

  test("is a site of its own: nothing in it, read or not, carries the invitation", () => {
    const root = join(import.meta.dirname, "../../dist-announcement");
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    const text = files(root).filter((f) => /\.(html|js|css|json|svg|txt|md|yml|webmanifest)$|CNAME$/.test(f));
    expect(text.length).toBeGreaterThan(3);
    for (const f of text) for (const secret of PRIVATE) expect(readFileSync(f, "utf8"), f).not.toMatch(secret);
    // served at sreejuzzz.github.io/Wed/ by its own Pages workflow, with no custom domain
    expect(existsSync(join(root, "CNAME"))).toBe(false);
    expect(readFileSync(join(root, ".github/workflows/pages.yml"), "utf8")).toContain("actions/deploy-pages");
    expect(existsSync(join(root, "with-love.html"))).toBe(false);
    // and the invitation's site no longer carries the announcement
    const invitation = join(import.meta.dirname, "../../dist");
    expect(existsSync(join(invitation, "with-love.html"))).toBe(false);
    expect(readFileSync(join(invitation, "CNAME"), "utf8").trim()).toBe("wedding.matteblack.in");
  });

  test("the dock follows this page's own sections", async ({ page }) => {
    await open(page, ANNOUNCEMENT);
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
