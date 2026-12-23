import { FINE_POINTER } from "../core/env";
import { Motion } from "../core/motion";
import { Pointer } from "../core/pointer";
import type { Vec3 } from "./index";

/** on desktop the window's light comes from a point at the mouse, this far above the screen (CSS px) */
const LAMP_HEIGHT = 420;

/**
 * The direction toward the room's window from (x, y) on the screen: x right, y down, z out of the screen.
 * On phones a distant light from the top left that swings with the tilt (the glass plates use the same one);
 * on desktop a point above the mouse.
 */
export function roomLight(x: number, y: number): Vec3 {
  let lx: number;
  let ly: number;
  let lz: number;
  if (FINE_POINTER && Pointer.active) {
    lx = Pointer.x - x;
    ly = Pointer.y - y;
    lz = LAMP_HEIGHT;
  } else {
    lx = -0.55 + (Motion.live ? Motion.x : 0) * 0.6;
    ly = -0.7 + (Motion.live ? Motion.y : 0) * 0.6;
    lz = 1;
  }
  const n = Math.hypot(lx, ly, lz);
  return [lx / n, ly / n, lz / n];
}

/**
 * Gravity in the screen's plane, in g (x right, y down), from the phone's attitude: with β the front-back tilt
 * and γ the side tilt, gravity in the device's frame is (cos β sin γ, −sin β, −cos β cos γ) (y toward the top
 * of the screen), turned for a landscape screen. A desktop screen stands upright: (0, 1). A phone without the
 * sensor is assumed held at about 50°.
 */
export function screenGravity(): [number, number] {
  if (FINE_POINTER) return [0, 1];
  if (!Motion.live) return [0, 0.77];
  const b = (Motion.beta * Math.PI) / 180;
  const g = (Motion.gamma * Math.PI) / 180;
  const gx = Math.cos(b) * Math.sin(g);
  const gy = Math.sin(b);
  // (older Safari has no screen.orientation)
  const angle = (((screen as Partial<Screen>).orientation?.angle ?? 0) * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [gx * c + gy * s, -gx * s + gy * c];
}
