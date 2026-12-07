/**
 * Paints a water drop on a 2D canvas, lit from the top left: a soft shadow cast away from the light (with a
 * caustic, the light the drop focuses), a dark refracting rim, a bright crescent of transmitted light opposite
 * the light, and a specular window with a glint. The middle stays clear: what is under the drop shows through.
 * `outline` is the radius at evenly spaced angles (Rayleigh modes); `alpha` fades the optics.
 */
export function tracePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outline: ArrayLike<number>, scale = 1): void {
  const n = outline.length;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    const th = (j / n) * Math.PI * 2;
    const r = (outline[j] ?? 0) * scale;
    const x = cx + Math.cos(th) * r;
    const y = cy + Math.sin(th) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function paintDrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, outline: ArrayLike<number>, radius: number, alpha: number, onPaper: boolean): void {
  if (alpha <= 0.001) return;
  const r = radius;
  ctx.save();
  ctx.globalAlpha = alpha;

  // the shadow it casts on the glass, away from the light: outside the drop only, so it never veils what the
  // drop shows (the bright caustic is the light the drop focuses, just past its far edge)
  const sx = cx + r * 0.22;
  const sy = cy + r * 0.3;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  tracePath(ctx, cx, cy, outline);
  ctx.clip("evenodd");
  const shadow = ctx.createRadialGradient(sx, sy, r * 0.6, sx, sy, r * 1.3);
  shadow.addColorStop(0, "rgba(0,0,0,0.16)");
  shadow.addColorStop(0.55, "rgba(0,0,0,0.10)");
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  const caustic = ctx.createRadialGradient(cx + r * 0.55, cy + r * 0.72, 0, cx + r * 0.55, cy + r * 0.72, r * 0.5);
  caustic.addColorStop(0, "rgba(255,255,255,0.5)");
  caustic.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = caustic;
  ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  ctx.restore();

  tracePath(ctx, cx, cy, outline);
  ctx.save();
  ctx.clip();
  if (onPaper) {
    // on paper the drop darkens what it sits on slightly (water wets the paper)
    ctx.fillStyle = "rgba(60,64,70,0.06)";
    ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  }
  // dark refracting rim: light from the edge is bent away from the eye
  const rim = ctx.createRadialGradient(cx, cy, r * 0.62, cx, cy, r * 1.06);
  rim.addColorStop(0, "rgba(0,0,0,0)");
  rim.addColorStop(0.7, "rgba(0,0,0,0.10)");
  rim.addColorStop(1, "rgba(0,0,0,0.34)");
  ctx.fillStyle = rim;
  ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  // bright crescent opposite the light: light that went through the drop
  const cres = ctx.createRadialGradient(cx + r * 0.5, cy + r * 0.56, 0, cx + r * 0.5, cy + r * 0.56, r * 0.55);
  cres.addColorStop(0, "rgba(255,255,255,0.32)");
  cres.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = cres;
  ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  ctx.restore();

  // specular window and glint toward the light
  const hx = cx - r * 0.38;
  const hy = cy - r * 0.42;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.ellipse(hx, hy, r * 0.2, r * 0.12, -0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.beginPath();
  ctx.arc(cx + r * 0.08, cy - r * 0.62, Math.max(1, r * 0.05), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface DropShape {
  /** height at the centre, profile exponent, radius of curvature at the apex (CSS px): `optics` in drop.rs */
  height: number;
  exponent: number;
  apex: number;
}

const N_WATER = 1.333;
/** the share of the page's light that comes straight from the light (the same as the shader's) */
const DIRECT = 0.25;

/** Radius of the outline at angle `th`. */
function radiusAt(outline: ArrayLike<number>, th: number): number {
  const n = outline.length;
  const k = ((((th / (Math.PI * 2)) % 1) + 1) % 1) * n;
  const i = Math.floor(k) % n;
  const f = k - Math.floor(k);
  return (outline[i] ?? 0) * (1 - f) + (outline[(i + 1) % n] ?? 0) * f;
}

/**
 * The page's drops drawn in 2D (browsers that copy WebGL frames on the CPU), with the same optics as the
 * shader worked out where they peak instead of per pixel. The glint is the light's reflection: it sits where
 * the surface normal is the half-vector between the light and the eye (found on the drop's profile
 * z = h(1 − ρ^s)^½), its size the light's ~8° seen in a mirror curved like the apex, its brightness the
 * Fresnel reflectance there times the lamp. The shadow falls away from the light by the drop's height; the
 * light the drop focuses (focal length n·R/(n − 1)) makes a caustic disc inside it, the energy conserved.
 * The steep rim is dark. `light`: unit vector toward the light (x right, y down, z out of the screen).
 */
export function paintLitDrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, outline: ArrayLike<number>, r: number, shape: DropShape, light: [number, number, number]): void {
  const [lx, ly, lz] = light;
  const h = shape.height;
  const s = shape.exponent;
  // ---- outside: shadow and caustic ----
  const lean = 1 / Math.max(lz, 0.25);
  const sx = cx - lx * lean * h * 0.55;
  const sy = cy - ly * lean * h * 0.55;
  const focal = (N_WATER * Math.max(shape.apex, 1)) / (N_WATER - 1);
  const rc = r * Math.max(0.18, Math.abs(1 - h / focal));
  const focused = (0.9 * r * r) / (rc * rc);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  tracePath(ctx, cx, cy, outline);
  ctx.clip("evenodd");
  const dark = DIRECT * (1 - 0.12);
  const shadow = ctx.createRadialGradient(sx, sy, rc, sx, sy, r + 2);
  shadow.addColorStop(0, `rgba(0,0,0,${dark.toFixed(3)})`);
  shadow.addColorStop(0.85, `rgba(0,0,0,${dark.toFixed(3)})`);
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(sx, sy, r + 2, 0, Math.PI * 2);
  ctx.arc(sx, sy, rc, 0, Math.PI * 2, true);
  ctx.fill();
  const bright = Math.min(0.6, DIRECT * (focused - 1));
  if (bright > 0) {
    const caustic = ctx.createRadialGradient(sx, sy, 0, sx, sy, rc + 1.5);
    caustic.addColorStop(0, `rgba(255,255,255,${bright.toFixed(3)})`);
    caustic.addColorStop(0.8, `rgba(255,255,255,${(bright * 0.8).toFixed(3)})`);
    caustic.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = caustic;
    ctx.fillRect(sx - rc - 2, sy - rc - 2, rc * 2 + 4, rc * 2 + 4);
  }
  ctx.restore();

  // ---- inside: the dark rim ----
  ctx.save();
  tracePath(ctx, cx, cy, outline);
  ctx.clip();
  const rim = ctx.createRadialGradient(cx, cy, r * 0.78, cx, cy, r * 1.02);
  rim.addColorStop(0, "rgba(0,0,0,0)");
  rim.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = rim;
  ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  ctx.restore();

  // ---- the light's reflection ----
  // half-vector between the light and the eye (0, 0, 1)
  const hz0 = lz + 1;
  const hn = Math.hypot(lx, ly, hz0);
  const hx = lx / hn;
  const hy = ly / hn;
  const hz = hz0 / hn;
  const hxy = Math.hypot(hx, hy);
  const th = Math.atan2(hy, hx);
  const R = radiusAt(outline, th);
  // where the slope |dz/dr| equals |H.xy| / H.z along that direction (the slope grows with ρ: bisection)
  const want = hxy / Math.max(hz, 1e-3);
  const slope = (rho: number): number => {
    const rs = Math.pow(rho, s);
    return (h * 0.5 * s * Math.pow(rho, s - 1)) / Math.sqrt(Math.max(1 - rs, 1e-4)) / Math.max(R, 1);
  };
  let lo = 0;
  let hi = 0.995;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (slope(mid) < want) lo = mid;
    else hi = mid;
  }
  const rho = hxy < 1e-3 ? 0 : (lo + hi) / 2;
  const gx = cx + Math.cos(th) * rho * R;
  const gy = cy + Math.sin(th) * rho * R;
  // Fresnel (Schlick) at that point: the normal is H, the eye is +z
  const F = 0.02 + 0.98 * Math.pow(1 - hz, 5);
  const alpha = Math.min(0.95, F * 34);
  const size = Math.max(1.2, Math.min(shape.apex, r) * 0.14);
  // foreshortened across the slope (the surface there faces away from the eye by acos(hz))
  const squash = Math.max(0.35, hz);
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(th);
  ctx.scale(squash, 1);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.8);
  glow.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
  glow.addColorStop(0.35, `rgba(255,255,255,${(alpha * 0.8).toFixed(3)})`);
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(-size * 2, -size * 2, size * 4, size * 4);
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.beginPath();
  ctx.arc(gx, gy, Math.max(0.8, size * 0.3), 0, Math.PI * 2);
  ctx.fill();
}
