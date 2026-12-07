//! The drops on the page's glass.
//!
//! Each drop is a mass with a [`Surface`]. Carried, it hangs on a spring from the finger (or the mouse).
//! Free, it sits on the glass and the contact line pins it: it stays put until gravity along the tilted glass
//! beats the pinning force (contact-angle hysteresis, weaker for bigger drops, ∝ 1/R), then slides against a
//! smaller kinetic pinning force plus viscous drag. Thrown fast enough (a Weber-number speed, ∝ 1/√R), a drop
//! breaks into two or three; dragged too fast it sheds a small bead behind it; drops that touch coalesce.
//! Drops close enough to be joined by a film of water drain together (capillary bridging) and merge.
//! Area (water) and momentum are conserved through every split and merge.

use crate::drop::{OpticsTable, Surface, OUTLINE, R_REF};
use crate::math::{clamp, sqrt, substeps, Rng, STEP};

pub const MAX_DROPS: usize = 6;
/// per drop: alive, x, y, vx, vy, radius, stretch, held, height, apex radius, (unused), magnification
pub const STRIDE: usize = 12;
/// gravity along fully tilted glass (sin = 1), in px/s²
const GRAVITY: f32 = 2400.0;
/// static pinning, as the sine of the tilt that starts a 34 px drop sliding (≈ 5°: the oleophobic coating of
/// a phone's glass holds water weakly); scales with R_REF/R (contact line ∝ R, weight ∝ R²), so a 14 px
/// bead needs ≈ 12° and a 10 px one ≈ 18°
const PIN: f32 = 0.09;
/// once sliding, the contact line holds less (receding/advancing hysteresis)
const KINETIC: f32 = 0.6;
const VISCOUS: f32 = 2.2;
/// speed at which a 34 px drop breaks up when thrown (px/s); scales with √(R_REF/R)
const SPLIT_SPEED: f32 = 1700.0;
/// speed at which a carried drop sheds a bead behind it (px/s)
const SHED_SPEED: f32 = 2600.0;
const MIN_SPLIT_RADIUS: f32 = 14.0;
const MIN_SHED_RADIUS: f32 = 18.0;
/// new pieces can neither merge nor split again for this long (s)
const COOLDOWN: f32 = 0.35;
/// drops whose edges are closer than this fraction of their summed radii are joined by a film
const BRIDGE_RANGE: f32 = 0.9;
/// the film's pull (a force, px³/s²: each drop accelerates by it over its mass R²); a 14 px bead touching
/// another is pulled at ≈ 1400 px/s², well past its pinning
const BRIDGE_FORCE: f32 = 1400.0 * 14.0 * 14.0;

#[derive(Clone, Copy)]
pub struct Bead {
    pub alive: bool,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub r: f32,
    pub surface: Surface,
    cooldown: f32,
    sliding: bool,
}

impl Bead {
    const fn dead() -> Self {
        Bead { alive: false, x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, r: 0.0, surface: Surface::new(R_REF), cooldown: 0.0, sliding: false }
    }
    fn mass(&self) -> f32 {
        self.r * self.r
    }
    fn speed(&self) -> f32 {
        sqrt(self.vx * self.vx + self.vy * self.vy)
    }
}

pub struct Pond {
    pub beads: [Bead; MAX_DROPS],
    pub width: f32,
    pub height: f32,
    pub tilt: (f32, f32),
    pub frame_accel: (f32, f32),
    pub held: i32,
    pub target: (f32, f32),
    pub k: f32,
    pub c: f32,
    rng: Rng,
    pub out: [f32; MAX_DROPS * STRIDE],
    pub outlines: [f32; MAX_DROPS * OUTLINE],
    /// the film's pull on each drop this sub-step (px/s²)
    bridge: [(f32, f32); MAX_DROPS],
    /// the radius each drop's optics were last worked out for
    optics_r: [f32; MAX_DROPS],
    pub optics: OpticsTable,
}

