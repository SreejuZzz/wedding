import { surfaceAt, type Profile } from "./refraction";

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

/** Radius of the outline at angle `th`. */
function radiusAt(outline: ArrayLike<number>, th: number): number {
  const n = outline.length;
  const k = ((((th / (Math.PI * 2)) % 1) + 1) % 1) * n;
  const i = Math.floor(k) % n;
  const f = k - Math.floor(k);
  return (outline[i] ?? 0) * (1 - f) + (outline[(i + 1) % n] ?? 0) * f;
}

/**
 * What a water drop on a phone's glass adds to the view through it (the refraction itself is the filter
 * behind it), all reflections, so no shadow: the screen makes its own light, and a drop on it casts none.
 * - The rim: seen from above, its steep sides bend the eye's rays far off toward the glass around and the
 *   underside of the drop: a thin dark edge. Their grazing reflection (Fresnel, large there) shows the room
 *   around the phone: brighter on the side the light comes from.
 * - The glint: the light's own reflection, where the surface normal bisects light and eye (found on the drop's
 *   solved profile), its size the light's ~8° in a mirror curved like the top, its brightness the Fresnel
 *   reflectance there times the lamp; a sharp core in it.
 * `light`: unit vector toward the light (x right, y down, z out of the screen).
 */
export function paintWaterDrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, outline: ArrayLike<number>, profile: Profile, apex: number, light: [number, number, number]): void {
  const r = profile.r;
  const [lx, ly, lz] = light;
  const lxy = Math.hypot(lx, ly);
  const ux = lxy > 1e-3 ? lx / lxy : 0;
  const uy = lxy > 1e-3 ? ly / lxy : 0;
  ctx.save();
  tracePath(ctx, cx, cy, outline);
  ctx.clip();
  // both follow the drop's live outline (strokes of it, inside the clip), so a sagging or sliding drop keeps
  // a true edge: the dark edge, darker toward the rim
  ctx.lineJoin = "round";
  for (const [width, alpha] of [
    [0.34, 0.05],
    [0.18, 0.08],
    [0.08, 0.13],
    [0.03, 0.22],
  ] as const) {
    tracePath(ctx, cx, cy, outline);
    ctx.lineWidth = 2 * width * r;
    ctx.strokeStyle = `rgba(0,0,0,${alpha})`;
    ctx.stroke();
  }
  // the room reflected at grazing angles: brightest on the rim facing the light, gone on the far side
  if (lxy > 0.02) {
    const sheen = ctx.createLinearGradient(cx + ux * r, cy + uy * r, cx - ux * r * 0.2, cy - uy * r * 0.2);
    sheen.addColorStop(0, `rgba(255,255,255,${(0.3 * Math.min(1, lxy * 1.6)).toFixed(3)})`);
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    tracePath(ctx, cx, cy, outline);
    ctx.lineWidth = 0.14 * r;
    ctx.strokeStyle = sheen;
    ctx.stroke();
  }
  ctx.restore();

  // ---- the glint ----
  const hz0 = lz + 1;
  const hn = Math.hypot(lx, ly, hz0);
  const hx = lx / hn;
  const hy = ly / hn;
  const hz = hz0 / hn;
  const hxy = Math.hypot(hx, hy);
  const th = Math.atan2(hy, hx);
  const R = radiusAt(outline, th);
  // where the slope −dz/dr equals |H.xy| / H.z along that direction (it grows toward the rim: bisection)
  const want = hxy / Math.max(hz, 1e-3);
  let lo = 0;
  let hi = 0.995;
  for (let k = 0; k < 22; k++) {
    const mid = (lo + hi) / 2;
    if (-surfaceAt(profile, mid)[1] < want) lo = mid;
    else hi = mid;
  }
  const rho = hxy < 1e-3 ? 0 : (lo + hi) / 2;
  const gx = cx + Math.cos(th) * rho * R;
  const gy = cy + Math.sin(th) * rho * R;
  const F = 0.02 + 0.98 * Math.pow(1 - hz, 5);
  const alpha = Math.min(0.95, F * 34);
  const size = Math.max(1.2, Math.min(apex, r) * 0.13);
  const squash = Math.max(0.35, hz);
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(th);
  ctx.scale(squash, 1);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.8);
  glow.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
  glow.addColorStop(0.35, `rgba(255,255,255,${(alpha * 0.75).toFixed(3)})`);
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(-size * 2, -size * 2, size * 4, size * 4);
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,0.96)";
  ctx.beginPath();
  ctx.arc(gx, gy, Math.max(0.8, size * 0.3), 0, Math.PI * 2);
  ctx.fill();
}
