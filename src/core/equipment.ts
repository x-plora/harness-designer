import type { Translate } from "@/i18n";
import {
  componentSnapshot,
  fuseColor,
  fuseRating,
  isCableEquipmentComponent,
  isDirectEquipmentComponent,
  isLibraryComponent,
  type CableEquipmentComponent,
  type DirectEquipmentComponent,
  type EquipmentComponent,
  type FuseComponent,
} from "./component-library";
import { nextConnectorName, placeTypedConnector } from "./connector-types";
import {
  findNode,
  findSegment,
  nodeForTable,
  tableForNode,
  segmentsOf,
  tableColumns,
  cavityTables,
  cell,
  normalizeMates,
  renameNode,
  branchDirection,
  facingVector,
  segmentPath,
} from "./doc";
import {
  assignedComponentSnapshot,
  documentComponentChoices,
  documentConnectorTypes,
  findComponentChoice,
  resolveEquipmentChoice,
  sourceComponentId,
  storeComponentSnapshot,
} from "./document-components";
import { cavityTableFor } from "./factories";
import { uid } from "./ids";
import { parseLengthMm, setUnconfirmedLength } from "./length";
import type {
  CableEquipmentInstance,
  DirectEquipmentInstance,
  DocumentComponent,
  EquipmentInstance,
  HarnessDoc,
  HNode,
  Point,
  PhysicalWire,
  Segment,
  Table,
  WireContact,
} from "./types";
import { createPhysicalWire, removePhysicalWire, updatePhysicalWire } from "./wire-edit";
import { isDangerousKey } from "./safe-keys";
import { labelColumn } from "./wiring";
import { sameSize, unitLabel, wireUnitOf } from "./wiresize";

export type { CableEquipmentComponent, DirectEquipmentComponent, EquipmentComponent, FuseComponent };
export { fuseColor, fuseRating, isCableEquipmentComponent, isDirectEquipmentComponent };

export function isDirectEquipmentInstance(instance: EquipmentInstance): instance is DirectEquipmentInstance {
  return (instance as { connection?: unknown }).connection === "direct";
}

export function isCableEquipmentInstance(instance: EquipmentInstance): instance is CableEquipmentInstance {
  return !isDirectEquipmentInstance(instance);
}

function isEquipmentComponent(component: unknown): component is EquipmentComponent {
  return isLibraryComponent(component) && component.type === "equipment";
}

export function equipmentChoices(doc: HarnessDoc): EquipmentComponent[] {
  return documentComponentChoices(doc, "equipment").filter(isEquipmentComponent);
}

export function equipmentComponent(
  doc: HarnessDoc,
  instance: EquipmentInstance,
): EquipmentComponent | undefined {
  const component = assignedComponentSnapshot(doc, instance.componentId, "equipment");
  return isEquipmentComponent(component) ? component : undefined;
}

export const equipmentDefinition = equipmentComponent;

export interface EquipmentSlot {
  id: string;
  x: number;
  y: number;
  from: string;
  to: string;
  fuseComponentId?: string;
  fuse?: FuseComponent;
}

function libraryFuse(component: DocumentComponent | undefined): FuseComponent | undefined {
  return component && isLibraryComponent(component) && component.type === "fuse" ? component : undefined;
}

export function equipmentSlots(doc: HarnessDoc, instance: EquipmentInstance): EquipmentSlot[] {
  if (!isDirectEquipmentInstance(instance)) return [];
  const rawComponent = equipmentComponent(doc, instance);
  const component = isDirectEquipmentComponent(rawComponent) ? rawComponent : undefined;
  if (!component) return [];
  return component.properties.fuseSlots.map((slot) => {
    const fuseComponentId = Object.hasOwn(instance.fuseSlots, slot.id)
      ? instance.fuseSlots[slot.id]
      : undefined;
    const fuse = libraryFuse(
      fuseComponentId ? assignedComponentSnapshot(doc, fuseComponentId, "fuse") : undefined,
    );
    return {
      id: slot.id,
      x: slot.x,
      y: slot.y,
      from: slot.from,
      to: slot.to,
      ...(fuseComponentId ? { fuseComponentId } : {}),
      ...(fuse ? { fuse } : {}),
    };
  });
}

export function equipmentFuseChoices(doc: HarnessDoc, instance: EquipmentInstance): DocumentComponent[] {
  if (!isDirectEquipmentInstance(instance)) return [];
  const rawComponent = equipmentComponent(doc, instance);
  const component = isDirectEquipmentComponent(rawComponent) ? rawComponent : undefined;
  const style = component?.properties.fuseStyle;
  return documentComponentChoices(doc, "fuse")
    .filter(
      (choice): choice is FuseComponent =>
        isLibraryComponent(choice) &&
        choice.type === "fuse" &&
        (style === undefined || choice.properties.style === style),
    )
    .sort(
      (a, b) => a.properties.ratedCurrentA - b.properties.ratedCurrentA || a.id.localeCompare(b.id, "en"),
    );
}

