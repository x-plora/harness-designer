import type { Translate } from "@/i18n";
import { wireColorKey } from "./colors";
import { componentById, isLibraryComponent, type LibraryComponent } from "./component-library";
import { activeConnectorEndProtection, connectorEndTargets } from "./connector-end-protection";
import { tableForNode } from "./doc";
import {
  assignedComponentSnapshot,
  captureComponentChoice,
  findComponentChoice,
  storeComponentSnapshot,
} from "./document-components";
import {
  equipmentForNode,
  equipmentForWire,
  isCableEquipmentInstance,
  isDirectEquipmentInstance,
} from "./equipment";
import { uid } from "./ids";
import { assemblyTargets, type AssemblyTarget } from "./production-assembly";
import { productionContactNode } from "./production-crimp";
import { productionColumns, productionIssue, productionSettings } from "./production-settings";
import type { ProductionIssue, ProductionReport } from "./production-types";
import { buildProtectionSpecification } from "./protection-specification";
import type { DocumentComponent, HarnessDoc, PhysicalWire, Selection } from "./types";
import { getWireCuts } from "./wire-cut";
import { updatePhysicalWire } from "./wire-edit";
import { parseSize, wireUnitOf } from "./wiresize";

type Unit = "m" | "piece";
type WireProperties = Extract<LibraryComponent, { type: "wire" }>["properties"];
type AccessoryProperties = Extract<LibraryComponent, { type: "accessory" }>["properties"];

interface ProductionComponentFields {
  name: string;
  partNumber: string;
  manufacturer: string;
  orderMultiple?: number;
}

export type ProductionComponentInput = ProductionComponentFields &
  (
    | { type: "wire"; properties: Pick<WireProperties, "wireType" | "color" | "section" | "sectionUnit"> }
    | { type: "accessory"; unit: Unit; properties: Pick<AccessoryProperties, "role"> }
  );

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
const propsOf = (component: DocumentComponent | undefined): Record<string, unknown> =>
  record(component?.properties) ? component.properties : {};

/** Additional materials use the same physical unit as their BOM contribution. */
export function extraMaterialUnit(part: DocumentComponent | undefined): Unit | null {
  if (part?.type === "heat-shrink" && propsOf(part).orderMultipleM !== undefined) return "m";
  return part?.unit === "m" || part?.unit === "piece" ? part.unit : null;
}

/** Custom parts have their own portable identity, independent of installed libraries. */
export function createProductionComponent(
  doc: HarnessDoc,
  input: ProductionComponentInput,
): string | undefined {
  const name = input.name.trim();
  const names = { en: name, ru: name, it: name };
  let id = uid("production-part-");
  while (doc.components?.some((part) => part.id === id) || componentById(id)) id = uid("production-part-");
  const manufacturer = input.manufacturer.trim();
  const snapshot: DocumentComponent = {
    id,
    schemaVersion: 1,
    type: input.type,
    name: names,
    shortName: names,
    partNumber: input.partNumber.trim(),
    ...(manufacturer ? { manufacturer } : {}),
    unit: input.type === "wire" ? "m" : input.unit,
    properties: {
      ...input.properties,
      ...(input.orderMultiple === undefined ? {} : { orderMultiple: input.orderMultiple }),
    },
    views: {},
    artwork: {},
  };
  return isLibraryComponent(snapshot) ? storeComponentSnapshot(doc, snapshot) : undefined;
}

