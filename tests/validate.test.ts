import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeDoc } from "@/core/doc";
import { notesTable } from "@/core/factories";
import { parseLengthMm } from "@/core/length";
import { sampleDoc } from "@/core/sample";
import { syncWiringFromTables } from "@/core/wiring";
import { allRules, registerRule, validateDoc } from "@/core/validate";
import type { ValidationRule } from "@/core/validate";
import type { HarnessDoc, Issue } from "@/core/types";
import type { Translate } from "@/i18n";
import { ru } from "@/i18n/ru";

/** Fake translation returning the key, so the tests talk about rules and not about wording. */
const t: Translate = (key) => String(key);

const CAV_HEAD = ["Cavità", "Verso", "Colore", "Sezione"];

interface TableSpec {
  id: string;
  node: string;
  title: string;
  rows: string[][];
  /** headings, when the table is not the usual four columns */
  head?: string[];
}

/** Document with connectors and their cavity tables, and no branches. */
function docWith(names: string[], tables: TableSpec[]): HarnessDoc {
  return normalizeDoc({
    nodes: names.map((name, i) => ({
      id: name.toLowerCase(),
      x: i * 100,
      y: 0,
      kind: "connector",
      name,
      style: "plug",
      refs: "",
    })),
    tables: tables.map((s) => ({
      id: s.id,
      node: s.node,
      x: 0,
      y: 0,
      kind: "table",
      title: s.title,
      head: s.head ?? CAV_HEAD,
      rows: s.rows,
    })),
  });
}

const rules = (issues: Issue[]): string[] => issues.map((i) => i.rule);
const messages = (issues: Issue[]): string[] => issues.map((i) => i.message);
const errors = (issues: Issue[]): Issue[] => issues.filter((i) => i.severity === "error");
const warnings = (issues: Issue[]): Issue[] => issues.filter((i) => i.severity === "warning");

describe("sample document", () => {
  it("holds no consistency errors", () => {
    const issues = validateDoc(sampleDoc(t), t);
    expect(errors(issues)).toEqual([]);
  });

  it("errors come before warnings in the report", () => {
    // table A produces a warning, a colour mismatch, before C produces an error
    const doc = docWith(
      ["A", "B", "C"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "nero", "1.5"]] },
        { id: "tc", node: "c", title: "C", rows: [["1", "Z.1", "rosso", "1.5"]] },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(issues.map((i) => i.severity)).toEqual(["error", "warning"]);
    expect(messages(issues)).toEqual(["validate.unknownTarget", "validate.colorMismatch"]);
  });
});

