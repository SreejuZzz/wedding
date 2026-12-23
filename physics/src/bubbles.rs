//! Soap bubbles drifting in front of the screen.
//!
//! Each bubble is a soap film (two surfaces, tension 2γ) around a ball of air, moving in the room's air:
//! - weight of the film (the gas inside weighs what the air it displaces does), against air drag from the
//!   Schiller–Naumann sphere law C_D = 24/Re·(1 + 0.15·Re^0.687);
//! - inertia of the film, the air inside, and the added mass of the air outside (½ρV for a sphere), so a
//!   bubble follows the air almost at once, as real ones do;
//! - the air: a slow, divergence-free breeze (a stream function, so it has no sources or sinks), a gentle
//!   updraft, and the wake of a finger or drop that moves through it;
//! - shape: modes n = 2, 3 of the outline at Lamb's frequencies for an interface between two fluids,
//!   ω_n² = n(n+1)(n−1)(n+2)·σ / (((n+1)ρ_in + n·ρ_out)·R³), with σ = 2γ and air on both sides (the film's
//!   own mass, ~5 % of the moving air for these sizes, is left out);
//! - contact: two free bubbles that touch gently join into a double bubble (they share a wall; the outer
//!   films meet it at 120°, which puts their centres √(r₁² + r₂² − r₁r₂) apart); a hard hit pops the smaller;
//!   a wet drop pushes a bubble without popping it; a dry finger pops it;
//! - age: the film drains and thins until it breaks; a pop's film retracts at the Taylor–Culick speed
//!   √(2γ/(ρh)) (metres per second: faster than a frame), which the page draws as a burst and spray.
//!
//! Lengths on the page are CSS px; `M_PER_PX` says how big a px is in this world (1 mm, so the bubbles,
//! 1–6 cm across, have real sizes and real speeds).

use crate::math::{clamp, cos, exp, sin, sqrt, substeps, Rng, PI, TAU};

pub const MAX_BUBBLES: usize = 14;
pub const OUT_STRIDE: usize = 12;
pub const MAX_POPS: usize = 16;
pub const POP_STRIDE: usize = 6;
pub const MAX_OBSTACLES: usize = 6;
const MAX_STIRS: usize = 6;
const STEP: f32 = 1.0 / 240.0;

/// one CSS px in metres
pub const M_PER_PX: f32 = 0.001;
/// surface tension of a soap solution, N/m (typical 0.025–0.035; the film has two surfaces)
pub const GAMMA: f32 = 0.025;
pub const RHO_AIR: f32 = 1.2;
pub const MU_AIR: f32 = 1.81e-5;
pub const RHO_WATER: f32 = 1000.0;
pub const G: f32 = 9.81;
/// a fresh film's thickness (m): bubbles start around a micron and drain toward a tenth of that
pub const FILM_START: f32 = 0.6e-6;
pub const FILM_END: f32 = 0.1e-6;

/// The air (assumed): an indoor draught of this size (m/s) wandering on a few metres' scale and some
/// seconds' time, and the warm air rising off whoever holds the phone (a person's convective plume is a few
/// tenths of a m/s). It about balances a fresh film's fall, so bubbles hang and drift as real ones do; as a
/// film drains and lightens, the bubble starts to rise.
const BREEZE: f32 = 0.05;
const UPDRAFT: f32 = 0.24;
/// Joining or popping on contact (assumed): approached faster than this (m/s), the smaller one bursts.
const POP_SPEED: f32 = 0.55;
/// Wobble damping (1/s, assumed): air viscosity alone gives ~0.2/s for these sizes; the film's own losses
/// make real bubbles settle within a second.
const WOBBLE_DAMP: f32 = 4.0;
/// restitution of a bubble hitting a drop or a bubble it cannot join
const BOUNCE: f32 = 0.35;

#[derive(Clone, Copy)]
pub struct Bubble {
    pub alive: bool,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub r: f32,
    /// per mode n = 2, 3: amplitude (fraction of r) as cos and sin parts, and their rates
    pub modes: [[f32; 4]; 2],
    pub age: f32,
    pub life: f32,
    /// the film's mean thickness (m)
    pub film: f32,
    /// the bubble it shares a wall with, or -1
    pub partner: i32,
    pub seed: f32,
    /// seconds spent entirely off the screen
    away: f32,
}

