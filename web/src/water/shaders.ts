/**
 * GLSL for the water. The fluid is Stam's stable-fluids scheme (semi-Lagrangian advection, vorticity
 * confinement, Jacobi pressure projection). The paint it carries is three pigments, mixed and drawn with
 * Kubelka–Munk over the paper, so mixes look like real watercolour. The surface is a height field solving
 * the damped wave equation, shaded from a light at the top left and refracting the paint below it.
 */

export const VERTEX = `#version 300 es
precision highp float;
in vec2 aPosition;
uniform vec2 texel;
out vec2 vUv, vL, vR, vT, vB;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texel.x, 0.0);
  vR = vUv + vec2(texel.x, 0.0);
  vT = vUv + vec2(0.0, texel.y);
  vB = vUv - vec2(0.0, texel.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv, vL, vR, vT, vB;
out vec4 fragColor;
`;

/** Sap green (r), cadmium orange (g), titanium white (b): absorption K and scattering S per R, G, B band. */
export const PAINT = `
const vec3 K_GREEN = vec3(5.8, 1.25, 3.9),   S_GREEN = vec3(0.30, 0.36, 0.28);
const vec3 K_ORANGE = vec3(0.09, 2.9, 7.8),  S_ORANGE = vec3(1.15, 0.72, 0.48);
const vec3 K_WHITE = vec3(0.004, 0.006, 0.020), S_WHITE = vec3(2.6, 2.75, 2.9);
// Kubelka–Munk: reflectance of a paint layer over a background of reflectance Rg (linear light)
vec3 kubelkaMunk (vec3 paint, vec3 Rg) {
  vec3 K = paint.r * K_GREEN + paint.g * K_ORANGE + paint.b * K_WHITE + 1e-4;
  vec3 S = paint.r * S_GREEN + paint.g * S_ORANGE + paint.b * S_WHITE + 1e-3;
  vec3 a = 1.0 + K / S;
  vec3 b = sqrt(a * a - 1.0);
  vec3 e = exp(-2.0 * min(b * S, vec3(20.0)));
  vec3 coth = (1.0 + e) / (1.0 - e);
  return clamp((1.0 - Rg * (a - b * coth)) / (a - Rg + b * coth), 0.0, 1.0);
}`;