describe("branch lengths", () => {
  it("reports missing and unreadable lengths without plugins and accepts the core length units", () => {
    const russianUnits = ["миллиметр", "сантиметр", "дециметр", "метр", "километр"].flatMap((stem) =>
      ["", "а", "ы", "ов"].map((ending) => `${stem}${ending}`),
    );
    const valid = [
      "600 мм",
      "4,2 СМ.",
      "2 дм",
      "1,2 м",
      "0,005 км",
      "600 mm",
      "12 ft",
      "1,2 metri",
      ...russianUnits.map((unit) => `1,5 ${unit}`),
    ];
    const invalid = ["", "не измерена", "12 мм плюс запас", "-5 см", "0 mm", "42 parsecs"];
    for (const length of valid) expect(parseLengthMm(length)).not.toBeNull();
    const lengths = [...valid, ...invalid];
    const doc = normalizeDoc({
      nodes: Array.from({ length: lengths.length + 1 }, (_, index) => ({
        id: `n${index}`,
        x: index * 100,
        y: 0,
        kind: "junction",
      })),
      segments: lengths.map((len, index) => ({
        id: `s${index}`,
        a: `n${index}`,
        b: `n${index + 1}`,
        len,
      })),
    });

    expect(validateDoc(doc, t).filter(({ rule }) => rule === "branch-lengths")).toEqual(
      invalid.map((_, index) => ({
        rule: "branch-lengths",
        severity: "warning",
        message: "validate.branchLengthMissing",
        target: { type: "segment", id: `s${valid.length + index}` },
      })),
    );
  });

  it("reports numerical lengths without units as errors while preserving their legacy millimetres", () => {
    const bare = ["600", "4,2", "4.2", "  600  "];
    const valid = ["600 мм", "0,6 м", "4.2 cm", "12 ft", '3"'];
    const lengths = [...bare, ...valid, "", "unknown"];
    const doc = normalizeDoc({
      nodes: Array.from({ length: lengths.length + 1 }, (_, index) => ({
        id: `n${index}`,
        x: index * 100,
        y: 0,
      })),
      segments: lengths.map((len, index) => ({
        id: `segment${index}`,
        a: `n${index}`,
        b: `n${index + 1}`,
        len,
      })),
    });
    const translate: Translate = (key, vars) =>
      key === "validate.branchLengthUnitMissing" ? `${key}: ${String(vars?.branch)}` : key;
    const issues = validateDoc(doc, translate).filter(({ rule }) => rule === "branch-lengths");
    expect(issues).toEqual([
      ...bare.map((_, index) => ({
        rule: "branch-lengths",
        severity: "error",
        message: `validate.branchLengthUnitMissing: ${index * 100},0 → ${(index + 1) * 100},0`,
        target: { type: "segment", id: `segment${index}` },
      })),
      ...["", "unknown"].map((_, index) => ({
        rule: "branch-lengths",
        severity: "warning",
        message: "validate.branchLengthMissing",
        target: { type: "segment", id: `segment${bare.length + valid.length + index}` },
      })),
    ]);
    expect(doc.segments.map(({ len }) => len)).toEqual(lengths);
    expect(bare.map(parseLengthMm)).toEqual([600, 4.2, 4.2, 600]);
  });

  it("identifies the branch in its warning and preserves an existing report table", () => {
    const report = {
      id: "t-metraggi-legacy",
      kind: "table",
      title: "Lengths by covering",
      x: 10,
      y: 20,
      head: ["Covering", "Length (mm)"],
      rows: [["Conduit", "100"]],
    };
    const doc = normalizeDoc({
      nodes: [
        { id: "a", kind: "connector", name: "A", x: 0, y: 0 },
        { id: "b", kind: "junction", x: 100, y: 50 },
      ],
      segments: [{ id: "s1", a: "a", b: "b", len: "" }],
      tables: [report],
    });
    const translate: Translate = (key, vars) =>
      key === "validate.branchLengthMissing" ? String(vars?.branch) : key;

    expect(validateDoc(doc, translate).find(({ rule }) => rule === "branch-lengths")?.message).toBe(
      "A → 100,50",
    );
    expect(doc.tables.find(({ id }) => id === report.id)).toMatchObject(report);
  });
});

