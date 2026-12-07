/** 3-D transforms flattened to what they look like head-on, so the copy never needs a layer. */
export function flatten(transform: string): string {
  if (!/3d|perspective|rotate[XYZ]/.test(transform)) return transform;
  return transform
    .replace(/perspective\([^)]*\)\s*/g, "")
    .replace(/translate3d\(\s*([^,]+),\s*([^,]+),\s*[^)]+\)/g, "translate($1, $2)")
    .replace(/rotateY\(\s*(-?[\d.]+)deg\)/g, (_, d: string) => `scaleX(${Math.cos((Number(d) * Math.PI) / 180).toFixed(4)})`)
    .replace(/rotateX\(\s*(-?[\d.]+)deg\)/g, (_, d: string) => `scaleY(${Math.cos((Number(d) * Math.PI) / 180).toFixed(4)})`)
    .replace(/rotateZ\(/g, "rotate(");
}
