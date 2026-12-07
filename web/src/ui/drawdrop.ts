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
 * A dew bead on glass, lit by one light (`light`: unit vector toward it; x right, y down, z out of the screen).
 * Everything is placed from where the light comes from:
 * - a soft shadow on the glass, away from the light, and inside it the bright spot where the bead focuses the
 *   light (a bead is a lens: the light through it gathers on the far side);
 * - the bead's body: the rim facing the light is dark (that edge bends in the darker surroundings), the far
 *   side glows with the light gathering inside it;
 * - the highlight: the light's own reflection, where the surface normal bisects light and eye (found on the
 *   solved profile), with a sharp core; and a faint second one opposite, the light reflected inside the
 *   back of the bead;
 * - a fine dark contact line along the live outline, which also smooths the refraction's clipped edge.
 */
export function paintWaterDrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, outline: ArrayLike<number>, profile: Profile, apex: number, light: [number, number, number]): void {
  const r = profile.r;
  const [lx, ly, lz] = light;
  const lxy = Math.hypot(lx, ly);
  // in-plane direction toward the light (straight overhead: the shading centres)
  const ux = lxy > 1e-3 ? lx / lxy : 0;
  const uy = lxy > 1e-3 ? ly / lxy : 0;
  // how far the light leans: 0 overhead, 1 at the horizon
  const lean = Math.min(1, lxy / Math.max(Math.hypot(lxy, lz), 1e-3) * 1.4);

  // ---- on the glass: the shadow, and the light the bead focuses ----
  const sx = cx - ux * r * 0.32 * lean;
  const sy = cy - uy * r * 0.32 * lean;
  ctx.save();
  // outside the drop only (tracePath starts the path; the box is added to it, and even-odd keeps the ring)
  tracePath(ctx, cx, cy, outline);
  ctx.rect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  ctx.clip("evenodd");
  const shadow = ctx.createRadialGradient(sx, sy, r * 0.55, sx, sy, r * 1.22);
  shadow.addColorStop(0, "rgba(20,24,28,0.2)");
  shadow.addColorStop(0.55, "rgba(20,24,28,0.12)");
  shadow.addColorStop(1, "rgba(20,24,28,0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  const fx = cx - ux * r * 0.92 * lean;
  const fy = cy - uy * r * 0.92 * lean;
  const focus = ctx.createRadialGradient(fx, fy, 0, fx, fy, r * 0.42);
  focus.addColorStop(0, `rgba(255,255,250,${(0.55 * lean).toFixed(3)})`);
  focus.addColorStop(1, "rgba(255,255,250,0)");
  ctx.fillStyle = focus;
  ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  ctx.restore();

  // ---- the bead's body ----
  ctx.save();
  tracePath(ctx, cx, cy, outline);
  ctx.clip();
  // the rim facing the light is dark: a gradient centred away from the light reaches its dark stops on the
  // light's side of the rim, and barely touches the far side
  const dx = cx - ux * r * 0.2;
  const dy = cy - uy * r * 0.2;
  // (narrow and light: the middle of the bead stays clear water)
  const dark = ctx.createRadialGradient(dx, dy, r * 0.8, dx, dy, r * 1.2);
  dark.addColorStop(0, "rgba(10,14,18,0)");
  dark.addColorStop(0.4, "rgba(10,14,18,0.22)");
  dark.addColorStop(1, "rgba(10,14,18,0.58)");
  ctx.fillStyle = dark;
  ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  // the far side glows with the light gathering inside: a crescent along that rim, clear in the middle
  const gx = cx - ux * r * 0.7;
  const gy = cy - uy * r * 0.7;
  const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 0.5);
  glow.addColorStop(0, `rgba(255,255,252,${(0.5 * Math.max(lean, 0.4)).toFixed(3)})`);
  glow.addColorStop(0.55, `rgba(255,255,252,${(0.16 * Math.max(lean, 0.4)).toFixed(3)})`);
  glow.addColorStop(1, "rgba(255,255,252,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  ctx.restore();

  // ---- the highlight ----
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
  const px = cx + Math.cos(th) * rho * R;
  const py = cy + Math.sin(th) * rho * R;
  // a window-sized light seen in the bead: an ellipse along the rim, foreshortened across it
  const size = Math.max(2, Math.min(apex, r) * 0.24);
  const squash = Math.max(0.4, hz);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(th + Math.PI / 2);
  ctx.scale(1, squash * 0.62);
  const spec = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
  spec.addColorStop(0, "rgba(255,255,255,0.95)");
  spec.addColorStop(0.45, "rgba(255,255,255,0.8)");
  spec.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spec;
  ctx.fillRect(-size, -size, size * 2, size * 2);
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,1)";
  ctx.beginPath();
  ctx.arc(px, py, Math.max(0.9, size * 0.22), 0, Math.PI * 2);
  ctx.fill();
  // the light reflected inside the back of the bead: faint, on the far side, near the rim
  const bx = cx - ux * R * 0.62;
  const by = cy - uy * R * 0.62;
  const back = ctx.createRadialGradient(bx, by, 0, bx, by, size * 0.7);
  back.addColorStop(0, `rgba(255,255,255,${(0.5 * lean).toFixed(3)})`);
  back.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = back;
  ctx.fillRect(bx - size, by - size, size * 2, size * 2);

  // ---- the contact line: fine, dark, smooth; it also hides the refraction's hard clipped edge ----
  // darker on the light's side (where the rim is dark anyway), faint on the far side
  ctx.lineJoin = "round";
  const line = ctx.createLinearGradient(cx + ux * r, cy + uy * r, cx - ux * r, cy - uy * r);
  line.addColorStop(0, "rgba(10,14,18,0.4)");
  line.addColorStop(1, "rgba(10,14,18,0.12)");
  tracePath(ctx, cx, cy, outline);
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = lxy > 1e-3 ? line : "rgba(10,14,18,0.26)";
  ctx.stroke();
}
