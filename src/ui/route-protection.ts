import type { AppContext } from "@/app/context";
import { findNode, findSegment } from "@/core/doc";
import {
  protectedRouteSegments,
  ROUTE_PROTECTION_CATALOGUE,
  routeProtectionMergeState,
  setRouteProtection,
} from "@/core/protection";
import type { RouteProtectionMergeGroup, RouteProtectionSplitChoice } from "@/core/protection";
import type { HarnessDoc, Segment } from "@/core/types";
import type { Translate } from "@/i18n";
import { openDialog } from "./dialogs";

export const protectionSnapshot = (segments: readonly Segment[]): string =>
  JSON.stringify(segments.map(({ id, a, b, protection }) => [id, a, b, protection ?? []]));

export async function openRouteProtection(app: AppContext, segmentId: string): Promise<void> {
  const { t, store } = app;
  const opened = app.doc;
  const route = protectedRouteSegments(opened, segmentId);
  if (!route.length) {
    app.toast.error(t("routeProtection.stale"));
    return;
  }
  const before = protectionSnapshot(route);
  const stacks = route.map(({ protection }) => protection ?? []);
  const mixed = new Set(stacks.map((layers) => JSON.stringify(layers))).size > 1;
  const result = await chooseProtectionLayers(t, stacks, {
    title: t("routeProtection.title"),
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    ...(mixed && {
      start: { label: t("routeProtection.startLayers"), note: t("routeProtection.mixed") },
    }),
  });

  if (result === null) return;
  if (app.doc !== opened || protectionSnapshot(protectedRouteSegments(opened, segmentId)) !== before) {
    app.toast.error(t("routeProtection.stale"));
    return;
  }
  store.edit((doc) => void setRouteProtection(doc, segmentId, result), "route-protection");
}

function endpointLabels(doc: HarnessDoc, endpoints: readonly string[]): string[] {
  const nodes = endpoints.map((id) => findNode(doc, id));
  return nodes.map((node, index) => {
    if (!node) return endpoints[index]!;
    const name = node.name.trim();
    const position = `(${node.x}, ${node.y})`;
    if (!name) return position;
    return nodes.some((other) => other !== node && other?.name.trim() === name)
      ? `${name} ${position}`
      : name;
  });
}

export function chooseSplitProtection(
  app: AppContext,
  state: { a: string; b: string; closed: boolean },
  segmentId: string,
): Promise<RouteProtectionSplitChoice | null> {
  const { t } = app;
  const choices: { label: string; value: RouteProtectionSplitChoice }[] = [
    { label: t("routeProtection.splitBoth"), value: "both" },
  ];
  if (!state.closed) {
    let [a, b] = endpointLabels(app.doc, [state.a, state.b]);
    if (a === b) {
      const segment = findSegment(app.doc, segmentId);
      if (segment) [a, b] = endpointLabels(app.doc, [segment.a, segment.b]);
    }
    const sideLabel = (side: "A" | "B", end: string): string =>
      a === b
        ? t("routeProtection.splitSideDirection", { side, end })
        : t("routeProtection.splitSide", { end });
    choices.push(
      { label: sideLabel("A", a ?? state.a), value: "a" },
      { label: sideLabel("B", b ?? state.b), value: "b" },
    );
  }
  return app.dialogs.choose({
    title: t("routeProtection.splitTitle"),
    body: t(state.closed ? "routeProtection.splitClosed" : "routeProtection.splitBody"),
    choices,
  });
}

function mergeGroupEndpoints(
  doc: HarnessDoc,
  group: RouteProtectionMergeGroup,
  ids: readonly string[],
): string {
  const segmentIds = new Set(group.segmentIds);
  const mergedIds = new Set(ids);
  const degree = new Map<string, number>();
  for (const { id, a, b } of doc.segments) {
    if (!segmentIds.has(id)) continue;
    for (const end of [a, b]) {
      if (!mergedIds.has(end)) degree.set(end, (degree.get(end) ?? 0) + 1);
    }
  }
  const terminals = [...degree].filter(([, count]) => count === 1).map(([id]) => id);
  return endpointLabels(doc, terminals.length ? terminals : [...degree.keys()]).join(" · ");
}

type MergeState = NonNullable<ReturnType<typeof routeProtectionMergeState>>;

