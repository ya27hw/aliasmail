import { describe, expect, it } from "vitest";
import { formatListTime, formatTime } from "./format";

describe("formatListTime", () => {
  it("shows only the time for mail from today", () => {
    expect(formatListTime(new Date().toISOString())).toMatch(/:/);
  });

  it("shows only the date for older mail in the relative style", () => {
    expect(formatListTime("2020-01-05T12:00:00Z")).not.toMatch(/:/);
  });

  it("shows the date and the time for every message in the full style", () => {
    expect(formatListTime("2020-01-05T12:00:00Z", { dateStyle: "full", clock: "system" })).toMatch(/2020/);
    expect(formatListTime("2020-01-05T12:00:00Z", { dateStyle: "full", clock: "system" })).toMatch(/:/);
  });

  it("follows the 12- and 24-hour clock setting", () => {
    const now = new Date().toISOString();
    expect(formatListTime(now, { dateStyle: "relative", clock: "12" })).toMatch(/AM|PM/i);
    expect(formatListTime(now, { dateStyle: "relative", clock: "24" })).not.toMatch(/AM|PM/i);
  });

  it("returns an empty string when there is no date", () => {
    expect(formatListTime("")).toBe("");
  });
});

describe("formatTime", () => {
  it("shows the full date and time for the reader", () => {
    expect(formatTime("2020-01-05T12:00:00Z", "24")).toMatch(/2020/);
  });
});