describe("cross-references between tables", () => {
  it("compares mixed-language colours and Russian metric notation without a false mismatch", () => {
    const doc = docWith(
      ["A", "B"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          head: ["Контакт", "Куда", "Пин", "Цвет", "Сечение (мм²)"],
          rows: [["1", "B", "1", "бело-жёлтый", "0,5"]],
        },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "WS/GE", "0.5 mm²"]] },
      ],
    );
    expect(validateDoc(doc, t).filter((issue) => issue.rule === "cross-references")).toEqual([]);
  });

  it.each([false, true])("matches both wires on a shared cavity (reverse rows: %s)", (reverse) => {
    const shared = [
      ["1", "C", "1", "nero", "2.5"],
      ["1", "A", "1", "rosso", "1.5"],
    ];
    const doc = docWith(
      ["A", "B", "C"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        {
          id: "tb",
          node: "b",
          title: "B",
          head: ["Cavità", "Verso", "PIN", "Colore", "Sezione"],
          rows: reverse ? shared.reverse() : shared,
        },
        { id: "tc", node: "c", title: "C", rows: [["1", "B.1", "nero", "2.5"]] },
      ],
    );
    expect(validateDoc(doc, t).filter((issue) => issue.rule === "cross-references")).toEqual([]);
  });

  it("reports a missing back-reference to a shared cavity even when its other wires match", () => {
    const doc = docWith(
      ["A", "B", "C", "D"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        {
          id: "tb",
          node: "b",
          title: "B",
          rows: [
            ["1", "A.1", "rosso", "1.5"],
            ["1", "D.1", "nero", "2.5"],
          ],
        },
        { id: "tc", node: "c", title: "C", rows: [["1", "B.1", "giallo", "0.5"]] },
        { id: "td", node: "d", title: "D", rows: [["1", "B.1", "nero", "2.5"]] },
      ],
    );
    const errorsByWire: unknown[] = [];
    const record: Translate = (key, vars) => {
      if (key === "validate.crossMismatch") errorsByWire.push(vars?.from);
      return String(key);
    };
    validateDoc(doc, record);
    expect(errorsByWire).toEqual(["C.1"]);
  });

  it("reports a cross-reference that does not add up", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.2", "rosso", "1.5"]] },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(messages(errors(issues))).toContain("validate.crossMismatch");
  });

  it("reports a destination that does not exist in the drawing", () => {
    const doc = docWith(
      ["A"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "", "", ""],
            ["2", "Z.1", "rosso", "1.5"],
          ],
        },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(messages(errors(issues))).toContain("validate.unknownTarget");
    expect(issues.find(({ message }) => message === "validate.unknownTarget")).toMatchObject({
      target: { type: "table", id: "ta" },
      rows: [1],
    });
  });

  it("accepts a connector present in the drawing but with no table", () => {
    const doc = docWith(
      ["A", "Z"],
      [{ id: "ta", node: "a", title: "A", rows: [["1", "Z.1", "rosso", "1.5"]] }],
    );
    expect(errors(validateDoc(doc, t))).toEqual([]);
  });

  it("reports a cavity missing from the destination table", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.5", "rosso", "1.5"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "1.5"]] },
      ],
    );
    const issue = validateDoc(doc, t).find(({ message }) => message === "validate.missingCavity");
    expect(issue?.target).toEqual({ type: "table", id: "tb" });
    expect(issue?.rows).toBeUndefined();
  });

  it("warns when the reference is one-way", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "", "rosso", "1.5"]] },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(errors(issues)).toEqual([]);
    expect(messages(warnings(issues))).toContain("validate.oneWay");
  });

  it("warns when the two ends declare different colours", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "nero", "1.5"]] },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(errors(issues)).toEqual([]);
    const colore = warnings(issues).filter((i) => i.message === "validate.colorMismatch");
    // the comparison happens once, from the alphabetically lower end
    expect(colore).toHaveLength(1);
    expect(colore[0]?.target).toEqual({ type: "table", id: "ta" });
    expect(colore[0]?.rows).toEqual([0]);
  });

  it("reports the exact nonfirst target row for a missing or mismatched back-reference", () => {
    const doc = docWith(
      ["A", "B", "C"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.3", "rosso", "1.5"]] },
        {
          id: "tb",
          node: "b",
          title: "B",
          rows: [
            ["1", "", "", ""],
            ["3", "", "", ""],
          ],
        },
        { id: "tc", node: "c", title: "C", rows: [["1", "", "", ""]] },
      ],
    );
    expect(validateDoc(doc, t).find(({ message }) => message === "validate.oneWay")).toMatchObject({
      target: { type: "table", id: "tb" },
      rows: [1],
    });
    doc.tables[1]!.rows[1]![1] = "C.1";
    expect(validateDoc(doc, t).find(({ message }) => message === "validate.crossMismatch")).toMatchObject({
      target: { type: "table", id: "tb" },
      rows: [1],
    });
  });

  it("selects just the mismatched source row when one cavity carries separate wires", () => {
    const doc = docWith(
      ["A", "B"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "B.1", "rosso", "1.5"],
            ["1", "B.2", "blu", "2.5"],
          ],
        },
        {
          id: "tb",
          node: "b",
          title: "B",
          rows: [
            ["2", "A.1", "giallo", "2.5"],
            ["1", "A.1", "rosso", "1.5"],
          ],
        },
      ],
    );
    const issues = validateDoc(doc, t).filter(({ message }) => message === "validate.colorMismatch");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ target: { type: "table", id: "ta" }, rows: [1] });
  });

  it("warns when the two ends declare different sections", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5 mm²"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "2.5 mm²"]] },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(messages(warnings(issues))).toContain("validate.sectionMismatch");
  });

  it("takes a dash for nothing written, so it never disagrees with a size", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "-", "-"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "1.5 mm²"]] },
      ],
    );
    const said = messages(warnings(validateDoc(doc, t)));
    expect(said).not.toContain("validate.sectionMismatch");
    expect(said).not.toContain("validate.colorMismatch");
  });

  it("compares the two ends when only the higher one points at the other", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "", "rosso", "1.5 mm²"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "2.5 mm²"]] },
      ],
    );
    const said = messages(warnings(validateDoc(doc, t)));
    expect(said).toContain("validate.oneWay");
    expect(said).toContain("validate.sectionMismatch");
  });

  it("takes a decimal comma and a point for the same size", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1,5 mm²"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "1.5 mm²"]] },
      ],
    );
    expect(messages(warnings(validateDoc(doc, t)))).not.toContain("validate.sectionMismatch");
  });

  it("names the two sections with a point and their unit when they disagree", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1,5"]] },
        {
          id: "tb",
          node: "b",
          title: "B",
          head: ["Cavità", "Verso", "Colore", "Sezione (mm²)"],
          rows: [["1", "A.1", "rosso", "2,5"]],
        },
      ],
    );
    const said: Record<string, unknown>[] = [];
    const record: Translate = (key, vars) => {
      if (key === "validate.sectionMismatch") said.push({ ...vars });
      return String(key);
    };
    validateDoc(doc, record);
    expect(said).toEqual([{ from: "A.1", dest: "B.1", a: "1.5 mm²", b: "2.5 mm²" }]);
  });

  it("names text that is not a size as it is written", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "2x0,5 schermato"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "1,5"]] },
      ],
    );
    const said: Record<string, unknown>[] = [];
    const record: Translate = (key, vars) => {
      if (key === "validate.sectionMismatch") said.push({ ...vars });
      return String(key);
    };
    validateDoc(doc, record);
    expect(said).toEqual([{ from: "A.1", dest: "B.1", a: "2x0,5 schermato", b: "1.5 mm²" }]);
  });

  it("reads a bare size in the unit its column is headed with", () => {
    const two = (b: string): HarnessDoc =>
      docWith(
        ["A", "B"],
        [
          { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "rosso", "1.5 mm²"]] },
          {
            id: "tb",
            node: "b",
            title: "B",
            head: ["Cavità", "Verso", "Colore", "Sezione (mm²)"],
            rows: [["1", "A.1", "rosso", b]],
          },
        ],
      );
    expect(messages(warnings(validateDoc(two("1.5"), t)))).not.toContain("validate.sectionMismatch");
    expect(messages(warnings(validateDoc(two("1,5"), t)))).not.toContain("validate.sectionMismatch");
    expect(messages(warnings(validateDoc(two("2.5"), t)))).toContain("validate.sectionMismatch");
  });

  describe("the wire type", () => {
    const HEAD = ["Cavity", "To", "Colour", "Section", "Wire type"];
    const two = (a: string, b: string): HarnessDoc =>
      docWith(
        ["A", "B"],
        [
          { id: "ta", node: "a", title: "A", head: HEAD, rows: [["1", "B.1", "red", "1.5", a]] },
          { id: "tb", node: "b", title: "B", head: HEAD, rows: [["1", "A.1", "red", "1.5", b]] },
        ],
      );

    it("warns when the two ends declare different wire types", () => {
      const issues = validateDoc(two("TXL", "GXL"), t);
      expect(errors(issues)).toEqual([]);
      const found = warnings(issues).filter((i) => i.message === "validate.typeMismatch");
      // once per wire, from the alphabetically lower end
      expect(found).toHaveLength(1);
      expect(found[0]?.target).toEqual({ type: "table", id: "ta" });
    });

    it("says nothing when they agree, however it is spelled", () => {
      expect(validateDoc(two("TXL", "txl"), t)).toEqual([]);
      expect(validateDoc(two("Other  type", "other type"), t)).toEqual([]);
    });

    it("says nothing when one end has not written one, or has a dash", () => {
      expect(validateDoc(two("TXL", ""), t)).toEqual([]);
      expect(validateDoc(two("TXL", "-"), t)).toEqual([]);
    });
  });

  it("tolerates differences of spacing and case between the two ends", () => {
    const doc = docWith(
      ["A", "B"],
      [
        { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "Rosso", "1.5 mm²"]] },
        { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "rosso", "1.5  mm²"]] },
      ],
    );
    expect(validateDoc(doc, t)).toEqual([]);
  });
});