/** Store one exact choice for the selected physical wires in the caller's edit. */
export function assignWireMaterial(doc: HarnessDoc, wireIds: string[], componentId: string | null): boolean {
  const known = new Set(doc.wires?.filter(({ id }) => !equipmentForWire(doc, id)).map(({ id }) => id));
  if (!wireIds.length || wireIds.some((id) => !known.has(id))) return false;
  if (componentId !== null) {
    const component = findComponentChoice(doc, componentId, "wire");
    if (!isLibraryComponent(component) || component.type !== "wire") return false;
    const wireType = component.properties.wireType.trim();
    const selected = new Set(wireIds);
    const changes = (doc.wires ?? []).filter(({ id, type }) => selected.has(id) && type !== wireType);
    const contacts = new Set(doc.contacts?.map(({ id }) => id));
    // Validate every pending wire edit before capturing the material or changing a wire.
    if (changes.some(({ from, to }) => from === to || !contacts.has(from) || !contacts.has(to))) return false;
    const captured = captureComponentChoice(doc, componentId, "wire");
    const settings = productionSettings(doc);
    const materials = (settings.wireMaterials ??= {});
    let changed = captured;
    for (const { id } of changes) {
      if (updatePhysicalWire(doc, id, { type: wireType })) changed = true;
    }
    for (const id of wireIds) {
      if (Object.hasOwn(materials, id) && materials[id] === componentId) continue;
      Object.defineProperty(materials, id, {
        value: componentId,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      changed = true;
    }
    return changed;
  }
  const materials = doc.production?.wireMaterials;
  if (!materials) return false;
  let changed = false;
  for (const id of wireIds) {
    if (!Object.hasOwn(materials, id)) continue;
    delete materials[id];
    changed = true;
  }
  return changed;
}

/** Match the colour and exact conductor size of a candidate material, independently of the wire type. */
export function wireMaterialMatches(
  doc: HarnessDoc,
  wire: PhysicalWire,
  component: DocumentComponent,
): boolean {
  if (!isLibraryComponent(component) || component.type !== "wire") return false;
  const { color, section, sectionUnit } = component.properties;
  const materialColor = wireColorKey(color);
  const drawingColor = wireColorKey(wire.color);
  const colorMatches =
    materialColor && drawingColor
      ? materialColor === drawingColor
      : color.trim().toLowerCase() === wire.color.trim().toLowerCase();
  const unit = wireUnitOf(doc);
  const size = parseSize(wire.section, unit);
  // Negative gauges are represented by their N/0 spelling in the drawing.
  const materialSize = parseSize(
    sectionUnit === "awg" && section <= 0 ? `${1 - section}/0` : String(section),
    sectionUnit,
  );
  return (
    !!size &&
    !!materialSize &&
    (size.unit ?? unit) === sectionUnit &&
    size.area === materialSize.area &&
    colorMatches
  );
}

function wireMatches(doc: HarnessDoc, wire: PhysicalWire, component: DocumentComponent): boolean {
  return (
    wireMaterialMatches(doc, wire, component) &&
    text(propsOf(component).wireType).toLowerCase() === text(wire.type).toLowerCase()
  );
}

export interface HeatShrinkTarget {
  key: string;
  nodeId: string;
  contactId: string;
  label: string;
  productId?: string;
  mode: "terminal" | "wires";
  wireIds: string[];
  requiresLength: boolean;
  applicable: boolean;
}

/** Physical cut pieces currently used by the end protection. */
export function heatShrinkTargets(
  doc: HarnessDoc,
  assemblies: readonly AssemblyTarget[] = assemblyTargets(doc),
): HeatShrinkTarget[] {
  const result: HeatShrinkTarget[] = [];
  const byNode = new Map(assemblies.map((target) => [target.nodeId, target]));
  for (const node of doc.nodes) {
    const equipment = equipmentForNode(doc, node.id);
    if (equipment && equipment.equipmentNodeId === node.id && isCableEquipmentInstance(equipment)) continue;
    for (const { contactId, contactIds, label, heatShrink } of activeConnectorEndProtection(doc, node)
      .contacts) {
      if (!heatShrink) continue;
      const part = componentPart(doc, "heat-shrink", heatShrink.productId);
      const cavity = byNode
        .get(node.id)
        ?.cavities.find((item) => item.contactIds.some((id) => contactIds.includes(id)));
      result.push({
        key: JSON.stringify([node.id, contactId]),
        nodeId: node.id,
        contactId,
        label: label ? `${node.name || node.id}.${label}` : node.name || node.id,
        ...(heatShrink.productId ? { productId: heatShrink.productId } : {}),
        mode: heatShrink.mode,
        wireIds: heatShrink.mode === "wires" ? heatShrink.wireIds : [],
        requiresLength: extraMaterialUnit(part) === "m",
        applicable: heatShrink.mode !== "terminal" || cavity?.occupied !== false,
      });
    }
  }
  return result;
}

interface Contribution {
  type: string;
  id?: string;
  unit: Unit | null;
  amount: number | null;
  known?: number;
  ref: string;
  target?: Selection;
  statuses?: string[];
  resolvedPart?: DocumentComponent;
}

interface Tally {
  part?: DocumentComponent;
  type: string;
  id?: string;
  unit: Unit | null;
  known: number;
  incomplete: boolean;
  statuses: Set<string>;
  ref: string;
}

function componentPart(doc: HarnessDoc, type: string, id: string | undefined): DocumentComponent | undefined {
  return id === undefined ? undefined : doc.components?.find((part) => part.type === type && part.id === id);
}

function partCodes(
  doc: HarnessDoc,
  part: DocumentComponent | undefined,
  id: string | undefined,
  type: string,
  unit: Unit | null,
): string[] {
  if (!id) return ["bomMissingPart"];
  if (!part)
    return [doc.components?.some((saved) => saved.id === id) ? "bomIncorrectPart" : "bomUnknownPart"];
  const codes: string[] = [];
  if (!text(part.partNumber)) codes.push("bomMissingPartNumber");
  if (!text(part.manufacturer)) codes.push("bomMissingManufacturer");
  const convertedShrink =
    type === "heat-shrink" &&
    unit === "m" &&
    part.unit === "piece" &&
    propsOf(part).orderMultipleM !== undefined;
  // Legacy custom connectors and terminals have a valid piece identity even
  // without library geometry or mating dimensions.
  const legacy = type === "connector" || type === "terminal";
  if ((!convertedShrink && part.unit !== unit) || (!legacy && !isLibraryComponent(part)))
    codes.push("bomIncorrectPart");
  return codes;
}

function purchaseMultiple(tally: Tally): { multiple: number | null; invalid: boolean } {
  const { part, unit } = tally;
  const props = propsOf(part);
  const values =
    unit === "m"
      ? [part?.unit === unit ? props.orderMultiple : undefined, props.orderMultipleM, props.rollLengthM]
      : [props.orderMultiple, props.supplierPackQuantity];
  const declared = values.filter((value) => value !== undefined);
  if (unit === "piece" && props.orderMultipleM !== undefined) return { multiple: null, invalid: true };
  if (declared.length === 0) return { multiple: null, invalid: false };
  const first = declared[0];
  if (
    !positive(first) ||
    (unit === "piece" && !Number.isSafeInteger(first)) ||
    declared.some((value) => value !== first)
  ) {
    return { multiple: null, invalid: true };
  }
  return { multiple: first, invalid: false };
}

function roundPurchase(quantity: number, multiple: number | null, unit: Unit | null): number | null {
  if (multiple === null) return quantity;
  const steps = quantity / multiple;
  const nearest = Math.round(steps);
  const count =
    Math.abs(steps - nearest) <= Number.EPSILON * Math.abs(steps) * 2 ? nearest : Math.ceil(steps);
  const result = count * multiple;
  if (!Number.isSafeInteger(count) || !Number.isFinite(result)) return null;
  return unit === "piece" ? (Number.isSafeInteger(result) ? result : null) : Number(result.toPrecision(15));
}

export function buildBomReport(doc: HarnessDoc, t: Translate): ProductionReport {
  const tallies = new Map<string, Tally>();
  const issues: ProductionIssue[] = [];
  const note = (code: string, ref: string, target?: Selection): void => {
    issues.push(productionIssue(t, code, ref, target));
  };
  const add = ({
    type,
    id,
    unit,
    amount,
    known,
    ref,
    target,
    statuses = [],
    resolvedPart,
  }: Contribution): void => {
    const part = resolvedPart ?? componentPart(doc, type, id);
    const codes = [...new Set([...statuses, ...partCodes(doc, part, id, type, unit)])];
    const subtotal = known ?? amount ?? 0;
    const validQuantity =
      Number.isFinite(subtotal) && subtotal >= 0 && (unit !== "piece" || Number.isSafeInteger(subtotal));
    if (!validQuantity) codes.push("bomInvalidQuantity");
    // Local IDs distinguish exact snapshots, including installations with different versions of the same article.
    const key = JSON.stringify([type, id ?? ref, unit]);
    let tally = tallies.get(key);
    if (!tally) {
      tally = { part, type, id, unit, known: 0, incomplete: false, statuses: new Set(), ref };
      tallies.set(key, tally);
    }
    const sum = tally.known + subtotal;
    if (validQuantity && Number.isFinite(sum) && (unit !== "piece" || Number.isSafeInteger(sum)))
      tally.known = sum;
    else {
      codes.push("bomInvalidQuantity");
      tally.incomplete = true;
    }
    if (amount === null) tally.incomplete = true;
    for (const code of new Set(codes)) {
      tally.statuses.add(code);
      note(code, ref, target);
    }
  };

  const cuts = getWireCuts(doc);
  const wires = doc.wires ?? [];
  const purchasedWires = wires.filter(({ id }) => !equipmentForWire(doc, id));
  const connectedContactIds = new Set(wires.flatMap(({ from, to }) => [from, to]));
  const materialAssignments = doc.production?.wireMaterials ?? {};
  const wireIds = new Set(purchasedWires.map(({ id }) => id));
  for (const id of Object.keys(materialAssignments)) if (!wireIds.has(id)) note("bomStaleAssignment", id);
  for (const wire of purchasedWires) {
    const id = Object.hasOwn(materialAssignments, wire.id) ? materialAssignments[wire.id] : undefined;
    const part = componentPart(doc, "wire", id);
    const cut = cuts.get(wire.id);
    const length = cut?.status === "approved" ? cut.approvedLengthMm : cut?.cutLengthMm;
    const statuses: string[] = [];
    if (cut?.status !== "approved") statuses.push(length == null ? "bomUnknownCut" : "bomUnapprovedCut");
    if (part && !wireMatches(doc, wire, part)) statuses.push("bomWireMismatch");
    add({
      type: "wire",
      id,
      unit: "m",
      amount: length == null ? null : length / 1000,
      ref: wire.label ? `${wire.label} (${wire.id})` : wire.id,
      statuses,
    });
  }

  for (const instance of doc.equipment ?? []) {
    const node = doc.nodes.find(({ id }) => id === instance.equipmentNodeId);
    const ref = node?.name || instance.id;
    add({
      type: "equipment",
      id: instance.componentId,
      unit: "piece",
      amount: 1,
      ref,
      target: { type: "node", id: instance.equipmentNodeId },
    });
    if (isDirectEquipmentInstance(instance)) {
      for (const [slotId, fuseId] of Object.entries(instance.fuseSlots)) {
        add({
          type: "fuse",
          id: fuseId,
          unit: "piece",
          amount: 1,
          ref: `${ref}.${slotId}`,
          target: { type: "node", id: instance.equipmentNodeId },
          resolvedPart: assignedComponentSnapshot(doc, fuseId, "fuse"),
        });
      }
    }
  }

  const assemblyRecords = assemblyTargets(doc);
  const heatShrink = heatShrinkTargets(doc, assemblyRecords);
  for (const [key, lengths] of Object.entries(doc.production?.heatShrinkLengths ?? {})) {
    const target = heatShrink.find((item) => item.key === key);
    if (
      !target ||
      !target.applicable ||
      !target.requiresLength ||
      (target.mode === "wires" && lengths.terminalMm !== undefined) ||
      Object.keys(lengths.wires ?? {}).some((id) => !target.wireIds.includes(id))
    ) {
      note(
        "bomStaleAssignment",
        target?.label ?? key,
        target ? { type: "node", id: target.nodeId } : undefined,
      );
    }
  }
  for (const row of buildProtectionSpecification(doc)) {
    const type = row.kind;
    const id = type === "heat-shrink" ? row.heatShrinkProductId : row.productId;
    const statuses = row.statuses.map((status) => `bomProtection.${status}`);
    const component = componentPart(doc, type, id);
    const mode = row.productId.endsWith(":terminal") ? "terminal" : "wires";
    const targets =
      type === "heat-shrink" ? heatShrink.filter((item) => item.productId === id && item.mode === mode) : [];
    const inapplicable = targets.filter((item) => !item.applicable);
    for (const target of inapplicable) {
      statuses.push("bomProtection.staleAssignment");
      note("bomProtection.staleAssignment", target.label, { type: "node", id: target.nodeId });
    }
    if (type !== "heat-shrink" || extraMaterialUnit(component) !== "m") {
      add({
        type,
        id,
        unit: row.unit,
        amount: row.quantity === null ? null : row.quantity - inapplicable.length,
        known: row.knownQuantity - inapplicable.length,
        ref: row.productId,
        statuses,
      });
      continue;
    }
    let known = 0;
    let incomplete = row.quantity === null;
    for (const target of targets.filter((item) => item.applicable)) {
      const lengths = doc.production?.heatShrinkLengths?.[target.key];
      const pieces =
        mode === "terminal"
          ? [lengths?.terminalMm]
          : target.wireIds.map((wireId) => lengths?.wires?.[wireId]);
      for (const mm of pieces) {
        if (positive(mm)) known += mm / 1000;
        else {
          incomplete = true;
          statuses.push("bomHeatShrinkLength");
          note("bomHeatShrinkLength", target.label, { type: "node", id: target.nodeId });
        }
      }
    }
    add({ type, id, unit: "m", amount: incomplete ? null : known, known, ref: row.productId, statuses });
  }

  const assemblies = doc.production?.assemblies ?? {};
  const assemblyNodes = new Map(assemblyRecords.map((target) => [target.nodeId, target]));
  const liveNodes = new Set<string>();
  const addAccessory = (
    id: string,
    role: AccessoryProperties["role"],
    ref: string,
    target: Selection,
  ): void => {
    const part = componentPart(doc, "accessory", id);
    const statuses = part && propsOf(part).role !== role ? ["bomIncorrectPart"] : [];
    add({ type: "accessory", id, unit: "piece", amount: 1, ref, target, statuses });
  };
  for (const node of doc.nodes) {
    if (node.kind !== "connector" || node.style === "splice") continue;
    const nodeEquipment = equipmentForNode(doc, node.id);
    if (nodeEquipment && nodeEquipment.equipmentNodeId === node.id && isCableEquipmentInstance(nodeEquipment))
      continue;
    const target: Selection = { type: "node", id: node.id };
    const ref = node.name || node.id;
    const table = tableForNode(doc, node.id);
    const housingId = table?.connectorTypeId;
    if (assemblyNodes.has(node.id)) {
      const statuses = table?.legacyHousingId ? ["bomIncorrectPart"] : housingId ? [] : ["bomMissingHousing"];
      add({ type: "connector", id: housingId, unit: "piece", amount: 1, ref, target, statuses });
    }
    const active = activeConnectorEndProtection(doc, node);
    for (const contact of connectorEndTargets(doc, node.id)) {
      const physical =
        node.style === "none"
          ? (doc.contacts ?? []).filter(
              (item) =>
                connectedContactIds.has(item.id) &&
                productionContactNode(doc, item)?.id === node.id &&
                contact.contactIds.includes(item.id),
            )
          : [];
      const nonTerminal =
        node.style === "none" &&
        physical.length > 0 &&
        (contact.explicit
          ? doc.production?.crimps?.[contact.contactId]?.method === "other"
          : physical.every((item) => doc.production?.crimps?.[item.id]?.method === "other"));
      if (
        contact.wires.length &&
        !nonTerminal &&
        !active.contacts.find((entry) => entry.contactId === contact.contactId)?.terminal
      ) {
        note("bomMissingTerminal", contact.label ? `${ref}.${contact.label}` : ref, target);
      }
    }
    const assembly = Object.hasOwn(assemblies, node.id) ? assemblies[node.id] : undefined;
    if (!assembly) continue;
    liveNodes.add(node.id);
    if (!housingId) {
      note("bomStaleAssignment", ref, target);
      continue;
    }
    if (assembly.secondaryLock?.mode === "part")
      addAccessory(assembly.secondaryLock.componentId, "secondary-lock", ref, target);
    const cavities = assemblyNodes.get(node.id)?.cavities ?? [];
    for (const [pin, settings] of Object.entries(assembly.cavities ?? {})) {
      const cavity = cavities.find((item) => item.pin === pin);
      const cavityRef = `${ref}.${pin}`;
      if (!cavity) {
        note("bomStaleAssignment", cavityRef, target);
        continue;
      }
      if (settings.seal?.mode === "part") {
        if (cavity.occupied) addAccessory(settings.seal.componentId, "seal", cavityRef, target);
        else note("bomStaleAssignment", cavityRef, target);
      }
      if (settings.vacant?.mode === "plug") {
        if (!cavity.occupied) addAccessory(settings.vacant.componentId, "plug", cavityRef, target);
        else note("bomStaleAssignment", cavityRef, target);
      }
    }
  }
  for (const id of Object.keys(assemblies)) if (!liveNodes.has(id)) note("bomStaleAssignment", id);

  for (const extra of doc.production?.extraMaterials ?? []) {
    const component = componentPart(doc, extra.componentType, extra.componentId);
    const unit = extraMaterialUnit(component);
    const quantity = positive(extra.quantity) ? extra.quantity : null;
    add({
      type: extra.componentType,
      id: extra.componentId,
      unit,
      amount: quantity,
      ref: extra.id,
      statuses: quantity === null ? ["bomInvalidQuantity"] : [],
    });
  }

  const rows = [...tallies.values()]
    .sort(
      (a, b) =>
        a.type.localeCompare(b.type, "en") ||
        (a.id ?? a.ref).localeCompare(b.id ?? b.ref, "en") ||
        (a.unit ?? "").localeCompare(b.unit ?? "", "en"),
    )
    .map((tally) => {
      const { multiple, invalid } = purchaseMultiple(tally);
      const known = tally.unit === "piece" ? tally.known : Number(tally.known.toPrecision(15));
      const quantity = tally.incomplete ? null : known;
      const unidentified = [
        "bomMissingPart",
        "bomUnknownPart",
        "bomIncorrectPart",
        "bomMissingPartNumber",
        "bomMissingManufacturer",
        "bomWireMismatch",
      ].some((code) => tally.statuses.has(code));
      const purchase =
        quantity === null || invalid || unidentified ? null : roundPurchase(quantity, multiple, tally.unit);
      if (invalid || (quantity !== null && !unidentified && purchase === null)) {
        tally.statuses.add("bomInvalidMultiple");
        note("bomInvalidMultiple", tally.id ?? tally.ref);
      }
      const knownKinds = [
        "connector",
        "terminal",
        "conduit",
        "tape",
        "fitting",
        "boot",
        "insulator",
        "heat-shrink",
        "wire",
        "accessory",
        "fuse",
        "equipment",
      ];
      const kind = knownKinds.includes(tally.type) ? tally.type : "unknown";
      return [
        tally.id ?? "",
        t(`production.bom.kind.${kind}`),
        text(tally.part?.partNumber),
        text(tally.part?.manufacturer),
        tally.unit ? t(`production.bom.unit.${tally.unit}`) : null,
        quantity,
        known,
        multiple,
        purchase,
        tally.statuses.size
          ? [...tally.statuses]
              .map((code) => t(`production.issue.${code}`, { ref: tally.id ?? tally.ref }))
              .join("; ")
          : t("production.bom.status.complete"),
      ];
    });
  return {
    id: "bom",
    title: t("production.report.bom"),
    issues,
    tables: [
      {
        id: "bom",
        title: t("production.table.bom"),
        columns: productionColumns(t, [
          "componentId",
          "kind",
          "partNumber",
          "manufacturer",
          "unit",
          "consumption",
          "knownQuantity",
          "orderMultiple",
          "purchaseQuantity",
          "status",
        ]),
        rows,
      },
    ],
  };
}
