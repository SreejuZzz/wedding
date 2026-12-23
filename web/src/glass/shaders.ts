/**
 * GLSL for the glass layer: the light on the water drops and the soap bubbles.
 *
 * Coordinates: CSS px, x right, y down, z out of the screen toward the guest. The eye looks straight in, along
 * (0, 0, −1). Colours are linear light, relative to the screen's white (1); the output is premultiplied, so
 * what lies under a pixel is kept by (1 − alpha) and the light the pixel adds is its rgb.
 */

export const VERTEX = `#version 300 es
in vec2 a_corner;
uniform vec2 u_view;
uniform vec2 u_center;
uniform float u_half;
out vec2 v_p;
void main() {
  v_p = a_corner * u_half;
  vec2 px = u_center + v_p;
  gl_Position = vec4(px.x / u_view.x * 2.0 - 1.0, 1.0 - px.y / u_view.y * 2.0, 0.0, 1.0);
}`;

/**
 * The room the glass reflects. Its light is far brighter than a screen's (a window by day ≈ 10× a phone's
 * white, a lamp more), so even the 2 % that water reflects head-on shows as a highlight. Below the glass's
 * plane a reflection sees the screen itself, at a grazing angle, where a screen sends out little light.
 * `u_light` points at the window; it swings with the phone's tilt (or follows the mouse on a computer).
 */
const ROOM = `
const float PI = 3.14159265;
uniform vec3 u_light;
/** how a screen's brightness falls off with the angle it is seen at (assumed cos¹: between an OLED's near
    Lambertian spread and an LCD's narrower one) */
float screenGlow(float c) { return max(c, 0.0); }
vec3 room(vec3 d) {
  if (d.z < 0.0) return vec3(0.93 * screenGlow(-d.z));
  float toward = dot(d, u_light);
  // walls and ceiling, lit from the window side
  vec3 c = mix(vec3(0.16, 0.16, 0.17), vec3(0.42, 0.41, 0.40), smoothstep(-0.7, 0.9, toward));
  // the guest's head, straight out from the screen and a little toward its bottom
  vec3 head = normalize(vec3(0.0, 0.3, 1.0));
  c = mix(c, vec3(0.04, 0.035, 0.035), 0.85 * smoothstep(0.94, 0.975, dot(d, head)));
  // the window: a rectangle around the light's direction with a cross of glazing bars
  vec3 e1 = normalize(cross(vec3(0.0, 0.0, 1.0), u_light));
  vec3 e2 = cross(u_light, e1);
  if (toward > 0.05) {
    float a = dot(d, e1) / toward;
    float b = dot(d, e2) / toward;
    float pane = smoothstep(0.50, 0.46, abs(a)) * smoothstep(0.36, 0.32, abs(b));
    float bars = max(smoothstep(0.022, 0.010, abs(a)), smoothstep(0.022, 0.010, abs(b)));
    c = mix(c, vec3(9.0, 9.4, 10.0), pane * (1.0 - 0.9 * bars));
  }
  // a lamp beside it, further toward the light's side: a bulb is ~100× a screen's white, so even water's 2 %
  // shows as a glint
  vec3 lamp = normalize(u_light + vec3(-0.2, -0.13, 0.0));
  float l = dot(d, lamp);
  c += vec3(130.0, 110.0, 80.0) * smoothstep(0.9975, 0.9990, l) + vec3(0.9, 0.75, 0.55) * smoothstep(0.985, 0.9985, l) * 0.6;
  return c;
}
/** linear light → sRGB */
vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
/**
 * The premultiplied pixel for "keep (1 − a) of the page, add light c" (linear). The browser blends encoded
 * colours, so the colour is encoded before it is weighted, not after (weighting first would turn a little dim
 * light into a milky haze). Light brighter than the page can be clips to white: it covers as much as it adds.
 */
vec4 premultiplied(vec3 c, float a) {
  float cover = clamp(max(a, max(c.r, max(c.g, c.b))), 0.0, 1.0);
  if (cover < 1e-4) return vec4(0.0);
  return vec4(encode(c / cover) * cover, cover);
}
/** exact unpolarised Fresnel reflectance from air into index n at incidence cos i */
float fresnel(float ci, float n) {
  ci = clamp(ci, 0.0, 1.0);
  float s2 = (1.0 - ci * ci) / (n * n);
  float ct = sqrt(max(0.0, 1.0 - s2));
  float rs = (ci - n * ct) / (ci + n * ct);
  float rp = (n * ci - ct) / (n * ci + ct);
  return 0.5 * (rs * rs + rp * rp);
}
`;