export async function chooseMergeProtection(
  app: AppContext,
  ids: readonly string[],
  intoId: string,
  state: MergeState,
): Promise<{ choices: ReadonlyMap<string, readonly string[]>; stillCurrent: () => boolean } | null> {
  const { t } = app;
  const opened = app.doc;
  const signature = (current: MergeState | null): string => {
    const segmentIds = new Set(current?.groups.flatMap(({ segmentIds }) => segmentIds));
    return JSON.stringify([
      current,
      protectionSnapshot(opened.segments.filter(({ id }) => segmentIds.has(id))),
      ids.map((id) => findNode(opened, id)),
      current?.groups.map((group) => mergeGroupEndpoints(opened, group, ids)),
    ]);
  };
  const before = signature(state);
  const stillCurrent = (): boolean =>
    app.doc === opened && signature(routeProtectionMergeState(opened, ids, intoId)) === before;
  const choices = new Map<string, readonly string[]>();
  const total = state.groups.length;
  for (const [index, group] of state.groups.entries()) {
    const progress = total > 1 ? t("routeProtection.mergeGroup", { number: index + 1, total }) : "";
    const detail = [progress, mergeGroupEndpoints(opened, group, ids)].filter(Boolean).join(" · ");
    const layers = await chooseMergedProtection(t, group.stacks, detail);
    if (layers === null) return null;
    if (!stillCurrent()) {
      app.toast.error(t("routeProtection.stale"));
      return null;
    }
    choices.set(group.id, layers);
  }
  return { choices, stillCurrent };
}

function chooseMergedProtection(
  t: Translate,
  stacks: readonly (readonly string[])[],
  detail: string,
): Promise<string[] | null> {
  return chooseProtectionLayers(t, stacks, {
    title: t("routeProtection.mergeTitle"),
    confirmLabel: t("routeProtection.mergeConfirm"),
    cancelLabel: t("routeProtection.mergeKeepSeparate"),
    detail,
    start: {
      label: t("routeProtection.mergeLayers"),
      note: t("routeProtection.mergeBody"),
      newLabel: t("routeProtection.mergeNew"),
    },
  });
}

interface LayerChoiceOptions {
  title: string;
  confirmLabel: string;
  cancelLabel: string;
  detail?: string;
  start?: { label: string; note: string; newLabel?: string };
}

function chooseProtectionLayers(
  t: Translate,
  stacks: readonly (readonly string[])[],
  options: LayerChoiceOptions,
): Promise<string[] | null> {
  const materials = new Map(
    ROUTE_PROTECTION_CATALOGUE.map(({ id, kind, partNumber }) => [
      id,
      kind === "tape" ? t("routeProtection.tape") : t("routeProtection.conduit", { partNumber }),
    ]),
  );
  const layerSets = new Map<string, readonly string[]>();
  for (const stack of stacks) {
    layerSets.set(JSON.stringify(stack), stack);
    for (const id of stack) {
      if (!materials.has(id)) materials.set(id, t("routeProtection.unknown", { id }));
    }
  }
  let draft = options.start ? undefined : [...(stacks[0] ?? [])];

  return openDialog<string[] | null>({
    title: options.title,
    scrollBody: true,
    confirmLabel: options.confirmLabel,
    cancelLabel: options.cancelLabel,
    canConfirm: () => draft !== undefined && draft.every((id) => materials.has(id)),
    confirmValue: () => draft ?? null,
    cancelValue: () => null,
    fillBody: (body) => {
      const describedBy: string[] = [];
      if (options.detail) {
        const detail = document.createElement("p");
        detail.id = `${body.id}-detail`;
        detail.textContent = options.detail;
        body.append(detail);
        describedBy.push(detail.id);
      }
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
      if (options.start) {
        const note = document.createElement("p");
        note.id = `${body.id}-note`;
        note.textContent = options.start.note;
        describedBy.push(note.id);
        start = document.createElement("select");
        start.setAttribute("aria-describedby", describedBy.join(" "));
        const placeholder = new Option(t("catalog.choose"), "");
        placeholder.disabled = true;
        start.add(placeholder);
        if (!options.start.newLabel) layerSets.set("[]", []);
        for (const [key, layers] of layerSets) {
          const label = layers.map((id) => materials.get(id)).join(" → ") || t("catalog.none");
          start.add(new Option(label, key));
        }
        if (options.start.newLabel) {
          start.add(new Option(options.start.newLabel, "new"));
          layerSets.set("new", []);
        }
        const picker = start;
        picker.addEventListener("change", () => {
          const layers = layerSets.get(picker.value);
          if (!layers) return;
          draft = [...layers];
          draw();
        });
        body.append(note, selectField(start, options.start.label));
      }

      body.append(rows, add);
      const firstLayer = draw()[0];
      return start ?? firstLayer ?? add;
    },
  });
}
