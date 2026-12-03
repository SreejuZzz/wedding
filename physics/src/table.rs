//! A table of prints seen from above: rigid rectangles with mass and moment of inertia, sliding on the
//! table with Coulomb friction, colliding with each other and with the table's edges (separating-axis
//! test, contact points by edge clipping, sequential impulses with restitution and friction).
//! A held print is pulled at the point where it was picked up, so it turns naturally as it is dragged.

use crate::math::{abs, clamp, cos, sin, sqrt, substeps, Rng};

pub const MAX_BODIES: usize = 16;
pub const OUT_STRIDE: usize = 3;
const STEP: f32 = 1.0 / 240.0;
const ITERATIONS: usize = 10;
/// deceleration from the table (px/s²) and its angular counterpart (rad/s²)
const SLIDE_FRICTION: f32 = 2600.0;
const SPIN_FRICTION: f32 = 22.0;
const RESTITUTION: f32 = 0.25;
const PRINT_FRICTION: f32 = 0.35;
const SLOP: f32 = 0.4;
const PUSH_OUT: f32 = 0.25;
/// grab spring (per unit mass) and its damping
const GRAB_K: f32 = 1400.0;
const GRAB_C: f32 = 64.0;
/// arranging: each print on a critically damped spring to its place
const HOME_K: f32 = 60.0;

#[derive(Clone, Copy, Default)]
pub struct Body {
    pub x: f32,
    pub y: f32,
    pub a: f32,
    pub vx: f32,
    pub vy: f32,
    pub w: f32,
    pub hw: f32,
    pub hh: f32,
    pub inv_m: f32,
    pub inv_i: f32,
    pub home: [f32; 3],
}

#[derive(Clone, Copy, Default)]
struct Contact {
    a: usize,
    b: usize, // usize::MAX = the table edge
    px: f32,
    py: f32,
    nx: f32,
    ny: f32,
    depth: f32,
    jn: f32,
    jt: f32,
}

pub struct Table {
    pub n: usize,
    pub bodies: [Body; MAX_BODIES],
    pub width: f32,
    pub height: f32,
    pub held: i32,
    grab_local: (f32, f32),
    pub pointer: (f32, f32),
    pub arranging: bool,
    contacts: [Contact; 128],
    n_contacts: usize,
    pub out: [f32; MAX_BODIES * OUT_STRIDE],
}

#[inline]
fn cross(ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    ax * by - ay * bx
}

impl Body {
    fn axes(&self) -> [(f32, f32); 2] {
        let (c, s) = (cos(self.a), sin(self.a));
        [(c, s), (-s, c)]
    }
    fn corners(&self) -> [(f32, f32); 4] {
        let [u, v] = self.axes();
        let mut out = [(0.0, 0.0); 4];
        for (i, (sx, sy)) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)].iter().enumerate() {
            out[i] = (self.x + u.0 * self.hw * sx + v.0 * self.hh * sy, self.y + u.1 * self.hw * sx + v.1 * self.hh * sy);
        }
        out
    }
    fn radius_along(&self, nx: f32, ny: f32) -> f32 {
        let [u, v] = self.axes();
        self.hw * abs(u.0 * nx + u.1 * ny) + self.hh * abs(v.0 * nx + v.1 * ny)
    }
    fn point_velocity(&self, px: f32, py: f32) -> (f32, f32) {
        let (rx, ry) = (px - self.x, py - self.y);
        (self.vx - self.w * ry, self.vy + self.w * rx)
    }
    pub fn is_moving(&self) -> bool {
        abs(self.vx) + abs(self.vy) > 0.5 || abs(self.w) > 0.002
    }
}

impl Table {
    pub const fn new() -> Self {
        Table {
            n: 0,
            bodies: [Body { x: 0.0, y: 0.0, a: 0.0, vx: 0.0, vy: 0.0, w: 0.0, hw: 0.0, hh: 0.0, inv_m: 0.0, inv_i: 0.0, home: [0.0; 3] }; MAX_BODIES],
            width: 800.0,
            height: 600.0,
            held: -1,
            grab_local: (0.0, 0.0),
            pointer: (0.0, 0.0),
            arranging: false,
            contacts: [Contact { a: 0, b: 0, px: 0.0, py: 0.0, nx: 0.0, ny: 0.0, depth: 0.0, jn: 0.0, jt: 0.0 }; 128],
            n_contacts: 0,
            out: [0.0; MAX_BODIES * OUT_STRIDE],
        }
    }