export const FRAGMENTS = {
  copy: `${HEAD}
uniform sampler2D source; uniform float value;
void main () { fragColor = value * texture(source, vUv); }`,

  splat: `${HEAD}
uniform sampler2D target; uniform float aspect; uniform vec3 color; uniform vec2 point; uniform float radius; uniform float cap;
void main () {
  vec2 p = vUv - point; p.x *= aspect;
  vec3 base = texture(target, vUv).xyz;
  vec3 s = exp(-dot(p, p) / radius) * color;
  fragColor = vec4(cap > 0.0 ? min(base + s, vec3(cap)) : base + s, 1.0);
}`,

  curl: `${HEAD}
uniform sampler2D velocity;
void main () {
  float L = texture(velocity, vL).y, R = texture(velocity, vR).y;
  float T = texture(velocity, vT).x, B = texture(velocity, vB).x;
  fragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,

  vorticity: `${HEAD}
uniform sampler2D velocity, curl; uniform float strength, dt;
void main () {
  float L = texture(curl, vL).x, R = texture(curl, vR).x, T = texture(curl, vT).x, B = texture(curl, vB).x, C = texture(curl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 1e-4;
  force *= strength * C * vec2(1.0, -1.0);
  vec2 v = texture(velocity, vUv).xy + force * dt;
  fragColor = vec4(clamp(v, -1000.0, 1000.0), 0.0, 1.0);
}`,

  buoyancy: `${HEAD}
uniform sampler2D velocity, dye; uniform vec2 gravity; uniform float dt;
void main () {
  vec3 paint = texture(dye, vUv).rgb;
  float density = paint.r + paint.g + 0.6 * paint.b;
  fragColor = vec4(texture(velocity, vUv).xy + gravity * density * dt, 0.0, 1.0);
}`,

  divergence: `${HEAD}
uniform sampler2D velocity;
void main () {
  float L = texture(velocity, vL).x, R = texture(velocity, vR).x, T = texture(velocity, vT).y, B = texture(velocity, vB).y;
  vec2 C = texture(velocity, vUv).xy;
  if (vL.x < 0.0) L = -C.x;
  if (vR.x > 1.0) R = -C.x;
  if (vT.y > 1.0) T = -C.y;
  if (vB.y < 0.0) B = -C.y;
  fragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,

  pressure: `${HEAD}
uniform sampler2D pressure, divergence;
void main () {
  float L = texture(pressure, vL).x, R = texture(pressure, vR).x, T = texture(pressure, vT).x, B = texture(pressure, vB).x;
  fragColor = vec4((L + R + B + T - texture(divergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,

  gradient: `${HEAD}
uniform sampler2D pressure, velocity;
void main () {
  float L = texture(pressure, vL).x, R = texture(pressure, vR).x, T = texture(pressure, vT).x, B = texture(pressure, vB).x;
  fragColor = vec4(texture(velocity, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
}`,

  advect: `${HEAD}
uniform sampler2D velocity, source; uniform vec2 simTexel; uniform float dt, dissipation;
void main () {
  vec2 coord = vUv - dt * texture(velocity, vUv).xy * simTexel;
  fragColor = texture(source, coord) / (1.0 + dissipation * dt);
}`,

  // damped wave equation, leapfrog: h' = h + (h − h₋)(1 − γ) + c²∇²h + ν∇²(h − h₋). Stored as (h, h₋).
  wave: `${HEAD}
uniform sampler2D field; uniform float c2, damping, viscosity;
void main () {
  vec2 C = texture(field, vUv).xy, L = texture(field, vL).xy, R = texture(field, vR).xy, T = texture(field, vT).xy, B = texture(field, vB).xy;
  float lapH = L.x + R.x + T.x + B.x - 4.0 * C.x;
  float lapV = (L.x - L.y) + (R.x - R.y) + (T.x - T.y) + (B.x - B.y) - 4.0 * (C.x - C.y);
  float h = C.x + (C.x - C.y) * (1.0 - damping) + c2 * lapH + viscosity * lapV;
  fragColor = vec4(clamp(h, -4.0, 4.0), C.x, 0.0, 1.0);
}`,

  // a disturbance of the surface: a bump (ring = 0) or a ring of the given radius
  plop: `${HEAD}
uniform sampler2D field; uniform float aspect, radius, ring, amount; uniform vec2 point;
void main () {
  vec2 p = vUv - point; p.x *= aspect;
  float d = length(p);
  float shape = ring > 0.0 ? exp(-pow(d - ring, 2.0) / radius) - exp(-d * d / radius) * 0.25 : exp(-d * d / radius);
  vec2 C = texture(field, vUv).xy;
  fragColor = vec4(C.x + amount * shape, C.y, 0.0, 1.0);
}`,

  display: `${HEAD}
uniform sampler2D dye, surface; uniform vec2 surfaceTexel; uniform vec3 paper; uniform float bump, refraction;
${PAINT}
void main () {
  float hL = texture(surface, vUv - vec2(surfaceTexel.x, 0.0)).x, hR = texture(surface, vUv + vec2(surfaceTexel.x, 0.0)).x;
  float hT = texture(surface, vUv + vec2(0.0, surfaceTexel.y)).x, hB = texture(surface, vUv - vec2(0.0, surfaceTexel.y)).x;
  vec2 slope = vec2(hR - hL, hT - hB);
  // the paint seen through the moving surface
  vec3 paint = texture(dye, vUv - slope * refraction).rgb;
  vec3 colour = kubelkaMunk(max(paint, 0.0), paper);
  // shading from one light at the top left: lit slopes brighten, the far sides darken, steep crests glint
  vec3 n = normalize(vec3(-slope * bump, 1.0));
  vec3 light = normalize(vec3(-0.55, 0.62, 0.56));
  float lambert = dot(n, light) - dot(vec3(0.0, 0.0, 1.0), light);
  float glint = pow(max(dot(reflect(-light, n), vec3(0.0, 0.0, 1.0)), 0.0), 80.0) * 0.18;
  // a surface ripple only ever brightens or shades the paint a little: never toward black
  colour = colour * clamp(1.0 + 1.4 * lambert, 0.86, 1.14) + glint;
  fragColor = vec4(pow(clamp(colour, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`,
} as const;

export type FragmentName = keyof typeof FRAGMENTS;