describe("duplicate cavities", () => {
  it("reports the same cavity repeated in the table", () => {
    const doc = docWith(
      ["A"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "", "rosso", "1.5"],
            ["1", "", "nero", "1.5"],
            ["2", "", "blu", "1.5"],
          ],
        },
      ],
    );
    const issues = validateDoc(doc, t);
    expect(messages(errors(issues))).toEqual(["validate.duplicateCavity"]);
    expect(errors(issues)[0]?.target).toEqual({ type: "table", id: "ta" });
  });

  it("rows with an empty cavity do not count as duplicates", () => {
    const doc = docWith(
      ["A"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["", "", "", ""],
            ["", "", "", ""],
          ],
        },
      ],
    );
    expect(validateDoc(doc, t)).toEqual([]);
  });
});

describe("note references", () => {
  const withNotes = (refs: string): HarnessDoc =>
    normalizeDoc({
      nodes: [{ id: "a", x: 0, y: 0, kind: "connector", name: "A", style: "plug", refs }],
      tables: [
        {
          id: "tn",
          x: 0,
          y: 0,
          kind: "table",
          title: "Note",
          head: ["N.", "Nota"],
          rows: [
            ["1", "Prima nota"],
            ["2", "Seconda nota"],
          ],
        },
      ],
    });

  it("reports a reference to a note that does not exist", () => {
    const issues = validateDoc(withNotes("[1, 5]"), t);
    const err = errors(issues);
    expect(messages(err)).toEqual(["validate.noteMissing"]);
    expect(err[0]?.target).toEqual({ type: "node", id: "a" });
  });

  it("reports nothing when every note exists", () => {
    expect(validateDoc(withNotes("[1, 2]"), t)).toEqual([]);
  });

  it("checks references against a generated Russian notes table", () => {
    const russian: Translate = (key) => ru[key as keyof typeof ru] ?? key;
    const notes = notesTable(russian, 0, 0);
    expect(notes.title).toBe("Примечания");
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A", refs: "[1, 2]" },
        { id: "b", x: 100, y: 0, kind: "connector", name: "B", refs: "[3]" },
      ],
      segments: [{ id: "s1", a: "a", b: "b", len: "300 mm", refs: "[4]" }],
      tables: [notes],
    });
    expect(
      validateDoc(doc, t)
        .filter((issue) => issue.rule === "note-references")
        .map(({ target }) => target),
    ).toEqual([
      { type: "node", id: "b" },
      { type: "segment", id: "s1" },
    ]);
  });

  it("checks the branch references too", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "b", x: 100, y: 0, kind: "connector", name: "B" },
      ],
      segments: [{ id: "s1", a: "a", b: "b", len: "300 mm", refs: "[9]" }],
      tables: [
        { id: "tn", x: 0, y: 0, kind: "table", title: "Note", head: ["N.", "Nota"], rows: [["1", "Nota"]] },
      ],
    });
    const err = errors(validateDoc(doc, t));
    expect(messages(err)).toEqual(["validate.noteMissing"]);
    expect(err[0]?.target).toEqual({ type: "segment", id: "s1" });
  });

  it("checks nothing without a Notes table", () => {
    const doc = normalizeDoc({
      nodes: [{ id: "a", x: 0, y: 0, kind: "connector", name: "A", refs: "[42]" }],
    });
    expect(validateDoc(doc, t)).toEqual([]);
  });
});

