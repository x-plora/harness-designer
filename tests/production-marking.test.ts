import { describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { assertSafeComponentSvg } from "../shared/component-svg.mjs";
import { emptyDoc } from "@/core/doc";
import { buildMarkingReport } from "@/core/production-marking";
import { DEFAULT_LABEL_SETTINGS } from "@/core/production-settings";
import type { HarnessDoc, PhysicalWire } from "@/core/types";
import type { Translate } from "@/i18n";

const t: Translate = (key) => key.split(".").at(-1)!;

function fixture(): HarnessDoc {
  const wire = (id: string, label: string): PhysicalWire => ({
    id,
    label,
    from: "a1",
    to: "b2",
    color: "red",
    section: "0.5",
    func: "Signal",
  });
  return {
    ...emptyDoc(),
    contacts: [
      { id: "a1", owner: "A", cavity: "1" },
      { id: "b2", owner: "B", cavity: "2" },
    ],
    wires: [wire("w1", "W9"), wire("w2", "W9"), wire("w3", "")],
    production: {
      labels: {
        ...DEFAULT_LABEL_SETTINGS,
        paperWidthMm: 104,
        paperHeightMm: 34,
        widthMm: 49,
        heightMm: 14,
        marginMm: 2,
        gapMm: 2,
        fields: ["label", "from", "to"],
      },
    },
  };
}

describe("production wire labels", () => {
  it("creates two labels per physical wire with swapped endpoints, unambiguous identity and exact page geometry", () => {
    const doc = fixture();
    const report = buildMarkingReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(report.tables[0]?.columns.map(({ id }) => id)).toEqual([
      "page",
      "end",
      "label",
      "from",
      "to",
      "id",
    ]);
    expect(report.tables[0]?.rows).toEqual([
      [1, "fromEnd", "W9", "A.1", "B.2", "w1"],
      [1, "toEnd", "W9", "B.2", "A.1", "w1"],
      [1, "fromEnd", "W9", "A.1", "B.2", "w2"],
      [1, "toEnd", "W9", "B.2", "A.1", "w2"],
      [2, "fromEnd", "", "A.1", "B.2", "w3"],
      [2, "toEnd", "", "B.2", "A.1", "w3"],
    ]);
    expect(report.labelPages).toHaveLength(2);
    const positions = report.labelPages?.map((page) => {
      expect(page.widthMm).toBe(104);
      expect(page.heightMm).toBe(34);
      assertSafeComponentSvg(page.svg);
      const svg = new DOMParser().parseFromString(page.svg, "image/svg+xml");
      expect(svg.documentElement?.getAttribute("width")).toBe("104mm");
      expect(svg.documentElement?.getAttribute("height")).toBe("34mm");
      expect(svg.documentElement?.getAttribute("viewBox")).toBe("0 0 104 34");
      return Array.from(svg.getElementsByTagName("g"), (group) => group.getAttribute("transform"));
    });
    expect(positions).toEqual([
      ["translate(2 2)", "translate(53 2)", "translate(2 18)", "translate(53 18)"],
      ["translate(2 2)", "translate(53 2)"],
    ]);
    expect(buildMarkingReport(doc, t)).toEqual(report);
  });

  it("uses configured fields, keeps explicit section units, and escapes untrusted wire text", () => {
    const doc = fixture();
    doc.wires = [doc.wires![0]!];
    doc.wireUnit = "awg";
    doc.wires[0]!.section = "20";
    doc.wires[0]!.label = '<a>&"';
    doc.production!.labels!.fields = ["label", "section"];
    const report = buildMarkingReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(report.tables[0]?.rows[0]).toEqual([1, "fromEnd", '<a>&"', "20 AWG"]);
    const svg = report.labelPages![0]!.svg;
    expect(svg).toContain("&lt;a&gt;&amp;&quot;");
    expect(svg).not.toContain("<a>");
    expect(svg).not.toContain("A.1");
    assertSafeComponentSvg(svg);
  });

  it("reports impossible dimensions and text overflow without emitting clipped label sheets", () => {
    const doc = fixture();
    doc.production!.labels!.paperWidthMm = 40;
    const impossible = buildMarkingReport(doc, t);
    expect(impossible.issues).toContainEqual(
      expect.objectContaining({ code: "labelDimensions", blocking: true }),
    );
    expect(impossible.tables[0]?.rows).toHaveLength(6);
    expect(impossible.labelPages).toEqual([]);
    doc.production!.labels!.paperWidthMm = 104;
    doc.wires![0]!.label = "W".repeat(90);
    const overflow = buildMarkingReport(doc, t);
    expect(overflow.issues).toContainEqual(
      expect.objectContaining({ code: "labelTextOverflow", blocking: true }),
    );
    expect(overflow.labelPages).toEqual([]);
    doc.wires![0]!.label = "Short";
    doc.production!.labels!.heightMm = 5;
    expect(buildMarkingReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "labelTextOverflow" }),
    );
  });

  it("blocks an empty field configuration and duplicate wire IDs", () => {
    const doc = fixture();
    doc.production!.labels!.fields = [];
    doc.wires![1]!.id = doc.wires![0]!.id;
    const report = buildMarkingReport(doc, t);
    expect(report.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["labelFieldsEmpty", "duplicateWireId"]),
    );
    expect(report.labelPages).toEqual([]);
  });
});
