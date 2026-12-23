import { Ticker } from "../core/ticker";
import { filmTable, TABLE_ANGLES, TABLE_THICKNESS } from "./film";
import { BUBBLE, DROP, VERTEX } from "./shaders";

/** drop slots (pond.rs MAX_DROPS) and samples per outline / profile (drop.rs OUTLINE, PROFILE) */
const SLOTS = 6;
const SAMPLES = 64;

export type Vec3 = [number, number, number];

interface DropJob {
  slot: number;
  x: number;
  y: number;
  r: number;
  light: Vec3;
}

export interface BubbleJob {
  x: number;
  y: number;
  r: number;
  modes: [number, number, number, number];
  /** mean film thickness (nm), age (0…1), seed */
  film: number;
  age: number;
  seed: number;
  /** "up" on the bubble (against gravity), x right, y down, z out of the screen */
  up: Vec3;
  light: Vec3;
  partner: { dx: number; dy: number; r: number } | null;
  /** the shared wall, drawn by the smaller bubble of a pair */
  wall: { cx: number; cy: number; r: number; ax: number; ay: number; along: number; half: number } | null;
  /** −1, or how far a burst has gone (0…1) */
  burst: number;
}

interface GlassApi {
  /** WebGL2 is running (otherwise the drops keep their 2D painter, and there are no bubbles) */
  ok: boolean;
  /** Sets drop slot `slot`'s solved profile: heights (px) above the glass from the centre (ρ = 0) to ρ = 1. */
  profile(slot: number, r: number, heights: ArrayLike<number>): void;
  /** Queues drop slot `slot` for this frame, with its live outline (radius per angle, px). */
  drop(slot: number, x: number, y: number, r: number, outline: ArrayLike<number>, light: Vec3): void;
  /** Queues a bubble (or a burst) for this frame. */
  bubble(job: BubbleJob): void;
  /**
   * Something queued this frame looks different from the last drawing: draw again (otherwise the last one
   * stays). `soft` changes (a drifting bubble) may wait a frame or two on a struggling device; others (a drop
   * under a finger) never wait.
   */
  invalidate(soft?: boolean): void;
  /** Starts drawing each frame: call after the drops and bubbles have joined the frame loop, so it draws after them. */
  start(): void;
  /** seconds, for the films' swirl */
  time: number;
}

const idle = (): void => undefined;

/**
 * The glass layer: one screen-sized WebGL2 canvas above the page that draws the light on the water drops
 * (and the soap bubbles in front of it all). It is made and cleared under the loader, so it is a layer from
 * the start. Each frame the drops and bubbles queue what they need, and say when it changed; the layer draws
 * once, after them, only when something did (a still drop over a scrolling page needs no new drawing: the
 * page moves under it), and clears one last time when nothing is left. Phones draw at 1.5 px per CSS px
 * (the light is soft; that saves almost half the pixels at 2×), desktops at up to 2. Like the water, it adapts
 * to a struggling device: if frames average slower than 1/50 s (it cannot hold 60 a second) it draws at 1× and redraws drifting bubbles at
 * most 30 times a second (a drop under a finger still every frame). Without WebGL2 `ok` stays false and the drops keep
 * their 2D painter.
 */
export const Glass: GlassApi = { ok: false, profile: idle, drop: idle, bubble: idle, invalidate: idle, start: idle, time: 0 };

const compile = (gl: WebGL2RenderingContext, type: number, src: string): WebGLShader => {
  const s = gl.createShader(type);
  if (!s) throw new Error("no shader");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  return s;
};

const program = (gl: WebGL2RenderingContext, fragment: string): { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null } => {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.bindAttribLocation(p, 0, "a_corner");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    u: (name) => {
      if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
      return cache.get(name) ?? null;
    },
  };
};

/** Tileable value noise (lattice `cells` per side, smooth interpolation), for the films' swirl. */
function noise(size: number, cells: number, seed: number): Uint8Array {
  let s = seed >>> 0 || 1;
  const rand = (): number => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const lattice = Array.from({ length: cells * cells }, rand);
  const at = (i: number, j: number): number => lattice[(((j % cells) + cells) % cells) * cells + (((i % cells) + cells) % cells)] ?? 0;
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const u = fx - i;
      const v = fy - j;
      const su = u * u * (3 - 2 * u);
      const sv = v * v * (3 - 2 * v);
      const top = at(i, j) + (at(i + 1, j) - at(i, j)) * su;
      const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * su;
      out[y * size + x] = Math.round((top + (bottom - top) * sv) * 255);
    }
  }
  return out;
}