export function setEquipmentFuse(
  doc: HarnessDoc,
  instanceId: string,
  slotId: string,
  componentId: string | null,
): boolean {
  if (isDangerousKey(slotId)) return false;
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (!instance || !isDirectEquipmentInstance(instance)) return false;
  const rawComponent = equipmentComponent(doc, instance);
  const component = isDirectEquipmentComponent(rawComponent) ? rawComponent : undefined;
  if (!component || !component.properties.fuseSlots.some(({ id }) => id === slotId)) return false;
  if (componentId === null) {
    if (!Object.hasOwn(instance.fuseSlots, slotId)) return false;
    delete instance.fuseSlots[slotId];
    return true;
  }
  const choice = findComponentChoice(doc, componentId, "fuse");
  if (!choice || !isLibraryComponent(choice) || choice.type !== "fuse") return false;
  const fuseStyle = component.properties.fuseStyle;
  if (fuseStyle !== undefined && choice.properties.style !== fuseStyle) return false;
  const before = instance.fuseSlots[slotId];
  const beforeCount = doc.components?.length ?? 0;
  const library = componentSnapshot(sourceComponentId(choice));
  const snapshot =
    (!choice.artwork || Object.keys(choice.artwork).length === 0) &&
    library?.type === "fuse" &&
    library.artwork
      ? { ...choice, artwork: library.artwork }
      : choice;
  const localId = storeComponentSnapshot(doc, snapshot);
  const added = (doc.components?.length ?? 0) > beforeCount;
  if (before === localId && !added) return false;
  instance.fuseSlots[slotId] = localId;
  return true;
}

export function equipmentAtConnector(doc: HarnessDoc, nodeId: string): CableEquipmentInstance[] {
  return (doc.equipment ?? [])
    .filter(isCableEquipmentInstance)
    .filter(({ cableEndNodeId }) => cableEndNodeId === nodeId);
}

export function equipmentForNode(doc: HarnessDoc, nodeId: string): EquipmentInstance | undefined {
  return (
    doc.equipment?.find(({ equipmentNodeId }) => equipmentNodeId === nodeId) ??
    equipmentAtConnector(doc, nodeId)[0]
  );
}

export function isDirectEquipmentBody(doc: HarnessDoc, nodeId: string): boolean {
  return (doc.equipment ?? []).some(
    (instance) => isDirectEquipmentInstance(instance) && instance.equipmentNodeId === nodeId,
  );
}

export function isEquipmentBodyTable(doc: HarnessDoc, tableId: string): boolean {
  const table = doc.tables.find(({ id }) => id === tableId);
  const node = table && nodeForTable(doc, table);
  return !!node && equipmentForNode(doc, node.id)?.equipmentNodeId === node.id;
}

export function nextEquipmentName(doc: HarnessDoc, prefix = "S"): string {
  const base = prefix.trim() || "S";
  const taken = new Set<string>();
  const add = (name: string | undefined): void => {
    const value = name?.trim().toUpperCase();
    if (value) taken.add(value);
  };
  for (const node of doc.nodes) add(node.name);
  for (const table of doc.tables) add(table.title);
  for (const { owner } of cavityTables(doc)) add(owner);
  for (const contact of doc.contacts ?? []) add(contact.owner);
  let suffix = 1;
  while (taken.has(`${base}${suffix}`.toUpperCase())) suffix++;
  return `${base}${suffix}`;
}

export function equipmentDesignationPrefix(component: unknown): string {
  if (!isDirectEquipmentComponent(component)) return "S";
  return component.properties.designationPrefix?.trim() || "S";
}

export function setEquipmentName(doc: HarnessDoc, instanceId: string, name: string): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (!instance) return false;
  const displayName = name.trim();
  if (displayName === (instance.displayName ?? "")) return false;
  if (displayName) instance.displayName = displayName;
  else delete instance.displayName;
  return true;
}

/** Only editable drawings migrate automatically generated C-designations. */
export function migrateEquipmentDesignations(doc: HarnessDoc): void {
  if (doc.equipmentDesignationsMigrated || !doc.equipment?.length) return;
  for (const instance of doc.equipment) {
    if (!isCableEquipmentInstance(instance)) continue;
    const body = findNode(doc, instance.equipmentNodeId);
    if (!body || !/^C\d+$/.test(body.name)) continue;
    const old = body.name;
    const table = tableForNode(doc, body.id);
    const name = nextEquipmentName(doc);
    renameNode(doc, body, name);
    for (const contact of doc.contacts ?? []) {
      if (contact.nodeId !== body.id && (!table || contact.tableId !== table.id)) continue;
      contact.owner = name;
      for (const wire of doc.wires ?? []) {
        if (wire.to === contact.id && wire.toDisplay?.startsWith(old))
          wire.toDisplay = name + wire.toDisplay.slice(old.length);
      }
    }
  }
  doc.equipmentDesignationsMigrated = true;
}

/** A terminal may receive several complete factory cables at their common physical end. */
export function isSharedEquipmentEnd(doc: HarnessDoc, nodeId: string): boolean {
  const instances = equipmentAtConnector(doc, nodeId);
  if (instances.length < 2) return false;
  const expected = new Set(instances.map(({ cableSegmentId }) => cableSegmentId));
  const attached = segmentsOf(doc, nodeId);
  return (
    expected.size === instances.length &&
    attached.length === expected.size &&
    attached.every(({ id }) => expected.has(id))
  );
}

export function equipmentForSegment(doc: HarnessDoc, segmentId: string): CableEquipmentInstance | undefined {
  return (doc.equipment ?? [])
    .filter(isCableEquipmentInstance)
    .find(({ cableSegmentId }) => cableSegmentId === segmentId);
}

export function equipmentForWire(doc: HarnessDoc, wireId: string): CableEquipmentInstance | undefined {
  return (doc.equipment ?? [])
    .filter(isCableEquipmentInstance)
    .find(({ wireIds }) => Object.values(wireIds).includes(wireId));
}

export function equipmentActualLengthMm(doc: HarnessDoc, instance: EquipmentInstance): number | null {
  if (!isCableEquipmentInstance(instance)) return null;
  const length = parseLengthMm(findSegment(doc, instance.cableSegmentId)?.len);
  return length !== null && Number.isFinite(length) ? length : null;
}

