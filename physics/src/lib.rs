//! Physics for the wedding site, compiled to WebAssembly.
//!
//! The page calls into one world per module, at most once per frame each, and reads results straight
//! out of linear memory through the `*_ptr` exports (no copying, no allocation: memory never grows, so
//! the page's typed-array views stay valid). Every integrator uses fixed sub-steps, so the motion is the
//! same on 60, 90 and 120 Hz screens.

#![cfg_attr(target_arch = "wasm32", no_std)]

pub mod buoy;
pub mod drop;
pub mod math;
pub mod petals;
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
/// two drops: 0 is the one on the page, 1 is the loader's (so the two never share a state)
static mut DROPS: [drop::Drop; 2] = [drop::Drop::new(), drop::Drop::new()];
static mut DROP_STATES: [[f32; 6]; 2] = [[0.0; 6]; 2];
static mut BUOYS: buoy::Buoys = buoy::Buoys::new();
static mut PETALS: petals::Petals = petals::Petals::new();
static mut TABLE: table::Table = table::Table::new();

// The page is single-threaded and calls these one at a time, so each `static mut` has exactly one
// user at any moment. These accessors keep the `unsafe` in one place.
fn springs() -> &'static mut spring::Springs {
    unsafe { &mut *addr_of_mut!(SPRINGS) }
}
fn scroll() -> &'static mut scroll::Scroll {
    unsafe { &mut *addr_of_mut!(SCROLL) }
}
fn drop_world(i: u32) -> &'static mut drop::Drop {
    let drops = unsafe { &mut *addr_of_mut!(DROPS) };
    &mut drops[(i as usize).min(1)]
}
fn drop_state(i: u32) -> &'static mut [f32; 6] {
    let states = unsafe { &mut *addr_of_mut!(DROP_STATES) };
    &mut states[(i as usize).min(1)]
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

/* ---------- the water drop ---------- */
#[no_mangle]
pub extern "C" fn drop_init(i: u32, radius: f32, x: f32, y: f32) {
    let d = drop_world(i);
    d.radius = radius;
    d.place(x, y);
}
/// The carrying spring (1/s², 1/s) and how much the surface wobbles.
#[no_mangle]
pub extern "C" fn drop_spring(i: u32, k: f32, c: f32, wobble: f32) {
    let d = drop_world(i);
    d.k = k;
    d.c = c;
    d.wobble = wobble;
}
#[no_mangle]
pub extern "C" fn drop_radius(i: u32, r: f32) {
    drop_world(i).radius = r.max(1.0);
}
#[no_mangle]
pub extern "C" fn drop_screen(i: u32, w: f32, h: f32) {
    let d = drop_world(i);
    d.width = w;
    d.height = h;
}
#[no_mangle]
pub extern "C" fn drop_hold(i: u32, held: u32, tx: f32, ty: f32) {
    let d = drop_world(i);
    d.held = held != 0;
    d.tx = tx;
    d.ty = ty;
}
#[no_mangle]
pub extern "C" fn drop_place(i: u32, x: f32, y: f32) {
    drop_world(i).place(x, y)
}
#[no_mangle]
pub extern "C" fn drop_tilt(i: u32, x: f32, y: f32) {
    let d = drop_world(i);
    d.tilt_x = x;
    d.tilt_y = y;
}
#[no_mangle]
pub extern "C" fn drop_frame_accel(i: u32, ax: f32, ay: f32) {
    let d = drop_world(i);
    d.frame_ax = ax;
    d.frame_ay = ay;
}
#[no_mangle]
pub extern "C" fn drop_jiggle(i: u32, amount: f32, angle: f32) {
    drop_world(i).jiggle(amount, angle)
}
/// Returns 1 while the drop moves or wobbles.
#[no_mangle]
pub extern "C" fn drop_step(i: u32, dt: f32) -> u32 {
    let d = drop_world(i);
    d.step(dt);
    let still = d.is_still();
    if still {
        d.calm();
    }
    let s = drop_state(i);
    *s = [d.x, d.y, d.vx, d.vy, d.stretch, d.radius];
    (!still) as u32
}
#[no_mangle]
pub extern "C" fn drop_state_ptr(i: u32) -> *const f32 {
    drop_state(i).as_ptr()
}
#[no_mangle]
pub extern "C" fn drop_outline_ptr(i: u32) -> *const f32 {
    drop_world(i).outline.as_ptr()
}
#[no_mangle]
pub extern "C" fn drop_outline_len() -> u32 {
    drop::OUTLINE as u32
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