    pub fn add(&mut self, x: f32, y: f32, a: f32, hw: f32, hh: f32) -> i32 {
        if self.n >= MAX_BODIES {
            return -1;
        }
        // paper of uniform density: mass ∝ area, I = m(w² + h²)/12
        let m = 4.0 * hw * hh / 10_000.0;
        let i = m * (4.0 * hw * hw + 4.0 * hh * hh) / 12.0;
        self.bodies[self.n] = Body { x, y, a, hw, hh, inv_m: 1.0 / m, inv_i: 1.0 / i, home: [x, y, a], ..Default::default() };
        self.n += 1;
        self.write_out();
        (self.n - 1) as i32
    }

    pub fn set_home(&mut self, id: usize, x: f32, y: f32, a: f32, hw: f32, hh: f32) {
        if id < self.n {
            let b = &mut self.bodies[id];
            b.home = [x, y, a];
            if abs(b.hw - hw) + abs(b.hh - hh) > 0.01 {
                let m = 4.0 * hw * hh / 10_000.0;
                b.hw = hw;
                b.hh = hh;
                b.inv_m = 1.0 / m;
                b.inv_i = 12.0 / (m * (4.0 * hw * hw + 4.0 * hh * hh));
            }
        }
    }

    /// Puts every print exactly at its place (resize, reduced motion).
    pub fn settle_home(&mut self) {
        for b in self.bodies[..self.n].iter_mut() {
            b.x = b.home[0];
            b.y = b.home[1];
            b.a = b.home[2];
            b.vx = 0.0;
            b.vy = 0.0;
            b.w = 0.0;
        }
        self.arranging = false;
        self.write_out();
    }

    pub fn grab(&mut self, id: usize, px: f32, py: f32) {
        if id >= self.n {
            return;
        }
        self.arranging = false;
        self.held = id as i32;
        let b = self.bodies[id];
        let (c, s) = (cos(b.a), sin(b.a));
        let (dx, dy) = (px - b.x, py - b.y);
        self.grab_local = (dx * c + dy * s, -dx * s + dy * c);
        self.pointer = (px, py);
    }

    pub fn release(&mut self) {
        self.held = -1;
    }

    /// Gives every print a random throw.
    pub fn toss(&mut self, seed: u32) {
        self.arranging = false;
        let mut rng = Rng::new(seed);
        for b in self.bodies[..self.n].iter_mut() {
            let angle = rng.range(0.0, core::f32::consts::TAU);
            let speed = rng.range(500.0, 1300.0);
            b.vx += cos(angle) * speed;
            b.vy += sin(angle) * speed;
            b.w += rng.range(-7.0, 7.0);
        }
    }

    pub fn arrange(&mut self) {
        self.held = -1;
        self.arranging = true;
    }

    /// Steps the table. Returns 1 while anything is moving (the page sleeps the table otherwise).
    pub fn step(&mut self, dt: f32) -> i32 {
        let (steps, h) = substeps(dt, STEP);
        for _ in 0..steps {
            self.forces(h);
            self.collide();
            self.solve(h);
            for b in self.bodies[..self.n].iter_mut() {
                b.x += b.vx * h;
                b.y += b.vy * h;
                b.a += b.w * h;
            }
            self.push_apart();
        }
        if self.arranging && self.bodies[..self.n].iter().all(|b| abs(b.x - b.home[0]) + abs(b.y - b.home[1]) < 0.3 && abs(b.a - b.home[2]) < 0.002 && !b.is_moving()) {
            self.settle_home();
        }
        self.write_out();
        let moving = self.held >= 0 || self.arranging || self.bodies[..self.n].iter().any(|b| b.is_moving());
        moving as i32
    }

