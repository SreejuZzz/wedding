/** The wedding, in absolute time: Sunday 10 January 2027, 10:00 to 15:00 IST (UTC+05:30). */
export const WEDDING_START = Date.UTC(2027, 0, 10, 4, 30);
export const WEDDING_END = Date.UTC(2027, 0, 10, 9, 30);

export type Countdown =
  | { kind: "before"; days: number; hours: number; minutes: number; seconds: number }
  | { kind: "today"; text: string }
  | { kind: "after"; text: string };

export function countdown(now: number): Countdown {
  if (now >= WEDDING_END) return { kind: "after", text: "Married on 10 January 2027." };
  // each page may word these itself (`data-today`, `data-after` on #count-done): the venue stays out of the code
  if (now >= WEDDING_START) return { kind: "today", text: "Today is the day." };
  const total = Math.floor((WEDDING_START - now) / 1000);
  return {
    kind: "before",
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/**
 * Where the day is right now, as a position along the programme: `times` are the items' start times
 * (ms since epoch). Returns the fractional item index (0 = first item … n−1 = last), or null outside the
 * wedding window. Before the first item it is 0; after the last it stays on the last.
 */
export function programmePosition(now: number, times: readonly number[]): number | null {
  if (now < WEDDING_START || now >= WEDDING_END || times.length === 0) return null;
  const first = times[0] as number;
  if (now <= first) return 0;
  for (let i = 0; i < times.length - 1; i++) {
    const a = times[i] as number;
    const b = times[i + 1] as number;
    if (now < b) return i + (now - a) / (b - a);
  }
  return times.length - 1;
}
