/**
 * Where the eye sees through a water drop: the displacement map behind the drop's refraction filter.
 *
 * The drop's surface is the Young–Laplace profile solved in drop.rs (`optics`: its height above the glass at
 * even steps from the centre to the rim, seen from above). The eye
 * looks straight down (the screen faces the guest); its ray refracts at the surface (Snell, n = 1.333),
 * travels through the water to the drop's base, refracts again into the phone's cover glass (n = 1.52,
 * `GLASS` px thick) and reaches the page under it. The page point
 * it lands on is what the guest sees at that spot: near the centre that is a magnified view (the paraxial
 * magnification of the drop as a lens); toward the steep rim the view is compressed, like a fisheye.
 */

export const N_WATER = 1.333;
/** the phone's cover glass (drop.rs `GLASS`, `N_GLASS`): CSS px at the drop's scale, and its index */
export const GLASS = 9.8;
export const N_GLASS = 1.52;
/** the glass as the water that bends a near-axis ray the same: t·n_w/n_g */
export const DEPTH = (GLASS * N_WATER) / N_GLASS;
/** seen from above, the 105° contact line is vertical; keep the slope finite (tan 85°) */
const MAX_SLOPE = 11.4;

export interface Profile {
  /** radius seen from above, CSS px */
  r: number;
  /** height above the glass at ρ = i / (length − 1) of the radius, CSS px */
  heights: ArrayLike<number>;
}

/** Height above the glass and slope dz/dr (≤ 0) at ρ = distance / radius. */
export function surfaceAt(p: Profile, rho: number): [number, number] {
  const n = p.heights.length - 1;
  const k = Math.min(Math.max(rho, 0), 1) * n;
  const i = Math.min(Math.floor(k), n - 1);
  const f = k - i;
  const a = p.heights[i] ?? 0;
  const b = p.heights[i + 1] ?? 0;
  // slopes at the samples (central differences; flat on the axis), then interpolated between them
  const at = (j: number): number => {
    if (j <= 0) return 0;
    const lo = p.heights[j - 1] ?? 0;
    const hi = j >= n ? (p.heights[j] ?? 0) : (p.heights[j + 1] ?? 0);
    return ((hi - lo) * n) / ((j >= n ? 1 : 2) * p.r);
  };
  return [a + (b - a) * f, at(i) + (at(i + 1) - at(i)) * f];
}

/**
 * Where the eye's ray through (px, py) (CSS px from the drop's centre) lands on the page, as an offset from
 * (px, py); null outside the drop.
 */
export function refractionOffset(px: number, py: number, p: Profile): [number, number] | null {
  const d = Math.hypot(px, py);
  const rho = d / p.r;
  if (rho >= 1) return null;
  if (d < 1e-6) return [0, 0];
  const [z, dz] = surfaceAt(p, rho);
  // how steeply the surface falls away from the centre, limited at the rim
  const slope = Math.min(MAX_SLOPE, -dz);
  // outward unit normal: (slope·e_r, 1) / |…|
  const len = Math.hypot(slope, 1);
  const nr = slope / len;
  const nz = 1 / len;
  // refract the eye's ray I = (0, 0, −1): T = ηI + (η cos i − √k)·N, cos i = N·(−I) = nz
  const eta = 1 / N_WATER;
  const k = 1 - eta * eta * (1 - nz * nz);
  const a = eta * nz - Math.sqrt(k);
  const tr = a * nr; // radial component (negative: toward the centre)
  const tz = -eta + a * nz;
  // through the water to the base, then into the glass (Snell again at its flat top: n_w sin θ_w = n_g sin θ_g)
  const down = Math.max(-tz, 0.05);
  const sinW = Math.min(Math.abs(tr) / Math.hypot(tr, tz), 1);
  const sinG = (N_WATER / N_GLASS) * sinW;
  const inGlass = GLASS * (sinG / Math.sqrt(1 - sinG * sinG));
  const along = tr * (z / down) + Math.sign(tr) * inGlass;
  return [(px / d) * along, (py / d) * along];
}

export interface DisplacementMap {
  /** RGBA pixels: R = x offset, G = y offset, 128 = none (feDisplacementMap with xChannel R, yChannel G) */
  data: Uint8ClampedArray;
  /** pixels per side */
  size: number;
  /** the filter's scale: an offset of ±scale/2 px is a channel value of 255 or 0 */
  scale: number;
}

/** The displacement map for a drop centred in a box of `side` CSS px, at `res` map pixels per CSS px. */
export function displacementMap(p: Profile, side: number, res: number): DisplacementMap {
  const size = Math.round(side * res);
  const dx = new Float32Array(size * size);
  const dy = new Float32Array(size * size);
  let most = 0;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const o = refractionOffset((i + 0.5) / res - side / 2, (j + 0.5) / res - side / 2, p);
      if (!o) continue;
      dx[j * size + i] = o[0];
      dy[j * size + i] = o[1];
      most = Math.max(most, Math.abs(o[0]), Math.abs(o[1]));
    }
  }
  // the channel's 8 bits span ±scale/2: as tight as the largest offset allows (finer steps near the centre)
  const scale = Math.max(2, Math.ceil(most * 2 + 2));
  const data = new Uint8ClampedArray(size * size * 4);
  for (let k = 0; k < size * size; k++) {
    data[k * 4] = Math.round((0.5 + (dx[k] ?? 0) / scale) * 255);
    data[k * 4 + 1] = Math.round((0.5 + (dy[k] ?? 0) / scale) * 255);
    data[k * 4 + 2] = 128;
    data[k * 4 + 3] = 255;
  }
  return { data, size, scale };
}
