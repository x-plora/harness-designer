import type { Translate } from "@/i18n";
import { isLibraryComponent, type LibraryComponent } from "./component-library";
import { nextConnectorName, placeTypedConnector } from "./connector-types";
import { findNode, findSegment, tableForNode, segmentsOf, tableColumns, cell, normalizeMates } from "./doc";
import {
  assignedComponentSnapshot,
  documentComponentChoices,
  documentConnectorTypes,
  findComponentChoice,
  resolveEquipmentChoice,
  storeComponentSnapshot,
} from "./document-components";
import { cavityTableFor } from "./factories";
import { uid } from "./ids";
import { parseLengthMm, setUnconfirmedLength } from "./length";
import type {
  DocumentComponent,
  EquipmentInstance,
  HarnessDoc,
  HNode,
  Point,
  Table,
  WireContact,
} from "./types";
import { createPhysicalWire } from "./wire-edit";
import { sameSize, unitLabel, wireUnitOf } from "./wiresize";

export type EquipmentComponent = DocumentComponent & Extract<LibraryComponent, { type: "equipment" }>;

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

export function equipmentForNode(doc: HarnessDoc, nodeId: string): EquipmentInstance | undefined {
  return doc.equipment?.find(
    ({ equipmentNodeId, cableEndNodeId }) => equipmentNodeId === nodeId || cableEndNodeId === nodeId,
  );
}

export function equipmentForSegment(doc: HarnessDoc, segmentId: string): EquipmentInstance | undefined {
  return doc.equipment?.find(({ cableSegmentId }) => cableSegmentId === segmentId);
}

export function equipmentForWire(doc: HarnessDoc, wireId: string): EquipmentInstance | undefined {
  return doc.equipment?.find(({ wireIds }) => Object.values(wireIds).includes(wireId));
}

export function equipmentActualLengthMm(doc: HarnessDoc, instance: EquipmentInstance): number | null {
  const length = parseLengthMm(findSegment(doc, instance.cableSegmentId)?.len);
  return length !== null && Number.isFinite(length) ? length : null;
}

const lengthText = (lengthMm: number): string =>
  `${lengthMm.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 21 })} mm`;