const lengthText = (lengthMm: number): string =>
  `${lengthMm.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 21 })} mm`;

export function setEquipmentCableLength(doc: HarnessDoc, instanceId: string, lengthMm: number): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (!instance || !isCableEquipmentInstance(instance)) return false;
  const segment = findSegment(doc, instance.cableSegmentId);
  const component = equipmentComponent(doc, instance);
  const nominal =
    component && isCableEquipmentComponent(component) ? component.properties.nominalLengthMm : undefined;
  if (!segment || nominal === undefined || !Number.isFinite(lengthMm) || lengthMm <= 0 || lengthMm > nominal)
    return false;
  if (equipmentActualLengthMm(doc, instance) === lengthMm) return false;
  setUnconfirmedLength(segment, lengthText(lengthMm));
  return true;
}

function cableNode(
  doc: HarnessDoc,
  t: Translate,
  at: Point,
  pins: readonly string[],
  body: boolean,
): { node: HNode; table: Table } {
  const name = body ? nextEquipmentName(doc) : nextConnectorName(doc);
  const node: HNode = {
    id: uid("n"),
    kind: "connector",
    name,
    style: body ? "none" : "plug",
    refs: "",
    ...at,
  };
  const table = cavityTableFor(t, node, doc.wireUnit);
  table.rows = pins.map((pin) => [pin, ...Array<string>((table.head?.length ?? 1) - 1).fill("")]);
  doc.nodes.push(node);
  doc.tables.push(table);
  return { node, table };
}

function addContact(doc: HarnessDoc, node: HNode, table: Table, cavity: string): WireContact {
  const contact: WireContact = {
    id: uid("contact-"),
    owner: node.name,
    nodeId: node.id,
    tableId: table.id,
    cavity,
  };
  (doc.contacts ??= []).push(contact);
  return contact;
}

function placeDirectEquipment(
  doc: HarnessDoc,
  t: Translate,
  choice: DirectEquipmentComponent,
  at: Point,
): DirectEquipmentInstance {
  const componentId = storeComponentSnapshot(doc, choice);
  const name = nextEquipmentName(doc, choice.properties.designationPrefix ?? "S");
  const node: HNode = {
    id: uid("n"),
    kind: "connector",
    name,
    style: "none",
    refs: "",
    ...at,
  };
  const table = cavityTableFor(t, node, doc.wireUnit);
  table.rows = choice.properties.pins.map((pin) => [
    pin.id,
    ...Array<string>((table.head?.length ?? 1) - 1).fill(""),
  ]);
  doc.nodes.push(node);
  doc.tables.push(table);
  for (const pin of choice.properties.pins) addContact(doc, node, table, pin.id);
  const instance: DirectEquipmentInstance = {
    id: uid("equipment-"),
    componentId,
    equipmentNodeId: node.id,
    connection: "direct",
    fuseSlots: {},
  };
  (doc.equipment ??= []).push(instance);
  doc.equipmentDesignationsMigrated = true;
  return instance;
}

/** Place an item and its individual conductors in the caller's single store transaction. */
export function placeEquipment(
  doc: HarnessDoc,
  t: Translate,
  component: DocumentComponent,
  at: Point,
): EquipmentInstance | undefined {
  if (!isEquipmentComponent(component)) return undefined;
  const choice = resolveEquipmentChoice(doc, component);
  if (!isEquipmentComponent(choice)) return undefined;
  if (isDirectEquipmentComponent(choice)) return placeDirectEquipment(doc, t, choice, at);
  if (!isCableEquipmentComponent(choice)) return undefined;
  const { conductors, connector, nominalLengthMm } = choice.properties;
  const connectorChoice =
    connector &&
    (doc.components?.includes(choice)
      ? assignedComponentSnapshot(doc, connector.componentId, "connector")
      : findComponentChoice(doc, connector.componentId, "connector"));
  const connectorType = connectorChoice && documentConnectorTypes([connectorChoice], undefined)[0];
  if (
    connector &&
    (!connectorType || Object.values(connector.pins).some((pin) => !connectorType.pins.includes(pin)))
  )
    return undefined;

  const componentId = storeComponentSnapshot(doc, choice);
  const body = cableNode(
    doc,
    t,
    at,
    conductors.map(({ id }) => id),
    true,
  );
  const endAt = { x: at.x + 260, y: at.y };
  const end =
    connectorType && connectorChoice
      ? placeTypedConnector(
          doc,
          t,
          { ...connectorType, id: storeComponentSnapshot(doc, connectorChoice) },
          endAt,
          endAt,
        )
      : cableNode(
          doc,
          t,
          endAt,
          conductors.map(({ id }) => id),
          false,
        );
  const segment = {
    id: uid("s"),
    a: body.node.id,
    b: end.node.id,
    len: lengthText(nominalLengthMm),
    refs: "",
  };
  doc.segments.push(segment);
  const entries = conductors.map(({ id, color, section, sectionUnit, func }) => {
    const from = addContact(doc, body.node, body.table, id);
    const to = addContact(doc, end.node, end.table, connector?.pins[id] ?? id);
    const figure = sectionUnit === "awg" && section <= 0 ? `${1 - section}/0` : String(section);
    const wire = createPhysicalWire(doc, {
      from: from.id,
      to: to.id,
      color,
      section: `${figure} ${unitLabel(sectionUnit)}`,
      func,
      label: "",
    })!;
    return [id, wire.id] as const;
  });
  const instance: CableEquipmentInstance = {
    id: uid("equipment-"),
    componentId,
    equipmentNodeId: body.node.id,
    cableEndNodeId: end.node.id,
    cableSegmentId: segment.id,
    wireIds: Object.fromEntries(entries),
  };
  (doc.equipment ??= []).push(instance);
  doc.equipmentDesignationsMigrated = true;
  return instance;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && !!value.trim();

export class EquipmentIntegrityError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = "EquipmentIntegrityError";
  }
}