    fn forces(&mut self, h: f32) {
        let held = self.held;
        let (px, py) = self.pointer;
        let (gx, gy) = self.grab_local;
        let arranging = self.arranging;
        for (i, b) in self.bodies[..self.n].iter_mut().enumerate() {
            if i as i32 == held {
                let (c, s) = (cos(b.a), sin(b.a));
                let (rx, ry) = (gx * c - gy * s, gx * s + gy * c);
                let (wx, wy) = (b.x + rx, b.y + ry);
                let (vx, vy) = b.point_velocity(wx, wy);
                // force per unit mass at the grab point; the same impulse turns the print about its centre
                let fx = GRAB_K * (px - wx) - GRAB_C * vx;
                let fy = GRAB_K * (py - wy) - GRAB_C * vy;
                let m = 1.0 / b.inv_m;
                b.vx += fx * h;
                b.vy += fy * h;
                b.w += cross(rx, ry, fx * m, fy * m) * b.inv_i * h;
                // the rest of the print still drags on the table (below)
            } else if arranging {
                let k = HOME_K;
                let c = 2.0 * sqrt(k);
                let mut da = b.home[2] - b.a;
                while da > core::f32::consts::PI {
                    da -= core::f32::consts::TAU;
                }
                while da < -core::f32::consts::PI {
                    da += core::f32::consts::TAU;
                }
                b.vx += (k * (b.home[0] - b.x) - c * b.vx) * h;
                b.vy += (k * (b.home[1] - b.y) - c * b.vy) * h;
                b.w += (k * da - c * b.w) * h;
                continue;
            }
            // Coulomb friction with the table: a constant deceleration that never reverses the motion
            let speed = sqrt(b.vx * b.vx + b.vy * b.vy);
            if speed > 0.0 {
                let drop = (SLIDE_FRICTION * h).min(speed);
                b.vx -= b.vx / speed * drop;
                b.vy -= b.vy / speed * drop;
            }
            let spin = (SPIN_FRICTION * h).min(abs(b.w));
            b.w -= b.w.signum() * spin;
        }
    }

    fn collide(&mut self) {
        self.n_contacts = 0;
        if self.arranging {
            // dealing: the prints slide over one another to their places, like cards dealt from a stack
            return;
        }
        for i in 0..self.n {
            for j in (i + 1)..self.n {
                self.box_box(i, j);
            }
            self.box_edges(i);
        }
    }

    fn push(&mut self, c: Contact) {
        if self.n_contacts < self.contacts.len() {
            self.contacts[self.n_contacts] = c;
            self.n_contacts += 1;
        }
    }

    fn box_edges(&mut self, i: usize) {
        let b = self.bodies[i];
        let (w, h) = (self.width, self.height);
        for (cx, cy) in b.corners() {
            let walls = [(cx, 1.0, 0.0), (w - cx, -1.0, 0.0), (cy, 0.0, 1.0), (h - cy, 0.0, -1.0)];
            for (gap, nx, ny) in walls {
                if gap < 0.0 {
                    // normal points from the edge into the table, i.e. from "b" (edge) to "a" (print): store as edge→print
                    self.push(Contact { a: i, b: usize::MAX, px: cx, py: cy, nx: -nx, ny: -ny, depth: -gap, jn: 0.0, jt: 0.0 });
                }
            }
        }
    }

