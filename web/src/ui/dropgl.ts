/**
 * The drops' optics, per pixel, on one shared WebGL2 context (an OffscreenCanvas whose frames are handed to
 * each drop's canvases as ImageBitmaps, without copying).
 *
 * The drop's surface is z(ρ) = h·(1 − ρ^s)^½ over its outline (ρ = distance / outline radius at that angle;
 * h, s from `optics` in drop.rs). From its normal N, with the eye straight above (V = +z) and n = 1.333:
 * - under: what is seen *through* the drop. The eye's ray refracts at the surface (Snell) and is followed to
 *   the page `DEPTH` below the base; the water is sampled there. This sits under the drop's copy of the page.
 * - over: Fresnel reflection (Schlick) of the room above the screen, of the light (an area light and its
 *   glint, so the highlight is the light's own reflection and moves and bends with the light and the shape),
 *   and, at grazing angles, of the glass and paint around the drop; the steep rim is dark (what is seen
 *   through it lies in the drop's own shadow). Outside the drop: the light it bends.
 *   Its shadow falls away from the light, and the light it focuses (focal length n·R/(n−1)) makes a bright
 *   caustic inside the shadow, the energy conserved.
 */

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform float u_outline[64];
uniform float u_side;      // the canvas box, CSS px
uniform float u_px;        // CSS px per bitmap pixel
uniform vec2 u_center;     // the drop's centre on screen, CSS px
uniform float u_r, u_h, u_s, u_apex;
uniform float u_rmax;      // the outline's largest radius
uniform vec3 u_light;      // toward the light (x right, y down, z out of the screen), per drop
uniform int u_pass;        // 0 under, 1 over
uniform sampler2D u_water;
uniform vec2 u_screen;     // CSS px of the water's canvas
uniform int u_hasWater;
uniform vec3 u_paper;

const float TAU = 6.28318531;
const float N = 1.333;
const float F0 = 0.02;
const float DEPTH = 3.0;
const float BAND0 = 0.78;
const float BAND1 = 1.0;
// the share of the page's light that comes straight from the light (the rest is the room's ambient light)
const float DIRECT = 0.25;

float outlineAt(float th, out float dR) {
  float k = fract(th / TAU) * 64.0;
  int i = int(floor(k)) % 64;
  int j = (i + 1) % 64;
  float f = fract(k);
  dR = (u_outline[j] - u_outline[i]) * 64.0 / TAU;
  return mix(u_outline[i], u_outline[j], f);
}

vec3 water(vec2 screen) {
  if (u_hasWater == 0) return u_paper;
  return texture(u_water, clamp(screen / u_screen, vec2(0.001), vec2(0.999))).rgb;
}

// height and gradient of the surface at p (CSS px from the centre); rho = p's place between centre and rim
float surface(vec2 p, out vec2 grad, out float rho) {
  float d = length(p);
  float th = atan(p.y, p.x);
  float dR;
  float R = outlineAt(th, dR);
  rho = d / R;
  grad = vec2(0.0);
  if (rho >= 1.0) return 0.0;
  float rs = pow(max(rho, 1e-4), u_s);
  float root = sqrt(max(1.0 - rs, 1e-4));
  float z = u_h * root;
  float dzdrho = -u_h * 0.5 * u_s * rs / max(rho, 1e-4) / root;
  vec2 er = d > 1e-3 ? p / d : vec2(1.0, 0.0);
  vec2 et = vec2(-er.y, er.x);
  grad = dzdrho * (er / R - et * dR / (R * R));
  // the contact angle is ~105°: seen from above the edge is vertical; keep the slope finite
  float g = length(grad);
  if (g > 11.4) grad *= 11.4 / g;
  return z;
}

// where the eye's ray through the surface point lands on the page beneath (CSS px from the centre)
vec2 refracted(vec2 p, vec3 n, float z) {
  vec3 t = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / N);
  return p + t.xy * (z + DEPTH) / max(-t.z, 0.05);
}

// how much direct light reaches page point q (CSS px from the centre): 1 in the open; in the shadow the
// light that went through the drop is focused into a caustic disc, the rest of the shadow is dark
float irradiance(vec2 q) {
  vec2 lean = u_light.xy / max(u_light.z, 0.25);
  vec2 c = -lean * u_h * 0.55;
  float R = max(u_r, 1.0);
  float f = N * max(u_apex, 1.0) / (N - 1.0);
  float rc = R * max(0.18, abs(1.0 - u_h / f));
  float d = length(q - c);
  float soft = 1.5 + R * 0.06;
  float inShadow = 1.0 - smoothstep(R - soft, R + soft, d);
  float inCaustic = 1.0 - smoothstep(rc - soft, rc + soft, d);
  float focused = 0.9 * (R * R) / (rc * rc);
  return mix(1.0, mix(0.12, focused, inCaustic), inShadow);
}

// outside the drop: its shadow and caustic on the page
vec4 ground(vec2 p) {
  float e = DIRECT * (irradiance(p) - 1.0);
  return e < 0.0 ? vec4(0.0, 0.0, 0.0, -e) : vec4(vec3(min(e, 0.6)), min(e, 0.6));
}

