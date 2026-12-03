//! A pool of damped springs (Hooke's law plus viscous damping), integrated in fixed sub-steps so
//! the motion is the same whatever the frame rate. The page writes targets straight into
//! `target` and reads `x`, `v` and `settled` back.

use crate::math::{abs, substeps, STEP};

pub const MAX_SPRINGS: usize = 512;

pub struct Springs {
    pub n: usize,
    pub x: [f32; MAX_SPRINGS],
    pub v: [f32; MAX_SPRINGS],
    pub target: [f32; MAX_SPRINGS],
    pub k: [f32; MAX_SPRINGS],
    pub c: [f32; MAX_SPRINGS],
    pub tol: [f32; MAX_SPRINGS],
    /// an external acceleration acting on the mass (e.g. the pseudo-force −a of the scrolling page)
    pub force: [f32; MAX_SPRINGS],
    /// 1.0 while at rest on the target, else 0.0 (f32 so the page can read it as one array).
    pub settled: [f32; MAX_SPRINGS],
}

impl Springs {
    pub const fn new() -> Self {
        Springs {
            n: 0,
            x: [0.0; MAX_SPRINGS],
            v: [0.0; MAX_SPRINGS],
            target: [0.0; MAX_SPRINGS],
            k: [0.0; MAX_SPRINGS],
            c: [0.0; MAX_SPRINGS],
            tol: [0.0; MAX_SPRINGS],
            force: [0.0; MAX_SPRINGS],
            settled: [1.0; MAX_SPRINGS],
        }
    }

    /// Adds a spring of stiffness `k` (1/s²) and damping `c` (1/s) resting at `x`.
    /// `tol` is how close (in the spring's own units) counts as arrived. Returns its index, or -1 when full.
    pub fn add(&mut self, k: f32, c: f32, x: f32, tol: f32) -> i32 {
        if self.n >= MAX_SPRINGS {
            return -1;
        }
        let i = self.n;
        self.n += 1;
        self.x[i] = x;
        self.v[i] = 0.0;
        self.target[i] = x;
        self.k[i] = k;
        self.c[i] = c;
        self.tol[i] = tol.max(1e-6);
        self.force[i] = 0.0;
        self.settled[i] = 1.0;
        i as i32
    }

    pub fn snap(&mut self, i: usize) {
        if i < self.n {
            self.x[i] = self.target[i];
            self.v[i] = 0.0;
            self.settled[i] = 1.0;
        }
    }

    pub fn step(&mut self, dt: f32) {
        let (n, h) = substeps(dt, STEP);
        for i in 0..self.n {
            if self.settled[i] == 1.0 && self.x[i] == self.target[i] && self.v[i] == 0.0 && self.force[i] == 0.0 {
                continue;
            }
            let (k, c, t, f) = (self.k[i], self.c[i], self.target[i], self.force[i]);
            let (mut x, mut v) = (self.x[i], self.v[i]);
            for _ in 0..n {
                // semi-implicit Euler: stable for every stiffness used on the page at h = 1/240 s
                v += (f - k * (x - t) - c * v) * h;
                x += v * h;
            }
            let tol = self.tol[i];
            if f == 0.0 && abs(x - t) < tol && abs(v) < tol * 8.0 {
                self.x[i] = t;
                self.v[i] = 0.0;
                self.settled[i] = 1.0;
            } else {
                self.x[i] = x;
                self.v[i] = v;
                self.settled[i] = 0.0;
            }
        }
    }
}

impl Default for Springs {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(s: &mut Springs, seconds: f32, dt: f32) {
        for _ in 0..libm::roundf(seconds / dt) as usize {
            s.step(dt);
        }
    }

    #[test]
    fn reaches_target_and_settles() {
        let mut s = Springs::new();
        let i = s.add(120.0, 2.0 * 120f32.sqrt(), 0.0, 0.01) as usize;
        s.target[i] = 100.0;
        run(&mut s, 3.0, 1.0 / 60.0);
        assert_eq!(s.x[i], 100.0);
        assert_eq!(s.settled[i], 1.0);
    }

    #[test]
    fn critically_damped_never_overshoots() {
        let mut s = Springs::new();
        let k = 200.0;
        let i = s.add(k, 2.0 * libm::sqrtf(k), 0.0, 0.001) as usize;
        s.target[i] = 50.0;
        let mut t = 0.0;
        while t < 2.0 {
            s.step(1.0 / 120.0);
            assert!(s.x[i] <= 50.0 + 1e-3, "overshot to {}", s.x[i]);
            t += 1.0 / 120.0;
        }
    }

    #[test]
    fn same_motion_at_any_frame_rate() {
        let mut a = Springs::new();
        let mut b = Springs::new();
        let ia = a.add(90.0, 6.0, 0.0, 1e-4) as usize;
        let ib = b.add(90.0, 6.0, 0.0, 1e-4) as usize;
        a.target[ia] = 10.0;
        b.target[ib] = 10.0;
        run(&mut a, 0.5, 1.0 / 60.0);
        run(&mut b, 0.5, 1.0 / 120.0);
        assert!((a.x[ia] - b.x[ib]).abs() < 0.02, "{} vs {}", a.x[ia], b.x[ib]);
    }

    #[test]
    fn underdamped_spring_loses_energy() {
        let mut s = Springs::new();
        let i = s.add(400.0, 4.0, 0.0, 1e-4) as usize;
        s.target[i] = 1.0;
        let energy = |s: &Springs| 0.5 * s.v[i] * s.v[i] + 0.5 * 400.0 * (s.x[i] - 1.0) * (s.x[i] - 1.0);
        let mut last = energy(&s);
        for _ in 0..240 {
            s.step(1.0 / 240.0);
            let e = energy(&s);
            assert!(e <= last + 1e-4);
            last = e;
        }
    }

    #[test]
    fn a_steady_force_shifts_the_rest_point_by_f_over_k() {
        let mut s = Springs::new();
        let i = s.add(100.0, 20.0, 0.0, 1e-4) as usize;
        s.force[i] = -50.0; // the page accelerating: the mass hangs back
        run(&mut s, 3.0, 1.0 / 60.0);
        assert!((s.x[i] + 0.5).abs() < 1e-3, "x = {}", s.x[i]);
        assert_eq!(s.settled[i], 0.0);
        s.force[i] = 0.0;
        run(&mut s, 3.0, 1.0 / 60.0);
        assert_eq!(s.x[i], 0.0);
    }

    #[test]
    fn full_pool_reports_minus_one() {
        let mut s = Springs::new();
        for _ in 0..MAX_SPRINGS {
            assert!(s.add(1.0, 1.0, 0.0, 0.1) >= 0);
        }
        assert_eq!(s.add(1.0, 1.0, 0.0, 0.1), -1);
    }
}
