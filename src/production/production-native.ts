import { getLocale, setLocale, t } from "@/i18n";
import { buildRevisionComparison, loadRevisionSnapshot } from "@/core/production-revision";
import type { ProductionReportSet } from "@/core/production-types";
import { productionReportPayload } from "./production-payload";

/** Rebuild the release from the verified JSON and its actual approved parent. */
export function buildTrustedReleaseReports(
  snapshotText: string,
  parentText: string | undefined,
  locale: string,
): ProductionReportSet {
  const previousLocale = getLocale();
  try {
    setLocale("en");
    setLocale(locale);
    const snapshot = loadRevisionSnapshot(JSON.parse(snapshotText));
    const data = productionReportPayload(snapshot, t, locale);
    if (parentText !== undefined) {
      const parent = loadRevisionSnapshot(JSON.parse(parentText));
      data.reports.push(buildRevisionComparison(parent, snapshot, t));
    }
    return data;
  } finally {
    setLocale(previousLocale);
  }
}
