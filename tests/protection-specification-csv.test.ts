import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { componentName } from "@/core/component-library";
import { normalizeDoc } from "@/core/doc";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { parseCsv } from "@/core/wirelist";
import { en } from "@/i18n/en";
import type { Translate } from "@/i18n";
import { downloadBlob } from "@/io/file";
import { exportProtectionSpecification } from "@/io/protection-specification";

vi.mock("@/core/protection-specification", () => ({ buildProtectionSpecification: vi.fn() }));
vi.mock("@/io/file", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/io/file")>()),
  downloadBlob: vi.fn(),
}));

function context() {
  const toast = { show: vi.fn(), error: vi.fn() };
  const doc = normalizeDoc({
    meta: { partNumber: "Bundle 42" },
    nodes: [
      { id: "connector", kind: "connector", name: "J1", x: 0, y: 0 },
      { id: "bend", kind: "junction", x: 60, y: 80 },
    ],
    segments: [{ id: "seg7", a: "connector", b: "bend" }],
  });
  const t: Translate = (key) => en[key as keyof typeof en] ?? key;
  return { doc, toast, app: { doc, t, toast } as unknown as AppContext };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("protection specification CSV", () => {
  it("writes final quantities and partial subtotals in separate columns", async () => {
    const { app, doc, toast } = context();
    vi.mocked(buildProtectionSpecification).mockReturnValue([
      {
        kind: "conduit",
        productId: "4P907",
        partNumber: "4P907",
        unit: "m",
        quantity: 0.1 + 0.2,
        knownQuantity: 0.1 + 0.2,
        statuses: [],
      },
      {
        kind: "tape",
        productId: "tape",
        unit: "m",
        quantity: null,
        knownQuantity: 0.625,
        statuses: ["missingLength", "estimated"],
        missingSegmentIds: ["seg7", "missing-id"],
      },
      {
        kind: "unknown",
        productId: "unlisted;part",
        unit: "piece",
        quantity: null,
        knownQuantity: 0,
        statuses: ["unknownPart"],
      },
      {
        kind: "heat-shrink",
        productId: "heat-shrink:terminal",
        unit: "piece",
        quantity: 1,
        knownQuantity: 1,
        statuses: [],
      },
      {
        kind: "heat-shrink",
        productId: "heat-shrink:wire",
        unit: "piece",
        quantity: 2,
        knownQuantity: 2,
        statuses: [],
      },
      {
        kind: "insulator",
        productId: "G155-insulator",
        unit: "piece",
        quantity: 3,
        knownQuantity: 3,
        statuses: [],
      },
      {
        kind: "insulator",
        productId: "G156-insulator",
        unit: "piece",
        quantity: 4,
        knownQuantity: 4,
        statuses: [],
      },
    ]);

    exportProtectionSpecification(app);

    expect(buildProtectionSpecification).toHaveBeenCalledWith(doc);
    expect(downloadBlob).toHaveBeenCalledOnce();
    const [blob, fileName] = vi.mocked(downloadBlob).mock.calls[0]!;
    expect(fileName).toBe("Bundle 42-protection.csv");
    expect(blob.type).toBe("text/csv;charset=utf-8");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(parseCsv(await blob.text(), ";", true)).toEqual([
      ["Material", "Part number", "Unit", "Quantity", "Known subtotal", "Status", "Segments missing length"],
      ["Corrugated conduit", "4P907", "m", "0.3", "", "Calculated", ""],
      [
        "Electrical tape",
        "",
        "m",
        "",
        "0.625",
        "Missing length, Estimated",
        "J1 → (60, 80) [seg7]; missing-id",
      ],
      ["Unknown material (unlisted;part)", "", "piece", "", "", "Unknown part", ""],
      ["Heat shrink on terminal", "", "piece", "1", "", "Calculated", ""],
      ["Heat shrink on wire", "", "piece", "2", "", "Calculated", ""],
      ["Terminal insulator (G155)", "", "piece", "3", "", "Calculated", ""],
      ["Terminal insulator (G156)", "", "piece", "4", "", "Calculated", ""],
    ]);
    expect(toast.show).toHaveBeenCalledWith(en["toast.exported"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reports an empty specification without downloading a header-only file", () => {
    const { app, toast } = context();
    vi.mocked(buildProtectionSpecification).mockReturnValue([]);
    exportProtectionSpecification(app);
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(en["protectionSpec.csv.empty"]);
  });

  it("exports both selected heat-shrink types and their application scope without inventing article numbers", async () => {
    const { app } = context();
    vi.mocked(buildProtectionSpecification).mockReturnValue([
      {
        kind: "heat-shrink",
        productId: "heat-shrink-adhesive:terminal",
        heatShrinkProductId: "heat-shrink-adhesive",
        unit: "piece",
        quantity: 1,
        knownQuantity: 1,
        statuses: [],
      },
      {
        kind: "heat-shrink",
        productId: "heat-shrink-unlined:wire",
        heatShrinkProductId: "heat-shrink-unlined",
        unit: "piece",
        quantity: 2,
        knownQuantity: 2,
        statuses: [],
      },
    ]);
    exportProtectionSpecification(app);
    const [blob] = vi.mocked(downloadBlob).mock.calls[0]!;
    const rows = parseCsv(await blob.text(), ";", true);
    expect(rows[1]?.[0]).toContain(componentName("heat-shrink-adhesive"));
    expect(rows[2]?.[0]).toContain(componentName("heat-shrink-unlined"));
    expect(rows[1]?.[0]).not.toEqual(rows[2]?.[0]);
    expect(rows[1]?.slice(1, 4)).toEqual(["", "piece", "1"]);
    expect(rows[2]?.slice(1, 4)).toEqual(["", "piece", "2"]);
  });
});