describe("rule registry", () => {
  const disposers: Array<() => void> = [];
  const add = (rule: ValidationRule): void => {
    disposers.push(registerRule(rule));
  };

  afterEach(() => {
    while (disposers.length) disposers.pop()?.();
    vi.restoreAllMocks();
  });

  it("registerRule adds a rule and the returned function removes it", () => {
    const doc = normalizeDoc({});
    expect(validateDoc(doc, t)).toEqual([]);

    const off = registerRule({
      id: "regola-di-prova",
      run: () => [{ rule: "regola-di-prova", severity: "warning", message: "prova" }],
    });

    expect(allRules().map((r) => r.id)).toContain("regola-di-prova");
    expect(rules(validateDoc(doc, t))).toEqual(["regola-di-prova"]);

    off();

    expect(allRules().map((r) => r.id)).not.toContain("regola-di-prova");
    expect(validateDoc(doc, t)).toEqual([]);
  });

  it("the rule receives the context with document and cavity tables already recognized", () => {
    const doc = docWith(["A"], [{ id: "ta", node: "a", title: "A", rows: [["1", "", "rosso", "1.5"]] }]);
    let visto: { tables: number; owner: string | undefined; sameDoc: boolean } | null = null;
    add({
      id: "ispettore",
      run: (ctx) => {
        visto = {
          tables: ctx.tables.length,
          owner: ctx.byOwner.get("A")?.owner,
          sameDoc: ctx.doc === doc,
        };
        return [];
      },
    });

    validateDoc(doc, t);
    expect(visto).toEqual({ tables: 1, owner: "A", sameDoc: true });
  });

  it("a rule that throws does not stop the others producing results", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const doc = docWith(
      ["A"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "", "rosso", "1.5"],
            ["1", "", "rosso", "1.5"],
          ],
        },
      ],
    );

    add({
      id: "regola-difettosa",
      run: () => {
        throw new Error("guasto");
      },
    });
    add({
      id: "regola-sana",
      run: () => [{ rule: "regola-sana", severity: "warning", message: "sto bene" }],
    });

    const issues = validateDoc(doc, t);

    expect(rules(issues)).toContain("duplicate-cavities");
    expect(rules(issues)).toContain("regola-sana");
    expect(rules(issues)).not.toContain("regola-difettosa");
    expect(spy).toHaveBeenCalled();
  });
});