/**
 * A water drop on the glass. Its shape seen from above is the live outline (`u_outline`: radius per angle, as
 * a multiple of r); its surface is drop.rs's solved Young–Laplace profile (`u_profile`: height and slope from
 * the centre out). Per pixel: the surface normal, Fresnel reflection of the room, and how much of the page's
 * own light gets through. That light leaves the page through the cover glass and the water at an angle; the
 * same ray in air would leave at sin θ_a = n_water·sin θ_water (Snell through flat layers), and a screen sends
 * little light out at steep angles, so the steep rim goes dark, as it does on a real phone.
 */
export const DROP = `#version 300 es
precision highp float;
${ROOM}
uniform sampler2D u_outline;
uniform sampler2D u_profile;
uniform float u_row;
uniform float u_r;
in vec2 v_p;
out vec4 o;
const float N_WATER = 1.333;
void main() {
  float d = length(v_p);
  float phi = atan(v_p.y, v_p.x);
  float rim = texture(u_outline, vec2(phi / (2.0 * PI) + 0.5 / 64.0, u_row)).r * u_r;
  float rho = d / rim;
  float px = 1.0 / max(rim, 1.0);
  if (rho > 1.0 + px) discard;
  vec2 pr = texture(u_profile, vec2(clamp(rho, 0.0, 1.0) * (63.0 / 64.0) + 0.5 / 64.0, u_row)).rg;
  // the surface falls away from the centre; seen from above the rim is near vertical (keep it finite)
  float fall = min(-pr.y, 11.4);
  vec2 er = d > 1e-4 ? v_p / d : vec2(1.0, 0.0);
  vec3 n = normalize(vec3(er * fall, 1.0));
  float ci = n.z;
  float R = fresnel(ci, N_WATER);
  vec3 env = room(vec3(0.0, 0.0, -1.0) + 2.0 * ci * n);
  vec3 t = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / N_WATER);
  float sinA = N_WATER * length(t.xy);
  float E = sinA < 1.0 ? screenGlow(sqrt(1.0 - sinA * sinA)) : 0.04;
  float cover = smoothstep(1.0 + px, 1.0 - px, rho);
  o = premultiplied(R * env * cover, (1.0 - (1.0 - R) * E) * cover);
}`;

/**
 * A soap bubble: a thin film around air, seen as a sphere (its outline wobbling in modes 2 and 3). The film's
 * colour is thin-film interference (`u_film`: the table built in film.ts, by thickness and incidence) of the
 * room's light, from the front face and, through it, the back face (the inside of the far wall, a concave
 * mirror). The film is thicker at the bottom (it drains), swirls, and late in life thins at the top until a
 * black patch shows. A double bubble's two spheres stop where they meet, and the smaller one draws the shared
 * wall, which bulges into the bigger one. A burst opens from the top and sweeps round.
 */