impl Pond {
    pub const fn new() -> Self {
        Pond {
            beads: [Bead::dead(); MAX_DROPS],
            width: 390.0,
            height: 844.0,
            tilt: (0.0, 0.0),
            frame_accel: (0.0, 0.0),
            held: -1,
            target: (0.0, 0.0),
            k: 260.0,
            c: 24.0,
            rng: Rng::new(0xD20F),
            out: [0.0; MAX_DROPS * STRIDE],
            outlines: [0.0; MAX_DROPS * OUTLINE],
            bridge: [(0.0, 0.0); MAX_DROPS],
            optics_r: [-1.0; MAX_DROPS],
            optics: OpticsTable::new(),
        }
    }

    /// One drop of radius `r` at (x, y); everything else is cleared.
    pub fn reset(&mut self, x: f32, y: f32, r: f32) {
        self.beads = [Bead::dead(); MAX_DROPS];
        self.beads[0] = Bead { alive: true, x, y, r, surface: Surface::new(r), ..Bead::dead() };
        self.held = -1;
        self.write_out();
    }

    pub fn count(&self) -> usize {
        self.beads.iter().filter(|b| b.alive).count()
    }

    /// The drop under (x, y), within `slop` px of its edge (the nearest if several), or -1.
    pub fn hit(&self, x: f32, y: f32, slop: f32) -> i32 {
        let mut best = -1;
        let mut best_d = f32::MAX;
        for (i, b) in self.beads.iter().enumerate() {
            if !b.alive {
                continue;
            }
            let d = sqrt((b.x - x) * (b.x - x) + (b.y - y) * (b.y - y)) - b.r;
            if d < slop && d < best_d {
                best = i as i32;
                best_d = d;
            }
        }
        best
    }

    /// The biggest drop (it carries the lens).
    pub fn largest(&self) -> i32 {
        let mut best = -1;
        let mut r = 0.0;
        for (i, b) in self.beads.iter().enumerate() {
            if b.alive && b.r > r {
                r = b.r;
                best = i as i32;
            }
        }
        best
    }

    pub fn grab(&mut self, id: usize, tx: f32, ty: f32) {
        if id < MAX_DROPS && self.beads[id].alive {
            self.held = id as i32;
            self.target = (tx, ty);
        }
    }

    pub fn release(&mut self) {
        self.held = -1;
    }

    pub fn place(&mut self, id: usize, x: f32, y: f32) {
        if id < MAX_DROPS {
            let b = &mut self.beads[id];
            b.x = x;
            b.y = y;
            b.vx = 0.0;
            b.vy = 0.0;
        }
    }

    pub fn jiggle(&mut self, id: usize, amount: f32, angle: f32) {
        if id < MAX_DROPS {
            let b = &mut self.beads[id];
            b.surface.jiggle(b.r, amount, angle);
        }
    }

    fn free_slot(&self) -> Option<usize> {
        self.beads.iter().position(|b| !b.alive)
    }

    /// Steps every drop; returns how many are moving (sliding, carried or still wobbling).
    pub fn step(&mut self, dt: f32) -> usize {
        let (steps, h) = substeps(dt, STEP);
        for _ in 0..steps {
            self.bridges();
            for i in 0..MAX_DROPS {
                if self.beads[i].alive {
                    self.advance(i, h);
                }
            }
            self.breakups();
            self.coalesce();
        }
        let mut moving = 0;
        for (i, b) in self.beads.iter_mut().enumerate() {
            if !b.alive {
                continue;
            }
            b.surface.shape(b.r);
            let still = b.surface.is_still() && b.speed() < 0.5 && i as i32 != self.held;
            if still {
                b.surface.calm();
            } else {
                moving += 1;
            }
        }
        self.write_out();
        moving
    }

    /// Pairs of free drops whose edges are within the bridging range pull on each other through the film
    /// between them: equal and opposite forces, stronger as the gap closes. The held drop is not pulled.
    fn bridges(&mut self) {
        self.bridge = [(0.0, 0.0); MAX_DROPS];
        for i in 0..MAX_DROPS {
            for j in (i + 1)..MAX_DROPS {
                let (a, b) = (self.beads[i], self.beads[j]);
                if !a.alive || !b.alive || a.cooldown > 0.0 || b.cooldown > 0.0 {
                    continue;
                }
                let (dx, dy) = (b.x - a.x, b.y - a.y);
                let d = sqrt(dx * dx + dy * dy).max(1e-3);
                let range = BRIDGE_RANGE * (a.r + b.r);
                let gap = d - a.r - b.r;
                if gap >= range {
                    continue;
                }
                let f = BRIDGE_FORCE * (1.0 - gap.max(0.0) / range);
                let (ux, uy) = (dx / d, dy / d);
                if self.held != i as i32 {
                    self.bridge[i].0 += f * ux / a.mass();
                    self.bridge[i].1 += f * uy / a.mass();
                }
                if self.held != j as i32 {
                    self.bridge[j].0 -= f * ux / b.mass();
                    self.bridge[j].1 -= f * uy / b.mass();
                }
            }
        }
    }

