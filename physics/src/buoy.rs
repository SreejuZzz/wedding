//! Floating orbs: each bobs on the water as a damped buoyancy oscillator, nudged by Ornstein–Uhlenbeck
//! noise (the water's small random motion) and by the page's acceleration (the pseudo-force −m·a).

use crate::math::{clamp, sqrt, substeps, Rng, STEP, TAU};

pub const MAX_BUOYS: usize = 4;
const OMEGA: f32 = TAU * 0.42;
const ZETA: f32 = 0.12;
const NOISE_RATE: f32 = 1.5;
const NOISE_SIZE: f32 = 260.0;
const PAGE_COUPLING: f32 = 0.012;
const LIMIT: f32 = 24.0;

#[derive(Clone, Copy)]
pub struct Buoy {
    pub y: f32,
    pub v: f32,
    noise: f32,
    rng: Rng,
}

pub struct Buoys {
    pub n: usize,
    pub items: [Buoy; MAX_BUOYS],
    pub out: [f32; MAX_BUOYS * 2],
}

impl Buoys {
    pub const fn new() -> Self {
        Buoys {
            n: 0,
            items: [Buoy { y: 0.0, v: 0.0, noise: 0.0, rng: Rng::new(1) }; MAX_BUOYS],
            out: [0.0; MAX_BUOYS * 2],
        }
    }

    pub fn add(&mut self, seed: u32) -> i32 {
        if self.n >= MAX_BUOYS {
            return -1;
        }
        self.items[self.n] = Buoy { y: 0.0, v: 0.0, noise: 0.0, rng: Rng::new(seed) };
        self.n += 1;
        (self.n - 1) as i32
    }

    pub fn step(&mut self, dt: f32, page_accel: f32, noise_on: bool) {
        let (steps, h) = substeps(dt, STEP);
        let push = clamp(page_accel, -6000.0, 6000.0) * PAGE_COUPLING;
        for b in self.items[..self.n].iter_mut() {
            for _ in 0..steps {
                if noise_on {
                    b.noise += -b.noise * NOISE_RATE * h + sqrt(h) * NOISE_SIZE * (b.rng.unit() - 0.5);
                } else {
                    b.noise = 0.0;
                }
                let a = -OMEGA * OMEGA * b.y - 2.0 * ZETA * OMEGA * b.v + b.noise + push;
                b.v += a * h;
                b.y += b.v * h;
            }
            b.y = clamp(b.y, -LIMIT, LIMIT);
        }
        for i in 0..self.n {
            self.out[i * 2] = self.items[i].y;
            self.out[i * 2 + 1] = self.items[i].v;
        }
    }
}

impl Default for Buoys {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bob_stays_small_and_moves() {
        let mut b = Buoys::new();
        b.add(7);
        let mut moved: f32 = 0.0;
        for _ in 0..1200 {
            b.step(1.0 / 60.0, 0.0, true);
            assert!(b.out[0].abs() <= LIMIT);
            moved = moved.max(b.out[0].abs());
        }
        assert!(moved > 0.5, "the orb never bobbed");
    }

    #[test]
    fn a_flick_sets_it_swinging_then_it_settles() {
        let mut b = Buoys::new();
        b.add(3);
        for _ in 0..6 {
            b.step(1.0 / 60.0, 6000.0, false);
        }
        let mut swing: f32 = 0.0;
        for _ in 0..60 {
            b.step(1.0 / 60.0, 0.0, false);
            swing = swing.max(b.out[0].abs());
        }
        assert!(swing > 1.0, "swing {swing}");
        for _ in 0..3000 {
            b.step(1.0 / 60.0, 0.0, false);
        }
        assert!(b.out[0].abs() < 0.05, "y = {}", b.out[0]);
    }
}
