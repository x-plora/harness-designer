import type { AppContext } from "@/app/context";
import { componentName, documentComponentLabel } from "@/core/component-library";
import { connectorInsulatorProduct } from "@/core/connector-end-protection";
import { buildProtectionSpecification } from "@/core/protection-specification";
import type { HNode, HarnessDoc } from "@/core/types";
import { csvRows } from "@/core/wirelist";
import { documentFileName, downloadBlob } from "./file";

/** Drop floating-point arithmetic noise while keeping decimal values reusable from the CSV. */
function quantityCell(quantity: number | null): string {
  return quantity === null ? "" : String(Number(quantity.toPrecision(15)));
}

function nodeLabel(node: HNode | undefined, id: string, showPosition: boolean): string {
  if (!node) return id;
  const name = node.name.trim();
  const position = `(${node.x}, ${node.y})`;
  if (!name) return position;
  return showPosition ? `${name} ${position}` : name;
}

/** Endpoint descriptions remain useful when a branch has no name on the sheet. */
function describeSegments(doc: HarnessDoc): (id: string) => string {
  const segments = new Map(doc.segments.map((segment) => [segment.id, segment]));
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  return (id) => {
    const segment = segments.get(id);
    if (!segment) return id;
    const a = nodes.get(segment.a);
    const b = nodes.get(segment.b);
    const showPosition = a !== undefined && a.name.trim() === b?.name.trim();
    return `${nodeLabel(a, segment.a, showPosition)} → ${nodeLabel(b, segment.b, showPosition)} [${id}]`;
  };
}

export function exportProtectionSpecification(app: AppContext): void {
  const { doc, t } = app;
  const specification = buildProtectionSpecification(doc);
  if (!specification.length) {
    app.toast.error(t("protectionSpec.csv.empty"));
    return;
  }

  const headings = [
    t("protectionSpec.csv.material"),
    t("protectionSpec.csv.partNumber"),
    t("protectionSpec.csv.unit"),
    t("protectionSpec.csv.quantity"),
    t("protectionSpec.csv.knownQuantity"),
    t("protectionSpec.csv.status"),
    t("protectionSpec.csv.missingSegments"),
  ];
  const describeSegment = describeSegments(doc);
  const rows = specification.map((row) => {
    let kindKey = `protectionSpec.kind.${row.kind}`;
    if (row.kind === "heat-shrink") {
      kindKey =
        row.productId === "heat-shrink:terminal"
          ? "protectionSpec.kind.heatShrinkTerminal"
          : "protectionSpec.kind.heatShrinkWire";
    }
    let kind = t(kindKey);
    if (row.heatShrinkProductId) {
      const name = row.statuses.includes("unknownPart")
        ? t("protectionSpec.kind.unknown")
        : (documentComponentLabel(doc.components, row.heatShrinkProductId, "heat-shrink", "name") ??
          componentName(row.heatShrinkProductId));
      const scope = t(
        row.productId.endsWith(":terminal") ? "connectorEnd.wholeTerminal" : "connectorEnd.selectedWires",
      );
      kind = `${name} · ${scope}`;
    }
    // Keep references for unknown entries and insulators with no published part number.
    let reference =
      !row.partNumber && row.statuses.includes("unknownPart")
        ? (row.heatShrinkProductId ?? row.productId)
        : "";
    if (row.kind === "insulator" && !row.partNumber) {
      reference = connectorInsulatorProduct(doc, row.productId)?.terminalId ?? reference;
    }
    const material = reference ? `${kind} (${reference})` : kind;
    const status = row.statuses.length
      ? row.statuses.map((item) => t(`protectionSpec.status.${item}`)).join(", ")
      : t("protectionSpec.status.complete");
    return [
      material,
      row.partNumber ?? "",
      t(`protectionSpec.unit.${row.unit}`),
      quantityCell(row.quantity),
      row.quantity === null && row.knownQuantity > 0 ? quantityCell(row.knownQuantity) : "",
      status,
      row.missingSegmentIds?.map(describeSegment).join("; ") ?? "",
    ];
  });
  const blob = new Blob([csvRows(headings, rows)], { type: "text/csv;charset=utf-8" });
  downloadBlob(blob, `${documentFileName(doc, "")}-protection.csv`);
  app.toast.show(t("toast.exported"));
}
