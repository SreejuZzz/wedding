//! Petals falling through air. Each petal is a thin plate in the quasi-steady model of Andersen,
//! Pesavento & Wang (J. Fluid Mech. 541, 2005): drag that depends on the angle of attack
//! (A − B·cos 2α)|V|, lift from circulation Γ = −½C_T·uw/|V| + ½C_R·l·ω, the added-mass torque that
//! turns a plate broadside to its motion, and rotational damping. Nothing else steers them: fluttering
//! and tumbling come out of these terms. The air moves too: the button blows a decaying gust, and the
//! moving drop drags air with it.

use crate::math::{abs, clamp, cos, exp, sin, sqrt, substeps, Rng, PI, TAU};

pub const MAX_PETALS: usize = 240;
pub const OUT_STRIDE: usize = 8;
const MAX_GUSTS: usize = 8;
const STEP: f32 = 1.0 / 240.0;
const GRAVITY: f32 = 900.0;
const A: f32 = 1.4;
const B: f32 = 1.0;
const C_T: f32 = 1.2;
const C_R: f32 = PI;
const MU1: f32 = 0.2;
const MU2: f32 = 0.2;
/// Lift relative to drag. The published value is 1 in its own units; 4 is what makes 8–10 px petals at
/// this drag flutter and glide the way real ones do (side-to-side swings of a few chord lengths).
const LIFT: f32 = 4.0;

/// jasmine (small, light, many), kanakambaram (orange), rose (bigger, heavier, tumbles more)
#[derive(Clone, Copy)]
pub struct Kind {
    pub len: f32,
    pub wid: f32,
    pub weight: f32,
    pub drag: f32,
    pub turn: f32,
    pub spin_damp: f32,
}

pub const KINDS: [Kind; 3] = [
    Kind { len: 9.0, wid: 4.0, weight: 5.0, drag: 0.022, turn: 0.0022, spin_damp: 10.0 },
    Kind { len: 8.0, wid: 6.0, weight: 3.0, drag: 0.018, turn: 0.0020, spin_damp: 10.0 },
    Kind { len: 10.0, wid: 8.0, weight: 2.0, drag: 0.014, turn: 0.0016, spin_damp: 8.0 },
];

#[derive(Clone, Copy, Default)]
pub struct Petal {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub th: f32,
    pub om: f32,
    pub roll: f32,
    pub roll_rate: f32,
    pub yaw: f32,
    pub scale: f32,
    pub kind: u8,
}

#[derive(Clone, Copy, Default)]
struct Gust {
    x: f32,
    y: f32,
    strength: f32,
    age: f32,
}

pub struct Petals {
    pub n: usize,
    pub items: [Petal; MAX_PETALS],
    gusts: [Gust; MAX_GUSTS],
    n_gusts: usize,
    /// the moving drop: position, velocity, radius
    pub stir: [f32; 5],
    pub width: f32,
    pub height: f32,
    rng: Rng,
    pub out: [f32; MAX_PETALS * OUT_STRIDE],
}

impl Petals {
    pub const fn new() -> Self {
        Petals {
            n: 0,
            items: [Petal { x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, th: 0.0, om: 0.0, roll: 0.0, roll_rate: 0.0, yaw: 0.0, scale: 1.0, kind: 0 }; MAX_PETALS],
            gusts: [Gust { x: 0.0, y: 0.0, strength: 0.0, age: 0.0 }; MAX_GUSTS],
            n_gusts: 0,
            stir: [0.0; 5],
            width: 390.0,
            height: 844.0,
            rng: Rng::new(0x5EED),
            out: [0.0; MAX_PETALS * OUT_STRIDE],
        }
    }

    fn pick_kind(&mut self) -> u8 {
        let total: f32 = KINDS.iter().map(|k| k.weight).sum();
        let mut r = self.rng.unit() * total;
        for (i, k) in KINDS.iter().enumerate() {
            r -= k.weight;
            if r < 0.0 {
                return i as u8;
            }
        }
        0
    }

