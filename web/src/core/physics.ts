import wasmUrl from "../../generated/physics.wasm?url";

/** The Rust physics (WebAssembly). Results are read straight out of its memory, which never grows. */
interface Exports {
  memory: WebAssembly.Memory;
  spring_add(k: number, c: number, x: number, tol: number): number;
  spring_snap(i: number): void;
  spring_tune(i: number, k: number, c: number): void;
  springs_step(dt: number): void;
  springs_x_ptr(): number;
  springs_v_ptr(): number;
  springs_target_ptr(): number;
  springs_force_ptr(): number;
  springs_settled_ptr(): number;
  springs_capacity(): number;
  scroll_update(dt: number, y: number): void;
  scroll_rebase(y: number): void;
  scroll_speed(): number;
  scroll_accel(): number;
  drop_init(radius: number, x: number, y: number): void;
  drop_spring(k: number, c: number, wobble: number): void;
  drop_radius(r: number): void;
  drop_target(tx: number, ty: number): void;
  drop_jiggle(amount: number, angle: number): void;
  drop_step(dt: number): void;
  drop_state_ptr(): number;
  drop_outline_ptr(): number;
  drop_outline_len(): number;
  drop_optics(r: number): number;
  drop_profile_len(): number;
  pond_reset(x: number, y: number, r: number): void;
  pond_screen(w: number, h: number): void;
  pond_tilt(x: number, y: number): void;
  pond_frame_accel(ax: number, ay: number): void;
  pond_spring(k: number, c: number): void;
  pond_hit(x: number, y: number, slop: number): number;
  pond_largest(): number;
  pond_grab(id: number, tx: number, ty: number): void;
  pond_target(tx: number, ty: number): void;
  pond_release(): void;
  pond_place(id: number, x: number, y: number): void;
  pond_jiggle(id: number, amount: number, angle: number): void;
  pond_step(dt: number): number;
  pond_out_ptr(): number;
  pond_outlines_ptr(): number;
  pond_capacity(): number;
  buoy_add(seed: number): number;
  buoys_step(dt: number, pageAccel: number, noise: number): void;
  buoys_out_ptr(): number;
  petals_screen(w: number, h: number): void;
  petals_burst(x: number, y: number, count: number, seed: number): void;
  petals_stir(x: number, y: number, vx: number, vy: number, radius: number): void;
  petals_step(dt: number): number;
  petals_out_ptr(): number;
  petals_clear(): void;
  bubbles_config(w: number, h: number, target: number, rMin: number, rMax: number): void;
  bubbles_gravity(gx: number, gy: number): void;
  bubbles_obstacle(i: number, x: number, y: number, r: number, vx: number, vy: number): void;
  bubbles_stir(x: number, y: number, vx: number, vy: number, radius: number): void;
  bubbles_poke(x: number, y: number): number;
  bubbles_step(dt: number): number;
  bubbles_capacity(): number;
  bubbles_count(): number;
  bubbles_out_ptr(): number;
  bubbles_pops_ptr(): number;
  bubbles_clear(): void;
  table_size(w: number, h: number): void;
  table_add(x: number, y: number, a: number, hw: number, hh: number): number;
  table_home(id: number, x: number, y: number, a: number, hw: number, hh: number): void;
  table_settle(): void;
  table_arrange(): void;
  table_grab(id: number, px: number, py: number): void;
  table_pointer(px: number, py: number): void;
  table_release(): void;
  table_toss(seed: number): void;
  table_step(dt: number): number;
  table_out_ptr(): number;
}

let ex: Exports | null = null;
let sx: Float32Array = new Float32Array(0);
let sv: Float32Array = new Float32Array(0);
let st: Float32Array = new Float32Array(0);
let sf: Float32Array = new Float32Array(0);
let ss: Float32Array = new Float32Array(0);

function view(ptr: number, length: number): Float32Array {
  if (!ex) throw new Error("physics not loaded");
  return new Float32Array(ex.memory.buffer, ptr, length);
}

export const physics = {
  ready: false,
  async load(): Promise<boolean> {
    try {
      const response = fetch(wasmUrl);
      const { instance } = await WebAssembly.instantiateStreaming(response, {}).catch(async () =>
        WebAssembly.instantiate(await (await fetch(wasmUrl)).arrayBuffer(), {}),
      );
      ex = instance.exports as unknown as Exports;
      const n = ex.springs_capacity();
      sx = view(ex.springs_x_ptr(), n);
      sv = view(ex.springs_v_ptr(), n);
      st = view(ex.springs_target_ptr(), n);
      sf = view(ex.springs_force_ptr(), n);
      ss = view(ex.springs_settled_ptr(), n);
      this.ready = true;
    } catch (error) {
      console.error("[physics]", error);
      this.ready = false;
    }
    return this.ready;
  },
  get api(): Exports {
    if (!ex) throw new Error("physics not loaded");
    return ex;
  },
  view,
  stepSprings(dt: number): void {
    ex?.springs_step(dt);
  },
  scrollUpdate(dt: number, y: number): void {
    ex?.scroll_update(dt, y);
  },
  scrollRebase(y: number): void {
    ex?.scroll_rebase(y);
  },
  scrollSpeed(): number {
    return ex ? ex.scroll_speed() : 0;
  },
  scrollAccel(): number {
    return ex ? ex.scroll_accel() : 0;
  },
};

/**
 * A damped spring (Hooke's law plus viscous damping) living in the physics engine: k in 1/s², c in 1/s.
 * The engine steps every spring once per frame, in fixed 1/240 s sub-steps.
 */
export class Spring {
  readonly id: number;

  constructor(k: number, c: number, x = 0, tol = 0.001) {
    const id = physics.api.spring_add(k, c, x, tol);
    if (id < 0) throw new Error("spring pool is full");
    this.id = id;
  }

  /** Critically damped (fastest approach without overshoot). */
  static critical(k: number, x = 0, tol = 0.001): Spring {
    return new Spring(k, 2 * Math.sqrt(k), x, tol);
  }

  /** Damping ratio ζ < 1 rings, ζ = 1 is critical. */
  static ratio(k: number, zeta: number, x = 0, tol = 0.001): Spring {
    return new Spring(k, 2 * zeta * Math.sqrt(k), x, tol);
  }

  get x(): number {
    return sx[this.id] ?? 0;
  }
  get v(): number {
    return sv[this.id] ?? 0;
  }
  get target(): number {
    return st[this.id] ?? 0;
  }
  set target(t: number) {
    st[this.id] = t;
  }
  /** An external acceleration on the mass (1/s² × units), e.g. the page's pseudo-force. */
  set force(f: number) {
    sf[this.id] = f;
  }
  get settled(): boolean {
    return ss[this.id] === 1;
  }
  /** Changes stiffness and damping (1/s², 1/s) without disturbing the motion. */
  tune(k: number, c: number): void {
    physics.api.spring_tune(this.id, k, c);
  }
  /** Jumps to the target and stops. */
  snap(): void {
    physics.api.spring_snap(this.id);
  }
  /** Sets the target and jumps there. */
  set(x: number): void {
    st[this.id] = x;
    physics.api.spring_snap(this.id);
  }
}
