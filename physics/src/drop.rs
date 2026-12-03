//! A water drop on the glass. Its centre is a mass that is either carried (a spring to the finger or the
//! mouse) or free (rolling downhill with the phone's tilt, slowed by friction, bouncing off the screen
//! edges). Its outline is a circle plus the Rayleigh surface modes n = 2, 3, 4, each a damped oscillator
//! with ω_n ∝ √(n(n−1)(n+2))·R^(−3/2), driven by the acceleration the drop feels. Area is conserved.

use crate::math::{abs, atan2, clamp, cos, exp, sin, sqrt, substeps, STEP, TAU};

pub const OUTLINE: usize = 64;
const MODES: [f32; 3] = [2.0, 3.0, 4.0];
/// ω₂ for a drop of radius 34 px (rad/s): it rings at ~3.2 Hz.
const OMEGA_REF: f32 = TAU * 3.2;
const ZETA: f32 = 0.11;
/// Deformation per px/s² of felt acceleration (static ε = κ·a/ω²): 6000 px/s² gives ε₂ ≈ 0.16.
const KAPPA: [f32; 3] = [0.16 / 6000.0, 0.07 / 6000.0, 0.05 / 6000.0];
const EPS_MAX: f32 = 0.2;

pub struct Drop {
    pub radius: f32,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub tx: f32,
    pub ty: f32,
    pub held: bool,
    /// spring to the target while held (1/s², 1/s)
    pub k: f32,
    pub c: f32,
    /// how strongly the surface answers acceleration (1 = a 34 px drop of water)
    pub wobble: f32,
    /// free: tilt (unit-free, −1…1) and the screen it rolls on
    pub tilt_x: f32,
    pub tilt_y: f32,
    pub width: f32,
    pub height: f32,
    /// acceleration of the page the drop sits over (felt by the modes only)
    pub frame_ax: f32,
    pub frame_ay: f32,
    modes: [[f32; 4]; 3], // per mode: cos amp, sin amp, cos vel, sin vel
    pub outline: [f32; OUTLINE],
    pub stretch: f32,
}

impl Drop {
    pub const fn new() -> Self {
        Drop {
            radius: 34.0,
            x: 0.0,
            y: 0.0,
            vx: 0.0,
            vy: 0.0,
            tx: 0.0,
            ty: 0.0,
            held: false,
            k: 260.0,
            c: 24.0,
            wobble: 1.0,
            tilt_x: 0.0,
            tilt_y: 0.0,
            width: 390.0,
            height: 844.0,
            frame_ax: 0.0,
            frame_ay: 0.0,
            modes: [[0.0; 4]; 3],
            outline: [34.0; OUTLINE],
            stretch: 0.0,
        }
    }

    pub fn place(&mut self, x: f32, y: f32) {
        self.x = x;
        self.y = y;
        self.tx = x;
        self.ty = y;
        self.vx = 0.0;
        self.vy = 0.0;
    }

    pub fn omega(&self, n: f32) -> f32 {
        let scale = libm::powf(self.radius / 34.0, -1.5);
        OMEGA_REF * scale * sqrt(n * (n - 1.0) * (n + 2.0) / 8.0)
    }

    /// Kicks the surface (a tap): adds velocity to every mode.
    pub fn jiggle(&mut self, amount: f32, angle: f32) {
        for (m, &n) in MODES.iter().enumerate() {
            let w = self.omega(n);
            self.modes[m][2] += amount * w * cos(n * angle);
            self.modes[m][3] += amount * w * sin(n * angle);
        }
    }

    pub fn step(&mut self, dt: f32) {
        let (steps, h) = substeps(dt, STEP);
        for _ in 0..steps {
            let (ax, ay) = if self.held {
                (-self.k * (self.x - self.tx) - self.c * self.vx, -self.k * (self.y - self.ty) - self.c * self.vy)
            } else {
                // rolling on the glass: gravity along the tilt, rolling friction
                let g = 2400.0;
                (g * self.tilt_x - 2.6 * self.vx, g * self.tilt_y - 2.6 * self.vy)
            };
            self.vx += ax * h;
            self.vy += ay * h;
            self.x += self.vx * h;
            self.y += self.vy * h;
            if !self.held {
                self.walls();
            }
            let fx = ax + self.frame_ax;
            let fy = ay + self.frame_ay;
            self.drive_modes(fx, fy, h);
        }
        self.shape();
    }

    fn walls(&mut self) {
        let r = self.radius;
        let (lo_x, hi_x) = (r, (self.width - r).max(r));
        let (lo_y, hi_y) = (r, (self.height - r).max(r));
        let e = 0.35;
        if self.x < lo_x {
            self.x = lo_x;
            if self.vx < 0.0 {
                self.vx = -self.vx * e;
            }
        } else if self.x > hi_x {
            self.x = hi_x;
            if self.vx > 0.0 {
                self.vx = -self.vx * e;
            }
        }
        if self.y < lo_y {
            self.y = lo_y;
            if self.vy < 0.0 {
                self.vy = -self.vy * e;
            }
        } else if self.y > hi_y {
            self.y = hi_y;
            if self.vy > 0.0 {
                self.vy = -self.vy * e;
            }
        }
    }

