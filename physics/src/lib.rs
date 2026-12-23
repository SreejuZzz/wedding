//! Physics for the wedding site, compiled to WebAssembly.
//!
//! The page calls into one world per module, at most once per frame each, and reads results straight
//! out of linear memory through the `*_ptr` exports (no copying, no allocation: memory never grows, so
//! the page's typed-array views stay valid). Every integrator uses fixed sub-steps, so the motion is the
//! same on 60, 90 and 120 Hz screens.

#![cfg_attr(target_arch = "wasm32", no_std)]

pub mod bubbles;
pub mod buoy;
pub mod drop;
pub mod math;
pub mod petals;
pub mod pond;
pub mod scroll;
pub mod spring;
pub mod table;

use core::ptr::addr_of_mut;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

static mut SPRINGS: spring::Springs = spring::Springs::new();
static mut SCROLL: scroll::Scroll = scroll::Scroll::new();
/// the loader's drop
static mut DROP: drop::Drop = drop::Drop::new();
static mut DROP_STATE: [f32; 6] = [0.0; 6];
/// the drops on the page's glass
static mut POND: pond::Pond = pond::Pond::new();
static mut BUOYS: buoy::Buoys = buoy::Buoys::new();
static mut PETALS: petals::Petals = petals::Petals::new();
static mut TABLE: table::Table = table::Table::new();
static mut BUBBLES: bubbles::Bubbles = bubbles::Bubbles::new();

// The page is single-threaded and calls these one at a time, so each `static mut` has exactly one
// user at any moment. These accessors keep the `unsafe` in one place.
fn springs() -> &'static mut spring::Springs {
    unsafe { &mut *addr_of_mut!(SPRINGS) }
}
fn scroll() -> &'static mut scroll::Scroll {
    unsafe { &mut *addr_of_mut!(SCROLL) }
}
fn drop_world() -> &'static mut drop::Drop {
    unsafe { &mut *addr_of_mut!(DROP) }
}
fn drop_state() -> &'static mut [f32; 6] {
    unsafe { &mut *addr_of_mut!(DROP_STATE) }
}
fn pond() -> &'static mut pond::Pond {
    unsafe { &mut *addr_of_mut!(POND) }
}
fn buoys() -> &'static mut buoy::Buoys {
    unsafe { &mut *addr_of_mut!(BUOYS) }
}
fn petals() -> &'static mut petals::Petals {
    unsafe { &mut *addr_of_mut!(PETALS) }
}
fn table() -> &'static mut table::Table {
    unsafe { &mut *addr_of_mut!(TABLE) }
}
fn bubbles() -> &'static mut bubbles::Bubbles {
    unsafe { &mut *addr_of_mut!(BUBBLES) }
}