/** Reject malformed ownership records rather than silently treating factory wires as harness material. */
export function normalizeEquipment(raw: unknown): EquipmentInstance[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new EquipmentIntegrityError("Invalid equipment records");
  return raw.map((item: unknown): EquipmentInstance => {
    if (!record(item) || !nonempty(item.id)) throw new EquipmentIntegrityError("Invalid equipment record");
    if (Object.hasOwn(item, "connection")) {
      if (
        item.connection !== "direct" ||
        !nonempty(item.componentId) ||
        !nonempty(item.equipmentNodeId) ||
        !record(item.fuseSlots) ||
        Object.hasOwn(item, "cableEndNodeId") ||
        Object.hasOwn(item, "cableSegmentId") ||
        Object.hasOwn(item, "wireIds")
      )
        throw new EquipmentIntegrityError("Invalid equipment record");
      const fuseSlots: Array<readonly [string, string]> = [];
      for (const [slot, fuse] of Object.entries(item.fuseSlots)) {
        if (isDangerousKey(slot)) continue;
        if (!nonempty(slot) || !nonempty(fuse))
          throw new EquipmentIntegrityError("Invalid equipment fuse slot");
        fuseSlots.push([slot, fuse]);
      }
      return {
        id: item.id,
        ...(nonempty(item.displayName) ? { displayName: item.displayName.trim() } : {}),
        componentId: item.componentId,
        equipmentNodeId: item.equipmentNodeId,
        connection: "direct",
        fuseSlots: Object.fromEntries(fuseSlots),
      };
    }
    if (Object.hasOwn(item, "fuseSlots")) throw new EquipmentIntegrityError("Invalid equipment record");
    if (
      !nonempty(item.componentId) ||
      !nonempty(item.equipmentNodeId) ||
      !nonempty(item.cableEndNodeId) ||
      !nonempty(item.cableSegmentId) ||
      !record(item.wireIds)
    )
      throw new EquipmentIntegrityError("Invalid equipment record");
    const wires: Array<readonly [string, string]> = [];
    for (const [conductor, wire] of Object.entries(item.wireIds)) {
      if (isDangerousKey(conductor)) continue;
      if (!nonempty(conductor) || !nonempty(wire))
        throw new EquipmentIntegrityError("Invalid equipment wire reference");
      wires.push([conductor, wire]);
    }
    return {
      id: item.id,
      ...(nonempty(item.displayName) ? { displayName: item.displayName.trim() } : {}),
      componentId: item.componentId,
      equipmentNodeId: item.equipmentNodeId,
      cableEndNodeId: item.cableEndNodeId,
      cableSegmentId: item.cableSegmentId,
      wireIds: Object.fromEntries(wires),
    };
  });
}

export interface EquipmentConflict {
  kind: "length" | "ownership";
  equipmentId: string;
  nominalLengthMm?: number;
}

