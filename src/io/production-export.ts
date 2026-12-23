import type { AppContext } from "@/app/context";
import { desktopBridge } from "@/app/desktop";
import type { ProductionReportId, ProductionReportSet } from "@/core/production-types";

export { productionReportPayload } from "@/production/production-payload";

export type ProductionExportFormat = "pdf" | "xlsx" | "csv" | "svg";

export async function exportProductionReport(
  app: AppContext,
  data: ProductionReportSet,
  format: ProductionExportFormat,
  reportId?: ProductionReportId,
): Promise<void> {
  const bridge = desktopBridge?.production;
  if (!bridge) {
    app.toast.error(app.t("production.export.desktopRequired"));
    return;
  }
  try {
    const result = await bridge.exportReport({ data, format, ...(reportId !== undefined && { reportId }) });
    if (!result.ok) throw new Error(result.message);
    if (result.value === "done") app.toast.show(app.t("toast.exported"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    app.toast.error(app.t("production.export.failed", { error: message }));
  }
}
