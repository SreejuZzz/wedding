import { describe, expect, it } from "vitest";
import { cmf, filmColour, filmReflectance, filmTable, fresnel, N_FILM, TABLE_ANGLES, TABLE_THICKNESS } from "../../web/src/glass/film";

describe("light on a soap film", () => {
  it("reflects ((n − 1)/(n + 1))² at normal incidence off one face", () => {
    const [rs, rp] = fresnel(1, 1, N_FILM);
    expect(rs * rs).toBeCloseTo(((N_FILM - 1) / (N_FILM + 1)) ** 2, 6);
    expect(rp * rp).toBeCloseTo(((N_FILM - 1) / (N_FILM + 1)) ** 2, 6);
    // and everything at grazing incidence
    const [gs] = fresnel(0.0001, 1, N_FILM);
    expect(gs * gs).toBeGreaterThan(0.99);
  });

  it("turns black as the film thins to nothing", () => {
    for (const l of [450, 550, 650]) expect(filmReflectance(l, 0, 1)).toBeCloseTo(0, 8);
    expect(filmColour(5, 1).every((c) => c < 0.002)).toBe(true);
  });

  it("is brightest for 650 nm light at the first constructive thickness, λ/4n ≈ 122 nm", () => {
    const l = 650;
    const best = l / (4 * N_FILM);
    expect(best).toBeCloseTo(122.2, 0);
    const r = ((N_FILM - 1) / (N_FILM + 1)) ** 2;
    expect(filmReflectance(l, best, 1)).toBeCloseTo((4 * r) / (1 + r) ** 2, 6);
    expect(filmReflectance(l, best, 1)).toBeGreaterThan(filmReflectance(l, best - 25, 1));
    expect(filmReflectance(l, best, 1)).toBeGreaterThan(filmReflectance(l, best + 25, 1));
  });

  it("never reflects more light than it receives", () => {
    for (let k = 0; k < 500; k++) {
      const R = filmReflectance(380 + ((k * 37) % 400), (k * 53) % 1500, 0.01 + ((k * 7) % 99) / 100);
      expect(R).toBeGreaterThanOrEqual(0);
      expect(R).toBeLessThanOrEqual(1);
    }
  });

  it("uses colour-matching functions shaped like CIE 1931 (ȳ peaks near 555 nm at about 1)", () => {
    let peak = 0;
    let at = 0;
    for (let l = 380; l <= 780; l++) {
      const y = cmf(l)[1];
      if (y > peak) {
        peak = y;
        at = l;
      }
    }
    expect(at).toBeGreaterThan(550);
    expect(at).toBeLessThan(565);
    expect(peak).toBeGreaterThan(0.95);
    expect(peak).toBeLessThan(1.06);
  });

  it("shows strong colour in the first orders and fades to a pale grey for thick films", () => {
    const chroma = (c: [number, number, number]): number => (Math.max(...c) - Math.min(...c)) / (Math.max(...c) + 1e-9);
    // a few hundred nm: the vivid magentas, blues and greens of a bubble
    expect(Math.max(...[250, 300, 350, 400, 450].map((d) => chroma(filmColour(d, 1))))).toBeGreaterThan(0.5);
    // several microns: the orders overlap and average out (incoherent sum ≈ 2R/(1 + R) of white)
    const thick = filmColour(6000, 1);
    expect(chroma(thick)).toBeLessThan(0.15);
    const r = ((N_FILM - 1) / (N_FILM + 1)) ** 2;
    const mean = (thick[0] + thick[1] + thick[2]) / 3;
    expect(Math.abs(mean - (2 * r) / (1 + r)) / ((2 * r) / (1 + r))).toBeLessThan(0.2);
  });

  it("builds the table the shader reads", () => {
    const t = filmTable();
    expect(t.length).toBe(TABLE_THICKNESS * TABLE_ANGLES * 4);
    // a very saturated colour (e.g. the first-order red at grazing light) lies outside sRGB: one channel can
    // pass 1 a little; the shader clamps it
    expect(t.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.25)).toBe(true);
    // thickness 0 is black at every angle
    for (let j = 0; j < TABLE_ANGLES; j++) expect(t[j * TABLE_THICKNESS * 4 + 3]).toBeLessThan(0.002);
  });
});
