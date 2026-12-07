import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import sharp from "sharp";
import { defineConfig, type Plugin } from "vite";

/** The exact pin the couple chose for Enchanted Woods. */
export const MAPS_URL = "https://maps.app.goo.gl/kFsiCWWuwiRurToF9";

const WEB = join(import.meta.dirname, "web");
const PUBLIC = join(WEB, "public");
/**
 * Two pages, one design: the invitation (index.html) and, for the people who are not invited, the
 * announcement (with-love.html: no venue, map, programme or calendar, and nothing linking to the invitation).
 */
export const PAGES = ["index.html", "with-love.html"] as const;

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

function weddingPage(): Plugin {
  return {
    name: "wedding-page",
    async buildStart() {
      for (const page of PAGES) {
        const html = readFileSync(join(WEB, page), "utf8");
        for (const m of html.matchAll(/(?:src|data-full)="(photos\/[\w/.-]+)"/g)) {
          const path = m[1] as string;
          if (!path.includes("/thumb/") && !existsSync(join(PUBLIC, path))) throw new Error(`missing photo: ${path}`);
        }
        await makeThumbs(html);
      }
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
  };
}

export default defineConfig({
  root: WEB,
  base: "./",
  publicDir: PUBLIC,
  plugins: [weddingPage()],
  build: {
    outDir: join(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    rolldownOptions: { input: Object.fromEntries(PAGES.map((p) => [p.replace(".html", ""), join(WEB, p)])) },
  },
  server: { port: 5173 },
  preview: { port: 8000 },
});