export function equipmentConflicts(doc: HarnessDoc): EquipmentConflict[] {
  const result: EquipmentConflict[] = [];
  const used = new Set<string>();
  const endIds = new Set(
    (doc.equipment ?? []).filter(isCableEquipmentInstance).map(({ cableEndNodeId }) => cableEndNodeId),
  );
  for (const instance of doc.equipment ?? []) {
    if (isDirectEquipmentInstance(instance)) {
      const { id, equipmentNodeId } = instance;
      const rawComponent = equipmentComponent(doc, instance);
      const directComponent = isDirectEquipmentComponent(rawComponent) ? rawComponent : undefined;
      const body = findNode(doc, equipmentNodeId);
      const table = tableForNode(doc, equipmentNodeId);
      let valid = !!directComponent && !!body && body.kind === "connector" && !!table;
      if (valid && directComponent && table) {
        const cavity = tableColumns(table).cavity;
        const pins = directComponent.properties.pins;
        valid =
          cavity !== undefined &&
          table.rows.length === pins.length &&
          table.rows.every((row, index) => cell(row, cavity) === pins[index]?.id) &&
          pins.every((pin) =>
            (doc.contacts ?? []).some(
              (contact) =>
                contact.cavity === pin.id &&
                contact.nodeId === equipmentNodeId &&
                contact.tableId === table.id,
            ),
          );
        if (valid) {
          const slotIds = new Set(directComponent.properties.fuseSlots.map(({ id: slotId }) => slotId));
          valid = Object.entries(instance.fuseSlots).every(
            ([slotId, fuseId]) => slotIds.has(slotId) && nonempty(fuseId),
          );
        }
      }
      if (!valid) result.push({ kind: "ownership", equipmentId: id });
      continue;
    }
    if (!isCableEquipmentInstance(instance)) continue;
    const { id, cableSegmentId, equipmentNodeId, cableEndNodeId, wireIds } = instance;
    const rawComponent = equipmentComponent(doc, instance);
    const component = isCableEquipmentComponent(rawComponent) ? rawComponent : undefined;
    const body = findNode(doc, equipmentNodeId);
    const end = findNode(doc, cableEndNodeId);
    const segment = findSegment(doc, cableSegmentId);
    const bodyTable = tableForNode(doc, equipmentNodeId);
    const endTable = tableForNode(doc, cableEndNodeId);
    const length = equipmentActualLengthMm(doc, instance);
    const nominalLengthMm = component?.properties.nominalLengthMm;
    const recommended = component?.properties.connector;
    const connectorSnapshot =
      recommended && assignedComponentSnapshot(doc, recommended.componentId, "connector");
    const connectorType = connectorSnapshot && documentConnectorTypes([connectorSnapshot], undefined)[0];
    const missingRecommendation =
      recommended &&
      (!connectorType || Object.values(recommended.pins).some((pin) => !connectorType.pins.includes(pin)));
    if (
      nominalLengthMm !== undefined &&
      (length === null || !Number.isFinite(length) || length <= 0 || length > nominalLengthMm)
    )
      result.push({ kind: "length", equipmentId: id, nominalLengthMm });
    const wireIdSet = new Set(Object.values(wireIds));
    const membership = [id, equipmentNodeId, cableSegmentId, ...Object.values(wireIds)];
    const attachedEquipment = equipmentAtConnector(doc, cableEndNodeId);
    const endWireIds = new Set(attachedEquipment.flatMap(({ wireIds }) => Object.values(wireIds)));
    const unit = wireUnitOf(doc);
    const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
    const ownedContactIds = new Set<string>();
    const bodyContacts = new Set(
      (doc.contacts ?? []).filter(({ nodeId }) => nodeId === equipmentNodeId).map(({ id }) => id),
    );
    const endContacts = new Set(
      (doc.contacts ?? []).filter(({ nodeId }) => nodeId === cableEndNodeId).map(({ id }) => id),
    );
    const wireById = new Map(doc.wires?.map((wire) => [wire.id, wire]));
    const bodyPins =
      bodyTable && new Set(bodyTable.rows.map((row) => cell(row, tableColumns(bodyTable).cavity)));
    const endPins = endTable && new Set(endTable.rows.map((row) => cell(row, tableColumns(endTable).cavity)));
    const validWires = component?.properties.conductors.every((conductor) => {
      const wire = wireById.get(wireIds[conductor.id] ?? "");
      const from = wire && contacts.get(wire.from);
      const to = wire && contacts.get(wire.to);
      if (!wire || !from || !to) return false;
      if (ownedContactIds.has(from.id)) return false;
      ownedContactIds.add(from.id);
      const section =
        conductor.sectionUnit === "awg" && conductor.section <= 0
          ? `${1 - conductor.section}/0`
          : String(conductor.section);
      return (
        from.nodeId === equipmentNodeId &&
        from.tableId === bodyTable?.id &&
        from.owner === body?.name &&
        from.cavity === conductor.id &&
        to.nodeId === cableEndNodeId &&
        to.tableId === endTable?.id &&
        to.owner === end?.name &&
        !!to.cavity &&
        bodyPins?.has(from.cavity) &&
        endPins?.has(to.cavity) &&
        wire.color === conductor.color.trim() &&
        wire.func === conductor.func.trim() &&
        sameSize(wire.section, unit, section, conductor.sectionUnit) &&
        !wire.fromTermination &&
        !wire.manualRoute
      );
    });
    const extraWires = (doc.wires ?? []).some(
      (wire) =>
        (!wireIdSet.has(wire.id) && [wire.from, wire.to].some((contactId) => bodyContacts.has(contactId))) ||
        (!endWireIds.has(wire.id) && [wire.from, wire.to].some((contactId) => endContacts.has(contactId))),
    );
    const physicalPins = (doc.contacts ?? [])
      .filter(({ nodeId }) => nodeId === cableEndNodeId)
      .map(({ cavity }) => cavity);
    const shared = attachedEquipment.length > 1;
    if (
      !component ||
      (instance.displayName !== undefined &&
        (!nonempty(instance.displayName) || instance.displayName !== instance.displayName.trim())) ||
      missingRecommendation ||
      !body ||
      !end ||
      !segment ||
      !bodyTable ||
      !endTable ||
      body.kind !== "connector" ||
      body.style !== "none" ||
      body.mate ||
      body.endProtection ||
      bodyTable.connectorTypeId ||
      bodyTable.housing ||
      end.kind !== "connector" ||
      end.style === "splice" ||
      segmentsOf(doc, equipmentNodeId).length !== 1 ||
      (shared ? !isSharedEquipmentEnd(doc, cableEndNodeId) : segmentsOf(doc, cableEndNodeId).length !== 1) ||
      new Set(physicalPins).size !== physicalPins.length ||
      !(
        [segment.a, segment.b].includes(equipmentNodeId) && [segment.a, segment.b].includes(cableEndNodeId)
      ) ||
      wireIdSet.size !== component.properties.conductors.length ||
      Object.keys(wireIds).length !== wireIdSet.size ||
      membership.some((member) => used.has(member) || endIds.has(member)) ||
      new Set(membership).size !== membership.length ||
      !validWires ||
      extraWires
    ) {
      result.push({ kind: "ownership", equipmentId: id });
    }
    for (const member of membership) used.add(member);
  }
  return result;
}

interface CableTransition {
  source: string;
  target: string;
  from: Map<string, string>;
  toBefore: Map<string, string>;
  toAfter: Map<string, string>;
}

// A model operation records its exact endpoint transfer for the current Store transaction.
// A direct edit of a wire or the instance's cableEndNodeId cannot grant itself that permission.
const cableTransitions = new WeakMap<HarnessDoc, Map<string, CableTransition>>();

