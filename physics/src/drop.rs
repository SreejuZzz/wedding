//! A water drop on glass.
//!
//! [`Surface`] is the outline: a circle plus the Rayleigh surface modes n = 2, 3, 4, each a damped
//! oscillator with ω_n ∝ √(n(n−1)(n+2))·R^(−3/2), driven by the force the drop *feels* in its own frame:
//! the gravity along the glass minus its own acceleration (so a resting drop on tilted glass sags downhill,
//! and a jolt makes it ring), plus the drag of the contact line when it slides (it stretches into a
//! teardrop). Area is conserved.
//!
//! [`Drop`] is a single drop on a spring (the loader's); the page's drops live in [`crate::pond`].

use crate::math::{abs, atan2, clamp, cos, exp, sin, sqrt, substeps, STEP, TAU};

pub const OUTLINE: usize = 64;
/// the drop the constants are tuned for (px)
pub const R_REF: f32 = 34.0;
const MODES: [f32; 3] = [2.0, 3.0, 4.0];
/// ω₂ for a drop of radius 34 px (rad/s): it rings at ~3.2 Hz.
const OMEGA_REF: f32 = TAU * 3.2;
const ZETA: f32 = 0.11;
/// deformation per px/s² of inertial force (static ε = κ·a): 6000 px/s² gives ε₂ ≈ 0.16
const KAPPA: [f32; 3] = [0.16 / 6000.0, 0.07 / 6000.0, 0.05 / 6000.0];
/// gravity flattens a drop more than the same inertial jolt (it acts all the time and scales with the Bond
/// number ∝ R²): half-tilted glass (1200 px/s²) sags a 34 px drop by ε₂ ≈ 0.1, bulging downhill (n = 3)
const KAPPA_GRAVITY: [f32; 3] = [0.10 / 1200.0, 0.06 / 1200.0, 0.02 / 1200.0];
/// a sliding contact line drags the back of the drop: teardrop elongation per px/s of sliding speed
const KAPPA_SLIDE: [f32; 3] = [0.06 / 600.0, 0.05 / 600.0, 0.0];
const EPS_MAX: f32 = 0.22;

/// refractive index of water
pub const N_WATER: f32 = 1.333;
/// contact angle of water on a phone's oleophobic glass (≈ 105°)
const CONTACT_ANGLE: f32 = 105.0 * core::f32::consts::PI / 180.0;
/// capillary length √(γ/ρg) in CSS px: the page's scale, chosen so the biggest drop (r = 34) has a Bond
/// number (r/ℓc)² ≈ 0.5: slightly flattened by its weight; small drops are near-perfect spherical caps
pub const CAPILLARY: f32 = 48.0;
/// The page lies under the phone's cover glass (about 0.55 mm, assumed: phone cover glass is 0.4–0.8 mm),
/// here in CSS px at the page's scale (ℓc = 48 px stands for water's 2.7 mm), and its refractive index.
pub const GLASS: f32 = 9.8;
pub const N_GLASS: f32 = 1.52;
/// the glass as the water it bends like, near the axis (a slab of thickness t and index n_g shifts a
/// paraxial ray from water like t·n_w/n_g of water)
const DEPTH: f32 = GLASS * N_WATER / N_GLASS;
const MAGNIFY_MAX: f32 = 2.4;
/// samples of the profile, from the centre (ρ = 0) to the widest point seen from above (ρ = 1)
pub const PROFILE: usize = 64;

/// How a drop whose outline (seen from above) has radius `r` stands on the glass, and what it does to light.
#[derive(Clone, Copy, Debug)]
pub struct Optics {
    /// height of the top above the glass (px)
    pub height: f32,
    /// radius of curvature at the top (px)
    pub apex: f32,
    /// the paraxial magnification at the centre: 1 / (1 − (n − 1)/n · (height + DEPTH)/apex), DEPTH being the
    /// cover glass as the water it bends like
    pub magnify: f32,
    /// height above the glass at ρ = i/(PROFILE − 1) of the outline radius (the upper surface, single-valued)
    pub profile: [f32; PROFILE],
}

/// One Bashforth–Adams step: the sessile drop's meridian, by arc length s from the top, with z measured
/// down from the top. Young–Laplace: dφ/ds = 2/R₀ + z/ℓc² − sin φ / x.
fn meridian(state: [f32; 3], apex: f32) -> [f32; 3] {
    let [x, z, phi] = state;
    let curl = if x > 1e-4 { sin(phi) / x } else { 1.0 / apex };
    [cos(phi), sin(phi), 2.0 / apex + z / (CAPILLARY * CAPILLARY) - curl]
}