impl Bubble {
    const fn empty() -> Self {
        Bubble { alive: false, x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, r: 0.0, modes: [[0.0; 4]; 2], age: 0.0, life: 0.0, film: FILM_START, partner: -1, seed: 0.0, away: 0.0 }
    }
    /// radius in metres
    pub fn radius_m(&self) -> f32 {
        self.r * M_PER_PX
    }
    pub fn volume(&self) -> f32 {
        let r = self.radius_m();
        4.0 / 3.0 * PI * r * r * r
    }
    pub fn film_mass(&self) -> f32 {
        let r = self.radius_m();
        RHO_WATER * 4.0 * PI * r * r * self.film
    }
    /// what has to be accelerated: the film, the air inside, and half the displaced air outside
    pub fn inertia(&self) -> f32 {
        self.film_mass() + 1.5 * RHO_AIR * self.volume()
    }
}

/// Lamb's frequency (rad/s) of outline mode n for a soap bubble of radius r (m).
pub fn lamb_omega(n: f32, r: f32) -> f32 {
    let sigma = 2.0 * GAMMA;
    sqrt(n * (n + 1.0) * (n - 1.0) * (n + 2.0) * sigma / (((n + 1.0) * RHO_AIR + n * RHO_AIR) * r * r * r))
}

/// Schiller–Naumann drag coefficient (valid to Re ≈ 1000; Newton's 0.44 beyond).
pub fn drag_coefficient(re: f32) -> f32 {
    if re < 1e-6 {
        return 0.0;
    }
    if re < 1000.0 {
        24.0 / re * (1.0 + 0.15 * libm::powf(re, 0.687))
    } else {
        0.44
    }
}

/// Distance between the centres of a double bubble's two spheres (radii r1, r2): their outer films meet
/// the shared wall at 120°, so the radii to the junction make 60° and the law of cosines gives this.
pub fn joined_distance(r1: f32, r2: f32) -> f32 {
    sqrt(r1 * r1 + r2 * r2 - r1 * r2)
}

/// Taylor–Culick speed (m/s) at which a burst film of thickness h (m) retracts.
pub fn culick_speed(h: f32) -> f32 {
    sqrt(2.0 * GAMMA / (RHO_WATER * h))
}

#[derive(Clone, Copy, Default)]
struct Stir {
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    radius: f32,
    age: f32,
}

#[derive(Clone, Copy, Default)]
pub struct Obstacle {
    pub x: f32,
    pub y: f32,
    pub r: f32,
    pub vx: f32,
    pub vy: f32,
}

pub struct Bubbles {
    pub b: [Bubble; MAX_BUBBLES],
    pub out: [f32; MAX_BUBBLES * OUT_STRIDE],
    pub pops: [f32; MAX_POPS * POP_STRIDE],
    pub n_pops: usize,
    pub obstacles: [Obstacle; MAX_OBSTACLES],
    stirs: [Stir; MAX_STIRS],
    pub w: f32,
    pub h: f32,
    /// how many to keep on screen, and their radius range (px)
    pub target: usize,
    pub r_min: f32,
    pub r_max: f32,
    /// gravity in the screen's plane, in g (x right, y down)
    pub gx: f32,
    pub gy: f32,
    /// scales the breeze and updraft (tests use 0 for still air)
    pub air: f32,
    pub time: f32,
    next_spawn: f32,
    rng: Rng,
}

impl Bubbles {
    pub const fn new() -> Self {
        Bubbles {
            b: [Bubble::empty(); MAX_BUBBLES],
            out: [0.0; MAX_BUBBLES * OUT_STRIDE],
            pops: [0.0; MAX_POPS * POP_STRIDE],
            n_pops: 0,
            obstacles: [Obstacle { x: 0.0, y: 0.0, r: 0.0, vx: 0.0, vy: 0.0 }; MAX_OBSTACLES],
            stirs: [Stir { x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, radius: 0.0, age: 0.0 }; MAX_STIRS],
            w: 390.0,
            h: 844.0,
            target: 0,
            r_min: 14.0,
            r_max: 42.0,
            gx: 0.0,
            gy: 1.0,
            air: 1.0,
            time: 0.0,
            next_spawn: 0.6,
            rng: Rng::new(0xB0BB_1E55),
        }
    }

    pub fn count(&self) -> usize {
        self.b.iter().filter(|b| b.alive).count()
    }

    pub fn clear(&mut self) {
        for b in self.b.iter_mut() {
            *b = Bubble::empty();
        }
        self.n_pops = 0;
        self.write_out();
    }