describe("repeated cavity", () => {
  const doc = (rows: string[][]) =>
    normalizeDoc({
      nodes: [{ id: "n1", x: 0, y: 0, kind: "connector", name: "C1", style: "plug", refs: "" }],
      segments: [],
      tables: [
        {
          id: "t1",
          node: "n1",
          x: 0,
          y: 0,
          kind: "table",
          title: "C1",
          head: ["Cavità", "Verso", "PIN"],
          rows,
        },
      ],
    });

  it("is an error when the rows are indistinguishable", () => {
    const issues = validateDoc(
      doc([
        ["1", "", ""],
        ["1", "", ""],
      ]),
      t,
    ).filter((i) => i.rule === "duplicate-cavities");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe("error");
  });

  it("is only a warning when the pin carries two wires to different destinations", () => {
    const issues = validateDoc(
      doc([
        ["1", "C9", "1"],
        ["1", "C9", "4"],
      ]),
      t,
    ).filter((i) => i.rule === "duplicate-cavities");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe("warning");
  });

  it("keeps separate row locations for duplicated W13, W14 and the shared C2 contact", () => {
    const issues = validateDoc(
      doc([
        ["W13", "", ""],
        ["C2", "C9", "1"],
        ["W14", "", ""],
        ["W13", "", ""],
        ["C2", "C9", "2"],
        ["W14", "", ""],
        ["3", "", ""],
      ]),
      t,
    ).filter((issue) => issue.rule === "duplicate-cavities");
    expect(issues).toEqual([
      {
        rule: "duplicate-cavities",
        severity: "error",
        message: "validate.duplicateCavity",
        target: { type: "table", id: "t1" },
        rows: [0, 3],
      },
      {
        rule: "duplicate-cavities",
        severity: "error",
        message: "validate.duplicateCavity",
        target: { type: "table", id: "t1" },
        rows: [2, 5],
      },
      {
        rule: "duplicate-cavities",
        severity: "warning",
        message: "validate.multiWireCavity",
        target: { type: "table", id: "t1" },
        rows: [1, 4],
      },
    ]);
  });

  it("a lone cavity reports nothing", () => {
    expect(
      validateDoc(
        doc([
          ["1", "C9", "1"],
          ["2", "C9", "2"],
        ]),
        t,
      ).filter((i) => i.rule === "duplicate-cavities"),
    ).toHaveLength(0);
  });
});

