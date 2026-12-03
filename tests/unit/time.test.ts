import { describe, expect, it } from "vitest";
import { countdown, programmePosition, WEDDING_END, WEDDING_START } from "../../web/src/core/time";

const ist = (iso: string): number => Date.parse(`${iso}+05:30`);
const times = ["10:30", "11:00", "11:30", "12:30", "14:30"].map((t) => ist(`2027-01-10T${t}`));

describe("the wedding window", () => {
  it("is 10:00 to 15:00 IST on 10 January 2027", () => {
    expect(WEDDING_START).toBe(ist("2027-01-10T10:00"));
    expect(WEDDING_END).toBe(ist("2027-01-10T15:00"));
  });
});

describe("countdown", () => {
  it("counts days, hours, minutes and seconds to 10:00 IST", () => {
    expect(countdown(ist("2027-01-09T08:58:30"))).toEqual({ kind: "before", days: 1, hours: 1, minutes: 1, seconds: 30 });
  });
  it("reads zero one second before the start", () => {
    expect(countdown(WEDDING_START - 1000)).toEqual({ kind: "before", days: 0, hours: 0, minutes: 0, seconds: 1 });
  });
  it("says today during the wedding and married after it", () => {
    expect(countdown(WEDDING_START)).toEqual({ kind: "today", text: "Today, at Enchanted Woods." });
    expect(countdown(WEDDING_END - 1)).toMatchObject({ kind: "today" });
    expect(countdown(WEDDING_END)).toEqual({ kind: "after", text: "Married on 10 January 2027." });
  });
});

describe("programme clock", () => {
  it("is off outside the wedding window", () => {
    expect(programmePosition(WEDDING_START - 1, times)).toBeNull();
    expect(programmePosition(WEDDING_END, times)).toBeNull();
  });
  it("waits at arrival before 10:30", () => {
    expect(programmePosition(ist("2027-01-10T10:10"), times)).toBe(0);
  });
  it("moves between items in proportion to the time", () => {
    expect(programmePosition(ist("2027-01-10T10:45"), times)).toBeCloseTo(0.5);
    expect(programmePosition(ist("2027-01-10T13:30"), times)).toBeCloseTo(3.5);
  });
  it("rests on the farewell after 14:30", () => {
    expect(programmePosition(ist("2027-01-10T14:45"), times)).toBe(4);
  });
});