    /// Air velocity (px/s) at (x, y): breeze + updraft + the wakes of moving things.
    pub fn air_at(&self, x: f32, y: f32) -> (f32, f32) {
        let mut u = 0.0;
        let mut v = 0.0;
        if self.air > 0.0 {
            // stream function ψ = Σ A_k sin(k·x + ω_k t + φ) sin(l·y + …): u = ∂ψ/∂y, v = −∂ψ/∂x (no divergence)
            let t = self.time;
            let s = BREEZE / M_PER_PX * self.air;
            let waves: [(f32, f32, f32, f32, f32); 3] = [(0.0040, 0.0031, 0.21, 0.0, 1.0), (0.0067, 0.0052, -0.33, 1.7, 0.55), (0.0021, 0.0043, 0.13, 4.1, 0.8)];
            for (kx, ky, w, ph, a) in waves {
                let amp = a * s / (kx.max(ky) * 1.6);
                let sx = sin(kx * x + w * t + ph);
                let cx = cos(kx * x + w * t + ph);
                let sy = sin(ky * y - 0.7 * w * t + 2.0 * ph);
                let cy = cos(ky * y - 0.7 * w * t + 2.0 * ph);
                u += amp * ky * sx * cy;
                v -= amp * kx * cx * sy;
            }
            // the updraft rises straight up the room: across the screen only as much as the screen is upright
            // (the in-plane gravity, in g, is that same fraction)
            u -= UPDRAFT / M_PER_PX * self.air * self.gx;
            v -= UPDRAFT / M_PER_PX * self.air * self.gy;
        }
        for s in self.stirs.iter() {
            if s.radius <= 0.0 {
                continue;
            }
            let dx = x - s.x;
            let dy = y - s.y;
            let k = exp(-(dx * dx + dy * dy) / (2.0 * s.radius * s.radius)) * exp(-s.age / 0.35);
            u += s.vx * k * 0.6;
            v += s.vy * k * 0.6;
        }
        (u, v)
    }

    /// Something moving through the air drags it along (a finger, the cursor, a drop).
    pub fn stir(&mut self, x: f32, y: f32, vx: f32, vy: f32, radius: f32) {
        if radius <= 0.0 {
            return;
        }
        let mut oldest = 0;
        for (i, s) in self.stirs.iter().enumerate() {
            if s.radius <= 0.0 {
                oldest = i;
                break;
            }
            if s.age > self.stirs[oldest].age {
                oldest = i;
            }
        }
        self.stirs[oldest] = Stir { x, y, vx, vy, radius, age: 0.0 };
    }

    fn free_slot(&self) -> Option<usize> {
        self.b.iter().position(|b| !b.alive)
    }

    /// Adds a bubble; returns its index.
    pub fn add(&mut self, x: f32, y: f32, vx: f32, vy: f32, r: f32) -> Option<usize> {
        let i = self.free_slot()?;
        let life = self.rng.range(12.0, 32.0);
        let seed = self.rng.range(0.0, 100.0);
        self.b[i] = Bubble { alive: true, x, y, vx, vy, r, modes: [[0.0; 4]; 2], age: 0.0, life, film: FILM_START, partner: -1, seed, away: 0.0 };
        Some(i)
    }

    /// Joins two free bubbles into a double bubble (momentum conserved; the outline rings).
    pub fn join(&mut self, i: usize, j: usize) {
        let (mi, mj) = (self.b[i].inertia(), self.b[j].inertia());
        let vx = (mi * self.b[i].vx + mj * self.b[j].vx) / (mi + mj);
        let vy = (mi * self.b[i].vy + mj * self.b[j].vy) / (mi + mj);
        let dx = self.b[j].x - self.b[i].x;
        let dy = self.b[j].y - self.b[i].y;
        let d = sqrt(dx * dx + dy * dy).max(1e-3);
        let (nx, ny) = (dx / d, dy / d);
        // only the approach along the line of centres is lost; they keep turning about each other
        for k in [i, j] {
            let b = &mut self.b[k];
            let vn = (b.vx - vx) * nx + (b.vy - vy) * ny;
            b.vx -= vn * nx;
            b.vy -= vn * ny;
        }
        self.b[i].partner = j as i32;
        self.b[j].partner = i as i32;
        let angle = libm::atan2f(ny, nx);
        self.kick(i, 0.06, angle);
        self.kick(j, 0.06, angle + PI);
    }

    /// Rings outline mode 2 (and a little of 3) as if struck along `angle`.
    pub fn kick(&mut self, i: usize, amount: f32, angle: f32) {
        let b = &mut self.b[i];
        let r = b.radius_m().max(1e-3);
        for (k, n) in [(0usize, 2.0f32), (1, 3.0)] {
            let w = lamb_omega(n, r);
            let share = if k == 0 { 1.0 } else { 0.35 };
            // a velocity, so the outline starts flattening along the blow
            b.modes[k][2] -= amount * share * w * cos(n * angle);
            b.modes[k][3] -= amount * share * w * sin(n * angle);
        }
    }

