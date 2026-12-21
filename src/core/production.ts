import type { Translate } from "@/i18n";
import { buildBomReport } from "./production-bom";
import { buildCrimpReport } from "./production-crimp";
import { buildMarkingReport } from "./production-marking";
import { buildContinuityReport } from "./production-continuity";
import { buildAssemblyReport } from "./production-assembly";
import { equipmentForWire } from "./equipment";
import { productionIssue } from "./production-settings";
import type { ProductionIssue, ProductionReportSet } from "./production-types";
import type { HarnessDoc } from "./types";
import { validateDoc } from "./validate";

/** The same report set drives previews, draft exports and the approved package. */
export function buildProductionReports(doc: HarnessDoc, t: Translate, locale: string): ProductionReportSet {
  const reports = [
    buildBomReport(doc, t),
    buildCrimpReport(doc, t),
    buildMarkingReport(doc, t),
    buildContinuityReport(doc, t),
    buildAssemblyReport(doc, t),
  ];
  const issues: ProductionIssue[] = validateDoc(doc, t, true).map((issue) => ({
    code: `validation.${issue.rule}`,
    message: issue.message,
    ...(issue.target ? { target: issue.target } : {}),
    blocking: issue.severity === "error",
  }));
  if (!doc.wires?.length) issues.push(productionIssue(t, "noWires"));
  if (!doc.meta.partNumber.trim()) issues.push(productionIssue(t, "missingPartNumber"));
  if (!doc.meta.title.trim()) issues.push(productionIssue(t, "missingTitle", undefined, undefined, false));
  if (!doc.meta.revision.trim()) issues.push(productionIssue(t, "missingRevision"));
  // An implicit zero allowance is sufficient for a draft calculation, but an approved
  // production cut must have explicitly entered allowances (including a deliberate zero).
  for (const wire of doc.wires ?? []) {
    if (equipmentForWire(doc, wire.id)) continue;
    if (
      !wire.cutSettings ||
      ![wire.cutSettings.startMm, wire.cutSettings.endMm, wire.cutSettings.extraMm].every(
        (value) => Number.isFinite(value) && value >= 0,
      )
    ) {
      issues.push(productionIssue(t, "missingCutSettings", wire.label || wire.id));
    }
  }
  return {
    title: doc.meta.title,
    partNumber: doc.meta.partNumber,
    revision: doc.meta.revision,
    locale,
    status: doc.revisionInfo?.release ? "approved" : "draft",
    reports,
    issues: [...issues, ...reports.flatMap((report) => report.issues)],
  };
}
