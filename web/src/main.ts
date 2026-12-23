import "./styles/base.css";
import "./styles/sections.css";
import { $, $as, FINE_POINTER, REDUCED } from "./core/env";
import { guard } from "./core/guard";
import { initMotion } from "./core/motion";
import { Page } from "./core/page";
import { physics } from "./core/physics";
import { initGlass, Glass } from "./glass";
import { initWater, Water } from "./water";
import { initCountdown } from "./ui/countdown";
import { initCouple } from "./ui/couple";
import { initDrops } from "./ui/drops";
import { initBubbles } from "./ui/bubbles";
import { initBuoys, initNames, initOrb } from "./ui/hero";
import { initLight } from "./ui/light";
import { initLightbox } from "./ui/lightbox";
import { runLoader } from "./ui/loader";
import { initMusic } from "./ui/music";
import { initMarquee } from "./ui/marquee";
import { initAnchorScroll, initDock, initTopBar } from "./ui/nav";
import { initOverlay } from "./ui/overlay";
import { initPetals } from "./ui/petals";
import { initPlates } from "./ui/plates";
import { initProgramme } from "./ui/programme";
import { initTable } from "./ui/table";
import { initVenue } from "./ui/venue";

declare global {
  interface Window {
    wedBoot?: boolean;
  }
}
window.wedBoot = true;

/** Whether this page has the element (the announcement page has no venue, programme or blessings). */
const has = (id: string): boolean => document.getElementById(id) !== null;

const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([p, new Promise<undefined>((r) => window.setTimeout(r, ms))]);

async function boot(): Promise<void> {
  guard("water", () => initWater($as("water", HTMLCanvasElement)));
  guard("motion", () => initMotion($("motion-slot"), !FINE_POINTER));

  const hero = $as("hero-img", HTMLImageElement);
  const tasks: Array<Promise<unknown>> = [
    within(document.fonts.ready, 2500),
    within(hero.decode().catch(() => undefined), 4000),
    within(Water.ready, 3000),
    within(new Promise((r) => (document.readyState === "complete" ? r(undefined) : window.addEventListener("load", r, { once: true }))), 6000),
  ];

  const ready = await physics.load();
  const motion = ready && !REDUCED;
  if (!ready) document.documentElement.classList.add("no-physics");

  guard("names", () => initNames(motion));
  const open = guard("lightbox", () => initLightbox(motion)) ?? (() => undefined);
  if (has("qr-card")) guard("venue", () => initVenue(motion));
  // these have still versions that need no physics
  guard("countdown", () => initCountdown(motion));
  guard("couple", () => initCouple(motion));
  guard("table", () => initTable(open, motion));
  if (has("bless-btn")) guard("petals", () => initPetals(motion));
  if (ready) {
    if (has("programme-panel")) guard("programme", () => initProgramme(motion));
    guard("anchors", initAnchorScroll);
    guard("dock", initDock);
  }
  if (motion) {
    guard("light", initLight);
    guard("plates", initPlates);
    guard("top-bar", initTopBar);
    guard("marquee", initMarquee);
    guard("buoys", initBuoys);
    guard("orbs", () => {
      initOrb($("hero-orb"), 36, 28, true);
      initOrb($("finale-orb"), 22, 18, false);
    });
  }

  guard("music", () => initMusic(motion));
  // the glass layer, the drops and their lens are set up under the loader, so their layers exist before
  // anything is on screen; the glass draws after the drops and bubbles have moved each frame
  if (motion) {
    guard("glass", initGlass);
    guard("drops", initDrops);
    guard("bubbles", initBubbles);
    guard("glass-frame", () => Glass.start());
  }
  // the overlay draws last each frame, after the petals and the drops have moved
  guard("overlay", initOverlay);
  await guard("loader", () => runLoader(tasks, motion));
  if (!Page.shown.done) Page.shown.resolve();
}

void boot();
