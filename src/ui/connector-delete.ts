import type { AppContext } from "@/app/context";
import { findNode, tableForNode } from "@/core/doc";
import { connectionCount, deleteConnector, detachConnector } from "@/core/rewire";

/** Use the same confirmation and model operations from the sheet and schematic. */
export async function deleteConnectorFlow(
  app: AppContext,
  name: string,
  nodeId?: string,
  splice = false,
  hasTable = nodeId !== undefined && !!tableForNode(app.doc, nodeId),
): Promise<void> {
  const { store, t } = app;
  const opened = app.doc;
  const historyPosition = store.historyPosition;
  const node = nodeId ? findNode(opened, nodeId) : undefined;
  const wires = connectionCount(opened, name, nodeId);
  const title = t(splice ? "dialog.deleteSplice.title" : "dialog.deleteConnector.title", { name });
  let choice: "detach" | "delete" | null;
  if (node?.kind === "connector" && !splice) {
    choice = await app.dialogs.choose({
      title,
      body: t("dialog.deleteConnector.choiceBody"),
      choices: [
        { label: t("dialog.deleteConnector.detach"), value: "detach" },
        { label: t("dialog.deleteConnector.deleteAll"), value: "delete" },
      ],
    });
  } else {
    const accepted = await app.dialogs.confirm({
      title,
      body: t(
        hasTable
          ? wires === 0
            ? "dialog.deleteConnector.body"
            : wires === 1
              ? "dialog.deleteConnector.bodyWire"
              : "dialog.deleteConnector.bodyWires"
          : wires === 0
            ? "dialog.deleteConnector.bodyNoTable"
            : wires === 1
              ? "dialog.deleteConnector.bodyNoTableWire"
              : "dialog.deleteConnector.bodyNoTableWires",
        { name, n: wires },
      ),
      confirmLabel: t("props.delete"),
      danger: true,
    });
    choice = accepted ? "delete" : null;
  }
  if (!choice) return;
  if (app.doc !== opened || store.historyPosition !== historyPosition) {
    app.toast.error(t("dialog.deleteConnector.stale"));
    return;
  }
  const changed = store.edit(
    (doc) => {
      if (choice === "detach") detachConnector(doc, name, nodeId);
      else deleteConnector(doc, name, nodeId);
    },
    choice === "detach" ? "detach-connector" : "delete-connector",
  );
  if (!changed) return;
  store.select(null);
  app.schematic.focusedWire = null;
  app.schematic.requestRedraw();
}