    /// Throws `count` petals up from (x, y) and starts a gust there.
    pub fn burst(&mut self, x: f32, y: f32, count: usize, seed: u32) {
        self.rng = Rng::new(seed ^ 0xA5A5_1234);
        self.gust(x, y, 1.0);
        for _ in 0..count {
            if self.n >= MAX_PETALS {
                break;
            }
            let kind = self.pick_kind();
            let p = Petal {
                x: x + self.rng.range(-40.0, 40.0),
                y: y + self.rng.range(-10.0, 10.0),
                vx: self.rng.range(-260.0, 260.0),
                vy: self.rng.range(-1150.0, -520.0),
                th: self.rng.range(0.0, TAU),
                om: self.rng.range(-12.0, 12.0),
                roll: self.rng.range(0.0, TAU),
                roll_rate: self.rng.range(1.2, 3.4) * if self.rng.unit() < 0.5 { -1.0 } else { 1.0 },
                yaw: self.rng.range(-1.1, 1.1),
                scale: self.rng.range(0.85, 1.3),
                kind,
            };
            self.items[self.n] = p;
            self.n += 1;
        }
    }

    /// A gust of air rising from (x, y), dying away over ~2 s.
    pub fn gust(&mut self, x: f32, y: f32, strength: f32) {
        let g = Gust { x, y, strength, age: 0.0 };
        if self.n_gusts < MAX_GUSTS {
            self.gusts[self.n_gusts] = g;
            self.n_gusts += 1;
        } else {
            self.gusts[0] = g;
        }
    }

    /// Air velocity at (x, y).
    pub fn wind(&self, x: f32, y: f32) -> (f32, f32) {
        let (mut wx, mut wy) = (0.0, 0.0);
        for g in &self.gusts[..self.n_gusts] {
            let up = g.y - y; // height above the hand
            if up < -80.0 {
                continue;
            }
            let spread = 120.0 + 0.4 * up.max(0.0); // the jet widens as it rises
            let dx = x - g.x;
            let profile = exp(-dx * dx / (2.0 * spread * spread)) * exp(-up.max(0.0) / 900.0);
            let s = g.strength * 900.0 * exp(-g.age / 0.7) * profile;
            wx += s * 0.5 * dx / spread;
            wy -= s;
        }
        let [sx, sy, svx, svy, sr] = self.stir;
        if sr > 0.0 {
            let (dx, dy) = (x - sx, y - sy);
            let f = exp(-(dx * dx + dy * dy) / (4.0 * sr * sr));
            wx += svx * f * 0.8;
            wy += svy * f * 0.8;
        }
        (wx, wy)
    }

    fn advance(&self, p: &mut Petal, h: f32) {
        let k = KINDS[p.kind as usize];
        let l = k.len * p.scale;
        let (wx, wy) = self.wind(p.x, p.y);
        let (rx, ry) = (p.vx - wx, p.vy - wy);
        let speed = sqrt(rx * rx + ry * ry) + 1e-3;
        let (c, s) = (cos(p.th), sin(p.th));
        // velocity relative to the air, along the chord (u) and across it (w)
        let u = rx * c + ry * s;
        let w = -rx * s + ry * c;
        let cos2a = (u * u - w * w) / (speed * speed);
        let drag = k.drag * (A - B * cos2a) * speed;
        let (mut ax, mut ay) = (-drag * rx, -drag * ry);
        // circulation lift, perpendicular to the relative velocity
        let gamma = -0.5 * C_T * u * w / speed + 0.5 * C_R * l * p.om;
        ax += LIFT * k.drag * gamma * -ry;
        ay += LIFT * k.drag * gamma * rx;
        ay += GRAVITY;
        // added-mass torque (turns the plate broadside) and rotational damping
        let torque = -k.turn * u * w - k.spin_damp * (MU1 + MU2 * abs(p.om)) * p.om;
        p.om = clamp(p.om + torque * h, -40.0, 40.0);
        p.th += p.om * h;
        p.vx = clamp(p.vx + ax * h, -3000.0, 3000.0);
        p.vy = clamp(p.vy + ay * h, -3000.0, 3000.0);
        p.x += p.vx * h;
        p.y += p.vy * h;
        p.roll += p.roll_rate * h;
    }

