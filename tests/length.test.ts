import { describe, expect, it } from "vitest";
import { formatLengthMm, parseLengthMm } from "@/core/length";

describe("Russian length measurements", () => {
  it.each([
    ["600 мм", 600],
    ["4,2 СМ.", 42],
    ["2 дм", 200],
    ["1,2 м", 1200],
    ["0,005 км", 5000],
    ["1 миллиметр", 1],
    ["3 сантиметра", 30],
    ["5 дециметров", 500],
    ["2 метра", 2000],
    ["1 километр", 1_000_000],
  ])("reads %s in millimetres", (input, expected) => {
    expect(parseLengthMm(input)).toBe(expected);
  });

  it("keeps canonical output and rejects non-measurements", () => {
    expect(formatLengthMm(parseLengthMm("600 миллиметров")!)).toBe("600 mm");
    expect(formatLengthMm(parseLengthMm("1,2 метра")!)).toBe("1.2 m");
    expect(parseLengthMm("не измерена")).toBeNull();
    expect(parseLengthMm("12 мм плюс запас")).toBeNull();
    expect(parseLengthMm("-5 см")).toBeNull();
  });
});