describe("joint-cavities", () => {
  /** Two harness halves joined by a mated pair, wired as far as each side says. */
  const jointed = (left: string[][], right: string[][]): HarnessDoc => {
    const doc = docWith(
      ["L", "X", "Y", "R"],
      [
        { id: "tx", node: "x", title: "X", rows: left },
        { id: "ty", node: "y", title: "Y", rows: right },
      ],
    );
    doc.nodes.find((n) => n.id === "x")!.mate = "y";
    doc.nodes.find((n) => n.id === "y")!.mate = "x";
    return normalizeDoc(doc);
  };

  const joint = (doc: HarnessDoc): Issue[] => validateDoc(doc, t).filter((i) => i.rule === "joint-cavities");

  it("says nothing when both sides carry the same cavities", () => {
    expect(
      joint(
        jointed(
          [
            ["1", "L.1", "Rosso", "1.5"],
            ["2", "L.2", "Nero", "1.5"],
          ],
          [
            ["1", "R.1", "Verde", "1.5"],
            ["2", "R.2", "Giallo", "1.5"],
          ],
        ),
      ),
    ).toHaveLength(0);
  });

  it("a colour that changes across the joint is not a fault", () => {
    const issues = validateDoc(jointed([["1", "L.1", "Rosso", "1.5"]], [["1", "R.1", "Verde", "1.5"]]), t);
    expect(issues.filter((i) => i.rule === "joint-cavities")).toHaveLength(0);
    expect(issues.filter((i) => i.rule === "wire-ends")).toHaveLength(0);
  });

  it("reports the cavity wired on one side and dead on the other", () => {
    const issues = joint(
      jointed(
        [
          ["1", "L.1", "Rosso", "1.5"],
          ["2", "L.2", "Nero", "1.5"],
        ],
        [["1", "R.1", "Verde", "1.5"]],
      ),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe("warning");
    expect(issues[0]?.target).toEqual({ type: "node", id: "y" });
  });

  it("reports each direction on its own", () => {
    const issues = joint(jointed([["1", "L.1", "Rosso", "1.5"]], [["2", "R.2", "Verde", "1.5"]]));
    expect(issues).toHaveLength(2);
  });

  it("keeps quiet on connectors that are not mated at all", () => {
    const doc = docWith(
      ["L", "X", "Y", "R"],
      [
        { id: "tx", node: "x", title: "X", rows: [["1", "L.1", "Rosso", "1.5"]] },
        { id: "ty", node: "y", title: "Y", rows: [["2", "R.2", "Verde", "1.5"]] },
      ],
    );
    expect(joint(doc)).toHaveLength(0);
  });
});

describe("wire and typed connector issue locations", () => {
  it("groups only the ambiguous declarations in the selected table", () => {
    const doc = docWith(
      ["A", "B"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["9", "", "", ""],
            ["1", "B.1", "red", "0.5"],
            ["8", "", "", ""],
            ["1", "B.1", "red", "0.5"],
          ],
        },
        {
          id: "tb",
          node: "b",
          title: "B",
          rows: [
            ["1", "A.1", "red", "0.5"],
            ["1", "A.1", "red", "0.5"],
          ],
        },
      ],
    );
    syncWiringFromTables(doc);
    const issues = validateDoc(doc, t).filter(({ rule }) => rule === "wire-migration");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ target: { type: "table", id: "ta" }, rows: [1, 3] });
  });

  it("groups the flagged colour rows of the existing wire-ends target table", () => {
    const doc = docWith(
      ["A", "B", "C"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "", "Black", ""],
            ["2", "", "Red", ""],
            ["3", "", "Blue", ""],
            ["4", "", "Red", ""],
          ],
        },
        { id: "tb", node: "b", title: "B", rows: [["1", "", "Red", ""]] },
        { id: "tc", node: "c", title: "C", rows: [["1", "", "Red", ""]] },
      ],
    );
    doc.wireEndsWarning = true;
    const issue = validateDoc(doc, t).find(({ rule }) => rule === "wire-ends");
    expect(issue).toMatchObject({ target: { type: "table", id: "ta" }, rows: [1, 3] });
  });

  it("uses the physical wire's own source rows for an invalid manual route", () => {
    const doc = docWith(
      ["A", "B"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["1", "B.1", "red", "1.5"],
            ["1", "B.2", "blue", "1.5"],
          ],
        },
        {
          id: "tb",
          node: "b",
          title: "B",
          rows: [
            ["1", "A.1", "red", "1.5"],
            ["2", "A.1", "blue", "1.5"],
          ],
        },
      ],
    );
    syncWiringFromTables(doc);
    doc.wires!.find(({ color }) => color === "blue")!.manualRoute = [
      { segmentId: "missing", direction: "forward" },
    ];
    const issue = validateDoc(doc, t).find(({ rule }) => rule === "wire-routing");
    expect(issue).toMatchObject({
      message: "validate.wireManualRoute",
      target: { type: "table", id: "ta" },
      rows: [1],
    });
  });

  it.each(["nodeId", "owner", "other endpoint"] as const)(
    "locates a model-only routing failure by %s when there are no source rows",
    (mode) => {
      const doc = docWith(
        ["A", "B"],
        [
          { id: "ta", node: "a", title: "A", rows: [["1", "B.1", "red", "1.5"]] },
          { id: "tb", node: "b", title: "B", rows: [["1", "A.1", "red", "1.5"]] },
        ],
      );
      syncWiringFromTables(doc);
      const wire = doc.wires![0]!;
      delete wire.sources;
      wire.manualRoute = [{ segmentId: "missing", direction: "forward" }];
      const from = doc.contacts!.find(({ id }) => id === wire.from)!;
      if (mode !== "nodeId") delete from.nodeId;
      if (mode === "other endpoint") from.owner = "Missing";
      const issue = validateDoc(doc, t).find(({ rule }) => rule === "wire-routing");
      expect(issue).toMatchObject({
        message: "validate.wireManualRoute",
        target: { type: "node", id: mode === "other endpoint" ? "b" : "a" },
      });
      expect(issue?.rows).toBeUndefined();
    },
  );

  it("locates legacy unreachable wires by their own split destination fields", () => {
    const doc = docWith(
      ["A", "B", "L", "R"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          head: ["Cavity", "Dest", "PIN", "Colour", "Section"],
          rows: [
            ["1", "", "", "", ""],
            ["2", "B", "3", "red", "1.5"],
          ],
        },
        { id: "tb", node: "b", title: "B", rows: [["3", "A.2", "red", "1.5"]] },
      ],
    );
    doc.segments.push(
      { id: "left", a: "a", b: "l", len: "", refs: "" },
      { id: "right", a: "b", b: "r", len: "", refs: "" },
    );
    const issue = validateDoc(doc, t).find(({ rule }) => rule === "wire-routing");
    expect(issue).toMatchObject({
      message: "validate.wireUnreachable",
      target: { type: "table", id: "ta" },
      rows: [1],
    });
  });

  it("selects invalid pin rows and leaves a missing pin as a whole-table issue", () => {
    const doc = docWith(
      ["A"],
      [
        {
          id: "ta",
          node: "a",
          title: "A",
          rows: [
            ["B", "", "", ""],
            ["C", "", "", ""],
            ["C", "", "", ""],
          ],
        },
      ],
    );
    doc.tables[0]!.connectorTypeId = "delphi-15300027";
    const issues = validateDoc(doc, t).filter(({ rule }) => rule === "connector-types");
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({ target: { type: "table", id: "ta" }, rows: [1, 2] });
    expect(issues[1]?.target).toEqual({ type: "table", id: "ta" });
    expect(issues[1]?.rows).toBeUndefined();
  });
});