    /// Bursts bubble i, recording the pop for the page.
    pub fn pop(&mut self, i: usize) {
        if !self.b[i].alive {
            return;
        }
        let b = self.b[i];
        if self.n_pops < MAX_POPS {
            let o = self.n_pops * POP_STRIDE;
            self.pops[o] = b.x;
            self.pops[o + 1] = b.y;
            self.pops[o + 2] = b.r;
            self.pops[o + 3] = b.vx;
            self.pops[o + 4] = b.vy;
            self.pops[o + 5] = culick_speed(b.film) / M_PER_PX;
            self.n_pops += 1;
        }
        if b.partner >= 0 {
            let p = b.partner as usize;
            self.b[p].partner = -1;
            let angle = libm::atan2f(b.y - self.b[p].y, b.x - self.b[p].x);
            self.kick(p, 0.08, angle);
        }
        self.b[i].alive = false;
        self.b[i].partner = -1;
    }

    /// A dry finger at (x, y): pops the bubble there, if any. Returns its index or -1.
    pub fn poke(&mut self, x: f32, y: f32) -> i32 {
        let mut hit = -1;
        let mut best = f32::MAX;
        for (i, b) in self.b.iter().enumerate() {
            if !b.alive {
                continue;
            }
            let d = sqrt((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y));
            if d < b.r && d / b.r < best {
                best = d / b.r;
                hit = i as i32;
            }
        }
        if hit >= 0 {
            self.pop(hit as usize);
        }
        hit
    }

    fn spawn(&mut self) {
        // they drift in on the breeze from above or from a side, as if blown somewhere up the room
        let lo = libm::logf(self.r_min);
        let hi = libm::logf(self.r_max);
        let r = exp(self.rng.range(lo, hi));
        let side = self.rng.unit();
        let (x, y) = if side < 0.6 {
            (self.rng.range(0.1, 0.9) * self.w, -r * 1.1)
        } else if side < 0.8 {
            (-r * 1.1, self.rng.range(0.05, 0.45) * self.h)
        } else {
            (self.w + r * 1.1, self.rng.range(0.05, 0.45) * self.h)
        };
        let (u, v) = self.air_at(x, y);
        let into = if x < 0.0 { 1.0 } else if x > self.w { -1.0 } else { 0.0 };
        let vx = u + into * self.rng.range(60.0, 160.0);
        let vy = v + if y < 0.0 { self.rng.range(40.0, 120.0) } else { 0.0 };
        let Some(i) = self.add(x, y, vx, vy, r) else { return };
        // some come already joined: a smaller one stuck to the side of the first
        if self.rng.unit() < 0.3 && self.count() < self.target {
            let r2 = r * self.rng.range(0.55, 1.0);
            let d = joined_distance(r, r2);
            let a = self.rng.range(0.0, TAU);
            if let Some(j) = self.add(x + d * cos(a), y + d * sin(a), vx, vy, r2) {
                self.b[i].partner = j as i32;
                self.b[j].partner = i as i32;
                self.b[j].life = self.b[i].life * self.rng.range(0.8, 1.2);
            }
        }
    }

    pub fn step(&mut self, dt: f32) -> usize {
        self.n_pops = 0;
        let (n, h) = substeps(dt, STEP);
        for _ in 0..n {
            self.substep(h);
        }
        // keep the room supplied
        self.next_spawn -= dt;
        if self.next_spawn <= 0.0 && self.count() < self.target {
            self.spawn();
            self.next_spawn = self.rng.range(0.8, 3.2);
        }
        self.write_out();
        self.n_pops
    }

