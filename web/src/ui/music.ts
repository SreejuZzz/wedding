import { $, clamp } from "../core/env";
import { Spring } from "../core/physics";
import { Ticker } from "../core/ticker";

const TRACK = "music/lovely-piano-song.mp3";
/** loudness in three bands, 30 frames a second (scripts/music-envelope.py) */
const ENVELOPE = "music/lovely-piano-song.json";
const FPS = 30;
/** a resting bar: a short stub, so the button reads as sound even when quiet */
const REST = 0.28;
const VOLUME = 0.8;

/**
 * Romantic piano ("Lovely Piano Song", FreePD, CC0), looped. Phones only allow sound after a touch, so it
 * starts on the guest's first tap anywhere on the page (unless that tap was on the sound button, which then
 * decides); the button in the top bar plays and pauses it. A pause by the guest is final: later taps never
 * restart it. It goes quiet while the page is hidden.
 *
 * The button's three bars stand on springs pushed by the music's loudness in three bands (precomputed, so
 * the audio element plays on its own and the iPhone's silent switch rules as usual). The volume fades in and
 * out on a spring too (iOS ignores the volume, so there it simply starts and stops).
 */
export function initMusic(motion: boolean): void {
  const button = $("sound");
  const bars = [...button.querySelectorAll<HTMLElement>("i")];
  const audio = new Audio();
  audio.preload = "none";
  audio.loop = true;
  audio.src = TRACK;

  let wanted = false;
  let paused = false; // by the guest: never restarted for them
  let hiddenWhilePlaying = false;
  let envelope: Uint8Array | null = null;
  let loading: Promise<void> | null = null;
  const loadEnvelope = (): void => {
    loading ??= fetch(ENVELOPE)
      .then((r) => (r.ok ? (r.json() as Promise<{ data: string }>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        envelope = Uint8Array.from(atob(j.data), (c) => c.charCodeAt(0));
      })
      .catch(() => undefined);
  };

  // iOS keeps the volume at 1 whatever is set: there the music just starts and stops
  const fixedVolume = ((): boolean => {
    const probe = new Audio();
    probe.volume = 0.5;
    return probe.volume !== 0.5;
  })();
  const volume = motion && !fixedVolume ? Spring.critical(9, 0, 0.002) : null;
  const springs = motion ? bars.map((_, i) => Spring.ratio(220 + i * 60, 0.45, REST, 0.002)) : [];

  const show = (on: boolean): void => {
    button.setAttribute("aria-pressed", String(on));
    button.classList.toggle("is-on", on);
  };
  const start = (): void => {
    wanted = true;
    loadEnvelope();
    if (volume) audio.volume = clamp(volume.x, 0, 1);
    audio
      .play()
      .then(() => {
        if (!wanted) {
          audio.pause();
          return;
        }
        show(true);
        if (volume) volume.target = VOLUME;
        else audio.volume = VOLUME;
      })
      .catch(() => {
        wanted = false;
        show(false);
      });
    // something to animate from the first frame (the springs settle back when nothing plays)
    show(true);
  };
  const stop = (): void => {
    wanted = false;
    show(false);
    if (volume) volume.target = 0;
    else audio.pause();
  };

  button.addEventListener("click", () => {
    if (wanted) {
      paused = true;
      stop();
    } else {
      paused = false;
      start();
    }
  });
  // the first touch, click or key anywhere else starts it (a gesture is what lets a phone play sound)
  const first = (e: Event): void => {
    if (e.target instanceof Node && button.contains(e.target)) return;
    off();
    if (!paused && !wanted) start();
  };
  const kinds = ["pointerup", "keydown"] as const;
  const off = (): void => {
    for (const k of kinds) window.removeEventListener(k, first, true);
  };
  for (const k of kinds) window.addEventListener(k, first, true);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenWhilePlaying = wanted && !audio.paused;
      audio.pause();
    } else if (hiddenWhilePlaying && wanted) {
      void audio.play().catch(() => undefined);
    }
  });

  if (!motion) return;
  const last = bars.map(() => "");
  Ticker.add({
    active: () => wanted || !audio.paused || springs.some((s) => !s.settled) || (volume !== null && !volume.settled),
    write() {
      if (volume) {
        const v = clamp(volume.x, 0, 1);
        if (Math.abs(audio.volume - v) > 0.004) audio.volume = v;
        // faded out after a pause: now it can stop
        if (!wanted && v < 0.01 && !audio.paused) audio.pause();
      }
      const playing = !audio.paused && wanted;
      const frame = Math.floor(audio.currentTime * FPS);
      springs.forEach((s, i) => {
        const level = playing && envelope ? (envelope[frame * 3 + i] ?? 0) / 255 : 0;
        s.target = REST + (1 - REST) * level;
        const t = `scaleY(${clamp(s.x, 0.12, 1.15).toFixed(3)})`;
        if (t !== last[i]) {
          const bar = bars[i];
          if (bar) bar.style.transform = t;
          last[i] = t;
        }
      });
    },
  });
}
