import type { AppContext } from "@/app/context";
import { isLibraryComponent, type EquipmentConductor } from "@/core/component-library";
import { findNode, tableForNode } from "@/core/doc";
import {
  deleteEquipment,
  equipmentActualLengthMm,
  equipmentChoices,
  equipmentComponent,
  placeEquipment,
  setEquipmentCableLength,
} from "@/core/equipment";
import { componentChoiceLabel } from "@/core/document-components";
import { GRID, snapTo } from "@/core/geometry";
import { uid } from "@/core/ids";
import { freeSpot } from "@/core/overlap";
import type { DocumentComponent, Point, Rect } from "@/core/types";
import { parseSize, unitLabel } from "@/core/wiresize";
import { artworkUrl, safeComponentArtwork } from "@/render/component-artwork";
import { pickFrom } from "./catalog";
import { componentChoiceVersionLabels } from "./component-choice";
import { openDialog } from "./dialogs";
import { createButton, createInput, focusWhenReady, optionalNumberValue, textValue } from "./form-controls";
import { viewCenter } from "./insert";
import { settleNewTable } from "./separate";
import { setViewMode, showsBoard } from "./viewmode";

function createEquipmentComponent(app: AppContext): Promise<DocumentComponent | null> {
  const { t } = app;
  const id = uid("equipment-");
  let read: () => DocumentComponent | null = () => null;
  return openDialog<DocumentComponent | null>({
    title: t("equipment.newTitle"),
    confirmLabel: t("equipment.insert"),
    cancelLabel: t("dialog.cancel"),
    width: 720,
    height: 640,
    canConfirm: () => {
      const component = read();
      return !!component && isLibraryComponent(component);
    },
    confirmValue: () => read(),
    cancelValue: () => null,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const name = createInput({ label: t("catalog.head.name"), required: true }, doc);
      const partNumber = createInput({ label: t("meta.partNumber"), required: true }, doc);
      const manufacturer = createInput({ label: t("catalog.head.manufacturer") }, doc);
      const nominal = createInput(
        {
          label: t("equipment.factoryLength"),
          type: "number",
          min: 0,
          step: "any",
          required: true,
        },
        doc,
      );
      const diameter = createInput(
        {
          label: t("equipment.outerDiameter"),
          type: "number",
          min: 0,
          step: "any",
          required: true,
        },
        doc,
      );
      const row2 = (...controls: HTMLElement[]): HTMLDivElement => {
        const row = doc.createElement("div");
        row.className = "row2";
        for (const control of controls) {
          control.classList.add("field");
          row.append(control);
        }
        return row;
      };

      let artwork: string | undefined;
      let artworkReady = true;
      let fileRevision = 0;
      const artworkField = doc.createElement("label");
      artworkField.className = "field";
      const artworkLabel = doc.createElement("span");
      artworkLabel.className = "field__label";
      artworkLabel.textContent = t("equipment.artwork");
      const file = doc.createElement("input");
      file.type = "file";
      file.accept = ".svg,image/svg+xml";
      artworkField.append(artworkLabel, file);
      const preview = doc.createElement("img");
      preview.className = "equipment-preview";
      preview.alt = t("equipment.artwork");
      preview.hidden = true;
      const artworkError = doc.createElement("div");
      artworkError.className = "small";
      artworkError.setAttribute("role", "status");
      const notify = (): void => {
        body.dispatchEvent(new doc.defaultView!.Event("change", { bubbles: true }));
      };
      file.addEventListener("change", () => {
        const revision = ++fileRevision;
        const selected = file.files?.[0];
        artwork = undefined;
        artworkReady = !selected;
        preview.hidden = true;
        artworkError.textContent = "";
        notify();
        if (!selected) return;
        void selected.text().then(
          (source) => {
            if (revision !== fileRevision) return;
            artwork = safeComponentArtwork(source);
            artworkReady = artwork !== undefined;
            if (artwork) {
              preview.src = artworkUrl(artwork);
              preview.hidden = false;
            } else artworkError.textContent = t("equipment.artworkInvalid");
            notify();
          },
          () => {
            if (revision !== fileRevision) return;
            artworkError.textContent = t("equipment.artworkInvalid");
            notify();
          },
        );
      });

      const count = doc.createElement("strong");
      count.setAttribute("role", "status");
      const rows = doc.createElement("div");
      const entries: {
        element: HTMLElement;
        heading: HTMLElement;
        remove: ReturnType<typeof createButton>;
        color: ReturnType<typeof createInput>;
        section: ReturnType<typeof createInput>;
        func: ReturnType<typeof createInput>;
      }[] = [];
      const unit = unitLabel("mm2");
      const updateCount = (): void => {
        count.textContent = `${t("equipment.coreCount")} · ${entries.length}`;
        for (const [index, entry] of entries.entries()) {
          entry.heading.textContent = `${t("equipment.core")} ${index + 1}`;
          entry.element.setAttribute("aria-label", entry.heading.textContent);
          entry.remove.disabled = entries.length === 1;
        }
        notify();
      };
      const addCore = (focus = false): void => {
        const element = doc.createElement("div");
        element.className = "equipment-core";
        element.setAttribute("role", "group");
        const heading = doc.createElement("strong");
        const remove = createButton(t("props.delete"), { variant: "neutral", appearance: "plain" }, doc);
        const header = doc.createElement("div");
        header.className = "equipment-core__header";
        header.append(heading, remove);
        const color = createInput({ label: t("wire.editor.color"), required: true }, doc);
        const section = createInput(
          {
            label: `${t("wire.editor.section")} (${unit})`,
            required: true,
          },
          doc,
        );
        const func = createInput({ label: t("wire.editor.func"), required: true }, doc);
        const entry = { element, heading, remove, color, section, func };
        remove.addEventListener("click", () => {
          if (entries.length <= 1) return;
          const index = entries.indexOf(entry);
          entries.splice(index, 1);
          element.remove();
          updateCount();
          void focusWhenReady(entries[Math.min(index, entries.length - 1)]?.color ?? null);
        });
        entries.push(entry);
        element.append(header, color, row2(section, func));
        rows.append(element);
        updateCount();
        if (focus) void focusWhenReady(color);
      };
      const add = createButton(t("menu.addRow"), { variant: "neutral", appearance: "outlined" }, doc);
      add.addEventListener("click", () => addCore(true));
      addCore();

      read = () => {
        const label = textValue(name).trim();
        const article = textValue(partNumber).trim();
        if (!label || !article || !artworkReady) return null;
        const conductors: EquipmentConductor[] = [];
        for (const entry of entries) {
          const parsed = parseSize(textValue(entry.section), "mm2");
          if (!parsed) return null;
          const sectionUnit = parsed.unit ?? "mm2";
          const section = parsed.figure.endsWith("/0") ? 1 - Number(parsed.figure[0]) : Number(parsed.figure);
          const color = textValue(entry.color).trim();
          const func = textValue(entry.func).trim();
          if (!color || !func) return null;
          conductors.push({ id: String(conductors.length + 1), color, section, sectionUnit, func });
        }
        const localized = { en: label, it: label, ru: label };
        const savedArtwork: Record<string, string> = artwork ? { body: artwork } : {};
        return {
          id,
          type: "equipment",
          schemaVersion: 1,
          unit: "piece",
          partNumber: article,
          manufacturer: textValue(manufacturer).trim(),
          name: localized,
          shortName: localized,
          properties: {
            nominalLengthMm: optionalNumberValue(nominal) ?? NaN,
            outerDiameterMm: optionalNumberValue(diameter) ?? NaN,
            conductors,
          },
          views: artwork ? { body: "body.svg" } : {},
          artwork: savedArtwork,
        };
      };
      body.append(
        row2(name, partNumber),
        manufacturer,
        row2(nominal, diameter),
        artworkField,
        preview,
        artworkError,
        count,
        rows,
        add,
      );
      return name;
    },
  });
}