void main() {
  vec2 p = (v_uv - 0.5) * u_side;
  // most of the box is outside the drop: no surface to work out there
  if (length(p) > u_rmax + 2.0 * u_px) {
    o = u_pass == 0 ? vec4(0.0) : ground(p);
    return;
  }
  vec2 grad;
  float rho;
  float z = surface(p, grad, rho);
  float aa = u_px / max(u_r, 1.0);
  float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, rho);
  vec3 n = normalize(vec3(-grad, 1.0));
  vec2 q = refracted(p, n, z);

  if (u_pass == 0) {
    // the page and water seen through the drop
    vec3 c = water(u_center + q);
    o = vec4(c * inside, inside);
    return;
  }

  // ---- over: reflections, the rim, and the light the drop bends ----
  float ndv = clamp(n.z, 0.0, 1.0);
  float F = F0 + (1.0 - F0) * pow(1.0 - ndv, 5.0);
  vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);
  vec3 L = normalize(u_light);
  float toward = dot(r, L);
  // the room above the screen: a bright ceiling overhead, darker walls toward the horizon; at grazing angles
  // the reflection sees the glass and paint around the drop
  vec3 room = mix(vec3(0.4, 0.4, 0.42), vec3(0.95, 0.94, 0.92), smoothstep(0.05, 0.75, r.z));
  float graze = smoothstep(0.3, 0.0, r.z);
  vec2 around = p + (length(r.xy) > 1e-3 ? normalize(r.xy) : vec2(0.0)) * (u_r * 0.7 + z);
  vec3 env = mix(room, water(u_center + around) * 0.7, graze);
  // the light's reflection: an area light (a window, ~8°) and its brightest core
  float lamp = 34.0 * exp((toward - 1.0) * 85.0) + 260.0 * exp((toward - 1.0) * 2600.0);
  vec3 reflected = F * (env + vec3(lamp));

  // what is seen through the steep rim comes from under the drop, where its own shadow falls (and light
  // leaving at a grazing angle is mostly reflected back in): the rim is dark
  float band = smoothstep(BAND0, BAND1, rho);
  float lit = irradiance(q);
  float dim = band * (0.22 + DIRECT * (1.0 - min(lit, 1.0)));
  float lift = DIRECT * (lit - 1.0);

  vec3 col = reflected;
  float a = 1.0 - (1.0 - F) * (1.0 - dim);
  // light the drop focuses onto the page beneath brightens it: white laid over it
  float glow = clamp(lift, 0.0, 0.6) * (1.0 - F) * (1.0 - band);
  col += vec3(glow);
  a += glow;
  // highlights brighter than what they cover: let them cover it
  a = max(a, max(col.r, max(col.g, col.b)));
  col = min(col, vec3(a));

  vec4 drop = vec4(col, min(a, 1.0)) * inside;
  o = drop + ground(p) * (1.0 - inside) * (1.0 - drop.a);
}`;

export interface DropFrame {
  /** centre on screen, CSS px */
  x: number;
  y: number;
  r: number;
  height: number;
  exponent: number;
  apex: number;
  outline: Float32Array;
  /** unit vector toward the light: x right, y down, z out of the screen */
  light: [number, number, number];
}

export interface DropGL {
  /** Uploads the water (once per water frame); null: none (paper). */
  water(canvas: HTMLCanvasElement | null, cssW: number, cssH: number): void;
  /** Renders one pass for one drop and returns the frame (to hand to a bitmaprenderer canvas). */
  render(pass: 0 | 1, drop: DropFrame): ImageBitmap;
}

const PAPER = [0xf7 / 255, 0xf6 / 255, 0xf2 / 255] as const;

/** A renderer for drop canvases of `side` CSS px, drawn at `scale` bitmap px per CSS px; null if unsupported. */
export function createDropGL(side: number, scale: number): DropGL | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const size = Math.round(side * scale);
  const canvas = new OffscreenCanvas(size, size);
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl || typeof canvas.transferToImageBitmap !== "function") return null;
  const shader = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  const program = gl.createProgram();
  if (!vs || !fs) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  const u = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name);
  const loc = {
    outline: u("u_outline"),
    side: u("u_side"),
    px: u("u_px"),
    center: u("u_center"),
    r: u("u_r"),
    h: u("u_h"),
    s: u("u_s"),
    apex: u("u_apex"),
    rmax: u("u_rmax"),
    light: u("u_light"),
    pass: u("u_pass"),
    water: u("u_water"),
    screen: u("u_screen"),
    hasWater: u("u_hasWater"),
    paper: u("u_paper"),
  };
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(loc.water, 0);
  gl.uniform1f(loc.side, side);
  gl.uniform1f(loc.px, 1 / scale);
  gl.uniform3f(loc.paper, PAPER[0], PAPER[1], PAPER[2]);
  gl.uniform1i(loc.hasWater, 0);
  gl.viewport(0, 0, size, size);
  gl.disable(gl.BLEND);

  return {
    water(source, cssW, cssH) {
      if (!source) {
        gl.uniform1i(loc.hasWater, 0);
        return;
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.uniform2f(loc.screen, cssW, cssH);
      gl.uniform1i(loc.hasWater, 1);
    },
    render(pass, d) {
      gl.uniform1fv(loc.outline, d.outline);
      let rmax = 0;
      for (const v of d.outline) rmax = Math.max(rmax, v);
      gl.uniform1f(loc.rmax, rmax);
      gl.uniform2f(loc.center, d.x, d.y);
      gl.uniform1f(loc.r, d.r);
      gl.uniform1f(loc.h, d.height);
      gl.uniform1f(loc.s, d.exponent);
      gl.uniform1f(loc.apex, d.apex);
      gl.uniform3f(loc.light, d.light[0], d.light[1], d.light[2]);
      gl.uniform1i(loc.pass, pass);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return canvas.transferToImageBitmap();
    },
  };
}