    fn box_box(&mut self, i: usize, j: usize) {
        let (a, b) = (self.bodies[i], self.bodies[j]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let ra = a.hw * a.hw + a.hh * a.hh;
        let rb = b.hw * b.hw + b.hh * b.hh;
        if dx * dx + dy * dy > ra + rb + 2.0 * sqrt(ra * rb) {
            return;
        }
        // separating axes: the two face normals of each box; keep the one with least overlap
        let axes = [a.axes()[0], a.axes()[1], b.axes()[0], b.axes()[1]];
        let mut best = f32::MAX;
        let mut best_axis = 0;
        let mut normal = (0.0, 0.0);
        for (k, &(ux, uy)) in axes.iter().enumerate() {
            let d = dx * ux + dy * uy;
            let overlap = a.radius_along(ux, uy) + b.radius_along(ux, uy) - abs(d);
            if overlap <= 0.0 {
                return;
            }
            // prefer a's faces slightly, so the reference face does not flicker between equal choices
            let biased = if k < 2 { overlap } else { overlap * 1.0001 + 1e-4 };
            if biased < best {
                best = biased;
                best_axis = k;
                normal = if d < 0.0 { (-ux, -uy) } else { (ux, uy) };
            }
        }
        // reference box owns the axis; the incident box's most anti-parallel edge is clipped against it
        let (ref_i, inc_i, n) = if best_axis < 2 { (i, j, normal) } else { (j, i, (-normal.0, -normal.1)) };
        let (rb, ib) = (self.bodies[ref_i], self.bodies[inc_i]);
        let raxes = rb.axes();
        let (face_axis, half_face, half_side, side_axis) = if best_axis % 2 == 0 {
            (raxes[0], rb.hw, rb.hh, raxes[1])
        } else {
            (raxes[1], rb.hh, rb.hw, raxes[0])
        };
        let face_sign = if face_axis.0 * n.0 + face_axis.1 * n.1 >= 0.0 { 1.0 } else { -1.0 };
        let face_offset = rb.x * n.0 + rb.y * n.1 + half_face * face_sign * (face_axis.0 * n.0 + face_axis.1 * n.1);
        // incident edge: the edge of the other box whose outward normal is most opposed to n
        let iaxes = ib.axes();
        let mut best_dot = f32::MAX;
        let mut edge = [(0.0f32, 0.0f32); 2];
        for (ax, half_a, other, half_o) in [(iaxes[0], ib.hw, iaxes[1], ib.hh), (iaxes[1], ib.hh, iaxes[0], ib.hw)] {
            for sgn in [1.0f32, -1.0] {
                let (ox, oy) = (ax.0 * sgn, ax.1 * sgn);
                let dot = ox * n.0 + oy * n.1;
                if dot < best_dot {
                    best_dot = dot;
                    let (cx, cy) = (ib.x + ox * half_a, ib.y + oy * half_a);
                    edge = [(cx + other.0 * half_o, cy + other.1 * half_o), (cx - other.0 * half_o, cy - other.1 * half_o)];
                }
            }
        }
        // clip the incident edge to the reference face's extent along its side axis
        let centre_side = rb.x * side_axis.0 + rb.y * side_axis.1;
        let mut pts = edge;
        for sgn in [1.0f32, -1.0] {
            let limit = centre_side * sgn + half_side;
            let d0 = (pts[0].0 * side_axis.0 + pts[0].1 * side_axis.1) * sgn - limit;
            let d1 = (pts[1].0 * side_axis.0 + pts[1].1 * side_axis.1) * sgn - limit;
            if d0 > 0.0 && d1 > 0.0 {
                return;
            }
            if d0 > 0.0 {
                let t = d0 / (d0 - d1);
                pts[0] = (pts[0].0 + (pts[1].0 - pts[0].0) * t, pts[0].1 + (pts[1].1 - pts[0].1) * t);
            } else if d1 > 0.0 {
                let t = d1 / (d1 - d0);
                pts[1] = (pts[1].0 + (pts[0].0 - pts[1].0) * t, pts[1].1 + (pts[0].1 - pts[1].1) * t);
            }
        }
        for (px, py) in pts {
            let sep = px * n.0 + py * n.1 - face_offset;
            if sep < 0.0 {
                // normal stored from body a (index i) towards body b (index j)
                let (nx, ny) = if ref_i == i { n } else { (-n.0, -n.1) };
                self.push(Contact { a: i, b: j, px, py, nx, ny, depth: -sep, jn: 0.0, jt: 0.0 });
            }
        }
    }

    fn solve(&mut self, h: f32) {
        let _ = h;
        for _ in 0..ITERATIONS {
            for ci in 0..self.n_contacts {
                let mut c = self.contacts[ci];
                let a = self.bodies[c.a];
                let edge = c.b == usize::MAX;
                let b = if edge { Body::default() } else { self.bodies[c.b] };
                let (rax, ray) = (c.px - a.x, c.py - a.y);
                let (rbx, rby) = (c.px - b.x, c.py - b.y);
                let (vax, vay) = a.point_velocity(c.px, c.py);
                let (vbx, vby) = if edge { (0.0, 0.0) } else { b.point_velocity(c.px, c.py) };
                // edge contacts store the normal pointing from the print out through the edge: relative velocity is the print's
                let (rvx, rvy) = (vbx - vax, vby - vay);
                let vn = rvx * c.nx + rvy * c.ny;
                let ran = cross(rax, ray, c.nx, c.ny);
                let rbn = cross(rbx, rby, c.nx, c.ny);
                let k_n = a.inv_m + b.inv_m + ran * ran * a.inv_i + rbn * rbn * b.inv_i;
                let bounce = if vn < -40.0 { RESTITUTION * vn } else { 0.0 };
                let dj = -(vn + bounce) / k_n;
                let jn = (c.jn + dj).max(0.0);
                let dj = jn - c.jn;
                c.jn = jn;
                // friction along the tangent, limited by the normal impulse
                let (tx, ty) = (-c.ny, c.nx);
                let vt = rvx * tx + rvy * ty;
                let rat = cross(rax, ray, tx, ty);
                let rbt = cross(rbx, rby, tx, ty);
                let k_t = a.inv_m + b.inv_m + rat * rat * a.inv_i + rbt * rbt * b.inv_i;
                let mu = if edge { 0.5 } else { PRINT_FRICTION };
                let jt = clamp(c.jt - vt / k_t, -mu * c.jn, mu * c.jn);
                let djt = jt - c.jt;
                c.jt = jt;
                let (ix, iy) = (c.nx * dj + tx * djt, c.ny * dj + ty * djt);
                {
                    let a = &mut self.bodies[c.a];
                    a.vx -= ix * a.inv_m;
                    a.vy -= iy * a.inv_m;
                    a.w -= cross(rax, ray, ix, iy) * a.inv_i;
                }
                if !edge {
                    let b = &mut self.bodies[c.b];
                    b.vx += ix * b.inv_m;
                    b.vy += iy * b.inv_m;
                    b.w += cross(rbx, rby, ix, iy) * b.inv_i;
                }
                self.contacts[ci] = c;
            }
        }
    }

    /// Positional correction: removes what is left of the overlap so prints never sink into each other.
    fn push_apart(&mut self) {
        for ci in 0..self.n_contacts {
            let c = self.contacts[ci];
            let depth = c.depth - SLOP;
            if depth <= 0.0 {
                continue;
            }
            let edge = c.b == usize::MAX;
            let inv_b = if edge { 0.0 } else { self.bodies[c.b].inv_m };
            let total = self.bodies[c.a].inv_m + inv_b;
            let corr = depth * PUSH_OUT / total;
            {
                let a = &mut self.bodies[c.a];
                a.x -= c.nx * corr * a.inv_m;
                a.y -= c.ny * corr * a.inv_m;
            }
            if !edge {
                let b = &mut self.bodies[c.b];
                b.x += c.nx * corr * b.inv_m;
                b.y += c.ny * corr * b.inv_m;
            }
        }
    }

    pub fn write_out(&mut self) {
        for (i, b) in self.bodies[..self.n].iter().enumerate() {
            self.out[i * OUT_STRIDE] = b.x;
            self.out[i * OUT_STRIDE + 1] = b.y;
            self.out[i * OUT_STRIDE + 2] = b.a;
        }
    }

    pub fn max_overlap(&self) -> f32 {
        let mut worst: f32 = 0.0;
        for c in &self.contacts[..self.n_contacts] {
            worst = worst.max(c.depth);
        }
        worst
    }
}

impl Default for Table {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table() -> Table {
        let mut t = Table::new();
        t.width = 1000.0;
        t.height = 700.0;
        t
    }

