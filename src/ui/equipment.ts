import type { AppContext } from "@/app/context";
import {
  fuseColor,
  fuseRating,
  isCableEquipmentComponent,
  isDirectEquipmentComponent,
  isLibraryComponent,
  type EquipmentConductor,
} from "@/core/component-library";
import { cell, findNode, tableColumns, tableForNode } from "@/core/doc";
import {
  attachEquipmentCable,
  deleteEquipment,
  detachEquipmentCable,
  equipmentActualLengthMm,
  equipmentAtConnector,
  equipmentCableSourceHasParts,
  equipmentChoices,
  equipmentComponent,
  equipmentFuseChoices,
  equipmentForNode,
  equipmentSlots,
  isCableEquipmentInstance,
  type EquipmentSlot,
  isDirectEquipmentInstance,
  isEquipmentBodyTable,
  placeEquipment,
  setEquipmentCableLength,
  setEquipmentFuse,
  setEquipmentName,
} from "@/core/equipment";
import { componentChoiceLabel } from "@/core/document-components";
import { GRID, snapTo } from "@/core/geometry";
import { uid } from "@/core/ids";
import { freeSpot } from "@/core/overlap";
import type { DocumentComponent, EquipmentInstance, HarnessDoc, Point, Rect } from "@/core/types";
import { parseSize, unitLabel } from "@/core/wiresize";
import { getLocale } from "@/i18n";
import { artworkUrl, safeComponentArtwork } from "@/render/component-artwork";
import { pickFrom } from "./catalog";
import { componentChoiceVersionLabels } from "./component-choice";
import { openDialog } from "./dialogs";
import {
  createButton,
  createInput,
  createSelect,
  focusWhenReady,
  getSelectValue,
  optionalNumberValue,
  textValue,
} from "./form-controls";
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
      detail: isDirectEquipmentComponent(component)
        ? [
            component.partNumber,
            app.t("equipment.directDetail", {
              pins: component.properties.pins.length,
              slots: component.properties.fuseSlots.length,
            }),
          ]
            .filter(Boolean)
            .join(" · ")
        : isCableEquipmentComponent(component)
          ? [
              component.partNumber,
              `${component.properties.nominalLengthMm} mm`,
              `Ø ${component.properties.outerDiameterMm} mm`,
            ]
              .filter(Boolean)
              .join(" · ")
          : component.partNumber,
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
    const cable = isCableEquipmentInstance(equipment) ? equipment : undefined;
    cableEndId = cable?.cableEndNodeId;
    const nodes = [equipment.equipmentNodeId, ...(cable ? [cable.cableEndNodeId] : [])].flatMap(
      (id) => findNode(doc, id) ?? [],
    );
    const tables = nodes.flatMap(({ id }) => tableForNode(doc, id) ?? []);
    const bounds = [
      ...nodes.map(({ id }) => ({ type: "node" as const, id })),
      ...(cable ? [{ type: "segment" as const, id: cable.cableSegmentId }] : []),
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
    if (cable) {
      for (const table of tables) {
        if (!isEquipmentBodyTable(doc, table.id)) settleNewTable(doc, app.renderer, snap, table.id);
      }
    }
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
    } else if (body) app.renderer.centerOn(body);
  } else app.toast.error(app.t("equipment.insertError"));
}