/** Place the complete equipment and its factory cable in one undoable edit. */
export async function insertEquipmentFromCatalogue(app: AppContext, at?: Point): Promise<void> {
  const opened = app.doc;
  const original = JSON.stringify(opened);
  const choices = equipmentChoices(opened);
  const versionLabel = componentChoiceVersionLabels(opened, app.t);
  const selected = await pickFrom(app, {
    title: app.t("equipment.catalogueTitle"),
    clearable: false,
    newLabel: app.t("catalog.new"),
    items: choices.map((component) => ({
      key: component.id,
      name: versionLabel(
        component.id,
        "equipment",
        componentChoiceLabel(opened, component.id, "equipment", "name") ?? component.partNumber,
      ),
      detail: [
        component.partNumber,
        `${component.properties.nominalLengthMm} mm`,
        `Ø ${component.properties.outerDiameterMm} mm`,
      ]
        .filter(Boolean)
        .join(" · "),
    })),
  });
  if (!selected || selected.type === "none") return;
  const component =
    selected.type === "new"
      ? await createEquipmentComponent(app)
      : choices.find(({ id }) => id === selected.key);
  if (!component || app.doc !== opened || JSON.stringify(opened) !== original) return;
  if (!showsBoard()) setViewMode("split");
  const snap = app.store.snapEnabled;
  const center = at ?? viewCenter(app);
  const origin = { x: snapTo(center.x, snap), y: snapTo(center.y, snap) };
  const occupied = [
    ...opened.nodes.map(({ id }) => ({ type: "node" as const, id })),
    ...opened.segments.map(({ id }) => ({ type: "segment" as const, id })),
    ...opened.tables.map(({ id }) => ({ type: "table" as const, id })),
  ].flatMap((selection) => app.renderer.entityBBox(selection) ?? []);
  let nodeId: string | undefined;
  let cableEndId: string | undefined;
  const changed = app.store.edit((doc) => {
    const equipment = placeEquipment(doc, app.t, component, origin);
    if (!equipment) return;
    nodeId = equipment.equipmentNodeId;
    cableEndId = equipment.cableEndNodeId;
    const nodes = [equipment.equipmentNodeId, equipment.cableEndNodeId].flatMap(
      (id) => findNode(doc, id) ?? [],
    );
    const tables = nodes.flatMap(({ id }) => tableForNode(doc, id) ?? []);
    const bounds = [
      ...nodes.map(({ id }) => ({ type: "node" as const, id })),
      { type: "segment" as const, id: equipment.cableSegmentId },
    ].flatMap((selection) => app.renderer.entityBBox(selection) ?? []);
    if (bounds.length) {
      const x = Math.min(...bounds.map((rect) => rect.x));
      const y = Math.min(...bounds.map((rect) => rect.y));
      const rect: Rect = {
        x,
        y,
        w: Math.max(...bounds.map((rect) => rect.x + rect.w)) - x,
        h: Math.max(...bounds.map((rect) => rect.y + rect.h)) - y,
      };
      const spot = freeSpot(rect, occupied, {
        grid: snap ? GRID : null,
        anchor: { x: origin.x - x, y: origin.y - y },
      });
      for (const element of [...nodes, ...tables]) {
        element.x += spot.x - x;
        element.y += spot.y - y;
      }
    }
    for (const table of tables) settleNewTable(doc, app.renderer, snap, table.id);
  }, "insert-equipment");
  if (changed && nodeId) {
    app.store.select({ type: "node", id: nodeId });
    const body = app.renderer.entityBBox({ type: "node", id: nodeId });
    const end = cableEndId && app.renderer.entityBBox({ type: "node", id: cableEndId });
    if (body && end) {
      const x = Math.min(body.x, end.x);
      const y = Math.min(body.y, end.y);
      app.renderer.centerOn({
        x,
        y,
        w: Math.max(body.x + body.w, end.x + end.w) - x,
        h: Math.max(body.y + body.h, end.y + end.h) - y,
      });
    }
  } else app.toast.error(app.t("equipment.insertError"));
}