    fn run(t: &mut Table, seconds: f32) {
        let mut s = 0.0;
        while s < seconds {
            t.step(1.0 / 60.0);
            s += 1.0 / 60.0;
        }
    }

    #[test]
    fn a_thrown_print_slides_to_a_stop_on_the_table() {
        let mut t = table();
        t.add(200.0, 350.0, 0.0, 60.0, 80.0);
        t.bodies[0].vx = 800.0;
        let mut moving = 1;
        let mut s = 0.0;
        while s < 3.0 && moving == 1 {
            moving = t.step(1.0 / 60.0);
            s += 1.0 / 60.0;
        }
        assert_eq!(moving, 0);
        let expected = 200.0 + 800.0 * 800.0 / (2.0 * SLIDE_FRICTION);
        assert!((t.bodies[0].x - expected).abs() < 6.0, "stopped at {} (expected ~{expected})", t.bodies[0].x);
    }

    #[test]
    fn head_on_collision_conserves_momentum() {
        let mut t = table();
        t.width = 1e6;
        t.height = 1e6;
        t.add(1000.0, 1000.0, 0.0, 50.0, 50.0);
        t.add(1200.0, 1000.0, 0.0, 50.0, 50.0);
        t.bodies[0].vx = 900.0;
        let p0 = t.bodies[0].vx / t.bodies[0].inv_m + t.bodies[1].vx / t.bodies[1].inv_m;
        // only the collision acts in this window (friction is applied to both equally, so compare before friction matters)
        for _ in 0..12 {
            t.collide();
            t.solve(STEP);
            for b in t.bodies[..t.n].iter_mut() {
                b.x += b.vx * STEP;
            }
        }
        let p1 = t.bodies[0].vx / t.bodies[0].inv_m + t.bodies[1].vx / t.bodies[1].inv_m;
        assert!((p1 - p0).abs() / p0 < 1e-3, "momentum {p0} -> {p1}");
    }

