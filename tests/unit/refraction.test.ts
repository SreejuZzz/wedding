import { describe, expect, it } from "vitest";
import { DEPTH, displacementMap, GLASS, N_GLASS, N_WATER, refractionOffset, type Profile } from "../../web/src/ui/refraction";

/**
 * A drop that is a spherical cap (what surface tension alone makes: drop.rs's solver gives this for small
 * drops, and a slightly flattened one for big drops): radius `r` seen from above, cut by the glass at 105°.
 */
function cap(r: number): Profile & { height: number; apex: number } {
  const height = r * (1 - Math.cos((105 * Math.PI) / 180));
  const heights = Array.from({ length: 64 }, (_, i) => {
    const x = (r * i) / 63;
    return height - r + Math.sqrt(Math.max(r * r - x * x, 0));
  });
  return { r, heights, height, apex: r };
}
const BIG = cap(34);
const SMALL = cap(14);

/** The paraxial magnification of a single spherical surface over a page under the cover glass (DEPTH of water-equivalent). */
const paraxial = (d: { height: number; apex: number }): number => 1 / (1 - ((N_WATER - 1) / N_WATER) * ((d.height + DEPTH) / d.apex));

describe("refraction through a water drop", () => {
  it("magnifies near the centre by the drop's paraxial magnification", () => {
    for (const d of [BIG, SMALL]) {
      // the point seen at distance x from the centre lies at x / m on the page
      const x = d.r * 0.06;
      const o = refractionOffset(x, 0, d);
      expect(o).not.toBeNull();
      if (!o) continue;
      const m = x / (x + o[0]);
      expect(m).toBeGreaterThan(1);
      // exact for a sphere near the axis, up to the profile's sampling: within 3 %
      expect(Math.abs(m - paraxial(d)) / paraxial(d)).toBeLessThan(0.03);
    }
  });

  it("magnifies a small round bead more than the big flattened drop", () => {
    const mag = (d: Profile): number => {
      const x = d.r * 0.06;
      const o = refractionOffset(x, 0, d) ?? [0, 0];
      return x / (x + o[0]);
    };
    expect(mag(SMALL)).toBeGreaterThan(mag(BIG));
  });

  it("always looks inward, symmetrically, and not at all outside the drop", () => {
    for (const [x, y] of [
      [10, 0],
      [0, -20],
      [-15, 15],
      [30, 5],
    ] as const) {
      const o = refractionOffset(x, y, BIG);
      expect(o).not.toBeNull();
      if (!o) continue;
      // toward the centre
      expect(o[0] * x + o[1] * y).toBeLessThan(0);
      const mirrored = refractionOffset(-x, -y, BIG) ?? [0, 0];
      expect(mirrored[0]).toBeCloseTo(-o[0], 5);
      expect(mirrored[1]).toBeCloseTo(-o[1], 5);
    }
    expect(refractionOffset(35, 0, BIG)).toBeNull();
  });

  it("encodes the offsets so the filter reads them back within a pixel", () => {
    const side = 116;
    const map = displacementMap(BIG, side, 1);
    let worst = 0;
    for (let j = 0; j < map.size; j++) {
      for (let i = 0; i < map.size; i++) {
        const o = refractionOffset(i + 0.5 - side / 2, j + 0.5 - side / 2, BIG) ?? [0, 0];
        const k = (j * map.size + i) * 4;
        const back = [((map.data[k] ?? 128) / 255 - 0.5) * map.scale, ((map.data[k + 1] ?? 128) / 255 - 0.5) * map.scale];
        worst = Math.max(worst, Math.abs((back[0] ?? 0) - o[0]), Math.abs((back[1] ?? 0) - o[1]));
      }
    }
    expect(worst).toBeLessThan(map.scale / 255);
    // outside the drop: no displacement
    expect(map.data[0]).toBe(128);
    expect(map.data[1]).toBe(128);
  });
});

describe("the cover glass under the drop", () => {
  it("counts the glass as the water it bends like near the axis, so the drop magnifies more", () => {
    expect(N_GLASS).toBeGreaterThan(N_WATER);
    // a slab of thickness t and index n_g shifts a near-axis ray from water like t·n_w/n_g of water
    expect(DEPTH).toBeCloseTo((GLASS * N_WATER) / N_GLASS, 6);
    expect(paraxial(BIG)).toBeGreaterThan(1 / (1 - ((N_WATER - 1) / N_WATER) * (BIG.height / BIG.apex)));
  });
});
