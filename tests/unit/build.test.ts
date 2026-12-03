import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { malayalamText } from "../../vite.config";

describe("Malayalam font subset", () => {
  it("contains every character of the page's Malayalam text, once", () => {
    const html = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
    const text = malayalamText(html);
    for (const line of ["വിവാഹം", "നിങ്ങളെ സ്നേഹപൂർവ്വം ക്ഷണിക്കുന്നു"]) for (const ch of line) if (ch.trim()) expect(text).toContain(ch);
    expect(new Set(text).size).toBe([...text].length);
  });
});