    fn advance(&mut self, i: usize, h: f32) {
        let held = self.held == i as i32;
        let (tx, ty) = self.target;
        let (k, c) = (self.k, self.c);
        let tilt = (GRAVITY * self.tilt.0, GRAVITY * self.tilt.1);
        // the film's pull acts along the glass like gravity does, against the same pinning
        let gravity = (tilt.0 + self.bridge[i].0, tilt.1 + self.bridge[i].1);
        let frame = self.frame_accel;
        let (w, hgt) = (self.width, self.height);
        let b = &mut self.beads[i];
        b.cooldown = (b.cooldown - h).max(0.0);
        let (ax, ay);
        if held {
            ax = -k * (b.x - tx) - c * b.vx;
            ay = -k * (b.y - ty) - c * b.vy;
            b.sliding = false;
        } else {
            // contact-line pinning: a static threshold, then a smaller kinetic one, both ∝ 1/R
            let pin = GRAVITY * PIN * R_REF / b.r.max(1.0);
            let pull = sqrt(gravity.0 * gravity.0 + gravity.1 * gravity.1);
            let speed = b.speed();
            if !b.sliding && speed < 1.0 && pull <= pin {
                b.vx = 0.0;
                b.vy = 0.0;
                ax = 0.0;
                ay = 0.0;
            } else {
                b.sliding = true;
                let (ux, uy) = if speed > 1e-3 { (b.vx / speed, b.vy / speed) } else if pull > 0.0 { (gravity.0 / pull, gravity.1 / pull) } else { (0.0, 0.0) };
                let hold = pin * KINETIC;
                ax = gravity.0 - hold * ux - VISCOUS * b.vx;
                ay = gravity.1 - hold * uy - VISCOUS * b.vy;
                // kinetic pinning stops a drop; it never pushes it backwards
                let nvx = b.vx + ax * h;
                let nvy = b.vy + ay * h;
                if speed > 0.0 && nvx * b.vx + nvy * b.vy <= 0.0 && pull <= pin {
                    b.vx = 0.0;
                    b.vy = 0.0;
                    b.sliding = false;
                    b.surface.drive(b.r, (0.0, 0.0), tilt, (0.0, 0.0), 1.0, h);
                    return;
                }
            }
        }
        b.vx += ax * h;
        b.vy += ay * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        // the screen's edges: the drop stops against them (water does not bounce off a frame)
        let r = b.r;
        if b.x < r || b.x > w - r {
            b.x = clamp(b.x, r, (w - r).max(r));
            b.vx = 0.0;
        }
        if b.y < r || b.y > hgt - r {
            b.y = clamp(b.y, r, (hgt - r).max(r));
            b.vy = 0.0;
        }
        let slide = if b.sliding { (b.vx, b.vy) } else { (0.0, 0.0) };
        b.surface.drive(b.r, (ax - frame.0, ay - frame.1), tilt, slide, 1.0, h);
    }

    /// Thrown drops break up; carried drops dragged too fast shed a bead behind them.
    fn breakups(&mut self) {
        for i in 0..MAX_DROPS {
            let b = self.beads[i];
            if !b.alive || b.cooldown > 0.0 {
                continue;
            }
            let speed = b.speed();
            let scale = sqrt(R_REF / b.r.max(1.0));
            if self.held == i as i32 {
                if speed > SHED_SPEED * scale && b.r >= MIN_SHED_RADIUS {
                    self.shed(i, speed);
                }
            } else if speed > SPLIT_SPEED * scale && b.r >= MIN_SPLIT_RADIUS {
                self.split(i, speed, scale);
            }
        }
    }