    /// Steps the air and every petal; drops petals that have left the screen. Returns how many remain.
    pub fn step(&mut self, dt: f32) -> usize {
        let (steps, h) = substeps(dt, STEP);
        let mut i = 0;
        while i < self.n_gusts {
            self.gusts[i].age += dt;
            if self.gusts[i].age > 3.0 {
                self.gusts[i] = self.gusts[self.n_gusts - 1];
                self.n_gusts -= 1;
            } else {
                i += 1;
            }
        }
        for i in 0..self.n {
            let mut p = self.items[i];
            for _ in 0..steps {
                self.advance(&mut p, h);
            }
            self.items[i] = p;
        }
        let (w, hgt) = (self.width, self.height);
        let mut kept = 0;
        for i in 0..self.n {
            let p = self.items[i];
            let gone = p.y > hgt + 60.0 || p.x < -160.0 || p.x > w + 160.0 || p.x.is_nan() || p.y.is_nan();
            if !gone {
                self.items[kept] = p;
                kept += 1;
            }
        }
        self.n = kept;
        self.write_out();
        self.n
    }

    /// Per petal: x, y, then the projected disc as two axis vectors (ax, ay, bx, by), its kind and which face shows.
    fn write_out(&mut self) {
        for i in 0..self.n {
            let p = self.items[i];
            let k = KINDS[p.kind as usize];
            let (c, s) = (cos(p.th), sin(p.th));
            let (cy, sy) = (cos(p.yaw), sin(p.yaw));
            let (cr, sr) = (cos(p.roll), sin(p.roll));
            let l = k.len * p.scale;
            let wd = k.wid * p.scale;
            let o = i * OUT_STRIDE;
            self.out[o] = p.x;
            self.out[o + 1] = p.y;
            self.out[o + 2] = l * c * cy;
            self.out[o + 3] = l * s;
            self.out[o + 4] = wd * (-s * cy * cr + sy * sr * 0.6);
            self.out[o + 5] = wd * c * cr;
            self.out[o + 6] = p.kind as f32;
            self.out[o + 7] = if cr >= 0.0 { 1.0 } else { -1.0 };
        }
    }

    pub fn clear(&mut self) {
        self.n = 0;
        self.n_gusts = 0;
    }
}

impl Default for Petals {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_single_plate_flutters_down_slower_than_free_fall() {
        let mut ps = Petals::new();
        ps.height = 1e9;
        ps.width = 1e9;
        ps.items[0] = Petal { x: 0.0, y: 0.0, th: 0.4, scale: 1.0, kind: 0, ..Default::default() };
        ps.n = 1;
        let (mut min_x, mut max_x) = (0.0f32, 0.0f32);
        let mut t = 0.0;
        while t < 8.0 {
            ps.step(1.0 / 60.0);
            let p = ps.items[0];
            assert!(p.x.is_finite() && p.y.is_finite() && p.vy.abs() < 3000.0);
            if t > 2.0 {
                min_x = min_x.min(p.x);
                max_x = max_x.max(p.x);
            }
            t += 1.0 / 60.0;
        }
        let p = ps.items[0];
        let free_fall = 0.5 * GRAVITY * 64.0;
        assert!(p.y > 100.0, "it should fall: y = {}", p.y);
        assert!(p.y < free_fall * 0.1, "far slower than free fall: y = {}", p.y);
        assert!(max_x - min_x > 50.0, "it should swing sideways as it flutters ({} px)", max_x - min_x);
    }

    #[test]
    fn gust_carries_petals_up_then_they_all_leave() {
        let mut ps = Petals::new();
        ps.width = 390.0;
        ps.height = 844.0;
        ps.burst(195.0, 700.0, 120, 42);
        assert_eq!(ps.n, 120);
        let mut highest = f32::MAX;
        let mut t = 0.0;
        while t < 1.5 {
            ps.step(1.0 / 120.0);
            for p in &ps.items[..ps.n] {
                highest = highest.min(p.y);
            }
            t += 1.0 / 120.0;
        }
        assert!(highest < 400.0, "the gust should lift them well above the button: {highest}");
        while t < 60.0 && ps.n > 0 {
            ps.step(1.0 / 60.0);
            t += 1.0 / 60.0;
        }
        assert_eq!(ps.n, 0, "petals left on screen after a minute");
    }

    #[test]
    fn output_is_finite() {
        let mut ps = Petals::new();
        ps.burst(100.0, 500.0, 50, 9);
        for _ in 0..200 {
            ps.step(1.0 / 90.0);
            for v in &ps.out[..ps.n * OUT_STRIDE] {
                assert!(v.is_finite());
            }
        }
    }
}
