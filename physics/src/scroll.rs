//! The page's scroll speed and acceleration, filtered in time (not per frame). Phones deliver the scroll
//! position every other frame on 120 Hz screens; a fixed time constant turns that stepping into the
//! steady motion it is, while a real flick (100 ms and longer) still comes through.

use crate::math::{exp, lerp};

const TAU_SPEED: f32 = 0.035;
const TAU_ACCEL: f32 = 0.06;

#[derive(Default)]
pub struct Scroll {
    pub y: f32,
    raw: f32,
    pub speed: f32,
    pub accel: f32,
    started: bool,
}

impl Scroll {
    pub const fn new() -> Self {
        Scroll { y: 0.0, raw: 0.0, speed: 0.0, accel: 0.0, started: false }
    }

    pub fn update(&mut self, dt: f32, y: f32) {
        if !self.started || dt <= 0.0 {
            self.started = true;
            self.y = y;
            return;
        }
        let k = 1.0 - exp(-dt / TAU_SPEED);
        self.raw = lerp(self.raw, (y - self.y) / dt, k);
        let speed = lerp(self.speed, self.raw, k);
        self.accel = lerp(self.accel, (speed - self.speed) / dt, 1.0 - exp(-dt / TAU_ACCEL));
        self.speed = speed;
        self.y = y;
    }

    /// The page jumped (a layout change moved the scroll position): not a scroll, so nothing should feel it.
    pub fn rebase(&mut self, y: f32) {
        self.y = y;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steady_scroll_stepped_every_other_frame_reads_as_steady() {
        // 1200 px/s on a 120 Hz screen that only reports the position every second frame
        let mut s = Scroll::new();
        let dt = 1.0 / 120.0;
        let mut y = 0.0;
        let mut worst: f32 = 0.0;
        for frame in 0..600 {
            if frame % 2 == 0 {
                y += 1200.0 * dt * 2.0;
            }
            s.update(dt, y);
            if frame > 120 {
                worst = worst.max(s.accel.abs());
            }
        }
        assert!((s.speed - 1200.0).abs() < 60.0, "speed {}", s.speed);
        assert!(worst < 600.0, "false acceleration {worst} px/s²");
    }

    #[test]
    fn a_flick_comes_through() {
        let mut s = Scroll::new();
        let dt = 1.0 / 60.0;
        let mut y = 0.0;
        let mut peak: f32 = 0.0;
        for frame in 0..60 {
            let v = if frame < 6 { 0.0 } else { 3000.0 };
            y += v * dt;
            s.update(dt, y);
            peak = peak.max(s.accel);
        }
        assert!(peak > 5000.0, "peak {peak}");
    }

    #[test]
    fn rebase_is_not_a_scroll() {
        let mut s = Scroll::new();
        s.update(1.0 / 60.0, 1000.0);
        s.update(1.0 / 60.0, 1000.0);
        s.rebase(-700.0);
        s.update(1.0 / 60.0, -700.0);
        assert!(s.speed.abs() < 1e-3 && s.accel.abs() < 1e-3);
    }
}
