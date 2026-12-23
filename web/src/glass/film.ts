/**
 * The colours of a soap film: thin-film interference, worked out over the visible spectrum.
 *
 * Light reflects off both faces of the film. The front reflection (air → water) flips its phase, the back one
 * (water → air) does not, so for a film of index n and thickness d, seen at angle θ_t inside it, the two meet
 * with phase difference δ = 4π·n·d·cos θ_t / λ plus that flip. Summing every bounce (Airy) gives, per
 * polarisation, with r the single-face amplitude reflection (Fresnel) and r₂₃ = −r:
 *   R = 2r²(1 − cos δ) / (1 + r⁴ − 2r² cos δ)
 * — zero as d → 0 (why a film turns black just before it bursts), largest 4r²/(1 + r²)² where
 * 2·n·d·cos θ_t = λ/2 (first constructive order).
 * R(λ) is weighed by the CIE 1931 colour-matching functions (the multi-lobe fit of Wyman, Sloan & Shirley,
 * JCGT 2013) under equal-energy white light, taken to linear sRGB (IEC 61966-2-1 matrix) and balanced so a
 * perfect mirror is white.
 */

export const N_FILM = 1.33;

/** Fresnel amplitude reflection coefficients (s, p) going from index n1 into n2 at incidence cos i. */
export function fresnel(cosI: number, n1: number, n2: number): [number, number] {
  const sinI2 = Math.max(0, 1 - cosI * cosI);
  const sinT2 = ((n1 / n2) ** 2) * sinI2;
  if (sinT2 >= 1) return [1, 1];
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
  const rp = (n2 * cosI - n1 * cosT) / (n2 * cosI + n1 * cosT);
  return [rs, rp];
}

/** Unpolarised reflectance of a soap film (thickness d nm) in air, at wavelength λ nm and incidence cos i. */
export function filmReflectance(lambda: number, d: number, cosI: number): number {
  const sinT2 = (1 - cosI * cosI) / (N_FILM * N_FILM);
  const cosT = Math.sqrt(Math.max(0, 1 - sinT2));
  const delta = (4 * Math.PI * N_FILM * d * cosT) / lambda;
  const c = Math.cos(delta);
  let sum = 0;
  for (const r of fresnel(cosI, 1, N_FILM)) {
    const r2 = r * r;
    sum += (2 * r2 * (1 - c)) / (1 + r2 * r2 - 2 * r2 * c);
  }
  return sum / 2;
}

/** One lobe of the fit: α·exp(−½((λ − β)·(λ < β ? γ : δ))²). */
const lobe = (l: number, a: number, b: number, g: number, d: number): number => {
  const t = (l - b) * (l < b ? g : d);
  return a * Math.exp(-0.5 * t * t);
};

/** CIE 1931 2° colour-matching functions at λ nm (Wyman, Sloan & Shirley 2013, multi-lobe fit, Table 1). */
export function cmf(l: number): [number, number, number] {
  const x = lobe(l, 0.362, 442.0, 0.0624, 0.0374) + lobe(l, 1.056, 599.8, 0.0264, 0.0323) + lobe(l, -0.065, 501.1, 0.049, 0.0382);
  const y = lobe(l, 0.821, 568.8, 0.0213, 0.0247) + lobe(l, 0.286, 530.9, 0.0613, 0.0322);
  const z = lobe(l, 1.217, 437.0, 0.0845, 0.0278) + lobe(l, 0.681, 459.0, 0.0385, 0.0725);
  return [x, y, z];
}

/** CIE XYZ → linear sRGB (IEC 61966-2-1). */
export function xyzToLinear(x: number, y: number, z: number): [number, number, number] {
  return [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.204 * y + 1.057 * z];
}

const STEP = 5;
const LAMBDAS = Array.from({ length: (780 - 380) / STEP + 1 }, (_, i) => 380 + i * STEP);
const CMF = LAMBDAS.map(cmf);
/** equal-energy white, as linear sRGB: what each channel is divided by so a perfect mirror comes out white */
const WHITE = (() => {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (const [x, y, z] of CMF) {
    X += x;
    Y += y;
    Z += z;
  }
  return xyzToLinear(X / Y, 1, Z / Y);
})();
const Y_SUM = CMF.reduce((s, c) => s + c[1], 0);

/** Linear sRGB reflectance of a film of thickness d nm at incidence cos i (white light, mirror = 1,1,1). */
export function filmColour(d: number, cosI: number): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  LAMBDAS.forEach((l, i) => {
    const R = filmReflectance(l, d, cosI);
    const c = CMF[i] as [number, number, number];
    X += R * c[0];
    Y += R * c[1];
    Z += R * c[2];
  });
  const rgb = xyzToLinear(X / Y_SUM, Y / Y_SUM, Z / Y_SUM);
  return [Math.max(0, rgb[0] / WHITE[0]), Math.max(0, rgb[1] / WHITE[1]), Math.max(0, rgb[2] / WHITE[2])];
}

export const TABLE_THICKNESS = 256;
export const TABLE_ANGLES = 16;
/** thickest film in the table (nm): beyond ~1.2 µm the orders blur into a pale grey */
export const TABLE_MAX_NM = 1200;

/**
 * The colour table the bubble shader reads: RGBA floats, thickness along x (0 … TABLE_MAX_NM) and incidence
 * along y (cos i from 0.02 to 1). A = the mean of R, G, B (how much of the page behind it is hidden).
 */
export function filmTable(): Float32Array {
  const out = new Float32Array(TABLE_THICKNESS * TABLE_ANGLES * 4);
  for (let j = 0; j < TABLE_ANGLES; j++) {
    const cosI = 0.02 + (0.98 * j) / (TABLE_ANGLES - 1);
    for (let i = 0; i < TABLE_THICKNESS; i++) {
      const d = (TABLE_MAX_NM * i) / (TABLE_THICKNESS - 1);
      const [r, g, b] = filmColour(d, cosI);
      const o = (j * TABLE_THICKNESS + i) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = (r + g + b) / 3;
    }
  }
  return out;
}