describe("colours across a joint", () => {
  /**
   * A and B wired to each other, with the two halves of the harness plugged
   * together in the middle:
   *
   *   A --- X  ||  Y --- B
   */
  const through = (mated: boolean, aColor: string, bColor: string): HarnessDoc => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "x", x: 100, y: 0, kind: "connector", name: "X" },
        { id: "y", x: 200, y: 0, kind: "connector", name: "Y" },
        { id: "b", x: 300, y: 0, kind: "connector", name: "B" },
      ],
      segments: [
        { id: "sa", a: "a", b: "x", len: "300 mm" },
        { id: "sb", a: "y", b: "b", len: "400 mm" },
      ],
      tables: [
        {
          id: "ta",
          node: "a",
          x: 0,
          y: 0,
          kind: "table",
          head: CAV_HEAD,
          rows: [["1", "B.1", aColor, "1.5"]],
        },
        {
          id: "tb",
          node: "b",
          x: 0,
          y: 0,
          kind: "table",
          head: CAV_HEAD,
          rows: [["1", "A.1", bColor, "1.5"]],
        },
      ],
    });
    if (mated) {
      doc.nodes.find((n) => n.id === "x")!.mate = "y";
      doc.nodes.find((n) => n.id === "y")!.mate = "x";
    }
    return normalizeDoc(doc);
  };

  const colourIssues = (doc: HarnessDoc): Issue[] =>
    validateDoc(doc, t).filter((i) => i.message.startsWith("validate.colorMismatch"));

  it("complains when one wire is given two colours", () => {
    expect(colourIssues(through(false, "Rosso", "Verde"))).toHaveLength(1);
  });

  it("says nothing when a joint makes them two wires", () => {
    // the whole point of a joint: what arrives and what leaves are two wires,
    // and two wires meeting at one are very often two different colours
    expect(colourIssues(through(true, "Rosso", "Verde"))).toHaveLength(0);
  });

  it("still says nothing when they happen to agree", () => {
    expect(colourIssues(through(true, "Rosso", "Rosso"))).toHaveLength(0);
    expect(colourIssues(through(false, "Rosso", "Rosso"))).toHaveLength(0);
  });
});

describe("the names of tables", () => {
  const issuesOf = (doc: HarnessDoc): string[] =>
    validateDoc(doc, t)
      .filter((i) => i.rule === "drawing-hygiene")
      .map((i) => i.message);

  it("flags a connector's table whose title no longer starts with the connector's name", () => {
    const doc = docWith(["C1"], [{ id: "t1", node: "c1", title: "Fuel pump", rows: [["1", "", "", ""]] }]);
    expect(issuesOf(doc)).toEqual(["validate.titleWithoutName"]);
  });

  it("flags two plain tables with one name, and no cavity table twice over", () => {
    const doc = docWith(["C1"], [{ id: "t1", node: "c1", title: "C1 plug", rows: [["1", "", "", ""]] }]);
    for (const id of ["n1", "n2"]) {
      doc.tables.push({
        id,
        x: 0,
        y: 0,
        kind: "table",
        title: "Notes",
        head: ["N", "Text"],
        rows: [["1", "x"]],
      });
    }
    expect(issuesOf(doc)).toEqual(["validate.duplicateTitle"]);
  });
});

describe("cross-references inside one table", () => {
  const same = (rows: string[][]): HarnessDoc =>
    docWith(["C1"], [{ id: "tc", node: "c1", title: "C1", rows }]);

  it("accepts a back reference between two cavities of the same connector", () => {
    const doc = same([
      ["30", "C1.86", "", ""],
      ["86", "C1.30", "", ""],
      ["85", "", "", ""],
    ]);
    expect(validateDoc(doc, t).filter(({ rule }) => rule === "cross-references")).toEqual([]);
  });

  it("reports a same-table back reference that points at another cavity", () => {
    const doc = same([
      ["30", "C1.86", "", ""],
      ["86", "C1.85", "", ""],
      ["85", "", "", ""],
    ]);
    expect(messages(errors(validateDoc(doc, t)))).toContain("validate.crossMismatch");
  });
});
