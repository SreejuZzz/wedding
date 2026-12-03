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

  // shadow on the surface below, cast away from the light, with the caustic inside it
  const sx = cx + r * 0.22;
  const sy = cy + r * 0.3;
  const shadow = ctx.createRadialGradient(sx, sy, r * 0.2, sx, sy, r * 1.25);
  shadow.addColorStop(0, "rgba(255,255,255,0.55)");
  shadow.addColorStop(0.42, "rgba(255,255,255,0.12)");
  shadow.addColorStop(0.7, "rgba(0,0,0,0.13)");
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(sx, sy, r * 1.25, 0, Math.PI * 2);
  ctx.fill();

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
  const cres = ctx.createRadialGradient(cx + r * 0.42, cy + r * 0.48, 0, cx + r * 0.42, cy + r * 0.48, r * 0.75);
  cres.addColorStop(0, "rgba(255,255,255,0.55)");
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
