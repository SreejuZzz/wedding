import { clamp, REDUCED } from "./env";

/**
 * Phone tilt, relative to how the guest is holding it: the baseline drifts slowly (τ = 4 s) toward the
 * current attitude, so any comfortable angle reads as level and only a deliberate tilt moves things.
 * x, y are about −1…1 (sine of the tilt from the baseline, scaled so ±25° is ±1). beta, gamma are the raw
 * attitude (degrees, DeviceOrientationEvent), for what follows true gravity (the bubbles).
 */
export const Motion = { x: 0, y: 0, live: false, beta: 0, gamma: 0 };

type PermissionAsk = () => Promise<"granted" | "denied">;

let baseBeta = Number.NaN;
let baseGamma = 0;
let lastT = 0;

function onOrientation(e: DeviceOrientationEvent): void {
  if (e.beta === null || e.gamma === null) return;
  const now = performance.now();
  const dt = lastT ? Math.min(0.2, (now - lastT) / 1000) : 0;
  lastT = now;
  if (Number.isNaN(baseBeta)) {
    baseBeta = e.beta;
    baseGamma = e.gamma;
  }
  const k = 1 - Math.exp(-dt / 4);
  baseBeta += (e.beta - baseBeta) * k;
  baseGamma += (e.gamma - baseGamma) * k;
  const toUnit = (deg: number): number => clamp(Math.sin((deg * Math.PI) / 180) / Math.sin((25 * Math.PI) / 180), -1, 1);
  Motion.beta = e.beta;
  Motion.gamma = e.gamma;
  Motion.x = toUnit(e.gamma - baseGamma);
  Motion.y = toUnit(e.beta - baseBeta);
  Motion.live = true;
}

/** Starts listening. iOS asks first: a small button appears (in `slot`) only if no motion arrives by itself. */
export function initMotion(slot: HTMLElement, touch: boolean): void {
  if (REDUCED || !touch || typeof DeviceOrientationEvent === "undefined") return;
  window.addEventListener("deviceorientation", onOrientation, { passive: true });
  const ask = (DeviceOrientationEvent as unknown as { requestPermission?: PermissionAsk }).requestPermission;
  if (typeof ask !== "function") return;
  window.setTimeout(() => {
    if (Motion.live) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "motion-ask";
    button.innerHTML = "<i></i><span>Tap to let the water follow your phone</span>";
    button.addEventListener("click", () => {
      ask.call(DeviceOrientationEvent)
        .catch(() => "denied" as const)
        .finally(() => button.remove());
    });
    slot.append(button);
  }, 1200);
}
