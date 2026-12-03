//! Small numeric helpers (no_std: everything transcendental comes from `libm`).

pub use libm::{atan2f as atan2, cosf as cos, expf as exp, fabsf as abs, sinf as sin, sqrtf as sqrt};

pub const PI: f32 = core::f32::consts::PI;
pub const TAU: f32 = core::f32::consts::TAU;

/// Fixed integration step shared by every integrator in this crate (1/240 s).
pub const STEP: f32 = 1.0 / 240.0;

#[inline]
pub fn clamp(x: f32, lo: f32, hi: f32) -> f32 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

#[inline]
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Number of fixed sub-steps for a frame of length `dt`, and their length.
#[inline]
pub fn substeps(dt: f32, step: f32) -> (usize, f32) {
    let dt = clamp(dt, 0.0, 0.1);
    // a hair under 1, so that (1/60)/(1/240) = 4.0000001 is 4 steps, not 5
    let n = libm::ceilf(dt / step - 1e-3).max(1.0) as usize;
    (n, dt / n as f32)
}

/// Deterministic pseudo-random numbers (xorshift32).
#[derive(Clone, Copy)]
pub struct Rng(u32);

impl Rng {
    pub const fn new(seed: u32) -> Self {
        Rng(if seed == 0 { 0x9E37_79B9 } else { seed })
    }
    pub fn next_u32(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }
    /// Uniform in [0, 1).
    pub fn unit(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 / 16_777_216.0
    }
    /// Uniform in [lo, hi).
    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }
    /// Standard normal (Box–Muller).
    pub fn normal(&mut self) -> f32 {
        let u = self.unit().max(1e-7);
        let v = self.unit();
        sqrt(-2.0 * libm::logf(u)) * cos(TAU * v)
    }
}
