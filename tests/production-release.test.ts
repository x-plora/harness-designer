import { describe, expect, it } from "vitest";
import { t } from "@/i18n";
import { emptyDoc, normalizeDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { buildProductionReports } from "@/core/production";
import { buildTrustedReleaseReports } from "@/production/production-native";
import { productionReportPayload } from "@/production/production-payload";
import { serializeDoc } from "@/io/file";
import {
  buildRevisionComparison,
  draftFromRevision,
  loadRevisionSnapshot,
  prepareReleaseSnapshot,
} from "@/core/production-revision";
import { completeProductionHarness } from "./fixtures/production-harness";

describe("integrated production release", () => {
  it("creates five complete reports and reproduces them from an independently opened revision", async () => {
    const doc = completeProductionHarness();
    const draft = buildProductionReports(doc, t, "en");
    expect(draft.reports.map(({ id }) => id)).toEqual(["bom", "crimp", "marking", "continuity", "assembly"]);
    expect(draft.issues.filter(({ blocking }) => blocking)).toEqual([]);
    const release = await prepareReleaseSnapshot(doc, "A", "QA", "en");
    const loaded = loadRevisionSnapshot(JSON.parse(release.text));
    const approved = buildProductionReports(loaded, t, "en");
    expect(approved.status).toBe("approved");
    expect(approved.issues.filter(({ blocking }) => blocking)).toEqual([]);
    expect(approved.reports).toEqual(draft.reports);
    expect(buildTrustedReleaseReports(release.text, undefined, "en")).toEqual(
      productionReportPayload(loaded, t, "en"),
    );
    const store = new Store();
    store.load(JSON.parse(release.text));
    expect(store.readOnly).toBe(true);
    expect(
      store.edit((working) => {
        working.wires![0]!.color = "BK";
      }),
    ).toBe(false);
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(JSON.parse(release.text));
    const next = draftFromRevision(loaded, "B");
    expect(next.revisionInfo?.parentId).toBe(release.doc.revisionInfo?.release?.id);
    expect(
      buildRevisionComparison(loaded, next, t).tables.flatMap(({ rows }) => rows).length,
    ).toBeGreaterThan(0);
    const second = await prepareReleaseSnapshot(next, "B", "QA", "en");
    const comparison = buildTrustedReleaseReports(second.text, release.text, "en").reports.at(-1);
    expect(comparison).toEqual(
      buildRevisionComparison(loaded, loadRevisionSnapshot(JSON.parse(second.text)), t),
    );
  });

  it("blocks release for stale engineering data and explicit invalid label settings", () => {
    const store = new Store();
    store.load(completeProductionHarness());
    store.edit((doc) => {
      delete doc.wires![0]!.cutSettings;
      doc.production!.labels = {
        paperWidthMm: 210,
        paperHeightMm: 297,
        widthMm: 0,
        heightMm: 20,
        marginMm: 5,
        gapMm: 2,
        fields: ["id"],
      };
      doc.production!.extraMaterials = [
        { id: "incorrect", componentId: "test-seal", componentType: "accessory", quantity: -2 },
      ];
    });
    const reopened = normalizeDoc(JSON.parse(serializeDoc(store.doc)));
    const issues = buildProductionReports(reopened, t, "en").issues.filter(({ blocking }) => blocking);
    expect(issues.map(({ code }) => code)).toContain("missingCutSettings");
    expect(issues.map(({ code }) => code)).toContain("labelDimensions");
    expect(issues.map(({ code }) => code)).toContain("bomInvalidQuantity");
    expect(buildProductionReports(emptyDoc(), t, "en").issues.some(({ blocking }) => blocking)).toBe(true);
  });

  it.each([
    [1, "BK"],
    [2, "0.75"],
    [3, "GXL"],
    [5, ""],
  ] as const)("blocks inconsistent mirror data in column %s", (column, value) => {
    const store = new Store();
    store.load(completeProductionHarness());
    store.edit((doc) => {
      doc.tables.find(({ id }) => id === "t2")!.rows[0]![column] = value;
    });
    const issues = buildProductionReports(store.doc, t, "en").issues;
    expect(issues.some(({ code, blocking }) => code === "validation.cross-references" && blocking)).toBe(
      true,
    );
  });

  it("recalculates blockers from an incomplete snapshot with a valid checksum", async () => {
    const store = new Store();
    store.load(completeProductionHarness());
    store.edit((doc) => {
      delete doc.wires![0]!.cutSettings;
    });
    const release = await prepareReleaseSnapshot(store.doc, "A", "QA", "en");
    expect(buildTrustedReleaseReports(release.text, undefined, "en").issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "missingCutSettings", blocking: true })]),
    );
  });
});