    fn substep(&mut self, h: f32) {
        self.time += h;
        for s in self.stirs.iter_mut() {
            if s.radius > 0.0 {
                s.age += h;
                if s.age > 2.0 {
                    s.radius = 0.0;
                }
            }
        }
        let gn = (self.gx, self.gy);
        for i in 0..MAX_BUBBLES {
            if !self.b[i].alive {
                continue;
            }
            let (u, v) = self.air_at(self.b[i].x, self.b[i].y);
            let b = &mut self.b[i];
            // air drag on the relative velocity (SI), then weight of the film
            let rx = (u - b.vx) * M_PER_PX;
            let ry = (v - b.vy) * M_PER_PX;
            let speed = sqrt(rx * rx + ry * ry);
            let r = b.radius_m();
            let re = RHO_AIR * speed * 2.0 * r / MU_AIR;
            let area = PI * r * r;
            let fd = 0.5 * RHO_AIR * drag_coefficient(re) * area * speed;
            let m = b.inertia();
            let w = b.film_mass() * G;
            // implicit in the drag (stable for any step): v' = (v + h·(F_d,lin·u + W)/m) / (1 + h·F_d,lin/m)
            let k = fd / m;
            let ax = w * gn.0 / m;
            let ay = w * gn.1 / m;
            let vx = (b.vx * M_PER_PX + h * (k * u * M_PER_PX + ax)) / (1.0 + h * k);
            let vy = (b.vy * M_PER_PX + h * (k * v * M_PER_PX + ay)) / (1.0 + h * k);
            b.vx = vx / M_PER_PX;
            b.vy = vy / M_PER_PX;
            b.x += b.vx * h;
            b.y += b.vy * h;

            // the outline rings at Lamb's frequencies (semi-implicit Euler)
            for (k, nn) in [(0usize, 2.0f32), (1, 3.0)] {
                let om = lamb_omega(nn, r.max(1e-3));
                let md = &mut b.modes[k];
                for c in 0..2 {
                    let acc = -om * om * md[c] - 2.0 * WOBBLE_DAMP * md[c + 2];
                    md[c + 2] += acc * h;
                    md[c] += md[c + 2] * h;
                    md[c] = clamp(md[c], -0.18, 0.18);
                }
            }

            // the film drains and thins; when its time is up it breaks
            b.age += h;
            let f = clamp(b.age / b.life, 0.0, 1.0);
            b.film = FILM_START + (FILM_END - FILM_START) * f * f;
            let margin = b.r * 1.3;
            let off = b.x < -margin || b.x > self.w + margin || b.y < -margin * 2.0 || b.y > self.h + margin;
            b.away = if off { b.away + h } else { 0.0 };
        }
        for i in 0..MAX_BUBBLES {
            if !self.b[i].alive {
                continue;
            }
            if self.b[i].age >= self.b[i].life {
                self.pop(i);
            } else if self.b[i].away > 0.6 && self.b[i].age > 2.0 {
                // drifted away: gone without a pop
                let p = self.b[i].partner;
                if p >= 0 {
                    self.b[p as usize].partner = -1;
                }
                self.b[i].alive = false;
                self.b[i].partner = -1;
            }
        }
        self.contacts();
    }

    fn contacts(&mut self) {
        // bubbles with bubbles
        for i in 0..MAX_BUBBLES {
            for j in (i + 1)..MAX_BUBBLES {
                if !self.b[i].alive || !self.b[j].alive {
                    continue;
                }
                let dx = self.b[j].x - self.b[i].x;
                let dy = self.b[j].y - self.b[i].y;
                let d = sqrt(dx * dx + dy * dy).max(1e-3);
                let (nx, ny) = (dx / d, dy / d);
                let (mi, mj) = (self.b[i].inertia(), self.b[j].inertia());
                if self.b[i].partner == j as i32 {
                    // a double bubble: the shared wall holds the centres at their distance
                    let rest = joined_distance(self.b[i].r, self.b[j].r);
                    let err = d - rest;
                    let (wi, wj) = (mj / (mi + mj), mi / (mi + mj));
                    self.b[i].x += nx * err * wi;
                    self.b[i].y += ny * err * wi;
                    self.b[j].x -= nx * err * wj;
                    self.b[j].y -= ny * err * wj;
                    let vn = (self.b[j].vx - self.b[i].vx) * nx + (self.b[j].vy - self.b[i].vy) * ny;
                    self.b[i].vx += vn * nx * wi;
                    self.b[i].vy += vn * ny * wi;
                    self.b[j].vx -= vn * nx * wj;
                    self.b[j].vy -= vn * ny * wj;
                    continue;
                }
                let reach = self.b[i].r + self.b[j].r;
                if d >= reach {
                    continue;
                }
                let vn = (self.b[j].vx - self.b[i].vx) * nx + (self.b[j].vy - self.b[i].vy) * ny;
                let approach = -vn * M_PER_PX;
                let free = self.b[i].partner < 0 && self.b[j].partner < 0;
                if approach > POP_SPEED {
                    let smaller = if self.b[i].r < self.b[j].r { i } else { j };
                    let other = if smaller == i { j } else { i };
                    let angle = libm::atan2f(self.b[smaller].y - self.b[other].y, self.b[smaller].x - self.b[other].x);
                    self.pop(smaller);
                    self.kick(other, 0.1, angle);
                } else if free {
                    self.join(i, j);
                } else {
                    // a bubble already sharing a wall can't take a second one: they bounce apart
                    let push = (reach - d) * 0.5;
                    self.b[i].x -= nx * push;
                    self.b[i].y -= ny * push;
                    self.b[j].x += nx * push;
                    self.b[j].y += ny * push;
                    if vn < 0.0 {
                        let jimp = -(1.0 + BOUNCE) * vn / (1.0 / mi + 1.0 / mj);
                        self.b[i].vx -= jimp / mi * nx;
                        self.b[i].vy -= jimp / mi * ny;
                        self.b[j].vx += jimp / mj * nx;
                        self.b[j].vy += jimp / mj * ny;
                        let angle = libm::atan2f(ny, nx);
                        self.kick(i, 0.04, angle);
                        self.kick(j, 0.04, angle + PI);
                    }
                }
            }
        }
        // bubbles against the drops: wet, so they push without popping (the drop barely notices)
        for i in 0..MAX_BUBBLES {
            if !self.b[i].alive {
                continue;
            }
            for o in self.obstacles {
                if o.r <= 0.0 {
                    continue;
                }
                let dx = self.b[i].x - o.x;
                let dy = self.b[i].y - o.y;
                let d = sqrt(dx * dx + dy * dy).max(1e-3);
                let reach = self.b[i].r + o.r;
                if d >= reach {
                    continue;
                }
                let (nx, ny) = (dx / d, dy / d);
                let b = &mut self.b[i];
                b.x += nx * (reach - d);
                b.y += ny * (reach - d);
                let vn = (b.vx - o.vx) * nx + (b.vy - o.vy) * ny;
                if vn < 0.0 {
                    b.vx -= (1.0 + BOUNCE) * vn * nx;
                    b.vy -= (1.0 + BOUNCE) * vn * ny;
                    let amount = clamp(-vn * M_PER_PX * 0.25, 0.0, 0.12);
                    let angle = libm::atan2f(-ny, -nx);
                    self.kick(i, amount, angle);
                }
            }
        }
    }