export function setEquipmentCableLength(doc: HarnessDoc, instanceId: string, lengthMm: number): boolean {
  const instance = doc.equipment?.find(({ id }) => id === instanceId);
  if (!instance) return false;
  const segment = findSegment(doc, instance.cableSegmentId);
  const nominal = equipmentComponent(doc, instance)?.properties.nominalLengthMm;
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
  const name = nextConnectorName(doc);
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
  const instance: EquipmentInstance = {
    id: uid("equipment-"),
    componentId,
    equipmentNodeId: body.node.id,
    cableEndNodeId: end.node.id,
    cableSegmentId: segment.id,
    wireIds: Object.fromEntries(entries),
  };
  (doc.equipment ??= []).push(instance);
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
  return raw.map((item: unknown) => {
    if (
      !record(item) ||
      !nonempty(item.id) ||
      !nonempty(item.componentId) ||
      !nonempty(item.equipmentNodeId) ||
      !nonempty(item.cableEndNodeId) ||
      !nonempty(item.cableSegmentId) ||
      !record(item.wireIds)
    )
      throw new EquipmentIntegrityError("Invalid equipment record");
    const wires = Object.entries(item.wireIds).map(([conductor, wire]) => {
      if (!nonempty(conductor) || !nonempty(wire))
        throw new EquipmentIntegrityError("Invalid equipment wire reference");
      return [conductor, wire] as const;
    });
    return {
      id: item.id,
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
  for (const instance of doc.equipment ?? []) {
    const { id, cableSegmentId, equipmentNodeId, cableEndNodeId, wireIds } = instance;
    const component = equipmentComponent(doc, instance);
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
    const membership = [id, equipmentNodeId, cableEndNodeId, cableSegmentId, ...Object.values(wireIds)];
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
      if (ownedContactIds.has(from.id) || ownedContactIds.has(to.id)) return false;
      ownedContactIds.add(from.id);
      ownedContactIds.add(to.id);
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
        !wireIdSet.has(wire.id) &&
        [wire.from, wire.to].some((contactId) => bodyContacts.has(contactId) || endContacts.has(contactId)),
    );
    if (
      !component ||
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
      segmentsOf(doc, cableEndNodeId).length !== 1 ||
      !(
        [segment.a, segment.b].includes(equipmentNodeId) && [segment.a, segment.b].includes(cableEndNodeId)
      ) ||
      wireIdSet.size !== component.properties.conductors.length ||
      Object.keys(wireIds).length !== wireIdSet.size ||
      membership.some((member) => used.has(member)) ||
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

/** Immutable membership across edits; the cable-end pin label and installed parts may change. */
export function equipmentEditConflict(doc: HarnessDoc, previous: HarnessDoc): EquipmentConflict | undefined {
  for (const old of previous.equipment ?? []) {
    const current = doc.equipment?.find(({ id }) => id === old.id);
    if (!current) {
      if (
        findNode(doc, old.equipmentNodeId) ||
        findNode(doc, old.cableEndNodeId) ||
        findSegment(doc, old.cableSegmentId) ||
        doc.wires?.some(({ id }) => Object.values(old.wireIds).includes(id))
      )
        return { kind: "ownership", equipmentId: old.id };
      continue;
    }
    if (
      JSON.stringify(old) !== JSON.stringify(current) ||
      JSON.stringify(equipmentComponent(doc, current)) !== JSON.stringify(equipmentComponent(previous, old))
    )
      return { kind: "ownership", equipmentId: old.id };
    const changedEnd = Object.values(old.wireIds).some((id) => {
      const a = previous.wires?.find((wire) => wire.id === id);
      const b = doc.wires?.find((wire) => wire.id === id);
      return a && b && (a.from !== b.from || a.to !== b.to);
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
      findSegment(previous, old.cableSegmentId)?.len !== findSegment(doc, current.cableSegmentId)?.len
    );
  });
}

/** Remove the entire purchased item, along with its own geometry, projections and contacts. */
export function deleteEquipment(doc: HarnessDoc, instance: EquipmentInstance): void {
  const nodes = new Set([instance.equipmentNodeId, instance.cableEndNodeId]);
  const segments = new Set(
    doc.segments.filter(({ a, b }) => nodes.has(a) || nodes.has(b)).map(({ id }) => id),
  );
  const tables = new Set(doc.tables.filter(({ node }) => node && nodes.has(node)).map(({ id }) => id));
  const contacts = new Set(
    (doc.contacts ?? [])
      .filter(({ nodeId, tableId }) => (nodeId && nodes.has(nodeId)) || (tableId && tables.has(tableId)))
      .map(({ id }) => id),
  );
  if (doc.schematic) {
    for (const node of doc.nodes) if (nodes.has(node.id)) delete doc.schematic[node.name];
    if (!Object.keys(doc.schematic).length) delete doc.schematic;
  }
  doc.nodes = doc.nodes.filter(({ id }) => !nodes.has(id));
  doc.segments = doc.segments.filter(({ id }) => !segments.has(id));
  doc.inlines = doc.inlines.filter(({ seg }) => !segments.has(seg));
  doc.tables = doc.tables.filter(({ id }) => !tables.has(id));
  if (doc.contacts) doc.contacts = doc.contacts.filter(({ id }) => !contacts.has(id));
  if (doc.wires)
    doc.wires = doc.wires.filter(
      ({ id, from, to }) =>
        !Object.values(instance.wireIds).includes(id) && !contacts.has(from) && !contacts.has(to),
    );
  doc.equipment = doc.equipment?.filter(({ id }) => id !== instance.id);
  if (!doc.equipment?.length) delete doc.equipment;
  normalizeMates(doc);
}