    fn drive_modes(&mut self, fx: f32, fy: f32, h: f32) {
        let a = sqrt(fx * fx + fy * fy);
        let phi = atan2(fy, fx);
        for (m, &n) in MODES.iter().enumerate() {
            let w = self.omega(n);
            let f = KAPPA[m] * self.wobble * w * w * a;
            let (fc, fs) = (f * cos(n * phi), f * sin(n * phi));
            let s = &mut self.modes[m];
            s[2] += (fc - w * w * s[0] - 2.0 * ZETA * w * s[2]) * h;
            s[3] += (fs - w * w * s[1] - 2.0 * ZETA * w * s[3]) * h;
            s[0] = clamp(s[0] + s[2] * h, -EPS_MAX, EPS_MAX);
            s[1] = clamp(s[1] + s[3] * h, -EPS_MAX, EPS_MAX);
        }
    }

    fn shape(&mut self) {
        let mut energy = 0.0;
        for s in &self.modes {
            energy += s[0] * s[0] + s[1] * s[1];
        }
        // area of r(θ) = R(1 + Σ ε) is πR²(1 + Σε²/2): rescale so it stays πR²
        let norm = self.radius / sqrt(1.0 + 0.5 * energy);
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

    pub fn is_still(&self) -> bool {
        let mut e = 0.0;
        for s in &self.modes {
            e += abs(s[0]) + abs(s[1]) + abs(s[2]) * 0.01 + abs(s[3]) * 0.01;
        }
        e < 1e-3 && abs(self.vx) + abs(self.vy) < 0.5 && (!self.held || abs(self.x - self.tx) + abs(self.y - self.ty) < 0.3)
    }

    /// Lets the surface settle exactly (after it has stopped moving visibly).
    pub fn calm(&mut self) {
        for s in self.modes.iter_mut() {
            for v in s.iter_mut() {
                *v *= exp(-1.0);
                if abs(*v) < 1e-5 {
                    *v = 0.0;
                }
            }
        }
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

    fn area(d: &Drop) -> f32 {
        // polar area ½∮r²dθ
        let mut a = 0.0;
        for r in d.outline {
            a += 0.5 * r * r * TAU / OUTLINE as f32;
        }
        a
    }

    #[test]
    fn frequencies_follow_rayleigh() {
        let d = Drop::new();
        let r3 = d.omega(3.0) / d.omega(2.0);
        let r4 = d.omega(4.0) / d.omega(2.0);
        assert!((r3 - (30.0f32 / 8.0).sqrt()).abs() < 1e-4);
        assert!((r4 - (72.0f32 / 8.0).sqrt()).abs() < 1e-4);
        let mut big = Drop::new();
        big.radius = 68.0;
        assert!((big.omega(2.0) / d.omega(2.0) - 2f32.powf(-1.5)).abs() < 1e-4);
    }

    #[test]
    fn area_is_conserved_while_it_wobbles() {
        let mut d = Drop::new();
        d.held = true;
        d.place(100.0, 100.0);
        d.tx = 400.0;
        let a0 = core::f32::consts::PI * 34.0 * 34.0;
        let mut most: f32 = 0.0;
        for _ in 0..90 {
            d.step(1.0 / 60.0);
            most = most.max(d.stretch);
            let a = area(&d);
            assert!((a - a0).abs() / a0 < 0.02, "area {} vs {}", a, a0);
        }
        assert!(most > 0.05, "the drop never deformed: {most}");
    }

    #[test]
    fn wobble_dies_away() {
        let mut d = Drop::new();
        d.jiggle(0.1, 0.3);
        for _ in 0..600 {
            d.step(1.0 / 60.0);
        }
        assert!(d.stretch < 1e-3, "still ringing: {}", d.stretch);
    }

    #[test]
    fn free_drop_rolls_downhill_and_stays_on_screen() {
        let mut d = Drop::new();
        d.place(200.0, 400.0);
        d.tilt_y = 0.3;
        for _ in 0..600 {
            d.step(1.0 / 60.0);
            assert!(d.y <= d.height - d.radius + 1e-3);
        }
        assert!((d.y - (d.height - d.radius)).abs() < 1.0, "y = {}", d.y);
    }

    #[test]
    fn carried_drop_follows_the_finger() {
        let mut d = Drop::new();
        d.held = true;
        d.place(0.0, 0.0);
        d.tx = 120.0;
        d.ty = -40.0;
        for _ in 0..180 {
            d.step(1.0 / 60.0);
        }
        assert!((d.x - 120.0).abs() < 0.5 && (d.y + 40.0).abs() < 0.5);
    }
}