    fn write_out(&mut self) {
        for (i, b) in self.b.iter().enumerate() {
            let o = i * OUT_STRIDE;
            self.out[o] = b.alive as u8 as f32;
            self.out[o + 1] = b.x;
            self.out[o + 2] = b.y;
            self.out[o + 3] = b.r;
            self.out[o + 4] = b.modes[0][0];
            self.out[o + 5] = b.modes[0][1];
            self.out[o + 6] = b.modes[1][0];
            self.out[o + 7] = b.modes[1][1];
            self.out[o + 8] = b.film * 1e9;
            self.out[o + 9] = if b.life > 0.0 { clamp(b.age / b.life, 0.0, 1.0) } else { 0.0 };
            self.out[o + 10] = b.partner as f32;
            self.out[o + 11] = b.seed;
        }
    }
}

impl Default for Bubbles {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn still() -> Bubbles {
        let mut w = Bubbles::new();
        w.air = 0.0;
        w.target = 0;
        w.w = 4000.0;
        w.h = 40000.0;
        w
    }

    /// The speed at which the film's weight equals Schiller–Naumann drag, solved independently by bisection.
    fn terminal(b: &Bubble) -> f32 {
        let (mut lo, mut hi) = (1e-4f32, 5.0f32);
        let r = b.radius_m();
        for _ in 0..60 {
            let v = 0.5 * (lo + hi);
            let re = RHO_AIR * v * 2.0 * r / MU_AIR;
            let drag = 0.5 * RHO_AIR * drag_coefficient(re) * PI * r * r * v * v;
            if drag > b.film_mass() * G {
                hi = v;
            } else {
                lo = v;
            }
        }
        0.5 * (lo + hi)
    }

    #[test]
    fn in_still_air_a_bubble_sinks_at_the_drag_law_terminal_speed() {
        for r in [15.0f32, 30.0, 55.0] {
            let mut w = still();
            let i = w.add(100.0, 100.0, 0.0, 0.0, r).unwrap();
            w.b[i].life = 1e9;
            // a few time constants (the biggest takes longest)
            for _ in 0..240 * 10 {
                w.step(1.0 / 240.0);
            }
            let expect = terminal(&w.b[i]);
            let got = w.b[i].vy * M_PER_PX;
            assert!((got - expect).abs() / expect < 0.02, "r={r}: {got} m/s vs {expect} m/s");
            // a real soap bubble sinks at tens of cm per second
            assert!((0.1..0.6).contains(&got), "{got}");
        }
    }

    #[test]
    fn the_outline_rings_at_lambs_frequency() {
        let mut w = still();
        let i = w.add(100.0, 100.0, 0.0, 0.0, 30.0).unwrap();
        w.b[i].life = 1e9;
        w.b[i].modes[0][0] = 0.05;
        let r = w.b[i].radius_m();
        let om = lamb_omega(2.0, r);
        let damped = sqrt(om * om - WOBBLE_DAMP * WOBBLE_DAMP);
        let mut crossings = Vec::new();
        let mut last = w.b[i].modes[0][0];
        let mut t = 0.0;
        for _ in 0..(240 * 2) {
            w.step(1.0 / 240.0);
            t += 1.0 / 240.0;
            let a = w.b[i].modes[0][0];
            if last > 0.0 && a <= 0.0 {
                crossings.push(t);
            }
            last = a;
        }
        assert!(crossings.len() >= 4);
        let period = (crossings[3] - crossings[0]) / 3.0;
        let expect = TAU / damped;
        assert!((period - expect).abs() / expect < 0.03, "{period} vs {expect}");
        // and it dies away
        assert!(w.b[i].modes[0][0].abs() < 0.005);
    }

