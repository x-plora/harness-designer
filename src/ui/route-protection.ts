import type { AppContext } from "@/app/context";
import { protectedRouteSegments, ROUTE_PROTECTION_CATALOGUE, setRouteProtection } from "@/core/protection";
import type { Segment } from "@/core/types";
import { openDialog } from "./dialogs";

const snapshot = (segments: readonly Segment[]): string =>
  JSON.stringify(segments.map(({ id, a, b, protection }) => [id, a, b, protection ?? []]));

export async function openRouteProtection(app: AppContext, segmentId: string): Promise<void> {
  const { t, store } = app;
  const opened = app.doc;
  const route = protectedRouteSegments(opened, segmentId);
  if (!route.length) {
    app.toast.error(t("routeProtection.stale"));
    return;
  }
  const before = snapshot(route);
  const materials = new Map(
    ROUTE_PROTECTION_CATALOGUE.map(({ id, kind, partNumber }) => [
      id,
      kind === "tape" ? t("routeProtection.tape") : t("routeProtection.conduit", { partNumber }),
    ]),
  );
  const layerSets = new Map<string, readonly string[]>();
  for (const { protection = [] } of route) {
    layerSets.set(JSON.stringify(protection), protection);
    for (const id of protection) {
      if (!materials.has(id)) materials.set(id, t("routeProtection.unknown", { id }));
    }
  }
  const mixed = layerSets.size > 1;
  let draft = mixed ? undefined : [...(route[0]?.protection ?? [])];

  const result = await openDialog<string[] | null>({
    title: t("routeProtection.title"),
    scrollBody: true,
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => draft !== undefined && draft.every((id) => materials.has(id)),
    confirmValue: () => draft ?? null,
    cancelValue: () => null,
    fillBody: (body) => {
      const intro = document.createElement("p");
      intro.textContent = t("routeProtection.body");
      body.append(intro);

      const rows = document.createElement("div");
      rows.className = "route-protection__layers";
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn btn--small";
      add.textContent = t("routeProtection.add");

      function selectField(select: HTMLSelectElement, text: string): HTMLLabelElement {
        const label = document.createElement("label");
        label.className = "field";
        const caption = document.createElement("span");
        caption.className = "field__label";
        caption.textContent = text;
        label.append(caption, select);
        // Enter inside a native select is for choosing its option.
        select.addEventListener("keydown", (event) => {
          if (event.key === "Enter") event.stopPropagation();
        });
        return label;
      }

      function draw(): HTMLSelectElement[] {
        rows.replaceChildren();
        add.hidden = draft === undefined;
        const selects: HTMLSelectElement[] = [];
        draft?.forEach((id, index) => {
          const number = index + 1;
          const row = document.createElement("div");
          row.className = "route-protection__layer";
          const select = document.createElement("select");
          const placeholder = new Option(t("catalog.choose"), "");
          placeholder.disabled = true;
          select.add(placeholder);
          for (const [option, label] of materials) select.add(new Option(label, option));
          select.value = id;
          select.addEventListener("change", () => {
            if (draft) draft[index] = select.value;
          });
          selects.push(select);

          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "btn btn--small";
          remove.textContent = t("routeProtection.remove", { number });
          remove.addEventListener("click", () => {
            draft?.splice(index, 1);
            const remaining = draw();
            (remaining[index] ?? remaining.at(-1) ?? add).focus();
            rows.dispatchEvent(new Event("change", { bubbles: true }));
          });
          row.append(selectField(select, t("routeProtection.layer", { number })), remove);
          rows.append(row);
        });
        return selects;
      }

      add.addEventListener("click", () => {
        draft?.push("");
        draw().at(-1)?.focus();
        rows.dispatchEvent(new Event("change", { bubbles: true }));
      });

      let start: HTMLSelectElement | undefined;
      if (mixed) {
        const note = document.createElement("p");
        note.id = `${body.id}-mixed`;
        note.textContent = t("routeProtection.mixed");
        start = document.createElement("select");
        start.setAttribute("aria-describedby", note.id);
        const placeholder = new Option(t("catalog.choose"), "");
        placeholder.disabled = true;
        start.add(placeholder);
        layerSets.set("[]", []);
        for (const [key, layers] of layerSets) {
          const label = layers.map((id) => materials.get(id)).join(" → ") || t("catalog.none");
          start.add(new Option(label, key));
        }
        const picker = start;
        picker.addEventListener("change", () => {
          const layers = layerSets.get(picker.value);
          if (!layers) return;
          draft = [...layers];
          draw();
        });
        body.append(note, selectField(start, t("routeProtection.startLayers")));
      }

      body.append(rows, add);
      const firstLayer = draw()[0];
      return start ?? firstLayer ?? add;
    },
  });

  if (result === null) return;
  if (app.doc !== opened || snapshot(protectedRouteSegments(opened, segmentId)) !== before) {
    app.toast.error(t("routeProtection.stale"));
    return;
  }
  store.edit((doc) => void setRouteProtection(doc, segmentId, result), "route-protection");
}