/** Immutable membership across edits; cable transfers must use the dedicated operations. */
export function equipmentEditConflict(doc: HarnessDoc, previous: HarnessDoc): EquipmentConflict | undefined {
  const transitions = cableTransitions.get(doc);
  cableTransitions.delete(doc);
  for (const old of previous.equipment ?? []) {
    const current = doc.equipment?.find(({ id }) => id === old.id);
    if (isDirectEquipmentInstance(old)) {
      if (!current) {
        if (findNode(doc, old.equipmentNodeId)) return { kind: "ownership", equipmentId: old.id };
        continue;
      }
      if (
        !isDirectEquipmentInstance(current) ||
        old.componentId !== current.componentId ||
        old.equipmentNodeId !== current.equipmentNodeId ||
        JSON.stringify(equipmentComponent(doc, current)) !== JSON.stringify(equipmentComponent(previous, old))
      )
        return { kind: "ownership", equipmentId: old.id };
      continue;
    }
    if (!isCableEquipmentInstance(old)) continue;
    if (!current) {
      const endStillUsed = equipmentAtConnector(doc, old.cableEndNodeId).length > 0;
      if (
        findNode(doc, old.equipmentNodeId) ||
        (!endStillUsed && findNode(doc, old.cableEndNodeId)) ||
        findSegment(doc, old.cableSegmentId) ||
        doc.wires?.some(({ id }) => Object.values(old.wireIds).includes(id))
      )
        return { kind: "ownership", equipmentId: old.id };
      continue;
    }
    if (!isCableEquipmentInstance(current)) return { kind: "ownership", equipmentId: old.id };
    const move = transitions?.get(old.id);
    const transfer =
      move?.source === old.cableEndNodeId && move.target === current.cableEndNodeId ? move : undefined;
    if (
      old.componentId !== current.componentId ||
      old.equipmentNodeId !== current.equipmentNodeId ||
      old.cableSegmentId !== current.cableSegmentId ||
      JSON.stringify(old.wireIds) !== JSON.stringify(current.wireIds) ||
      (old.cableEndNodeId !== current.cableEndNodeId && !transfer) ||
      JSON.stringify(equipmentComponent(doc, current)) !== JSON.stringify(equipmentComponent(previous, old))
    )
      return { kind: "ownership", equipmentId: old.id };
    const changedEnd = Object.values(old.wireIds).some((id) => {
      const a = previous.wires?.find((wire) => wire.id === id);
      const b = doc.wires?.find((wire) => wire.id === id);
      if (!a || !b) return false;
      return (
        a.from !== b.from ||
        (a.to !== b.to &&
          !(
            transfer?.from.get(id) === a.from &&
            transfer.toBefore.get(id) === a.to &&
            transfer.toAfter.get(id) === b.to
          ))
      );
    });
    if (changedEnd) return { kind: "ownership", equipmentId: old.id };
  }
  const known = equipmentConflicts(previous);
  return equipmentConflicts(doc).find((issue) => {
    if (!known.some((old) => old.kind === issue.kind && old.equipmentId === issue.equipmentId)) return true;
    const old = previous.equipment?.find(({ id }) => id === issue.equipmentId);
    const current = doc.equipment?.find(({ id }) => id === issue.equipmentId);
    return (
      issue.kind === "length" &&
      old &&
      current &&
      isCableEquipmentInstance(old) &&
      isCableEquipmentInstance(current) &&
      findSegment(previous, old.cableSegmentId)?.len !== findSegment(doc, current.cableSegmentId)?.len
    );
  });
}

/** A removed projection must not leave duplicate vacant rows for one physical contact. */
export function releaseEquipmentCableRows(
  table: Table,
  wires: readonly PhysicalWire[],
  releasedRows: ReadonlySet<number>,
): void {
  const cols = tableColumns(table);
  const occupied = new Set(
    table.rows.flatMap((row, index) => (releasedRows.has(index) ? [] : [cell(row, cols.cavity)])),
  );
  const fields = [
    labelColumn(table.head),
    cols.dest,
    cols.destPin,
    cols.color,
    cols.section,
    cols.type,
    cols.func,
  ];
  const remap = new Map<number, number>();
  table.rows = table.rows.filter((row, index) => {
    if (releasedRows.has(index)) {
      const cavity = cell(row, cols.cavity);
      if (occupied.has(cavity)) return false;
      occupied.add(cavity);
      for (const col of fields) if (col !== undefined && col >= 0) row[col] = "";
    }
    remap.set(index, remap.size);
    return true;
  });
  for (const wire of wires) {
    for (const source of wire.sources ?? []) {
      const next = source.tableId === table.id ? remap.get(source.row) : undefined;
      if (next !== undefined) source.row = next;
    }
  }
}

function factoryWires(doc: HarnessDoc, instance: CableEquipmentInstance): PhysicalWire[] {
  const ids = new Set(Object.values(instance.wireIds));
  return (doc.wires ?? []).filter(({ id }) => ids.has(id));
}

function releasedRows(tableId: string, wires: readonly PhysicalWire[]): Set<number> {
  return new Set(
    wires.flatMap(({ sources }) =>
      (sources ?? []).filter((source) => source.tableId === tableId).map(({ row }) => row),
    ),
  );
}