    #[test]
    fn joining_keeps_momentum_exactly() {
        let mut w = still();
        let a = w.add(100.0, 300.0, 40.0, 12.0, 30.0).unwrap();
        let b = w.add(100.0 + joined_distance(30.0, 20.0), 310.0, -20.0, -30.0, 20.0).unwrap();
        let p = |w: &Bubbles| {
            let (ma, mb) = (w.b[a].inertia(), w.b[b].inertia());
            (ma * w.b[a].vx + mb * w.b[b].vx, ma * w.b[a].vy + mb * w.b[b].vy)
        };
        let before = p(&w);
        w.join(a, b);
        let after = p(&w);
        assert!((before.0 - after.0).abs() < 1e-9 && (before.1 - after.1).abs() < 1e-9, "{before:?} → {after:?}");
        // the approach along the line of centres is gone
        let (dx, dy) = (w.b[b].x - w.b[a].x, w.b[b].y - w.b[a].y);
        let d = (dx * dx + dy * dy).sqrt();
        let vn = ((w.b[b].vx - w.b[a].vx) * dx + (w.b[b].vy - w.b[a].vy) * dy) / d;
        assert!(vn.abs() < 1e-3, "{vn}");
    }

    #[test]
    fn a_gentle_touch_joins_two_bubbles_at_the_120_degree_spacing() {
        let mut w = still();
        let a = w.add(100.0, 300.0, 40.0, 0.0, 30.0).unwrap();
        let b = w.add(165.0, 300.0, -20.0, 0.0, 20.0).unwrap();
        for k in [a, b] {
            w.b[k].life = 1e9;
        }
        for _ in 0..(240 * 2) {
            w.step(1.0 / 240.0);
        }
        assert_eq!(w.b[a].partner, b as i32, "they joined");
        assert!(w.b[a].alive && w.b[b].alive);
        let d = ((w.b[a].x - w.b[b].x).powi(2) + (w.b[a].y - w.b[b].y).powi(2)).sqrt();
        let expect = joined_distance(30.0, 20.0);
        assert!((d - expect).abs() / expect < 0.01, "{d} vs {expect}");
        // the 120° condition itself: the angle between the radii to a junction point is 60°
        let cos_angle = (30.0f32 * 30.0 + 20.0 * 20.0 - expect * expect) / (2.0 * 30.0 * 20.0);
        assert!((cos_angle - 0.5).abs() < 1e-5);
    }

    #[test]
    fn a_hard_hit_pops_the_smaller_bubble() {
        let mut w = still();
        let a = w.add(100.0, 300.0, 900.0, 0.0, 30.0).unwrap();
        let b = w.add(150.0, 300.0, -400.0, 0.0, 18.0).unwrap();
        for k in [a, b] {
            w.b[k].life = 1e9;
        }
        let mut pops = 0;
        for _ in 0..40 {
            pops += w.step(1.0 / 240.0);
        }
        assert_eq!(pops, 1);
        assert!(w.b[a].alive && !w.b[b].alive);
        // the survivor rings
        assert!(w.b[a].modes[0].iter().any(|m| m.abs() > 1e-4));
    }

    #[test]
    fn a_wet_drop_pushes_a_bubble_but_never_pops_it() {
        let mut w = still();
        let a = w.add(100.0, 300.0, 0.0, 0.0, 25.0).unwrap();
        w.b[a].life = 1e9;
        // the drop sweeps through fast
        for s in 0..240 {
            let x = 20.0 + s as f32 * 2.5;
            w.obstacles[0] = Obstacle { x, y: 305.0, r: 30.0, vx: 600.0, vy: 0.0 };
            w.step(1.0 / 240.0);
            assert!(w.b[a].alive, "popped at step {s}");
        }
        assert!(w.b[a].x > 150.0, "pushed along: {}", w.b[a].x);
    }

    #[test]
    fn a_finger_pops_the_bubble_it_touches_and_frees_its_partner() {
        let mut w = still();
        let a = w.add(100.0, 300.0, 0.0, 0.0, 30.0).unwrap();
        let b = w.add(100.0 + joined_distance(30.0, 20.0), 300.0, 0.0, 0.0, 20.0).unwrap();
        w.b[a].partner = b as i32;
        w.b[b].partner = a as i32;
        assert_eq!(w.poke(400.0, 400.0), -1);
        assert_eq!(w.poke(102.0, 298.0), a as i32);
        assert!(!w.b[a].alive && w.b[b].alive && w.b[b].partner == -1);
        assert_eq!(w.n_pops, 1);
        // the burst's film retracts at metres per second
        let speed = w.pops[5] * M_PER_PX;
        assert!(speed > 4.0 && speed < 20.0, "{speed}");
    }

