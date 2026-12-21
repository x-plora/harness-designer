import type { AppContext } from "@/app/context";
import { componentChoiceLabel } from "@/core/document-components";
import { findNode, findSegment } from "@/core/doc";
import {
  protectedRouteSegments,
  routeProtectionChoices,
  routeProtectionProduct,
  routeProtectionMergeState,
  setRouteProtection,
} from "@/core/protection";
import type { RouteProtectionMergeGroup, RouteProtectionSplitChoice } from "@/core/protection";
import type { HarnessDoc, Segment } from "@/core/types";
import type { Translate } from "@/i18n";
import { artworkUrl, choiceArtwork } from "@/render/component-artwork";
import { componentChoiceVersionLabels } from "./component-choice";
import { openDialog } from "./dialogs";
import { createButton, createSelect, focusWhenReady, getSelectValue } from "./form-controls";
import type { SelectChoice } from "./form-controls";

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
  const result = await chooseProtectionLayers(opened, t, stacks, {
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
    const layers = await chooseMergedProtection(opened, t, group.stacks, detail);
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
  doc: HarnessDoc,
  t: Translate,
  stacks: readonly (readonly string[])[],
  detail: string,
): Promise<string[] | null> {
  return chooseProtectionLayers(doc, t, stacks, {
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

function drawLayerArtwork(doc: HarnessDoc, container: HTMLElement, id: string, t: Translate): void {
  container.replaceChildren();
  const product = routeProtectionProduct(doc, id, true);
  if (!product) return;
  const name = componentChoiceLabel(doc, id, product.kind, "name") ?? id;
  for (const [role, label] of [
    ["preview", name],
    ["side", `${name} · ${t("connectorEnd.sideView")}`],
    ["end", `${name} · ${t("junctionFitting.endView")}`],
  ] as const) {
    const source = choiceArtwork(doc, id, product.kind, role);
    if (!source) continue;
    const image = container.ownerDocument.createElement("img");
    image.src = artworkUrl(source);
    image.alt = label;
    image.title = label;
    container.append(image);
  }
}

function chooseProtectionLayers(
  doc: HarnessDoc,
  t: Translate,
  stacks: readonly (readonly string[])[],
  options: LayerChoiceOptions,
): Promise<string[] | null> {
  const versionLabel = componentChoiceVersionLabels(doc, t);
  const choices = routeProtectionChoices(doc);
  const products = new Map(choices.map((product) => [product.id, product]));
  const materials = new Map(
    choices.map(({ id, kind, partNumber }) => [
      id,
      versionLabel(
        id,
        kind,
        componentChoiceLabel(doc, id, kind, "name") ??
          (kind === "tape" ? t("routeProtection.tape") : t("routeProtection.conduit", { partNumber })),
      ),
    ]),
  );
  const layerSets = new Map<string, readonly string[]>();
  for (const stack of stacks) {
    layerSets.set(JSON.stringify(stack), stack);
    for (const id of stack) {
      if (!materials.has(id)) materials.set(id, t("routeProtection.unknown", { id }));
    }
  }
  const placeholder: SelectChoice = { value: "", label: t("catalog.choose"), disabled: true };
  const materialChoices: SelectChoice[] = [
    placeholder,
    ...Array.from(materials, ([value, label]) => ({
      value,
      label,
      partNumber: products.get(value)?.partNumber,
    })),
  ];
  let draft = options.start ? undefined : [...(stacks[0] ?? [])];

  return openDialog<string[] | null>({
    title: options.title,
    confirmLabel: options.confirmLabel,
    cancelLabel: options.cancelLabel,
    canConfirm: () => draft !== undefined && draft.every((id) => materials.has(id)),
    confirmValue: () => draft ?? null,
    cancelValue: () => null,
    fillBody: (body) => {
      const ownerDocument = body.ownerDocument;
      const describedBy: HTMLElement[] = [];
      if (options.detail) {
        const detail = ownerDocument.createElement("p");
        detail.id = `${body.id}-detail`;
        detail.textContent = options.detail;
        body.append(detail);
        describedBy.push(detail);
      }
      const intro = ownerDocument.createElement("p");
      intro.textContent = t("routeProtection.body");
      body.append(intro);

      const rows = ownerDocument.createElement("div");
      rows.className = "route-protection__layers";
      const add = createButton(t("routeProtection.add"), {}, ownerDocument);

      function draw(): ReturnType<typeof createSelect>[] {
        rows.replaceChildren();
        add.hidden = draft === undefined;
        const selects: ReturnType<typeof createSelect>[] = [];
        draft?.forEach((id, index) => {
          const number = index + 1;
          const row = ownerDocument.createElement("div");
          row.className = "route-protection__layer";
          const select = createSelect(
            materialChoices,
            id,
            { label: t("routeProtection.layer", { number }) },
            ownerDocument,
          );
          select.className = "field";
          const preview = ownerDocument.createElement("div");
          preview.className = "route-protection__preview";
          drawLayerArtwork(doc, preview, id, t);
          select.addEventListener("change", () => {
            const value = getSelectValue(select);
            if (draft) draft[index] = value;
            drawLayerArtwork(doc, preview, value, t);
          });
          selects.push(select);

          const remove = createButton(t("routeProtection.remove", { number }), {}, ownerDocument);
          remove.addEventListener("click", () => {
            draft?.splice(index, 1);
            const remaining = draw();
            void focusWhenReady(remaining[index] ?? remaining.at(-1) ?? add);
            rows.dispatchEvent(
              new ownerDocument.defaultView!.Event("change", { bubbles: true, composed: true }),
            );
          });
          row.append(select, remove, preview);
          rows.append(row);
        });
        return selects;
      }

      add.addEventListener("click", () => {
        draft?.push("");
        void focusWhenReady(draw().at(-1) ?? null);
        rows.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true, composed: true }));
      });

      let start: ReturnType<typeof createSelect> | undefined;
      if (options.start) {
        const note = ownerDocument.createElement("p");
        note.id = `${body.id}-note`;
        note.textContent = options.start.note;
        describedBy.push(note);
        const startChoices: SelectChoice[] = [placeholder];
        if (!options.start.newLabel) layerSets.set("[]", []);
        for (const [key, layers] of layerSets) {
          const label = layers.map((id) => materials.get(id)).join(" → ") || t("catalog.none");
          startChoices.push({ value: key, label });
        }
        if (options.start.newLabel) {
          startChoices.push({ value: "new", label: options.start.newLabel });
          layerSets.set("new", []);
        }
        const picker = createSelect(startChoices, "", { label: options.start.label }, ownerDocument);
        picker.className = "field";
        void picker.updateComplete.then(() => {
          picker.displayInput.ariaDescribedByElements = describedBy;
        });
        picker.addEventListener("change", () => {
          const layers = layerSets.get(getSelectValue(picker));
          if (!layers) return;
          draft = [...layers];
          draw();
        });
        start = picker;
        body.append(note, picker);
      }

      body.append(rows, add);
      const firstLayer = draw()[0];
      return start ?? firstLayer ?? add;
    },
  });
}