function removeEquipmentNodes(doc: HarnessDoc, nodes: ReadonlySet<string>): void {
  const tables = new Set(
    doc.tables
      .filter((table) => {
        if (!table.node && table.kind !== "table") return false;
        const node = nodeForTable(doc, table);
        return node && nodes.has(node.id);
      })
      .map(({ id }) => id),
  );
  const segments = new Set(
    doc.segments.filter(({ a, b }) => nodes.has(a) || nodes.has(b)).map(({ id }) => id),
  );
  doc.segments = doc.segments.filter(({ id }) => !segments.has(id));
  doc.inlines = doc.inlines.filter(({ seg }) => !segments.has(seg));
  if (doc.schematic) {
    for (const node of doc.nodes) if (nodes.has(node.id)) delete doc.schematic[node.name];
    if (!Object.keys(doc.schematic).length) delete doc.schematic;
  }
  doc.nodes = doc.nodes.filter(({ id }) => !nodes.has(id));
  doc.tables = doc.tables.filter(({ id }) => !tables.has(id));
  if (doc.contacts)
    doc.contacts = doc.contacts.filter(
      ({ nodeId, tableId }) => !(nodeId && nodes.has(nodeId)) && !(tableId && tables.has(tableId)),
    );
}

function removeDepartedWireProtection(node: HNode, wires: readonly PhysicalWire[]): void {
  const ids = new Set(wires.map(({ id }) => id));
  const protection = node.endProtection;
  if (!protection) return;
  for (const assignment of protection.contacts) {
    if (assignment.heatShrink?.mode !== "wires") continue;
    assignment.heatShrink.wireIds = assignment.heatShrink.wireIds.filter((id) => !ids.has(id));
    if (!assignment.heatShrink.wireIds.length) delete assignment.heatShrink;
  }
  protection.contacts = protection.contacts.filter(
    ({ terminalId, insulatorId, heatShrink }) => terminalId || insulatorId || heatShrink,
  );
  if (!protection.contacts.length && !protection.bootId && !protection.groups?.length)
    delete node.endProtection;
}

/** Whether moving the last cable would discard physical source-end parts. */
export function equipmentCableSourceHasParts(doc: HarnessDoc, instanceId: string): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (!instance || !isCableEquipmentInstance(instance)) return false;
  if (equipmentAtConnector(doc, instance.cableEndNodeId).length !== 1) return false;
  const node = findNode(doc, instance.cableEndNodeId);
  const table = tableForNode(doc, instance.cableEndNodeId);
  return !!(
    node?.endProtection ||
    table?.connectorTypeId ||
    table?.legacyHousingId ||
    table?.housing ||
    factoryWires(doc, instance).some(({ toTermination }) => toTermination)
  );
}

function moveCable(
  doc: HarnessDoc,
  instance: CableEquipmentInstance,
  target: HNode,
  targetTable: Table,
  pins: Readonly<Record<string, string>>,
): void {
  const sourceId = instance.cableEndNodeId;
  const source = findNode(doc, sourceId)!;
  const sourceTable = tableForNode(doc, sourceId)!;
  const wires = factoryWires(doc, instance);
  const rows = releasedRows(sourceTable.id, wires);
  const existing = new Map(
    (doc.contacts ?? [])
      .filter(({ nodeId }) => nodeId === target.id)
      .map((contact) => [contact.cavity, contact]),
  );
  const before = new Map(wires.map(({ id, to }) => [id, to]));
  for (const [conductor, id] of Object.entries(instance.wireIds)) {
    const cavity = pins[conductor]!;
    let contact = existing.get(cavity);
    if (!contact) {
      contact = addContact(doc, target, targetTable, cavity);
      existing.set(cavity, contact);
    }
    updatePhysicalWire(doc, id, { to: contact.id, toTermination: undefined });
  }
  const segment = findSegment(doc, instance.cableSegmentId)!;
  if (segment.a === sourceId) segment.a = target.id;
  else segment.b = target.id;
  instance.cableEndNodeId = target.id;
  if (equipmentAtConnector(doc, sourceId).length) {
    releaseEquipmentCableRows(sourceTable, doc.wires ?? [], rows);
    removeDepartedWireProtection(source, wires);
  } else removeEquipmentNodes(doc, new Set([sourceId]));
  let transitions = cableTransitions.get(doc);
  if (!transitions) cableTransitions.set(doc, (transitions = new Map<string, CableTransition>()));
  const prior = transitions.get(instance.id);
  transitions.set(instance.id, {
    source: prior?.source ?? sourceId,
    target: target.id,
    from: prior?.from ?? new Map(wires.map(({ id, from }) => [id, from])),
    toBefore: prior?.toBefore ?? before,
    toAfter: new Map(wires.map(({ id, to }) => [id, to])),
  });
  normalizeMates(doc);
}

/** Keep a cable approaching the previously installed connector from its wire side. */
function approachConnector(doc: HarnessDoc, segment: Segment, target: HNode, direction: Point): void {
  const path = segmentPath(doc, segment);
  if (!path) return;
  const reverse = segment.a === target.id;
  if (reverse) path.reverse();
  const previous = path[path.length - 2];
  if (!previous) return;
  const dx = previous.x - target.x;
  const dy = previous.y - target.y;
  const along = dx * direction.x + dy * direction.y;
  if (along >= 0) return;
  const perpendicular = { x: -direction.y, y: direction.x };
  const lateral = dx * perpendicular.x + dy * perpendicular.y;
  const clearance = 50;
  const offset = (lateral < 0 ? -1 : 1) * Math.max(Math.abs(lateral), clearance);
  const approach = { x: target.x + direction.x * clearance, y: target.y + direction.y * clearance };
  const bends = path.slice(1, -1);
  if (offset !== lateral)
    bends.push({
      x: previous.x + perpendicular.x * (offset - lateral),
      y: previous.y + perpendicular.y * (offset - lateral),
    });
  bends.push(
    { x: approach.x + perpendicular.x * offset, y: approach.y + perpendicular.y * offset },
    approach,
  );
  segment.points = reverse ? bends.reverse() : bends;
}