    /// Breaks drop `i` along its motion into a leading piece and one or two trailing pieces.
    fn split(&mut self, i: usize, speed: f32, scale: f32) {
        let free = self.beads.iter().filter(|b| !b.alive).count();
        let wanted = if speed > 1.5 * SPLIT_SPEED * scale { 3 } else { 2 };
        let pieces = wanted.min(1 + free);
        if pieces < 2 {
            return;
        }
        let b = self.beads[i];
        let (ux, uy) = (b.vx / speed, b.vy / speed);
        let total = b.mass();
        let lead = self.rng.range(0.52, 0.68);
        let mut fractions = [lead, 1.0 - lead, 0.0];
        if pieces >= 3 {
            let second = self.rng.range(0.55, 0.7);
            fractions[1] = (1.0 - lead) * second;
            fractions[2] = (1.0 - lead) * (1.0 - second);
        }
        // trailing pieces move slower; the leader takes the rest of the momentum
        let slow = [0.0, 0.55, 0.35];
        let mut trailing_momentum = 0.0;
        let mut behind = sqrt(total * fractions[0]);
        for p in 1..pieces {
            // free slots were counted above, so this always finds one
            let Some(slot) = self.free_slot() else { break };
            let r = sqrt(total * fractions[p]);
            behind += r + 1.5;
            let v = speed * slow[p];
            trailing_momentum += r * r * v;
            let mut nb = Bead { alive: true, x: b.x - ux * behind, y: b.y - uy * behind, vx: ux * v, vy: uy * v, r, surface: Surface::new(r), cooldown: COOLDOWN, sliding: true };
            nb.surface.jiggle(r, 0.12, self.rng.range(0.0, core::f32::consts::TAU));
            self.beads[slot] = nb;
            behind += r;
        }
        let r0 = sqrt(total * fractions[0]);
        let v0 = (total * speed - trailing_momentum) / (r0 * r0);
        let lead = &mut self.beads[i];
        lead.r = r0;
        lead.vx = ux * v0;
        lead.vy = uy * v0;
        lead.cooldown = COOLDOWN;
        lead.surface.jiggle(r0, 0.15, libm::atan2f(uy, ux));
    }

    /// A carried drop moving too fast leaves a small bead pinned behind it.
    fn shed(&mut self, i: usize, speed: f32) {
        let Some(slot) = self.free_slot() else { return };
        let b = self.beads[i];
        let total = b.mass();
        let small = sqrt(total * 0.12);
        let big = sqrt(total * 0.88);
        let (ux, uy) = (b.vx / speed, b.vy / speed);
        self.beads[slot] = Bead { alive: true, x: b.x - ux * (big + small + 1.5), y: b.y - uy * (big + small + 1.5), r: small, surface: Surface::new(small), cooldown: COOLDOWN * 1.5, ..Bead::dead() };
        let carried = &mut self.beads[i];
        carried.r = big;
        carried.cooldown = COOLDOWN * 1.5;
    }

    /// Drops that touch become one: area and momentum kept, the joined surface rings.
    fn coalesce(&mut self) {
        for i in 0..MAX_DROPS {
            for j in (i + 1)..MAX_DROPS {
                let (a, b) = (self.beads[i], self.beads[j]);
                if !a.alive || !b.alive || a.cooldown > 0.0 || b.cooldown > 0.0 {
                    continue;
                }
                let (dx, dy) = (b.x - a.x, b.y - a.y);
                let d = sqrt(dx * dx + dy * dy);
                if d >= (a.r + b.r) * 0.95 {
                    continue;
                }
                // the carried drop (or else the bigger one) survives, so the finger keeps its drop
                let keep_j = self.held == j as i32 || (self.held != i as i32 && b.r > a.r);
                let (keep, gone) = if keep_j { (j, i) } else { (i, j) };
                let (ma, mb) = (a.mass(), b.mass());
                let m = ma + mb;
                let r = sqrt(m);
                let joined = Bead {
                    alive: true,
                    x: (a.x * ma + b.x * mb) / m,
                    y: (a.y * ma + b.y * mb) / m,
                    vx: (a.vx * ma + b.vx * mb) / m,
                    vy: (a.vy * ma + b.vy * mb) / m,
                    r,
                    surface: self.beads[keep].surface,
                    cooldown: 0.15,
                    sliding: a.sliding || b.sliding,
                };
                self.beads[keep] = joined;
                self.beads[keep].surface.jiggle(r, 0.14, libm::atan2f(dy, dx));
                self.beads[gone] = Bead::dead();
            }
        }
    }

