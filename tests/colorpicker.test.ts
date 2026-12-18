import { afterEach, describe, expect, it } from "vitest";
import { WIRE_PALETTE } from "@/core/colors";
import { setLocale } from "@/i18n";
import { splitWireColor, wireColorName } from "@/ui/colorpicker";

describe("wire colour picker", () => {
  afterEach(() => setLocale("en"));

  it.each(["it", "en", "ru"] as const)("shows and reads palette names in %s", (locale) => {
    setLocale(locale);
    for (const color of WIRE_PALETTE) {
      expect(wireColorName(color)).toBe(color[locale]);
      expect(splitWireColor(color[locale])).toEqual({ base: color, free: false });
    }
  });

  it.each(["жёлто-голубой", "ЖЕЛТЫЙ/ГОЛУБОЙ", "giallo,azzurro", "yellow+lightblue", "GE/HBL"])(
    "selects the same base and tracer for %s",
    (value) => {
      const { base, trace, free } = splitWireColor(value);
      expect(base?.key).toBe("yellow");
      expect(trace?.key).toBe("lightblue");
      expect(free).toBe(false);
    },
  );

  it("keeps band order and distinguishes non-palette values", () => {
    const reversed = splitWireColor("голубо-жёлтый");
    expect(reversed.base?.key).toBe("lightblue");
    expect(reversed.trace?.key).toBe("yellow");
    expect(splitWireColor("red/unknown").base?.key).toBe("red");
    expect(splitWireColor("red/unknown").free).toBe(true);
    expect(splitWireColor("#abcdef").free).toBe(true);
    expect(splitWireColor("rosso/bianco/nero").free).toBe(true);
    expect(splitWireColor("")).toEqual({ free: false });
  });
});