/** Join one independently routable factory cable to an explicitly chosen equipment connector. */
export function attachEquipmentCable(
  doc: HarnessDoc,
  instanceId: string,
  targetNodeId: string,
  pinMapping: Readonly<Record<string, string>>,
  options: { discardSourceConnector?: boolean } = {},
): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  const targetEquipment = equipmentAtConnector(doc, targetNodeId);
  if (
    !instance ||
    !isCableEquipmentInstance(instance) ||
    !targetEquipment.length ||
    instance.cableEndNodeId === targetNodeId
  )
    return false;
  const source = findNode(doc, instance.cableEndNodeId);
  const target = findNode(doc, targetNodeId);
  const targetTable = tableForNode(doc, targetNodeId);
  if (
    !source ||
    !target ||
    !targetTable ||
    (source.mate && equipmentAtConnector(doc, source.id).length === 1)
  )
    return false;
  if (equipmentCableSourceHasParts(doc, instanceId) && !options.discardSourceConnector) return false;
  const affected = new Set([...targetEquipment, ...equipmentAtConnector(doc, source.id)].map(({ id }) => id));
  if (
    equipmentConflicts(doc).some(({ equipmentId, kind }) => kind === "ownership" && affected.has(equipmentId))
  )
    return false;
  const cavities = new Set(
    targetTable.rows.map((row) => cell(row, tableColumns(targetTable).cavity)).filter(Boolean),
  );
  const conductors = Object.keys(instance.wireIds);
  if (
    Object.keys(pinMapping).length !== conductors.length ||
    conductors.some((id) => !Object.hasOwn(pinMapping, id) || !cavities.has(pinMapping[id] ?? ""))
  )
    return false;
  const previousSegment = segmentsOf(doc, target.id)[0]!;
  const facing = target.facing && facingVector(target.facing);
  const direction = facing
    ? { x: -facing.x, y: -facing.y }
    : branchDirection(doc, previousSegment, target.id);
  moveCable(doc, instance, target, targetTable, pinMapping);
  const segment = findSegment(doc, instance.cableSegmentId)!;
  // The target's unforced orientation continues to follow its original first branch.
  const currentIndex = doc.segments.indexOf(segment);
  const firstIndex = doc.segments.indexOf(previousSegment);
  if (currentIndex < firstIndex) {
    doc.segments.splice(currentIndex, 1);
    doc.segments.splice(firstIndex, 0, segment);
  }
  if (direction) approachConnector(doc, segment, target, direction);
  return true;
}

/** Move just this cable away from a shared connector into a new unassigned cable end. */
export function detachEquipmentCable(doc: HarnessDoc, t: Translate, instanceId: string): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (
    !instance ||
    !isCableEquipmentInstance(instance) ||
    equipmentAtConnector(doc, instance.cableEndNodeId).length < 2
  )
    return false;
  const source = findNode(doc, instance.cableEndNodeId);
  if (
    !source ||
    equipmentConflicts(doc).some(
      ({ equipmentId, kind }) => equipmentId === instanceId && kind === "ownership",
    )
  )
    return false;
  const conductors = Object.keys(instance.wireIds);
  const target = cableNode(doc, t, { x: source.x, y: source.y + 100 }, conductors, false);
  moveCable(
    doc,
    instance,
    target.node,
    target.table,
    Object.fromEntries(conductors.map((id) => [id, id] as const)),
  );
  return true;
}

/** Remove this purchased item, retaining a connector still used by another cable. */
export function deleteEquipment(doc: HarnessDoc, instance: EquipmentInstance): void {
  if (isDirectEquipmentInstance(instance)) {
    const body = findNode(doc, instance.equipmentNodeId);
    const table = tableForNode(doc, instance.equipmentNodeId);
    const contactIds = new Set(
      (doc.contacts ?? [])
        .filter(
          (contact) =>
            contact.nodeId === instance.equipmentNodeId ||
            (table ? contact.tableId === table.id : false) ||
            (!contact.nodeId && !contact.tableId && !!body?.name && contact.owner === body.name),
        )
        .map(({ id }) => id),
    );
    for (const wire of [...(doc.wires ?? [])]) {
      if (contactIds.has(wire.from) || contactIds.has(wire.to)) removePhysicalWire(doc, wire.id);
    }
    doc.equipment = doc.equipment?.filter(({ id }) => id !== instance.id);
    removeEquipmentNodes(doc, new Set([instance.equipmentNodeId]));
    if (!doc.equipment?.length) delete doc.equipment;
    normalizeMates(doc);
    return;
  }
  if (!isCableEquipmentInstance(instance)) return;
  const wires = factoryWires(doc, instance);
  const end = findNode(doc, instance.cableEndNodeId);
  const endTable = tableForNode(doc, instance.cableEndNodeId);
  const rows = endTable && releasedRows(endTable.id, wires);
  for (const wire of wires) removePhysicalWire(doc, wire.id);
  doc.segments = doc.segments.filter(({ id }) => id !== instance.cableSegmentId);
  doc.inlines = doc.inlines.filter(({ seg }) => seg !== instance.cableSegmentId);
  doc.equipment = doc.equipment?.filter(({ id }) => id !== instance.id);
  const nodes = new Set([instance.equipmentNodeId]);
  if (equipmentAtConnector(doc, instance.cableEndNodeId).length) {
    if (endTable && rows) releaseEquipmentCableRows(endTable, doc.wires ?? [], rows);
    if (end) removeDepartedWireProtection(end, wires);
  } else nodes.add(instance.cableEndNodeId);
  removeEquipmentNodes(doc, nodes);
  if (!doc.equipment?.length) delete doc.equipment;
  normalizeMates(doc);
}