    fn write_out(&mut self) {
        for (i, b) in self.beads.iter().enumerate() {
            let o = i * STRIDE;
            self.out[o] = b.alive as u8 as f32;
            self.out[o + 1] = b.x;
            self.out[o + 2] = b.y;
            self.out[o + 3] = b.vx;
            self.out[o + 4] = b.vy;
            self.out[o + 5] = b.r;
            self.out[o + 6] = b.surface.stretch;
            self.out[o + 7] = (self.held == i as i32) as u8 as f32;
            if b.alive {
                // the optics depend on the radius only, which changes at splits and merges: keep the last
                if self.optics_r[i] != b.r {
                    let lens = self.optics.get(b.r);
                    self.optics_r[i] = b.r;
                    self.out[o + 8] = lens.height;
                    self.out[o + 9] = lens.apex;
                    self.out[o + 10] = 0.0;
                    self.out[o + 11] = lens.magnify;
                }
            }
            if b.alive {
                self.outlines[i * OUTLINE..(i + 1) * OUTLINE].copy_from_slice(&b.surface.outline);
            }
        }
    }

    /// Total water on the glass (Σ R²): splits and merges must keep it.
    #[cfg(test)]
    fn water(&self) -> f32 {
        self.beads.iter().filter(|b| b.alive).map(|b| b.mass()).sum()
    }

    #[cfg(test)]
    fn momentum(&self) -> (f32, f32) {
        self.beads.iter().filter(|b| b.alive).fold((0.0, 0.0), |(px, py), b| (px + b.mass() * b.vx, py + b.mass() * b.vy))
    }
}

impl Default for Pond {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pond() -> Pond {
        let mut p = Pond::new();
        p.width = 2000.0;
        p.height = 4000.0;
        p.reset(1000.0, 400.0, R_REF);
        p
    }

    fn run(p: &mut Pond, seconds: f32) {
        for _ in 0..(seconds * 60.0) as usize {
            p.step(1.0 / 60.0);
        }
    }

    #[test]
    fn a_drop_clings_to_gently_tilted_glass() {
        let mut p = pond();
        p.tilt = (0.0, 0.07); // ≈ 4°, below the 5° that starts a 34 px drop
        run(&mut p, 3.0);
        assert_eq!(p.beads[0].y, 400.0, "it should not move");
        // but it sags toward the low side
        assert!(p.beads[0].surface.stretch > 0.01);
    }

    #[test]
    fn past_the_threshold_it_slides_and_bigger_drops_go_first() {
        let mut p = pond();
        p.tilt = (0.0, 0.14);
        run(&mut p, 1.0);
        assert!(p.beads[0].y > 450.0, "it should slide downhill: y = {}", p.beads[0].y);

        // a small drop on the same slope stays: pinning ∝ 1/R
        let mut q = pond();
        q.reset(1000.0, 400.0, 14.0);
        q.tilt = (0.0, 0.14);
        run(&mut q, 1.0);
        assert_eq!(q.beads[0].y, 400.0);
        // but tilt the phone further (≈ 20°, within reach of the motion sensor's ±25°) and it slides too
        q.tilt = (0.0, 0.34);
        run(&mut q, 1.0);
        assert!(q.beads[0].y > 450.0, "a small drop slides on steeper glass: y = {}", q.beads[0].y);
    }

    #[test]
    fn nearby_drops_drain_together_and_far_ones_stay_put() {
        let mut p = pond();
        p.beads[0].r = 20.0;
        p.beads[1] = Bead { alive: true, x: 1000.0 + 20.0 + 14.0 + 12.0, y: 400.0, r: 14.0, surface: Surface::new(14.0), ..Bead::dead() };
        p.beads[2] = Bead { alive: true, x: 1400.0, y: 400.0, r: 14.0, surface: Surface::new(14.0), ..Bead::dead() };
        let water = p.water();
        run(&mut p, 2.0);
        assert_eq!(p.count(), 2, "the close pair merged, the far bead did not");
        assert_eq!(p.beads[2].x, 1400.0, "the far bead never moved");
        assert!((p.water() - water).abs() / water < 1e-4);
    }

