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
