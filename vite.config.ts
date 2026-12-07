import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import sharp from "sharp";
import { defineConfig, type Plugin } from "vite";

/** The exact pin the couple chose for Enchanted Woods. */
export const MAPS_URL = "https://maps.app.goo.gl/kFsiCWWuwiRurToF9";

const WEB = join(import.meta.dirname, "web");
const PUBLIC = join(WEB, "public");
/**
 * Two sites, one design, built separately so neither carries the other: the invitation (index.html → dist/,
 * wedding.matteblack.in) and, for the people who are not invited, the announcement (with-love.html →
 * dist-announcement/index.html, sreejuzzz.github.io/Wed/: no venue, map, programme or calendar, nothing linking
 * to the invitation). `vite build` makes the first, `vite build --mode announcement` the second.
 * `host` is the custom domain (written to CNAME); `workflow` is the Pages workflow shipped with a site whose
 * repository holds only the built files.
 */
export const SITES = {
  invitation: { page: "index.html", outDir: "dist", host: "wedding.matteblack.in", workflow: null },
  announcement: { page: "with-love.html", outDir: "dist-announcement", host: null, workflow: "deploy/announcement-pages.yml" },
} as const;
type Site = (typeof SITES)[keyof typeof SITES];

/** Every character of the Malayalam text on the page, so the font request carries only those glyphs. */
export function malayalamText(html: string): string {
  const chars = new Set<string>();
  for (const m of html.matchAll(/lang="ml"[^>]*>([^<]*)</g)) for (const ch of m[1] ?? "") if (ch.trim()) chars.add(ch);
  return [...chars].sort().join("");
}

/** 520 px thumbnails for the table of prints, regenerated only when a source photo changes. */
async function makeThumbs(html: string): Promise<void> {
  const wanted = [...new Set([...html.matchAll(/photos\/thumb\/([\w.-]+\.jpg)/g)].map((m) => m[1] as string))];
  const dir = join(PUBLIC, "photos", "thumb");
  mkdirSync(dir, { recursive: true });
  const ledgerPath = join(dir, "sources.json");
  const ledger = (existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : {}) as Record<string, string>;
  for (const name of wanted) {
    const src = join(PUBLIC, "photos", name);
    if (!existsSync(src)) throw new Error(`missing photo: photos/${name}`);
    const hash = createHash("sha256").update(readFileSync(src)).digest("hex");
    const out = join(dir, name);
    if (ledger[name] === hash && existsSync(out)) continue;
    await sharp(src).resize({ width: 520, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toFile(out);
    ledger[name] = hash;
  }
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + "\n");
}

function weddingPage(site: Site): Plugin {
  const outDir = join(import.meta.dirname, site.outDir);
  let building = false;
  return {
    name: "wedding-page",
    configResolved(config) {
      building = config.command === "build";
    },
    async buildStart() {
      const html = readFileSync(join(WEB, site.page), "utf8");
      for (const m of html.matchAll(/(?:src|data-full)="(photos\/[\w/.-]+)"/g)) {
        const path = m[1] as string;
        if (!path.includes("/thumb/") && !existsSync(join(PUBLIC, path))) throw new Error(`missing photo: ${path}`);
      }
      await makeThumbs(html);
    },
    async transformIndexHtml(html) {
      // only the invitation carries the venue
      if (!html.includes("{{")) return html;
      const qr = await QRCode.toString(MAPS_URL, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } });
      return html
        .replaceAll("{{MAPS_URL}}", MAPS_URL)
        .replaceAll("{{MAPS_URL_ENCODED}}", encodeURIComponent(MAPS_URL))
        .replace("{{QR_SVG}}", qr.replace("<svg ", '<svg aria-hidden="true" focusable="false" '))
        .replace("{{ML_TEXT}}", encodeURIComponent(malayalamText(html)));
    },
    // each site's page is its own front page, with its custom domain (if any) and its Pages workflow (if it ships one)
    closeBundle() {
      if (!building) return;
      if (site.page !== "index.html") renameSync(join(outDir, site.page), join(outDir, "index.html"));
      if (site.host) writeFileSync(join(outDir, "CNAME"), site.host + "\n");
      writeFileSync(join(outDir, ".nojekyll"), "");
      if (site.workflow) {
        mkdirSync(join(outDir, ".github", "workflows"), { recursive: true });
        copyFileSync(join(import.meta.dirname, site.workflow), join(outDir, ".github", "workflows", "pages.yml"));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const site = mode === "announcement" ? SITES.announcement : SITES.invitation;
  return {
    root: WEB,
    base: "./",
    publicDir: PUBLIC,
    plugins: [weddingPage(site)],
    build: {
      outDir: join(import.meta.dirname, site.outDir),
      emptyOutDir: true,
      target: "es2022",
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      reportCompressedSize: false,
      rolldownOptions: { input: { main: join(WEB, site.page) } },
    },
    server: { port: 5173 },
    preview: { port: site === SITES.announcement ? 8001 : 8000 },
  };
});