    #[test]
    fn the_same_motion_at_60_and_120_frames_a_second() {
        let run = |fps: f32| {
            let mut w = Bubbles::new();
            w.target = 0;
            let i = w.add(200.0, 100.0, 50.0, 0.0, 30.0).unwrap();
            w.b[i].life = 1e9;
            let frames = (2.0 * fps) as usize;
            for _ in 0..frames {
                w.step(1.0 / fps);
            }
            (w.b[i].x, w.b[i].y)
        };
        let (a, b) = (run(60.0), run(120.0));
        assert!((a.0 - b.0).abs() < 0.5 && (a.1 - b.1).abs() < 0.5, "{a:?} vs {b:?}");
    }

    #[test]
    fn the_room_stays_supplied_with_bubbles_of_many_sizes() {
        let mut w = Bubbles::new();
        w.target = 6;
        let mut seen_pair = false;
        let mut radii = Vec::new();
        for _ in 0..(60 * 90) {
            w.step(1.0 / 60.0);
            for (i, b) in w.b.iter().enumerate() {
                if b.alive {
                    // a joined partner can be down to 0.55 of the first
                    assert!(b.r >= w.r_min * 0.55 - 1e-3 && b.r <= w.r_max + 1e-3, "{}", b.r);
                    radii.push(b.r);
                    if b.partner > i as i32 {
                        seen_pair = true;
                    }
                }
            }
            assert!(w.count() <= MAX_BUBBLES);
        }
        assert!(seen_pair, "some come as double bubbles");
        let (lo, hi) = radii.iter().fold((f32::MAX, 0.0f32), |(l, h), &r| (l.min(r), h.max(r)));
        assert!(hi / lo > 2.0, "a range of sizes: {lo}..{hi}");
        // and none lasts forever
        assert!(w.b.iter().all(|b| !b.alive || b.age <= b.life));
    }

    #[test]
    fn the_film_thins_as_it_ages_and_breaks_at_the_end() {
        let mut w = still();
        let i = w.add(100.0, 100.0, 0.0, 0.0, 30.0).unwrap();
        w.b[i].life = 2.0;
        let mut last = w.b[i].film;
        let mut popped = 0;
        for _ in 0..(240 * 3) {
            popped += w.step(1.0 / 240.0);
            if w.b[i].alive {
                assert!(w.b[i].film <= last + 1e-12);
                last = w.b[i].film;
            }
        }
        assert_eq!(popped, 1);
        assert!(!w.b[i].alive);
    }

    #[test]
    fn bubbles_linger_and_drift_gently_on_a_phone() {
        let mut w = Bubbles::new();
        w.w = 390.0;
        w.h = 844.0;
        w.target = 5;
        w.r_min = 13.0;
        w.r_max = 38.0;
        w.gy = 0.77;
        let mut speeds = Vec::new();
        let mut on = std::collections::HashMap::new();
        let mut pops = 0;
        for _ in 0..(60 * 180) {
            pops += w.step(1.0 / 60.0);
            for b in w.b.iter() {
                if b.alive {
                    speeds.push((b.vx * b.vx + b.vy * b.vy).sqrt());
                    if b.x > 0.0 && b.x < w.w && b.y > 0.0 && b.y < w.h {
                        *on.entry((b.seed * 1000.0) as i64).or_insert(0.0f32) += 1.0 / 60.0;
                    }
                }
            }
        }
        speeds.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let mut times: Vec<f32> = on.values().cloned().collect();
        times.sort_by(|a, b| a.partial_cmp(b).unwrap());
        // they hang in the air for many seconds (not racing across), and plenty burst where they can be seen
        assert!(speeds[speeds.len() / 2] < 90.0, "median speed {}", speeds[speeds.len() / 2]);
        assert!(times[times.len() / 2] > 6.0, "median time on screen {}", times[times.len() / 2]);
        assert!(pops >= 8, "pops {pops}");
    }

    #[test]
    fn the_breeze_has_no_divergence() {
        let w = Bubbles::new();
        let e = 0.5;
        for (x, y) in [(50.0f32, 80.0f32), (200.0, 500.0), (333.0, 700.0)] {
            let (ux1, _) = w.air_at(x + e, y);
            let (ux0, _) = w.air_at(x - e, y);
            let (_, vy1) = w.air_at(x, y + e);
            let (_, vy0) = w.air_at(x, y - e);
            let div = (ux1 - ux0) / (2.0 * e) + (vy1 - vy0) / (2.0 * e);
            assert!(div.abs() < 1e-2, "div {div}");
        }
    }
}