export async function deleteEquipmentFlow(app: AppContext, equipmentId: string): Promise<void> {
  const opened = app.doc;
  const instance = opened.equipment?.find(({ id }) => id === equipmentId);
  if (!instance) return;
  const original = JSON.stringify(opened);
  const accepted = await app.dialogs.confirm({
    title: app.t("equipment.deleteTitle"),
    body: app.t(
      isCableEquipmentInstance(instance)
        ? equipmentAtConnector(opened, instance.cableEndNodeId).length > 1
          ? "equipment.shared.deleteBody"
          : "equipment.deleteBody"
        : "equipment.deleteDirectBody",
    ),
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

/** The right-clicked end remains the target. Each operation moves one cable. */
export function selectedSourceCable(app: AppContext, targetId: string): EquipmentInstance | undefined {
  const selected = app.store.selected();
  if (selected.length !== 2 || selected.some(({ type }) => type !== "node")) return undefined;
  if (!selected.some(({ id }) => id === targetId) || !equipmentAtConnector(app.doc, targetId).length)
    return undefined;
  const sourceId = selected.find(({ id }) => id !== targetId)?.id;
  if (!sourceId) return undefined;
  const sources = equipmentAtConnector(app.doc, sourceId);
  return sources.length === 1 ? sources[0] : undefined;
}

export async function combineEquipmentCables(app: AppContext, targetId: string): Promise<void> {
  const { t } = app;
  const opened = app.doc;
  const original = JSON.stringify(opened);
  const instance = selectedSourceCable(app, targetId);
  if (!instance || !isCableEquipmentInstance(instance)) return;
  const source = findNode(opened, instance.cableEndNodeId);
  const target = findNode(opened, targetId);
  const targetTable = tableForNode(opened, targetId);
  const component = equipmentComponent(opened, instance);
  if (!source || !target || !targetTable || !isCableEquipmentComponent(component)) return;
  if (source.mate) {
    app.toast.error(t("equipment.shared.unmateSource", { source: source.name }));
    return;
  }
  const hasAssignedParts = equipmentCableSourceHasParts(opened, instance.id);
  const stillCurrent = (): boolean => app.doc === opened && JSON.stringify(opened) === original;
  const cavityColumn = tableColumns(targetTable).cavity;
  const cavities = [...new Set(targetTable.rows.map((row) => cell(row, cavityColumn)).filter(Boolean))];
  if (!cavities.length) {
    app.toast.error(t("equipment.shared.attachFailed"));
    return;
  }
  const occupancy = new Map<string, string[]>();
  const contacts = new Map((opened.contacts ?? []).map((contact) => [contact.id, contact]));
  const wires = new Map((opened.wires ?? []).map((wire) => [wire.id, wire]));
  for (const connected of equipmentAtConnector(opened, targetId)) {
    const body = findNode(opened, connected.equipmentNodeId);
    for (const id of Object.values(connected.wireIds)) {
      const wire = wires.get(id);
      if (!wire) continue;
      const contact = [contacts.get(wire.from), contacts.get(wire.to)].find(
        (end) => end?.nodeId === targetId,
      );
      if (!contact) continue;
      const list = occupancy.get(contact.cavity) ?? [];
      list.push([body?.name, wire.color, wire.func].filter(Boolean).join(" · "));
      occupancy.set(contact.cavity, list);
    }
  }
  const mapping = new Map<string, string>();
  const pinOptions = [
    { value: "", label: t("catalog.none") },
    ...cavities.map((cavity) => ({
      value: cavity,
      label: [cavity, ...(occupancy.get(cavity) ?? [])].join(" · "),
    })),
  ];
  const selected = await openDialog<boolean>({
    title: t("equipment.shared.title"),
    width: 720,
    confirmLabel: t("equipment.shared.merge"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => component.properties.conductors.every(({ id }) => !!mapping.get(id)),
    confirmValue: () => true,
    cancelValue: () => false,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const heading = doc.createElement("p");
      heading.textContent = `${source.name} → ${target.name} · ${t("equipment.shared.target")}`;
      const hint = doc.createElement("p");
      hint.textContent = t("equipment.shared.mappingHint");
      const table = doc.createElement("table");
      table.className = "dialog__compare connector-assignment";
      const header = table.createTHead().insertRow();
      for (const key of ["equipment.shared.mapSource", "equipment.shared.mapPin"]) {
        const th = doc.createElement("th");
        th.scope = "col";
        th.textContent = t(key);
        header.append(th);
      }
      const bodyName = findNode(opened, instance.equipmentNodeId)?.name;
      const rows = table.createTBody();
      let focus: HTMLElement | null = null;
      for (const conductor of component.properties.conductors) {
        const row = rows.insertRow();
        const figure =
          conductor.sectionUnit === "awg" && conductor.section <= 0
            ? `${1 - conductor.section}/0`
            : String(conductor.section);
        const detail = [
          bodyName,
          conductor.id,
          conductor.color,
          `${figure} ${unitLabel(conductor.sectionUnit)}`,
          conductor.func,
        ]
          .filter(Boolean)
          .join(" · ");
        const caption = doc.createElement("th");
        caption.scope = "row";
        caption.textContent = detail;
        row.append(caption);
        const select = createSelect(
          pinOptions,
          "",
          { label: `${t("equipment.shared.mapPin")} · ${detail}` },
          doc,
        );
        select.addEventListener("change", () => mapping.set(conductor.id, getSelectValue(select)));
        row.insertCell().append(select);
        focus ??= select;
      }
      body.append(heading, hint, table);
      return focus;
    },
  });
  if (!selected || !stillCurrent()) return;
  if (
    hasAssignedParts &&
    !(await app.dialogs.confirm({
      title: t("equipment.shared.title"),
      body: t("equipment.shared.discardSource", { source: source.name, target: target.name }),
      confirmLabel: t("equipment.shared.merge"),
      danger: true,
    }))
  )
    return;
  if (!stillCurrent()) return;
  const changed = app.store.edit(
    (doc) =>
      attachEquipmentCable(doc, instance.id, targetId, Object.fromEntries(mapping), {
        discardSourceConnector: hasAssignedParts,
      }),
    "attach-equipment-cable",
  );
  if (changed) app.store.select({ type: "node", id: targetId });
  else app.toast.error(t("equipment.shared.attachFailed"));
}

export async function editEquipmentName(app: AppContext, equipmentId: string): Promise<void> {
  const opened = app.doc;
  const instance = opened.equipment?.find(({ id }) => id === equipmentId);
  if (!instance) return;
  const original = JSON.stringify(opened);
  const name = await app.dialogs.prompt({
    title: app.t("equipment.displayName"),
    label: app.t("equipment.displayName"),
    value: instance.displayName ?? "",
  });
  if (name !== null && app.doc === opened && JSON.stringify(opened) === original)
    app.store.edit((doc) => setEquipmentName(doc, equipmentId, name), "equipment-name");
}

export function detachEquipmentCableFlow(app: AppContext, equipmentId: string): void {
  let newEndId: string | undefined;
  const changed = app.store.edit((doc) => {
    if (!detachEquipmentCable(doc, app.t, equipmentId)) return;
    const instance = doc.equipment?.find(({ id }) => id === equipmentId);
    newEndId = instance && isCableEquipmentInstance(instance) ? instance.cableEndNodeId : undefined;
    const table = newEndId && tableForNode(doc, newEndId);
    if (table) settleNewTable(doc, app.renderer, app.store.snapEnabled, table.id);
  }, "detach-equipment-cable");
  if (changed && newEndId) app.store.select({ type: "node", id: newEndId });
  else app.toast.error(app.t("equipment.shared.detachFailed"));
}

export async function editEquipmentLength(app: AppContext, equipmentId: string): Promise<void> {
  const opened = app.doc;
  const instance = opened.equipment?.find(({ id }) => id === equipmentId);
  if (!instance || !isCableEquipmentInstance(instance)) return;
  const component = equipmentComponent(opened, instance);
  const max = isCableEquipmentComponent(component) ? component.properties.nominalLengthMm : undefined;
  if (max === undefined) return;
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

export interface EquipmentFuseChoice {
  id: string;
  name: string;
  article: string;
  rating: number | undefined;
  color: string | undefined;
}

export function equipmentFuseDialogChoices(
  doc: HarnessDoc,
  instance: EquipmentInstance,
  slot: EquipmentSlot,
): { choices: EquipmentFuseChoice[]; selected: string } {
  const choices = equipmentFuseChoices(doc, instance).map((component) => {
    const name =
      componentChoiceLabel(doc, component.id, "fuse", "name") ??
      (isLibraryComponent(component) ? component.partNumber : component.id);
    return {
      id: component.id,
      name,
      article: isLibraryComponent(component) ? component.partNumber : "",
      rating: fuseRating(component),
      color: fuseColor(component),
    };
  });
  let selected =
    slot.fuseComponentId && choices.some(({ id }) => id === slot.fuseComponentId) ? slot.fuseComponentId : "";
  if (!selected && slot.fuse) {
    const match = choices.find(({ id }) => id === slot.fuse?.id || id === slot.fuse?.sourceComponentId);
    if (match) selected = match.id;
  }
  if (!selected && slot.fuse) {
    const fuse = slot.fuse;
    choices.push({
      id: fuse.id,
      name: componentChoiceLabel(doc, fuse.id, "fuse", "name") ?? fuse.partNumber ?? fuse.id,
      article: isLibraryComponent(fuse) ? fuse.partNumber : "",
      rating: fuseRating(fuse),
      color: fuseColor(fuse),
    });
    selected = fuse.id;
  }
  return { choices, selected };
}

export async function editEquipmentFuse(app: AppContext, nodeId: string, slotId: string): Promise<boolean> {
  const { t } = app;
  const ratingText = (value: number): string =>
    t("equipment.fuse.rating", {
      value: Number.isInteger(value)
        ? String(value)
        : String(value).replace(".", getLocale() === "en" ? "." : ","),
    });
  const opened = app.doc;
  if (app.store.readOnly) return false;
  const instance = equipmentForNode(opened, nodeId);
  if (!instance || !isDirectEquipmentInstance(instance) || instance.equipmentNodeId !== nodeId) return false;
  const slot = equipmentSlots(opened, instance).find(({ id }) => id === slotId);
  if (!slot) return false;
  const original = JSON.stringify(opened);
  const { choices, selected: initialSelected } = equipmentFuseDialogChoices(opened, instance, slot);
  let selected = initialSelected;
  const chosenId = await openDialog<string | null>({
    title: t("equipment.fuse.title", { slot: slotId }),
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    width: 600,
    height: 620,
    canConfirm: () => true,
    confirmValue: () => selected,
    cancelValue: () => null,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const intro = doc.createElement("p");
      intro.textContent = t("equipment.fuse.hint", { slot: slotId });
      const summary = doc.createElement("div");
      summary.className = "equipment-fuse__summary";
      const list = doc.createElement("div");
      list.className = "picker__list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", t("equipment.fuse.title", { slot: slotId }));
      const entries = [
        { id: "", name: t("equipment.fuse.emptyChoice"), article: "", rating: undefined, color: undefined },
        ...choices,
      ];
      const swatch = (color: string | undefined): HTMLElement => {
        const chip = doc.createElement("span");
        chip.className = "swatch" + (color ? "" : " swatch--empty");
        chip.style.width = "16px";
        chip.style.height = "11px";
        if (color) chip.style.background = color;
        return chip;
      };
      const renderSummary = (): void => {
        const current = entries.find(({ id }) => id === selected);
        const chosen = current && current.id ? current : undefined;
        summary.replaceChildren();
        const state = doc.createElement("div");
        state.textContent = chosen
          ? t("equipment.fuse.current", { name: chosen.name })
          : t("equipment.fuse.empty");
        const meta = doc.createElement("div");
        meta.className = "small";
        meta.append(doc.createTextNode(`${t("equipment.fuse.position")}: ${slotId}`));
        if (chosen) {
          meta.append(doc.createTextNode(` · ${t("equipment.fuse.color")}: `));
          meta.append(swatch(chosen.color));
          if (chosen.rating !== undefined) {
            meta.append(doc.createTextNode(` · ${ratingText(chosen.rating)}`));
          }
        }
        summary.append(state, meta);
      };
      const drawList = (): HTMLElement | null => {
        list.replaceChildren();
        let first: HTMLElement | null = null;
        for (const entry of entries) {
          const row = doc.createElement("button");
          row.type = "button";
          row.className = "picker__item" + (entry.id === selected ? " is-active" : "");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(entry.id === selected));
          const label = doc.createElement("span");
          label.style.display = "inline-flex";
          label.style.alignItems = "center";
          label.style.gap = "8px";
          label.append(swatch(entry.color));
          const name = doc.createElement("span");
          name.textContent = entry.name;
          label.append(name);
          row.append(label);
          const detail = doc.createElement("small");
          detail.textContent = [entry.article, entry.rating !== undefined ? ratingText(entry.rating) : ""]
            .filter(Boolean)
            .join(" · ");
          if (detail.textContent) row.append(detail);
          row.addEventListener("click", () => {
            selected = entry.id;
            drawList();
            renderSummary();
            void focusWhenReady(list.querySelector<HTMLElement>(".is-active"));
          });
          list.append(row);
          first ??= row;
        }
        return first;
      };
      body.append(intro, summary, list);
      renderSummary();
      const first = drawList();
      return first;
    },
  });
  if (chosenId === null || app.doc !== opened || JSON.stringify(opened) !== original) return false;
  return app.store.edit(
    (doc) => setEquipmentFuse(doc, instance.id, slotId, chosenId || null),
    "equipment-fuse",
  );
}