export const BUBBLE = `#version 300 es
precision highp float;
${ROOM}
uniform sampler2D u_film;
uniform sampler2D u_noise;
uniform float u_r;
uniform vec4 u_modes;
/** mean thickness (nm), age (0…1), seed, time (s) */
uniform vec4 u_state;
uniform vec3 u_up;
/** partner centre (relative, px), radius (px), present */
uniform vec4 u_partner;
/** wall: centre (relative, px), radius (px; 0 = flat), on */
uniform vec4 u_wall;
/** wall: axis toward the partner, junction distance along it, junction circle's radius */
uniform vec4 u_axis;
uniform float u_burst;
in vec2 v_p;
out vec4 o;

/**
 * The film's thickness (nm) at s on the sphere. Liquid drains down, so the film thickens from top to bottom
 * (the colour bands run across the bubble); slow swirls (Marangoni flow) bend the bands; late in life the top
 * thins to a few tens of nm, where it reflects nothing (the black patch before a burst).
 */
float thickness(vec3 s) {
  float h = dot(s, u_up);
  float t = u_state.w;
  // one or two broad swirls per bubble, drifting slowly
  vec2 uv = vec2(atan(s.x, s.z) * 0.09 + u_state.z, s.y * 0.11 + u_state.z * 0.37) + vec2(t * 0.004, -t * 0.006);
  float n = texture(u_noise, uv).r * 0.7 + texture(u_noise, uv * 1.9 + 0.37 + vec2(-t * 0.007, t * 0.003)).r * 0.3;
  float height = h + 0.55 * (n - 0.5);
  float d = u_state.x * mix(1.9, 0.38, 0.5 + 0.5 * height);
  float late = smoothstep(0.8, 1.0, u_state.y);
  return d * mix(1.0, 0.025, late * smoothstep(0.6, 0.95, height));
}
vec4 film(float d, float ci) {
  return texture(u_film, vec2(clamp(d / 1200.0, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, clamp((ci - 0.02) / 0.98, 0.0, 1.0) * (15.0 / 16.0) + 0.5 / 16.0));
}
/** what is left of the film at s while it bursts: 0 inside the hole, the rim of gathered liquid bright */
vec2 burst(vec3 s) {
  if (u_burst < 0.0) return vec2(1.0, 0.0);
  float ang = acos(clamp(dot(s, u_up), -1.0, 1.0));
  float edge = u_burst * PI * 1.08;
  return vec2(smoothstep(edge, edge + 0.06, ang), smoothstep(0.16, 0.0, abs(ang - edge - 0.05)));
}
void main() {
  vec2 p = v_p;
  float phi = atan(p.y, p.x);
  float R = u_r * (1.0 + u_modes.x * cos(2.0 * phi) + u_modes.y * sin(2.0 * phi) + u_modes.z * cos(3.0 * phi) + u_modes.w * sin(3.0 * phi));
  vec2 q = p / R;
  float r2 = dot(q, q);
  float px = 1.0 / max(R, 1.0);
  if (r2 > (1.0 + px) * (1.0 + px)) discard;
  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 nf = vec3(q, z);
  vec3 nb = vec3(q, -z);
  float inF = 0.0;
  float inB = 0.0;
  if (u_partner.w > 0.5) {
    vec3 cp = vec3(u_partner.xy, 0.0);
    inF = smoothstep(u_partner.z + 0.8, u_partner.z - 0.8, length(vec3(p, z * R) - cp));
    inB = smoothstep(u_partner.z + 0.8, u_partner.z - 0.8, length(vec3(p, -z * R) - cp));
  }
  vec2 bf = burst(nf);
  vec2 bb = burst(nb);
  vec4 F = film(thickness(nf), z);
  vec4 B = film(thickness(nb), z);
  float kf = (1.0 - inF) * bf.x;
  float kb = (1.0 - inB) * bb.x;
  vec3 rf = vec3(0.0, 0.0, -1.0) + 2.0 * z * nf;
  vec3 rb = vec3(-2.0 * z * q, -1.0 + 2.0 * z * z);
  vec3 c = kf * F.rgb * room(rf) + kb * (1.0 - kf * F.a) * B.rgb * room(rb);
  float a = kf * F.a + kb * (1.0 - kf * F.a) * B.a;
  // the burst's rim: liquid gathered as the film retracts, briefly a bright ring
  float ring = max(bf.y * (1.0 - inF), bb.y * (1.0 - inB));
  c += vec3(0.55) * ring;
  a += 0.45 * ring * (1.0 - a);
  // the shared wall of a double bubble, seen side-on (its plane holds the line of view)
  if (u_wall.w > 0.5 && u_burst < 0.0) {
    float along = dot(p, u_axis.xy);
    vec2 perpv = vec2(-u_axis.y, u_axis.x);
    float across = abs(dot(p, perpv));
    if (u_wall.z > 0.0) {
      vec2 rel = p - u_wall.xy;
      float s2 = dot(rel, rel);
      if (s2 < u_wall.z * u_wall.z && along > u_axis.z && across < u_axis.w + 1.0) {
        float wz = sqrt(u_wall.z * u_wall.z - s2);
        float cw = wz / u_wall.z;
        vec3 nw = vec3(rel, wz) / u_wall.z;
        vec4 W = film(u_state.x * 0.9, cw);
        // two faces of the wall lie on this line of view (z = ±wz): both reflect
        vec3 col = W.rgb * (room(vec3(0.0, 0.0, -1.0) + 2.0 * cw * nw) + room(vec3(-2.0 * cw * nw.xy, -1.0 + 2.0 * cw * cw)));
        float cover = smoothstep(u_wall.z, u_wall.z - 1.0, sqrt(s2));
        c += col * cover;
        a += (1.0 - a) * min(1.0, 2.0 * W.a) * cover;
      }
    } else {
      // equal bubbles: a flat wall exactly edge-on, a fine bright line
      float line = smoothstep(1.1, 0.0, abs(along - u_axis.z)) * step(across, u_axis.w);
      vec4 W = film(u_state.x * 0.9, 0.03);
      c += W.rgb * room(vec3(u_axis.xy, 0.15)) * line;
      a += (1.0 - a) * W.a * line;
    }
  }
  float cover = smoothstep(1.0 + px, 1.0 - px, sqrt(r2));
  o = premultiplied(c * cover, clamp(a, 0.0, 1.0) * cover);
}`;