fn rk4(state: [f32; 3], apex: f32, h: f32) -> [f32; 3] {
    let add = |a: [f32; 3], b: [f32; 3], k: f32| [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
    let k1 = meridian(state, apex);
    let k2 = meridian(add(state, k1, h * 0.5), apex);
    let k3 = meridian(add(state, k2, h * 0.5), apex);
    let k4 = meridian(add(state, k3, h), apex);
    [
        state[0] + h / 6.0 * (k1[0] + 2.0 * k2[0] + 2.0 * k3[0] + k4[0]),
        state[1] + h / 6.0 * (k1[1] + 2.0 * k2[1] + 2.0 * k3[1] + k4[1]),
        state[2] + h / 6.0 * (k1[2] + 2.0 * k2[2] + 2.0 * k3[2] + k4[2]),
    ]
}

/// Integrates the meridian from the top until φ reaches `until`; calls `visit(x, z)` on the way.
fn trace(apex: f32, until: f32, mut visit: impl FnMut(f32, f32)) -> [f32; 3] {
    // the curvature changes over the smaller of the top's radius and the capillary length
    let h = apex.min(CAPILLARY) / 200.0;
    // start a hair off the axis on the sphere that osculates the top
    let s0 = h;
    let mut state = [s0, s0 * s0 / (2.0 * apex), s0 / apex];
    visit(0.0, 0.0);
    for _ in 0..20_000 {
        let next = rk4(state, apex, h);
        if next[2] >= until {
            // finish exactly at φ = until (linear in φ over the last step)
            let f = (until - state[2]) / (next[2] - state[2]).max(1e-9);
            let end = [state[0] + (next[0] - state[0]) * f, state[1] + (next[1] - state[1]) * f, until];
            visit(end[0], end[1]);
            return end;
        }
        state = next;
        visit(state[0], state[1]);
    }
    state
}

/// Solved drops on a 2 px grid of radii, filled as they are needed; in between, the shape is interpolated
/// (it varies smoothly with the size). Solving one takes ~1 ms; a split asks for two or three new sizes at once.
pub struct OpticsTable {
    solved: [Option<Optics>; TABLE],
}

const TABLE: usize = 40;
const STEP_R: f32 = 2.0;

impl OpticsTable {
    pub const fn new() -> Self {
        OpticsTable { solved: [None; TABLE] }
    }

    fn at(&mut self, i: usize) -> Optics {
        if let Some(o) = self.solved[i] {
            return o;
        }
        let o = optics(STEP_R * (i + 1) as f32);
        self.solved[i] = Some(o);
        o
    }

    pub fn get(&mut self, r: f32) -> Optics {
        let k = r / STEP_R - 1.0;
        if k < 0.0 || k >= (TABLE - 1) as f32 {
            return optics(r);
        }
        let i = k as usize;
        let f = k - i as f32;
        let (a, b) = (self.at(i), self.at(i + 1));
        let (ra, rb) = (STEP_R * (i + 1) as f32, STEP_R * (i + 2) as f32);
        let lerp = |x: f32, y: f32| x + (y - x) * f;
        // the shape as a fraction of the radius interpolates smoothly
        let height = lerp(a.height / ra, b.height / rb) * r;
        let apex = lerp(a.apex / ra, b.apex / rb) * r;
        let mut profile = [0.0; PROFILE];
        for (j, p) in profile.iter_mut().enumerate() {
            *p = lerp(a.profile[j] / ra, b.profile[j] / rb) * r;
        }
        Optics { height, apex, magnify: magnification(height, apex), profile }
    }
}

impl Default for OpticsTable {
    fn default() -> Self {
        Self::new()
    }
}

fn magnification(height: f32, apex: f32) -> f32 {
    let k = (N_WATER - 1.0) / N_WATER * (height + DEPTH) / apex;
    if k < 1.0 - 1.0 / MAGNIFY_MAX {
        1.0 / (1.0 - k)
    } else {
        MAGNIFY_MAX
    }
}

/// The sessile drop whose widest point (seen from above: where φ = 90°) has radius `r`.
pub fn optics(r: f32) -> Optics {
    let r = r.max(1.0);
    let half = core::f32::consts::FRAC_PI_2;
    // the widest radius grows with the top's radius of curvature: find R₀ by bisection
    let (mut lo, mut hi) = (r * 0.3, r * 40.0);
    for _ in 0..26 {
        let mid = 0.5 * (lo + hi);
        let wide = trace(mid, half, |_, _| {})[0];
        if wide < r {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let apex = 0.5 * (lo + hi);
    // the contact line (φ = θ) lies below the widest point: that is where the glass is
    let base = trace(apex, CONTACT_ANGLE, |_, _| {})[1];
    // the upper surface sampled at even fractions of the widest radius
    let mut profile = [0.0; PROFILE];
    let (mut px, mut pz) = (0.0f32, 0.0f32);
    let mut i = 0;
    trace(apex, half, |x, z| {
        while i < PROFILE {
            let want = r * i as f32 / (PROFILE - 1) as f32;
            if want > x {
                break;
            }
            let f = if x > px { (want - px) / (x - px) } else { 0.0 };
            profile[i] = base - (pz + (z - pz) * f);
            i += 1;
        }
        px = x;
        pz = z;
    });
    while i < PROFILE {
        profile[i] = base - pz;
        i += 1;
    }
    let height = base;
    Optics { height, apex, magnify: magnification(height, apex), profile }
}

#[derive(Clone, Copy)]
pub struct Surface {
    modes: [[f32; 4]; 3], // per mode: cos amp, sin amp, cos vel, sin vel
    pub outline: [f32; OUTLINE],
    pub stretch: f32,
}

impl Surface {
    pub const fn new(radius: f32) -> Self {
        Surface { modes: [[0.0; 4]; 3], outline: [radius; OUTLINE], stretch: 0.0 }
    }

    pub fn omega(radius: f32, n: f32) -> f32 {
        let scale = libm::powf(radius.max(1.0) / R_REF, -1.5);
        OMEGA_REF * scale * sqrt(n * (n - 1.0) * (n + 2.0) / 8.0)
    }

    /// Kicks the surface (a tap, or two drops joining along `angle`): adds velocity to every mode.
    pub fn jiggle(&mut self, radius: f32, amount: f32, angle: f32) {
        for (m, &n) in MODES.iter().enumerate() {
            let w = Self::omega(radius, n);
            self.modes[m][2] += amount * w * cos(n * angle);
            self.modes[m][3] += amount * w * sin(n * angle);
        }
    }

    /// One sub-step. `inertial`: the drop's own acceleration (felt backwards); `gravity`: gravity along the
    /// glass; `slide`: the sliding velocity (zero when carried or pinned). All in px/s² or px/s.
    pub fn drive(&mut self, radius: f32, inertial: (f32, f32), gravity: (f32, f32), slide: (f32, f32), wobble: f32, h: f32) {
        let bond = (radius / R_REF) * (radius / R_REF);
        for (m, &n) in MODES.iter().enumerate() {
            let w = Self::omega(radius, n);
            // the static shape each force would hold, as (cos nθ, sin nθ) amplitudes
            let mut target = (0.0, 0.0);
            for (vector, gain) in [
                ((-inertial.0, -inertial.1), KAPPA[m] * wobble),
                (gravity, KAPPA_GRAVITY[m] * bond),
                ((-slide.0, -slide.1), KAPPA_SLIDE[m]),
            ] {
                let size = sqrt(vector.0 * vector.0 + vector.1 * vector.1);
                if size > 0.0 {
                    let phi = atan2(vector.1, vector.0);
                    target.0 += gain * size * cos(n * phi);
                    target.1 += gain * size * sin(n * phi);
                }
            }
            let s = &mut self.modes[m];
            s[2] += (w * w * (target.0 - s[0]) - 2.0 * ZETA * w * s[2]) * h;
            s[3] += (w * w * (target.1 - s[1]) - 2.0 * ZETA * w * s[3]) * h;
            s[0] = clamp(s[0] + s[2] * h, -EPS_MAX, EPS_MAX);
            s[1] = clamp(s[1] + s[3] * h, -EPS_MAX, EPS_MAX);
        }
    }

    /// Recomputes the outline for this radius, rescaled so the area stays πR².
    pub fn shape(&mut self, radius: f32) {
        let mut energy = 0.0;
        for s in &self.modes {
            energy += s[0] * s[0] + s[1] * s[1];
        }
        // area of r(θ) = R(1 + Σ ε) is πR²(1 + Σε²/2)
        let norm = radius / sqrt(1.0 + 0.5 * energy);
        for i in 0..OUTLINE {
            let th = TAU * i as f32 / OUTLINE as f32;
            let mut d = 1.0;
            for (m, &n) in MODES.iter().enumerate() {
                d += self.modes[m][0] * cos(n * th) + self.modes[m][1] * sin(n * th);
            }
            self.outline[i] = norm * d;
        }
        self.stretch = sqrt(energy);
    }

    /// True when the surface has stopped moving (its shape may still be sagged).
    pub fn is_still(&self) -> bool {
        self.modes.iter().all(|s| abs(s[2]) + abs(s[3]) < 2e-3)
    }

    /// Lets a settled surface stop exactly.
    pub fn calm(&mut self) {
        for s in self.modes.iter_mut() {
            for v in s[2..].iter_mut() {
                *v *= exp(-1.0);
                if abs(*v) < 1e-5 {
                    *v = 0.0;
                }
            }
        }
    }
}

/// A single drop carried by a spring (the loader's drop).
pub struct Drop {
    pub radius: f32,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub tx: f32,
    pub ty: f32,
    pub k: f32,
    pub c: f32,
    pub wobble: f32,
    pub surface: Surface,
}

impl Drop {
    pub const fn new() -> Self {
        Drop { radius: R_REF, x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, tx: 0.0, ty: 0.0, k: 260.0, c: 24.0, wobble: 1.0, surface: Surface::new(R_REF) }
    }

    pub fn place(&mut self, x: f32, y: f32) {
        self.x = x;
        self.y = y;
        self.tx = x;
        self.ty = y;
        self.vx = 0.0;
        self.vy = 0.0;
    }

    pub fn step(&mut self, dt: f32) {
        let (steps, h) = substeps(dt, STEP);
        for _ in 0..steps {
            let ax = -self.k * (self.x - self.tx) - self.c * self.vx;
            let ay = -self.k * (self.y - self.ty) - self.c * self.vy;
            self.vx += ax * h;
            self.vy += ay * h;
            self.x += self.vx * h;
            self.y += self.vy * h;
            self.surface.drive(self.radius, (ax, ay), (0.0, 0.0), (0.0, 0.0), self.wobble, h);
        }
        self.surface.shape(self.radius);
    }
}

impl Default for Drop {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn area(outline: &[f32; OUTLINE]) -> f32 {
        outline.iter().map(|r| 0.5 * r * r * TAU / OUTLINE as f32).sum()
    }

    #[test]
    fn frequencies_follow_rayleigh() {
        let w2 = Surface::omega(R_REF, 2.0);
        assert!((Surface::omega(R_REF, 3.0) / w2 - (30.0f32 / 8.0).sqrt()).abs() < 1e-4);
        assert!((Surface::omega(R_REF, 4.0) / w2 - (72.0f32 / 8.0).sqrt()).abs() < 1e-4);
        assert!((Surface::omega(2.0 * R_REF, 2.0) / w2 - 2f32.powf(-1.5)).abs() < 1e-4);
    }

    #[test]
    fn area_is_conserved_while_it_wobbles() {
        let mut d = Drop::new();
        d.place(100.0, 100.0);
        d.tx = 400.0;
        let a0 = core::f32::consts::PI * R_REF * R_REF;
        let mut most: f32 = 0.0;
        for _ in 0..90 {
            d.step(1.0 / 60.0);
            most = most.max(d.surface.stretch);
            let a = area(&d.surface.outline);
            assert!((a - a0).abs() / a0 < 0.02, "area {a} vs {a0}");
        }
        assert!(most > 0.05, "the drop never deformed: {most}");
    }

    #[test]
    fn wobble_dies_away() {
        let mut s = Surface::new(R_REF);
        s.jiggle(R_REF, 0.1, 0.3);
        for _ in 0..2400 {
            s.drive(R_REF, (0.0, 0.0), (0.0, 0.0), (0.0, 0.0), 1.0, 1.0 / 240.0);
        }
        s.shape(R_REF);
        assert!(s.stretch < 1e-3 && s.is_still(), "still ringing: {}", s.stretch);
    }

    #[test]
    fn gravity_makes_it_sag_and_bulge_downhill() {
        let mut s = Surface::new(R_REF);
        // half-tilted glass, downhill = +y
        for _ in 0..2400 {
            s.drive(R_REF, (0.0, 0.0), (0.0, 1200.0), (0.0, 0.0), 1.0, 1.0 / 240.0);
        }
        s.shape(R_REF);
        let at = |deg: f32| s.outline[((deg / 360.0) * OUTLINE as f32) as usize % OUTLINE];
        // the downhill side (θ = 90°) reaches further than the uphill side (θ = 270°)
        assert!(at(90.0) > at(270.0) + 0.5, "downhill {} uphill {}", at(90.0), at(270.0));
        assert!(s.stretch > 0.05, "sag {}", s.stretch);
        let a0 = core::f32::consts::PI * R_REF * R_REF;
        assert!((area(&s.outline) - a0).abs() / a0 < 0.02);
    }

    #[test]
    fn carried_drop_follows_its_target() {
        let mut d = Drop::new();
        d.place(0.0, 0.0);
        d.tx = 120.0;
        d.ty = -40.0;
        for _ in 0..180 {
            d.step(1.0 / 60.0);
        }
        assert!((d.x - 120.0).abs() < 0.5 && (d.y + 40.0).abs() < 0.5);
    }

    #[test]
    fn a_small_drop_is_a_spherical_cap() {
        // Bond number ≈ 0: surface tension alone, the drop is part of a sphere of radius r (its widest radius)
        let r = 3.0;
        let o = optics(r);
        assert!((o.apex - r).abs() / r < 0.01, "apex {} for r {}", o.apex, r);
        // a sphere cut by the glass at 105°: height r(1 − cos 105°)
        let want = r * (1.0 - cos(CONTACT_ANGLE));
        assert!((o.height - want).abs() / want < 0.01, "height {} vs {}", o.height, want);
        // and the profile is the sphere's upper half
        for (i, &z) in o.profile.iter().enumerate() {
            let x = r * i as f32 / (PROFILE - 1) as f32;
            let sphere = o.height - r + sqrt((r * r - x * x).max(0.0));
            assert!((z - sphere).abs() < 0.02 * r, "at x = {x}: {z} vs {sphere}");
        }
    }

    #[test]
    fn weight_flattens_big_drops_and_small_ones_magnify_more() {
        let big = optics(R_REF);
        let small = optics(14.0);
        // gravity: the big drop's top is flatter (a larger apex radius than a sphere would have) and it stands
        // lower for its size
        assert!(big.apex > R_REF * 1.05, "apex {}", big.apex);
        assert!(big.height / R_REF < small.height / 14.0);
        assert!(small.magnify > big.magnify, "{} vs {}", small.magnify, big.magnify);
        assert!(big.magnify > 1.2 && big.magnify < 1.6, "big drop m = {}", big.magnify);
        // wider drops stand taller, toward a puddle's height: 2ℓc·sin(θ/2) for an endless puddle, a little more
        // for a round one (the curvature around its rim holds it up), approached from above as it widens
        let puddle = 2.0 * CAPILLARY * sin(CONTACT_ANGLE * 0.5);
        let mut last = 0.0;
        for r in [2.0, 6.0, 14.0, 34.0, 80.0, 300.0, 1200.0] {
            let o = optics(r);
            if r <= 80.0 {
                assert!(o.height > last, "r {r}: height {} after {last}", o.height);
            }
            last = o.height;
            assert!(o.magnify >= 1.0 && o.magnify <= MAGNIFY_MAX && o.magnify.is_finite());
            // the profile falls from the top to the rim
            assert!(o.profile.windows(2).all(|w| w[1] <= w[0] + 1e-3));
            assert!((o.profile[0] - o.height).abs() < 1e-3);
        }
        let wide = optics(300.0).height;
        let wider = optics(1200.0).height;
        assert!(wide > puddle && wider > puddle && wider < wide, "{wide}, {wider} vs {puddle}");
        assert!((wider - puddle) / puddle < 0.08);
    }

    #[test]
    fn the_table_matches_a_fresh_solve_between_its_points() {
        let mut table = OpticsTable::new();
        for r in [5.3, 14.0, 21.7, 33.1, 47.9] {
            let (t, o) = (table.get(r), optics(r));
            assert!((t.height - o.height).abs() / o.height < 0.01, "r {r}: height {} vs {}", t.height, o.height);
            assert!((t.apex - o.apex).abs() / o.apex < 0.01, "r {r}: apex {} vs {}", t.apex, o.apex);
            assert!((t.magnify - o.magnify).abs() < 0.01);
            for j in 0..PROFILE {
                assert!((t.profile[j] - o.profile[j]).abs() < 0.01 * r, "r {r}, sample {j}");
            }
        }
    }
}