export async function deleteEquipmentFlow(app: AppContext, equipmentId: string): Promise<void> {
  const opened = app.doc;
  const instance = opened.equipment?.find(({ id }) => id === equipmentId);
  if (!instance) return;
  const original = JSON.stringify(opened);
  const accepted = await app.dialogs.confirm({
    title: app.t("equipment.deleteTitle"),
    body: app.t("equipment.deleteBody"),
    confirmLabel: app.t("props.delete"),
    danger: true,
  });
  if (!accepted || app.doc !== opened || JSON.stringify(opened) !== original) return;
  if (app.store.edit((doc) => deleteEquipment(doc, instance), "delete-equipment")) {
    app.store.select(null);
    app.schematic.focusedWire = null;
    app.schematic.requestRedraw();
  }
}

export async function editEquipmentLength(app: AppContext, equipmentId: string): Promise<void> {
  const opened = app.doc;
  const instance = opened.equipment?.find(({ id }) => id === equipmentId);
  const max = instance && equipmentComponent(opened, instance)?.properties.nominalLengthMm;
  if (!instance || max === undefined) return;
  const original = JSON.stringify(opened);
  let value: number | undefined;
  const initial = equipmentActualLengthMm(opened, instance);
  const valid = (): boolean => value !== undefined && Number.isFinite(value) && value > 0 && value <= max;
  const result = await openDialog<number | null>({
    title: app.t("equipment.actualLength"),
    confirmLabel: app.t("dialog.confirm"),
    cancelLabel: app.t("dialog.cancel"),
    canConfirm: valid,
    cancelValue: () => null,
    confirmValue: () => value ?? null,
    fillBody: (body) => {
      const input = createInput(
        {
          label: app.t("equipment.actualLength"),
          type: "number",
          min: 0,
          max,
          step: "any",
          value: initial === null ? "" : String(initial),
          required: true,
          hint: `${app.t("equipment.factoryLength")} · ${max}`,
        },
        body.ownerDocument,
      );
      const error = body.ownerDocument.createElement("p");
      error.className = "small";
      error.setAttribute("role", "status");
      const readValue = (): void => {
        value = optionalNumberValue(input);
        error.textContent = valid() ? "" : app.t("equipment.lengthInvalid", { max });
      };
      input.addEventListener("input", readValue);
      input.addEventListener("change", readValue);
      readValue();
      body.append(input, error);
      return input;
    },
  });
  if (result === null || app.doc !== opened || JSON.stringify(opened) !== original) return;
  app.store.edit((doc) => setEquipmentCableLength(doc, equipmentId, result), "equipment-cable-length");
}