    #[test]
    fn a_sliding_drop_stops_when_the_glass_levels() {
        let mut p = pond();
        p.tilt = (0.3, 0.0);
        run(&mut p, 0.5);
        assert!(p.beads[0].vx > 50.0);
        p.tilt = (0.0, 0.0);
        run(&mut p, 4.0);
        assert_eq!(p.beads[0].vx, 0.0);
        assert_eq!(p.step(1.0 / 60.0), 0, "everything at rest");
    }

    #[test]
    fn a_hard_throw_splits_it_keeping_water_and_momentum() {
        let mut p = pond();
        let water = p.water();
        p.beads[0].vx = 3200.0;
        let m0 = p.momentum();
        p.step(1.0 / 240.0);
        assert!(p.count() >= 2, "it should break up");
        assert!((p.water() - water).abs() / water < 1e-4, "water {} → {}", water, p.water());
        let m1 = p.momentum();
        // one sub-step of pinning and drag acts too: allow that much
        assert!((m1.0 - m0.0).abs() / m0.0 < 0.02, "momentum {} → {}", m0.0, m1.0);
        for b in p.beads.iter().filter(|b| b.alive) {
            for o in p.beads.iter().filter(|o| o.alive) {
                if core::ptr::eq(b, o) {
                    continue;
                }
                let d = ((b.x - o.x).powi(2) + (b.y - o.y).powi(2)).sqrt();
                assert!(d >= b.r + o.r, "pieces start apart");
            }
        }
    }

    #[test]
    fn a_gentle_throw_does_not_split() {
        let mut p = pond();
        p.beads[0].vx = 900.0;
        run(&mut p, 1.0);
        assert_eq!(p.count(), 1);
    }

    #[test]
    fn touching_drops_merge_into_one_with_the_summed_area() {
        let mut p = pond();
        p.beads[0].r = 24.0;
        p.beads[1] = Bead { alive: true, x: 1060.0, y: 400.0, r: 24.0, surface: Surface::new(24.0), ..Bead::dead() };
        p.beads[1].vx = -400.0;
        let water = p.water();
        run(&mut p, 0.5);
        assert_eq!(p.count(), 1);
        let b = p.beads.iter().find(|b| b.alive).unwrap();
        assert!((b.r - (2.0f32 * 24.0 * 24.0).sqrt()).abs() < 0.01);
        assert!((p.water() - water).abs() < 0.01);
    }

    #[test]
    fn the_carried_drop_survives_a_merge_and_sheds_when_dragged_too_fast() {
        let mut p = pond();
        p.beads[1] = Bead { alive: true, x: 1200.0, y: 400.0, r: 14.0, surface: Surface::new(14.0), ..Bead::dead() };
        p.grab(0, 1200.0, 400.0);
        run(&mut p, 1.0);
        assert_eq!(p.count(), 1);
        assert_eq!(p.held, 0, "the finger still holds the joined drop");
        assert!(p.beads[0].alive);
        // a violent drag: it leaves a bead behind
        p.target = (100.0, 3800.0);
        p.k = 2400.0;
        run(&mut p, 0.4);
        assert!(p.count() >= 2, "a bead should be shed");
    }

    #[test]
    fn many_throws_never_exceed_the_pool_and_never_lose_water() {
        let mut p = pond();
        let water = p.water();
        for n in 0..20 {
            let id = p.largest() as usize;
            p.beads[id].vx = if n % 2 == 0 { 5000.0 } else { -5000.0 };
            p.beads[id].vy = 900.0;
            run(&mut p, 0.6);
            assert!(p.count() <= MAX_DROPS);
            assert!((p.water() - water).abs() / water < 1e-3);
            for b in p.beads.iter().filter(|b| b.alive) {
                assert!(b.x.is_finite() && b.y.is_finite() && b.r > 1.0);
            }
        }
    }
}
