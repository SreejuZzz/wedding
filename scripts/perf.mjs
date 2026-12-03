// Scrolls the whole page with real (compositor) scroll gestures and records every frame.
// Prints frame-interval percentiles, long frames, and Chrome's layout / style / script counters.
//   npm run build && node scripts/perf.mjs            desktop 1366×860
//   PHONE=1 node scripts/perf.mjs                     390×844 touch phone at 4× CPU throttle
//   HEADED=1 …                                        a real GPU (headless draws WebGL in software)
// Needs the site served on :8000 (npm run preview). Compare runs; absolute numbers depend on the machine.
import { chromium } from "playwright";

const phone = process.env.PHONE === "1";
const browser = await chromium.launch({
  headless: process.env.HEADED !== "1",
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 860 } });
await page.goto(process.env.URL ?? "http://localhost:8000/");
await page.waitForFunction(() => !document.getElementById("loader"), null, { timeout: 30000 });
await page.waitForTimeout(2500);
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
if (phone) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
const metric = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
await page.evaluate(() => {
  window.__frames = [];
  let last = performance.now();
  const tick = (t) => { window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
const before = await metric();
const height = await page.evaluate(() => document.documentElement.scrollHeight);
const vh = phone ? 844 : 860;
// flick down the page in screen-sized gestures, then back up quickly
for (let y = 0; y < height; y += vh * 0.9) {
  await cdp.send("Input.synthesizeScrollGesture", { x: phone ? 195 : 683, y: vh * 0.6, yDistance: -vh * 0.9, speed: phone ? 2400 : 1800, gestureSourceType: phone ? "touch" : "mouse", preventFling: false });
}
for (let i = 0; i < 4; i++) await cdp.send("Input.synthesizeScrollGesture", { x: 195, y: vh * 0.3, yDistance: height / 4, speed: 4000, gestureSourceType: phone ? "touch" : "mouse" });
await page.waitForTimeout(800);
const after = await metric();
const frames = (await page.evaluate(() => window.__frames)).slice(2);
await browser.close();

const sorted = [...frames].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))].toFixed(1);
const over = (ms) => frames.filter((f) => f > ms).length;
console.log(`${phone ? "phone (4× CPU)" : "desktop"}: ${frames.length} frames  p50 ${pct(50)} ms  p95 ${pct(95)} ms  p99 ${pct(99)} ms  max ${sorted.at(-1).toFixed(1)} ms`);
console.log(`  frames > 20 ms: ${over(20)}   > 34 ms: ${over(34)}   > 50 ms: ${over(50)}`);
const d = (k) => (after[k] - before[k]);
console.log(`  layouts ${d("LayoutCount")}  style recalcs ${d("RecalcStyleCount")}  script ${(d("ScriptDuration") * 1000).toFixed(0)} ms  layout ${(d("LayoutDuration") * 1000).toFixed(0)} ms  style ${(d("RecalcStyleDuration") * 1000).toFixed(0)} ms  task ${(d("TaskDuration") * 1000).toFixed(0)} ms`);
