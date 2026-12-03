import { physics } from "./physics";

/**
 * One frame loop for the whole page. Each frame: read the scroll position, run every job's `read`
 * (layout may be read here, never in a write), step the physics once, then run every `write`
 * (styles and drawing only).
 */
export interface Job {
  read?(dt: number, now: number): void;
  write?(dt: number, now: number): void;
  /** Skipped (no read, no write) while this returns false. */
  active?(): boolean;
  /** Set to remove the job before the next frame. */
  done?: boolean;
}

export const Frame = {
  now: 0,
  dt: 1 / 60,
  scrollX: 0,
  scrollY: 0,
  /** px/s, filtered in time */
  speed: 0,
  /** px/s², filtered in time */
  accel: 0,
  vw: window.innerWidth,
  vh: window.innerHeight,
};

const jobs: Job[] = [];
const running: Job[] = [];
let raf = 0;
let last = 0;
let started = false;

function loop(now: number): void {
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
  last = now;
  Frame.now = now;
  Frame.dt = dt;
  Frame.scrollX = window.scrollX;
  Frame.scrollY = window.scrollY;
  if (physics.ready) {
    physics.scrollUpdate(dt, Frame.scrollY);
    Frame.speed = physics.scrollSpeed();
    Frame.accel = physics.scrollAccel();
  }
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i]?.done) jobs.splice(i, 1);
  running.length = 0;
  for (const job of jobs) if (!job.active || job.active()) running.push(job);
  for (const job of running) job.read?.(dt, now);
  if (physics.ready) physics.stepSprings(dt);
  for (const job of running) job.write?.(dt, now);
  raf = requestAnimationFrame(loop);
}

function start(): void {
  if (started || document.hidden) return;
  started = true;
  last = 0;
  raf = requestAnimationFrame(loop);
}

function stop(): void {
  started = false;
  cancelAnimationFrame(raf);
}

document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
window.addEventListener("resize", () => {
  Frame.vw = window.innerWidth;
  Frame.vh = window.innerHeight;
});

export const Ticker = {
  add<T extends Job>(job: T): T & Job {
    jobs.push(job);
    start();
    return job;
  },
  /** The page jumped (a layout change moved the scroll position): nothing riding on the page should feel it. */
  rebase(y: number): void {
    Frame.scrollY = y;
    if (physics.ready) physics.scrollRebase(y);
  },
};