export function initGlass(): void {
  const canvas = document.createElement("canvas");
  canvas.className = "glass-fx";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
  if (!gl) {
    canvas.remove();
    return;
  }

  const drop = program(gl, DROP);
  const bubble = program(gl, BUBBLE);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = (unit: number, wrapS: number): WebGLTexture => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  // 0: outlines (radius / r per angle, one row per drop slot; wraps round), 1: profiles (height / r, slope)
  const outlineTex = texture(0, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, SAMPLES, SLOTS, 0, gl.RED, gl.FLOAT, new Float32Array(SAMPLES * SLOTS).fill(1));
  const profileTex = texture(1, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, SAMPLES, SLOTS, 0, gl.RG, gl.FLOAT, new Float32Array(SAMPLES * SLOTS * 2));
  // 2: the films' colours, 3: the swirl
  texture(2, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, TABLE_THICKNESS, TABLE_ANGLES, 0, gl.RGBA, gl.FLOAT, filmTable());
  texture(3, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, noise(128, 16, 0x5eed));

  gl.useProgram(drop.p);
  gl.uniform1i(drop.u("u_outline"), 0);
  gl.uniform1i(drop.u("u_profile"), 1);
  gl.useProgram(bubble.p);
  gl.uniform1i(bubble.u("u_film"), 2);
  gl.uniform1i(bubble.u("u_noise"), 3);

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let width = 0;
  let height = 0;
  let dirty = true;
  let urgent = true;
  const touch = matchMedia("(pointer: coarse)").matches;
  /** frames have been slow for a while (an exponential average of their length, s) */
  let average = 1 / 60;
  let slow = false;
  let lastDraw = 0;
  const resize = (): void => {
    const dpr = slow ? 1 : Math.min(window.devicePixelRatio || 1, touch ? 1.5 : 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === width && h === height && canvas.width === Math.round(w * dpr)) return;
    width = w;
    height = h;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    dirty = true;
  };
  resize();
  window.addEventListener("resize", resize);
  // cleared once now, under the loader: the canvas is a layer before anything is on screen
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  let lost = false;
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = true;
    Glass.ok = false;
  });

  const drops: DropJob[] = [];
  const bubbles: BubbleJob[] = [];
  const row = new Float32Array(SAMPLES);
  const prof = new Float32Array(SAMPLES * 2);

  Glass.profile = (slot, r, heights) => {
    if (lost || slot < 0 || slot >= SLOTS || r <= 0) return;
    const n = SAMPLES - 1;
    for (let i = 0; i <= n; i++) {
      const h = heights[i] ?? 0;
      const lo = heights[Math.max(i - 1, 0)] ?? 0;
      const hi = heights[Math.min(i + 1, n)] ?? 0;
      const span = (Math.min(i + 1, n) - Math.max(i - 1, 0)) * (r / n);
      prof[i * 2] = h / r;
      prof[i * 2 + 1] = i === 0 ? 0 : (hi - lo) / span;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, profileTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot, SAMPLES, 1, gl.RG, gl.FLOAT, prof);
  };
  Glass.drop = (slot, x, y, r, outline, light) => {
    if (lost || slot < 0 || slot >= SLOTS) return;
    for (let k = 0; k < SAMPLES; k++) row[k] = (outline[k] ?? r) / r;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, outlineTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot, SAMPLES, 1, gl.RED, gl.FLOAT, row);
    drops.push({ slot, x, y, r, light });
  };
  Glass.bubble = (job) => {
    if (!lost) bubbles.push(job);
  };
  Glass.invalidate = (soft = false) => {
    dirty = true;
    if (!soft) urgent = true;
  };
  Glass.ok = true;

  let drew = false;
  Glass.start = (): void => {
    Ticker.add({
      active: () => !lost && (drew || drops.length > 0 || bubbles.length > 0),
      write(dt: number, now: number) {
        average += (dt - average) * Math.min(1, dt / 2);
        if (!slow && average > 1 / 50 && Glass.time > 3) slow = true;
        resize();
        const any = drops.length > 0 || bubbles.length > 0;
        // nothing new to show: the last drawing stays on screen (an empty frame clears it once); on a slow
        // device a drifting bubble waits until 33 ms have passed
        const waiting = slow && !urgent && any === drew && now - lastDraw < 33;
        if ((!dirty && any === drew) || waiting) {
          drops.length = 0;
          bubbles.length = 0;
          return;
        }
        dirty = false;
        urgent = false;
        lastDraw = now;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        drew = any;
        if (!drew) return;
        gl.bindVertexArray(vao);
        if (drops.length) {
          gl.useProgram(drop.p);
          gl.uniform2f(drop.u("u_view"), width, height);
          for (const d of drops) {
            gl.uniform2f(drop.u("u_center"), d.x, d.y);
            gl.uniform1f(drop.u("u_half"), d.r * 1.35);
            gl.uniform1f(drop.u("u_r"), d.r);
            gl.uniform1f(drop.u("u_row"), (d.slot + 0.5) / SLOTS);
            gl.uniform3f(drop.u("u_light"), d.light[0], d.light[1], d.light[2]);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }
        }
        if (bubbles.length) {
          gl.useProgram(bubble.p);
          gl.uniform2f(bubble.u("u_view"), width, height);
          for (const b of bubbles) {
            gl.uniform2f(bubble.u("u_center"), b.x, b.y);
            gl.uniform1f(bubble.u("u_half"), b.r * 1.3 + 2);
            gl.uniform1f(bubble.u("u_r"), b.r);
            gl.uniform4f(bubble.u("u_modes"), b.modes[0], b.modes[1], b.modes[2], b.modes[3]);
            gl.uniform4f(bubble.u("u_state"), b.film, b.age, b.seed, Glass.time);
            gl.uniform3f(bubble.u("u_up"), b.up[0], b.up[1], b.up[2]);
            gl.uniform3f(bubble.u("u_light"), b.light[0], b.light[1], b.light[2]);
            const p = b.partner;
            gl.uniform4f(bubble.u("u_partner"), p?.dx ?? 0, p?.dy ?? 0, p?.r ?? 0, p ? 1 : 0);
            const w = b.wall;
            gl.uniform4f(bubble.u("u_wall"), w?.cx ?? 0, w?.cy ?? 0, w?.r ?? 0, w ? 1 : 0);
            gl.uniform4f(bubble.u("u_axis"), w?.ax ?? 1, w?.ay ?? 0, w?.along ?? 0, w?.half ?? 0);
            gl.uniform1f(bubble.u("u_burst"), b.burst);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }
        }
        drops.length = 0;
        bubbles.length = 0;
      },
    });
  };
}
