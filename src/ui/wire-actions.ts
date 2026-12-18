import type { AppContext } from "@/app/context";
import { removePhysicalWire } from "@/core/wire-edit";

/** Confirm a deletion and remove all selected wires in one undoable edit. */
export async function deleteWiresFlow(
  app: AppContext,
  ids: readonly string[],
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  const { store, t } = app;
  const opened = app.doc;
  const selected = new Set(ids);
  const wires = opened.wires?.filter((wire) => selected.has(wire.id)) ?? [];
  if (!wires.length) return false;
  const before = JSON.stringify(wires);
  const accepted = await app.dialogs.confirm({
    title: t("wire.editor.deleteTitle"),
    body: t("wire.editor.deleteBody", { n: wires.length }),
    danger: true,
  });
  if (!accepted || !isCurrent() || app.doc !== opened) return false;
  if (JSON.stringify(app.doc.wires?.filter((wire) => selected.has(wire.id)) ?? []) !== before) {
    return false;
  }
  return store.edit((doc) => {
    for (const { id } of wires) removePhysicalWire(doc, id);
  }, "delete-wire");
}
