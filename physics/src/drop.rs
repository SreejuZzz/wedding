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
/// capillary length √(γ/ρg) in CSS px: the page's scale, chosen so the biggest drop is a slightly flattened
/// cap (Bond number ≈ 0.5) and the small ones are near-perfect caps
pub const CAPILLARY: f32 = 48.0;
/// what the drop magnifies lies this far below its base (the cover glass), in px
const DEPTH: f32 = 3.0;
const MAGNIFY_MAX: f32 = 2.4;

/// How a drop of contact radius `r` stands on the glass and what it does to light.
///
/// The profile is z(ρ) = h·(1 − ρ^s)^½ for ρ = distance / outline radius: s = 2 is a spherical-ish cap
/// (small drops, surface tension wins); gravity (the Bond number (r/ℓc)²) raises s, flattening the top into
/// a puddle. The height is the cap's height r(1 − cos θ)/sin θ, limited by the puddle height 2ℓc·sin(θ/2).
/// The lens's magnification is the paraxial one of a single spherical surface over an object `DEPTH` below
/// the base: m = 1 / (1 − (n − 1)/n · (h + DEPTH)/R_apex), with R_apex fitted to the profile's inner half.
#[derive(Clone, Copy, Debug)]
pub struct Optics {
    pub height: f32,
    pub exponent: f32,
    pub apex: f32,
    pub magnify: f32,
}

pub fn optics(r: f32) -> Optics {
    let r = r.max(1.0);
    let bond = (r / CAPILLARY) * (r / CAPILLARY);
    let cap = r * (1.0 - cos(CONTACT_ANGLE)) / sin(CONTACT_ANGLE);
    let puddle = 2.0 * CAPILLARY * sin(CONTACT_ANGLE * 0.5);
    let height = 1.0 / sqrt(1.0 / (cap * cap) + 1.0 / (puddle * puddle));
    let exponent = 2.0 + 1.2 * bond;
    // the sphere through the apex and the profile at half the radius
    let sag = height * (1.0 - sqrt(1.0 - libm::powf(0.5, exponent)));
    let apex = (0.25 * r * r + sag * sag) / (2.0 * sag);
    let k = (N_WATER - 1.0) / N_WATER * (height + DEPTH) / apex;
    let magnify = if k < 1.0 - 1.0 / MAGNIFY_MAX { 1.0 / (1.0 - k) } else { MAGNIFY_MAX };
    Optics { height, exponent, apex, magnify }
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
    fn small_drops_stand_rounder_and_magnify_more() {
        let big = optics(R_REF);
        let small = optics(14.0);
        // a gravity-flattened big drop vs a near-perfect small cap
        assert!(big.exponent > small.exponent);
        assert!(small.height / 14.0 > big.height / R_REF, "the small one is taller for its size");
        assert!(small.magnify > big.magnify, "{} vs {}", small.magnify, big.magnify);
        assert!(big.magnify > 1.2 && big.magnify < 1.5, "big drop m = {}", big.magnify);
        for r in [2.0, 6.0, 10.0, 20.0, 34.0, 60.0, 200.0] {
            let o = optics(r);
            assert!(o.magnify >= 1.0 && o.magnify <= MAGNIFY_MAX && o.magnify.is_finite());
            // never taller than a puddle of water can stand
            assert!(o.height <= 2.0 * CAPILLARY * sin(CONTACT_ANGLE * 0.5) + 1e-3);
        }
    }
}