/* ---------- springs ---------- */
#[no_mangle]
pub extern "C" fn spring_add(k: f32, c: f32, x: f32, tol: f32) -> i32 {
    springs().add(k, c, x, tol)
}
#[no_mangle]
pub extern "C" fn spring_snap(i: u32) {
    springs().snap(i as usize)
}
#[no_mangle]
pub extern "C" fn spring_tune(i: u32, k: f32, c: f32) {
    let s = springs();
    let i = i as usize;
    if i < s.n {
        s.k[i] = k;
        s.c[i] = c;
    }
}
#[no_mangle]
pub extern "C" fn springs_step(dt: f32) {
    springs().step(dt)
}
#[no_mangle]
pub extern "C" fn springs_x_ptr() -> *const f32 {
    springs().x.as_ptr()
}
#[no_mangle]
pub extern "C" fn springs_v_ptr() -> *const f32 {
    springs().v.as_ptr()
}
#[no_mangle]
pub extern "C" fn springs_target_ptr() -> *mut f32 {
    springs().target.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn springs_force_ptr() -> *mut f32 {
    springs().force.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn springs_settled_ptr() -> *const f32 {
    springs().settled.as_ptr()
}
#[no_mangle]
pub extern "C" fn springs_capacity() -> u32 {
    spring::MAX_SPRINGS as u32
}

/* ---------- scroll ---------- */
#[no_mangle]
pub extern "C" fn scroll_update(dt: f32, y: f32) {
    scroll().update(dt, y)
}
#[no_mangle]
pub extern "C" fn scroll_rebase(y: f32) {
    scroll().rebase(y)
}
#[no_mangle]
pub extern "C" fn scroll_speed() -> f32 {
    scroll().speed
}
#[no_mangle]
pub extern "C" fn scroll_accel() -> f32 {
    scroll().accel
}

/* ---------- the loader's drop ---------- */
#[no_mangle]
pub extern "C" fn drop_init(radius: f32, x: f32, y: f32) {
    let d = drop_world();
    d.radius = radius;
    d.place(x, y);
}
/// The carrying spring (1/s², 1/s) and how much the surface answers acceleration.
#[no_mangle]
pub extern "C" fn drop_spring(k: f32, c: f32, wobble: f32) {
    let d = drop_world();
    d.k = k;
    d.c = c;
    d.wobble = wobble;
}
#[no_mangle]
pub extern "C" fn drop_radius(r: f32) {
    drop_world().radius = r.max(1.0);
}
#[no_mangle]
pub extern "C" fn drop_target(tx: f32, ty: f32) {
    let d = drop_world();
    d.tx = tx;
    d.ty = ty;
}
#[no_mangle]
pub extern "C" fn drop_jiggle(amount: f32, angle: f32) {
    let d = drop_world();
    d.surface.jiggle(d.radius, amount, angle);
}
#[no_mangle]
pub extern "C" fn drop_step(dt: f32) {
    let d = drop_world();
    d.step(dt);
    *drop_state() = [d.x, d.y, d.vx, d.vy, d.surface.stretch, d.radius];
}
#[no_mangle]
pub extern "C" fn drop_state_ptr() -> *const f32 {
    drop_state().as_ptr()
}
#[no_mangle]
pub extern "C" fn drop_outline_ptr() -> *const f32 {
    drop_world().surface.outline.as_ptr()
}
#[no_mangle]
pub extern "C" fn drop_outline_len() -> u32 {
    drop::OUTLINE as u32
}

/* ---------- the drops on the glass ---------- */
#[no_mangle]
pub extern "C" fn pond_reset(x: f32, y: f32, r: f32) {
    pond().reset(x, y, r)
}
#[no_mangle]
pub extern "C" fn pond_screen(w: f32, h: f32) {
    let p = pond();
    p.width = w;
    p.height = h;
}
/// Tilt as the sines of the glass's slope along x and y.
#[no_mangle]
pub extern "C" fn pond_tilt(x: f32, y: f32) {
    pond().tilt = (x, y);
}
#[no_mangle]
pub extern "C" fn pond_frame_accel(ax: f32, ay: f32) {
    pond().frame_accel = (ax, ay);
}
/// The spring that carries a held drop (1/s², 1/s).
#[no_mangle]
pub extern "C" fn pond_spring(k: f32, c: f32) {
    let p = pond();
    p.k = k;
    p.c = c;
}
#[no_mangle]
pub extern "C" fn pond_hit(x: f32, y: f32, slop: f32) -> i32 {
    pond().hit(x, y, slop)
}
#[no_mangle]
pub extern "C" fn pond_largest() -> i32 {
    pond().largest()
}
#[no_mangle]
pub extern "C" fn pond_grab(id: u32, tx: f32, ty: f32) {
    pond().grab(id as usize, tx, ty)
}
#[no_mangle]
pub extern "C" fn pond_target(tx: f32, ty: f32) {
    pond().target = (tx, ty);
}
#[no_mangle]
pub extern "C" fn pond_release() {
    pond().release()
}
#[no_mangle]
pub extern "C" fn pond_place(id: u32, x: f32, y: f32) {
    pond().place(id as usize, x, y)
}
#[no_mangle]
pub extern "C" fn pond_jiggle(id: u32, amount: f32, angle: f32) {
    pond().jiggle(id as usize, amount, angle)
}
/// Returns how many drops are moving (sliding, carried or still wobbling).
#[no_mangle]
pub extern "C" fn pond_step(dt: f32) -> u32 {
    pond().step(dt) as u32
}
#[no_mangle]
pub extern "C" fn pond_out_ptr() -> *const f32 {
    pond().out.as_ptr()
}
#[no_mangle]
pub extern "C" fn pond_outlines_ptr() -> *const f32 {
    pond().outlines.as_ptr()
}
#[no_mangle]
pub extern "C" fn pond_capacity() -> u32 {
    pond::MAX_DROPS as u32
}

static mut OPTICS: [f32; 3 + drop::PROFILE] = [0.0; 3 + drop::PROFILE];
/// The drop of outline radius `r` standing on the glass: [height, apex radius, magnification, profile…]
/// (the profile: height above the glass at `drop_profile_len()` even steps from the centre to the rim).
#[no_mangle]
pub extern "C" fn drop_optics(r: f32) -> *const f32 {
    let o = pond().optics.get(r);
    let out = unsafe { &mut *addr_of_mut!(OPTICS) };
    out[0] = o.height;
    out[1] = o.apex;
    out[2] = o.magnify;
    out[3..].copy_from_slice(&o.profile);
    out.as_ptr()
}
#[no_mangle]
pub extern "C" fn drop_profile_len() -> u32 {
    drop::PROFILE as u32
}

/* ---------- floating orbs ---------- */
#[no_mangle]
pub extern "C" fn buoy_add(seed: u32) -> i32 {
    buoys().add(seed)
}
#[no_mangle]
pub extern "C" fn buoys_step(dt: f32, page_accel: f32, noise: u32) {
    buoys().step(dt, page_accel, noise != 0)
}
#[no_mangle]
pub extern "C" fn buoys_out_ptr() -> *const f32 {
    buoys().out.as_ptr()
}

/* ---------- petals ---------- */
#[no_mangle]
pub extern "C" fn petals_screen(w: f32, h: f32) {
    let p = petals();
    p.width = w;
    p.height = h;
}
#[no_mangle]
pub extern "C" fn petals_burst(x: f32, y: f32, count: u32, seed: u32) {
    petals().burst(x, y, count as usize, seed)
}
#[no_mangle]
pub extern "C" fn petals_stir(x: f32, y: f32, vx: f32, vy: f32, radius: f32) {
    petals().stir = [x, y, vx, vy, radius];
}
#[no_mangle]
pub extern "C" fn petals_step(dt: f32) -> u32 {
    petals().step(dt) as u32
}
#[no_mangle]
pub extern "C" fn petals_out_ptr() -> *const f32 {
    petals().out.as_ptr()
}
#[no_mangle]
pub extern "C" fn petals_clear() {
    petals().clear()
}

/* ---------- the table of prints ---------- */
#[no_mangle]
pub extern "C" fn table_size(w: f32, h: f32) {
    let t = table();
    t.width = w;
    t.height = h;
}
#[no_mangle]
pub extern "C" fn table_add(x: f32, y: f32, a: f32, hw: f32, hh: f32) -> i32 {
    table().add(x, y, a, hw, hh)
}
#[no_mangle]
pub extern "C" fn table_home(id: u32, x: f32, y: f32, a: f32, hw: f32, hh: f32) {
    table().set_home(id as usize, x, y, a, hw, hh)
}
#[no_mangle]
pub extern "C" fn table_settle() {
    table().settle_home()
}
#[no_mangle]
pub extern "C" fn table_arrange() {
    table().arrange()
}
#[no_mangle]
pub extern "C" fn table_grab(id: u32, px: f32, py: f32) {
    table().grab(id as usize, px, py)
}
#[no_mangle]
pub extern "C" fn table_pointer(px: f32, py: f32) {
    table().pointer = (px, py);
}
#[no_mangle]
pub extern "C" fn table_release() {
    table().release()
}
#[no_mangle]
pub extern "C" fn table_toss(seed: u32) {
    table().toss(seed)
}
#[no_mangle]
pub extern "C" fn table_step(dt: f32) -> i32 {
    table().step(dt)
}
#[no_mangle]
pub extern "C" fn table_out_ptr() -> *const f32 {
    table().out.as_ptr()
}

/* ---------- soap bubbles ---------- */
/// The screen (CSS px), how many bubbles to keep on it, and their radius range (px).
#[no_mangle]
pub extern "C" fn bubbles_config(w: f32, h: f32, target: u32, r_min: f32, r_max: f32) {
    let b = bubbles();
    b.w = w;
    b.h = h;
    b.target = (target as usize).min(bubbles::MAX_BUBBLES);
    b.r_min = r_min;
    b.r_max = r_max.max(r_min);
}
/// Gravity in the screen's plane, in g (x right, y down).
#[no_mangle]
pub extern "C" fn bubbles_gravity(gx: f32, gy: f32) {
    let b = bubbles();
    b.gx = gx;
    b.gy = gy;
}
/// A wet thing bubbles bounce off (a drop): slot i, radius 0 to remove.
#[no_mangle]
pub extern "C" fn bubbles_obstacle(i: u32, x: f32, y: f32, r: f32, vx: f32, vy: f32) {
    if let Some(o) = bubbles().obstacles.get_mut(i as usize) {
        *o = bubbles::Obstacle { x, y, r, vx, vy };
    }
}
#[no_mangle]
pub extern "C" fn bubbles_stir(x: f32, y: f32, vx: f32, vy: f32, radius: f32) {
    bubbles().stir(x, y, vx, vy, radius)
}
/// A dry finger at (x, y): pops the bubble there. Returns its index, or -1.
#[no_mangle]
pub extern "C" fn bubbles_poke(x: f32, y: f32) -> i32 {
    bubbles().poke(x, y)
}
/// Steps the bubbles; returns how many popped (their bursts are in `bubbles_pops_ptr`).
#[no_mangle]
pub extern "C" fn bubbles_step(dt: f32) -> u32 {
    bubbles().step(dt) as u32
}
#[no_mangle]
pub extern "C" fn bubbles_capacity() -> u32 {
    bubbles::MAX_BUBBLES as u32
}
#[no_mangle]
pub extern "C" fn bubbles_count() -> u32 {
    bubbles().count() as u32
}
#[no_mangle]
pub extern "C" fn bubbles_out_ptr() -> *const f32 {
    bubbles().out.as_ptr()
}
#[no_mangle]
pub extern "C" fn bubbles_pops_ptr() -> *const f32 {
    bubbles().pops.as_ptr()
}
#[no_mangle]
pub extern "C" fn bubbles_clear() {
    bubbles().clear()
}
