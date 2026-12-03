import { FRAGMENTS, VERTEX, type FragmentName } from "./shaders";

/** A render target: one texture + framebuffer, or a ping-pong pair. */
interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}
interface Pair {
  read: Target;
  write: Target;
  w: number;
  h: number;
  swap(): void;
}

export interface FluidSettings {
  /** cells along the shorter side of the screen */
  simCells: number;
  dyeCells: number;
  surfaceCells: number;
  pressureIterations: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;
interface Program {
  program: WebGLProgram;
  uniforms: Uniforms;
}

/** The WebGL2 half of the water: textures, programs and the solver passes. */
export class Fluid {
  readonly gl: WebGL2RenderingContext;
  private programs = new Map<FragmentName, Program>();
  private velocity!: Pair;
  private dye!: Pair;
  private pressure!: Pair;
  private surface!: Pair;
  private divergence!: Target;
  private curl!: Target;
  private settings: FluidSettings;
  private aspect = 1;
  private surfaceClock = 0;

  /** Returns null when the device cannot render to half-float textures (the page then shows a still wash). */
  static create(canvas: HTMLCanvasElement, settings: FluidSettings): Fluid | null {
    const gl = canvas.getContext("webgl2", {
      alpha: false, depth: false, stencil: false, antialias: false, premultipliedAlpha: false,
      preserveDrawingBuffer: false, powerPreference: "high-performance", desynchronized: false,
    });
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
    const fluid = new Fluid(gl, settings);
    return fluid.ok ? fluid : null;
  }

  private ok = false;

  private constructor(gl: WebGL2RenderingContext, settings: FluidSettings) {
    this.gl = gl;
    this.settings = settings;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.disable(gl.BLEND);
    for (const name of Object.keys(FRAGMENTS) as FragmentName[]) {
      const p = this.compile(FRAGMENTS[name]);
      if (!p) return;
      this.programs.set(name, p);
    }
    this.ok = this.allocate(gl.drawingBufferWidth || 1, gl.drawingBufferHeight || 1);
  }