    #[test]
    fn prints_thrown_together_never_overlap_and_stay_on_the_table() {
        let mut t = table();
        for i in 0..11 {
            let col = (i % 6) as f32;
            let row = (i / 6) as f32;
            t.add(100.0 + col * 150.0, 160.0 + row * 300.0, 0.0, 55.0, 75.0);
        }
        t.toss(12345);
        let mut s = 0.0;
        while s < 4.0 {
            t.step(1.0 / 60.0);
            assert!(t.max_overlap() < 12.0, "deep overlap {}", t.max_overlap());
            s += 1.0 / 60.0;
        }
        run(&mut t, 2.0);
        for b in &t.bodies[..t.n] {
            assert!(!b.is_moving());
            for (cx, cy) in b.corners() {
                assert!(cx > -2.0 && cx < t.width + 2.0 && cy > -2.0 && cy < t.height + 2.0, "corner off the table: {cx},{cy}");
            }
        }
        // after settling, any remaining contact is within the slop
        t.collide();
        assert!(t.max_overlap() < 2.0, "resting overlap {}", t.max_overlap());
    }

    #[test]
    fn a_held_print_follows_the_hand_and_turns_when_held_by_a_corner() {
        let mut t = table();
        t.add(300.0, 300.0, 0.0, 50.0, 70.0);
        t.grab(0, 340.0, 360.0); // near a corner
        t.pointer = (600.0, 300.0);
        run(&mut t, 1.5);
        let b = t.bodies[0];
        let (c, s) = (cos(b.a), sin(b.a));
        let (gx, gy) = (b.x + 40.0 * c - 60.0 * s, b.y + 40.0 * s + 60.0 * c);
        assert!((gx - 600.0).abs() < 3.0 && (gy - 300.0).abs() < 3.0, "grab point at {gx},{gy}");
        assert!(b.a.abs() > 0.1, "a print dragged by its corner should turn: angle {}", b.a);
        t.release();
    }

    #[test]
    fn arrange_brings_every_print_home_and_then_sleeps() {
        let mut t = table();
        for i in 0..6 {
            t.add(500.0, 350.0, 0.3 * i as f32, 50.0, 70.0);
            t.set_home(i, 100.0 + 150.0 * i as f32, 200.0, 0.0, 50.0, 70.0);
        }
        t.arrange();
        let mut s = 0.0;
        let mut moving = 1;
        while s < 6.0 && moving == 1 {
            moving = t.step(1.0 / 60.0);
            s += 1.0 / 60.0;
        }
        assert_eq!(moving, 0, "still arranging after {s} s");
        for (i, b) in t.bodies[..6].iter().enumerate() {
            assert!((b.x - (100.0 + 150.0 * i as f32)).abs() < 0.01 && b.a.abs() < 0.001);
        }
    }
}