  private compile(fragment: string): Program | null {
    const gl = this.gl;
    const shader = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        console.error("[water] shader", gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, fragment);
    const program = gl.createProgram();
    if (!vs || !fs) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPosition");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      console.error("[water] link", gl.getProgramInfoLog(program));
      return null;
    }
    const uniforms: Uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
    }
    return { program, uniforms };
  }

  private target(w: number, h: number, internal: number, format: number): Target | null {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fbo, w, h };
  }

  private pair(w: number, h: number, internal: number, format: number): Pair | null {
    const a = this.target(w, h, internal, format);
    const b = this.target(w, h, internal, format);
    if (!a || !b) return null;
    const p: Pair = {
      read: a, write: b, w, h,
      swap() {
        const t = p.read;
        p.read = p.write;
        p.write = t;
      },
    };
    return p;
  }

  private size(cells: number, width: number, height: number): [number, number] {
    const aspect = width / height;
    return aspect >= 1 ? [Math.round(cells * aspect), cells] : [cells, Math.round(cells / aspect)];
  }

  /** (Re)allocates every field for a screen of this shape. Paint is lost; the page re-seeds it. */
  allocate(width: number, height: number): boolean {
    const gl = this.gl;
    this.aspect = width / height;
    const [sw, sh] = this.size(this.settings.simCells, width, height);
    const [dw, dh] = this.size(this.settings.dyeCells, width, height);
    const [rw, rh] = this.size(this.settings.surfaceCells, width, height);
    const velocity = this.pair(sw, sh, gl.RG16F, gl.RG);
    const dye = this.pair(dw, dh, gl.RGBA16F, gl.RGBA);
    const pressure = this.pair(sw, sh, gl.R16F, gl.RED);
    const surface = this.pair(rw, rh, gl.RG16F, gl.RG);
    const divergence = this.target(sw, sh, gl.R16F, gl.RED);
    const curl = this.target(sw, sh, gl.R16F, gl.RED);
    if (!velocity || !dye || !pressure || !surface || !divergence || !curl) return false;
    this.velocity = velocity;
    this.dye = dye;
    this.pressure = pressure;
    this.surface = surface;
    this.divergence = divergence;
    this.curl = curl;
    return true;
  }

  setPressureIterations(n: number): void {
    this.settings.pressureIterations = n;
  }

  private use(name: FragmentName, texelW: number, texelH: number): Uniforms {
    const gl = this.gl;
    const p = this.programs.get(name) as Program;
    gl.useProgram(p.program);
    gl.uniform2f(p.uniforms.texel ?? null, 1 / texelW, 1 / texelH);
    return p.uniforms;
  }

  private tex(u: Uniforms, name: string, unit: number, t: Target): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.uniform1i(u[name] ?? null, unit);
  }

  private draw(into: Target | null, w: number, h: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into ? into.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Adds velocity (cells/s) and paint at (u, v) in [0, 1] (v up). */
  splat(u: number, v: number, dx: number, dy: number, paint: readonly [number, number, number], radius: number): void {
    const gl = this.gl;
    let p = this.use("splat", this.velocity.w, this.velocity.h);
    this.tex(p, "target", 0, this.velocity.read);
    gl.uniform1f(p.aspect ?? null, this.aspect);
    gl.uniform2f(p.point ?? null, u, v);
    gl.uniform3f(p.color ?? null, dx, dy, 0);
    gl.uniform1f(p.radius ?? null, radius);
    gl.uniform1f(p.cap ?? null, 0);
    this.draw(this.velocity.write, this.velocity.w, this.velocity.h);
    this.velocity.swap();
    if (paint[0] + paint[1] + paint[2] <= 0) return;
    p = this.use("splat", this.dye.w, this.dye.h);
    this.tex(p, "target", 0, this.dye.read);
    gl.uniform1f(p.aspect ?? null, this.aspect);
    gl.uniform2f(p.point ?? null, u, v);
    gl.uniform3f(p.color ?? null, paint[0], paint[1], paint[2]);
    gl.uniform1f(p.radius ?? null, radius);
    gl.uniform1f(p.cap ?? null, 1.2);
    this.draw(this.dye.write, this.dye.w, this.dye.h);
    this.dye.swap();
  }

  /** Disturbs the surface at (u, v): a bump, or a ring of radius `ring` (both in units of the screen height). */
  plop(u: number, v: number, amount: number, radius: number, ring: number): void {
    const gl = this.gl;
    const s = this.surface;
    const p = this.use("plop", s.w, s.h);
    this.tex(p, "field", 0, s.read);
    gl.uniform1f(p.aspect ?? null, this.aspect);
    gl.uniform2f(p.point ?? null, u, v);
    gl.uniform1f(p.radius ?? null, radius * radius);
    gl.uniform1f(p.ring ?? null, ring);
    gl.uniform1f(p.amount ?? null, amount);
    this.draw(s.write, s.w, s.h);
    s.swap();
  }

  /** One solver step of `dt` seconds; `gravity` (cells/s² per unit of paint) makes paint sink downhill. */
  step(dt: number, gravity: readonly [number, number]): void {
    const gl = this.gl;
    const v = this.velocity;
    const [w, h] = [v.w, v.h];

    let p = this.use("curl", w, h);
    this.tex(p, "velocity", 0, v.read);
    this.draw(this.curl, w, h);

    p = this.use("vorticity", w, h);
    this.tex(p, "velocity", 0, v.read);
    this.tex(p, "curl", 1, this.curl);
    gl.uniform1f(p.strength ?? null, 18);
    gl.uniform1f(p.dt ?? null, dt);
    this.draw(v.write, w, h);
    v.swap();

    if (gravity[0] !== 0 || gravity[1] !== 0) {
      p = this.use("buoyancy", w, h);
      this.tex(p, "velocity", 0, v.read);
      this.tex(p, "dye", 1, this.dye.read);
      gl.uniform2f(p.gravity ?? null, gravity[0], gravity[1]);
      gl.uniform1f(p.dt ?? null, dt);
      this.draw(v.write, w, h);
      v.swap();
    }

    p = this.use("divergence", w, h);
    this.tex(p, "velocity", 0, v.read);
    this.draw(this.divergence, w, h);

    p = this.use("copy", w, h);
    this.tex(p, "source", 0, this.pressure.read);
    gl.uniform1f(p.value ?? null, 0.8);
    this.draw(this.pressure.write, w, h);
    this.pressure.swap();

    p = this.use("pressure", w, h);
    this.tex(p, "divergence", 1, this.divergence);
    for (let i = 0; i < this.settings.pressureIterations; i++) {
      this.tex(p, "pressure", 0, this.pressure.read);
      this.draw(this.pressure.write, w, h);
      this.pressure.swap();
    }

    p = this.use("gradient", w, h);
    this.tex(p, "pressure", 0, this.pressure.read);
    this.tex(p, "velocity", 1, v.read);
    this.draw(v.write, w, h);
    v.swap();

    p = this.use("advect", w, h);
    gl.uniform2f(p.simTexel ?? null, 1 / w, 1 / h);
    gl.uniform1f(p.dt ?? null, dt);
    this.tex(p, "velocity", 0, v.read);
    this.tex(p, "source", 1, v.read);
    gl.uniform1f(p.dissipation ?? null, 0.35);
    this.draw(v.write, w, h);
    v.swap();

    p = this.use("advect", this.dye.w, this.dye.h);
    gl.uniform2f(p.simTexel ?? null, 1 / w, 1 / h);
    gl.uniform1f(p.dt ?? null, dt);
    this.tex(p, "velocity", 0, v.read);
    this.tex(p, "source", 1, this.dye.read);
    gl.uniform1f(p.dissipation ?? null, 0.045);
    this.draw(this.dye.write, this.dye.w, this.dye.h);
    this.dye.swap();

    // the surface steps at a fixed 120 Hz, whatever the frame rate
    this.surfaceClock = Math.min(this.surfaceClock + dt, 3 / 120);
    const s = this.surface;
    p = this.use("wave", s.w, s.h);
    gl.uniform1f(p.c2 ?? null, 0.36);
    gl.uniform1f(p.damping ?? null, 0.028);
    gl.uniform1f(p.viscosity ?? null, 0.05);
    while (this.surfaceClock >= 1 / 120) {
      this.surfaceClock -= 1 / 120;
      this.tex(p, "field", 0, s.read);
      this.draw(s.write, s.w, s.h);
      s.swap();
    }
  }

  /** Draws the water into the canvas (its drawing buffer size). */
  render(paper: readonly [number, number, number]): void {
    const gl = this.gl;
    const p = this.use("display", this.dye.w, this.dye.h);
    this.tex(p, "dye", 0, this.dye.read);
    this.tex(p, "surface", 1, this.surface.read);
    gl.uniform2f(p.surfaceTexel ?? null, 1 / this.surface.w, 1 / this.surface.h);
    gl.uniform3f(p.paper ?? null, paper[0], paper[1], paper[2]);
    gl.uniform1f(p.bump ?? null, 3);
    gl.uniform1f(p.refraction ?? null, 0.012);
    this.draw(null, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }
}
