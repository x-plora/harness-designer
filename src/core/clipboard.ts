/**
 * Copying a piece of the drawing and putting it down again somewhere else.
 *
 * A clipping is a part of a document cut loose from it: the elements
 * themselves, copied, with the references between them left exactly as they
 * were. What decides whether the copy makes sense is which of those references
 * land inside the clipping and which point back out of it.
 *
 * Inside, they are rewired to the copies. Two connectors copied together stay
 * plugged into each other, a branch keeps the two ends it was drawn between,
 * and a cavity table copied along with its connector goes on belonging to it,
 * to the copy of it.
 *
 * Outside, they are dropped, because a copy may not lay claim to anything the
 * original already owns. A connector copied on its own is not mated to
 * anything: its partner is taken, and a joint is between two ends. A cavity
 * table copied on its own belongs to no connector, or the drawing would hold
 * two tables describing one plug and every wire in it would be counted twice.
 *
 * A name is a reference like any other (the pin-outs say `C3` and mean
 * whatever node is called that), so a copied connector is given a free name
 * rather than the one it was copied from. Two nodes with one name is exactly
 * the fault that makes half a harness look unreachable.
 */

import { copyConnectorEndProtection, newConnectorEndGroupId } from "./connector-end-protection";
import { cell, nodeForTable, tableColumns } from "./doc";
import {
  equipmentDesignationPrefix,
  isCableEquipmentInstance,
  isDirectEquipmentInstance,
  nextEquipmentName,
  releaseEquipmentCableRows,
} from "./equipment";
import { isCableEquipmentComponent } from "./component-library";
import {
  componentKey,
  componentReferenceKeys,
  documentConnectorTypes,
  savedDocumentComponents,
  storeComponentSnapshot,
} from "./document-components";
import { projectWiringToTables } from "./wiring";
import { sizeForCell, wireUnitOf } from "./wiresize";
import { snapTo } from "./geometry";
import { uid } from "./ids";
import { remapJunctionProtection } from "./junction-fittings";
import type {
  DocumentComponent,
  EquipmentInstance,
  PhysicalWire,
  EndContactProtection,
  HNode,
  HarnessDoc,
  Inline,
  JunctionFittingAssignment,
  Point,
  Segment,
  Selection,
  Table,
  WireContact,
} from "./types";

/** A piece of a drawing, on its own. */
export interface Clipping {
  nodes: HNode[];
  segments: Segment[];
  inlines: Inline[];
  tables: Table[];
  components?: DocumentComponent[];
  contacts?: WireContact[];
  equipment?: EquipmentInstance[];
  wires?: PhysicalWire[];
}

export const isEmptyClipping = (clip: Clipping): boolean =>
  !clip.nodes.length && !clip.segments.length && !clip.inlines.length && !clip.tables.length;

export const countOf = (clip: Clipping): number =>
  clip.nodes.length + clip.segments.length + clip.inlines.length + clip.tables.length;

/**
 * What a selection stands for, copied out of the document.
 *
 * A branch brings its two ends with it, because a branch without them is a line
 * between nothing and nothing. The title block does not come at all: there is
 * one to a sheet, and a second would not be a copy of the cartouche but a
 * contradiction of it.
 */
export function copySelection(doc: HarnessDoc, selection: readonly Selection[]): Clipping {
  const clip: Clipping = { nodes: [], segments: [], inlines: [], tables: [] };
  const seen = new Set<string>();
  const once = (id: string): boolean => (seen.has(id) ? false : (seen.add(id), true));

  const takeNode = (id: string): void => {
    const node = doc.nodes.find((n) => n.id === id);
    if (node && once(node.id)) clip.nodes.push(structuredCopy(node));
  };

  for (const sel of selection) {
    if (sel.type === "node") takeNode(sel.id);
    else if (sel.type === "segment") {
      const seg = doc.segments.find((s) => s.id === sel.id);
      if (!seg || !once(seg.id)) continue;
      clip.segments.push(structuredCopy(seg));
      takeNode(seg.a);
      takeNode(seg.b);
    } else if (sel.type === "inline") {
      const inline = doc.inlines.find((i) => i.id === sel.id);
      if (inline && once(inline.id)) clip.inlines.push(structuredCopy(inline));
    } else if (sel.type === "table") {
      const table = doc.tables.find((t) => t.id === sel.id);
      // the title block and the housing and termination tables are one to a drawing
      if (table && table.kind === "table" && once(table.id)) clip.tables.push(structuredCopy(table));
    }
  }
  // Selecting a device or cable brings its own factory cable. Selecting the
  // cable end itself (including its table) brings every device terminated there.
  const selectedEnds = new Set(selection.filter(({ type }) => type === "node").map(({ id }) => id));
  for (const table of clip.tables) if (table.node) selectedEnds.add(table.node);
  const equipment = (doc.equipment ?? []).filter(
    (instance) =>
      clip.nodes.some(({ id }) => id === instance.equipmentNodeId) ||
      selectedEnds.has(instance.equipmentNodeId) ||
      (isCableEquipmentInstance(instance) && selectedEnds.has(instance.cableEndNodeId)),
  );
  if (equipment.length) {
    clip.equipment = structuredCopy(equipment);
    for (const instance of equipment) {
      const endId = isCableEquipmentInstance(instance) ? instance.cableEndNodeId : undefined;
      takeNode(instance.equipmentNodeId);
      if (isCableEquipmentInstance(instance)) {
        takeNode(instance.cableEndNodeId);
        const segment = doc.segments.find(({ id }) => id === instance.cableSegmentId);
        if (segment && once(segment.id)) clip.segments.push(structuredCopy(segment));
      }
      for (const table of doc.tables) {
        if ((table.node === instance.equipmentNodeId || (endId && table.node === endId)) && once(table.id))
          clip.tables.push(structuredCopy(table));
      }
    }
    const cables = equipment.filter(isCableEquipmentInstance);
    if (cables.length) {
      const wireIds = new Set(cables.flatMap(({ wireIds }) => Object.values(wireIds)));
      clip.wires = (doc.wires ?? [])
        .filter(({ id }) => wireIds.has(id))
        .map((wire) => ({
          ...structuredCopy(wire),
          section: sizeForCell(wire.section, wireUnitOf(doc), undefined),
        }));
      // On a partially selected common end, release only the peer cables' rows.
      // The cavities and assignments remain with the copied physical connector.
      const copiedEnds = new Set(cables.map(({ cableEndNodeId }) => cableEndNodeId));
      const released = (doc.wires ?? [])
        .filter(({ id }) => !wireIds.has(id))
        .flatMap(({ sources }) => sources ?? []);
      for (const table of clip.tables) {
        if (!table.node || !copiedEnds.has(table.node)) continue;
        const rows = new Set(released.filter(({ tableId }) => tableId === table.id).map(({ row }) => row));
        if (rows.size) releaseEquipmentCableRows(table, clip.wires, rows);
      }
    }
  }
  const saved = savedDocumentComponents(doc);
  const selectedEquipment = new Set(clip.equipment?.map(({ componentId }) => componentId));
  const definitions = saved.filter(({ type, id }) => type === "equipment" && selectedEquipment.has(id));
  const keys = componentReferenceKeys({ ...clip, components: definitions });
  const components = saved.filter(({ id, type }) => keys.has(componentKey(type, id)));
  if (components.length) clip.components = structuredCopy(components);
  // When the contact table is copied along with its connector, the numbered
  // assignments have a destination in the clipping. Keep the canonical contact
  // identities, so identical display names for different part versions are harmless.
  const factoryContacts = new Set(clip.wires?.flatMap(({ from, to }) => [from, to]));
  const directBodies = new Set(
    clip.equipment?.filter(isDirectEquipmentInstance).map(({ equipmentNodeId }) => equipmentNodeId) ?? [],
  );
  const contacts = doc.contacts?.filter(
    (contact) =>
      factoryContacts.has(contact.id) ||
      clip.nodes.some(
        (node) =>
          !!contact.cavity &&
          (directBodies.has(node.id) ||
            node.endProtection?.contacts.some((entry) => entry.contactId === contact.id) ||
            node.endProtection?.groups?.some((group) => group.contactIds.includes(contact.id))) &&
          clip.tables.some(
            (table) =>
              table.node === node.id &&
              (contact.nodeId
                ? contact.nodeId === node.id
                : contact.tableId
                  ? contact.tableId === table.id
                  : contact.owner === node.name) &&
              table.rows.some((row) => cell(row, tableColumns(table).cavity) === contact.cavity),
          ),
      ),
  );
  if (contacts?.length) clip.contacts = structuredCopy(contacts);
  return clip;
}

/**
 * Puts a clipping into the document with its top-left corner at `at`, and says
 * what was made so the caller can select it.
 *
 * The whole clipping moves as one piece: what was copied keeps its shape and
 * its spacing, and only the corner it is measured from is the pointer's. A
 * label has no place of its own (it lives at a point along a branch), so it
 * neither takes part in that measurement nor moves; it goes onto whichever
 * branch it was told, which is the copied one when that came too.
 */
export function pasteClipping(doc: HarnessDoc, clip: Clipping, at: Point, snap: boolean): Selection[] {
  let x0 = Infinity;
  let y0 = Infinity;
  for (const placed of [...clip.nodes, ...clip.tables]) {
    x0 = Math.min(x0, placed.x);
    y0 = Math.min(y0, placed.y);
  }
  const dx = Number.isFinite(x0) ? snapTo(at.x - x0, snap) : 0;
  const dy = Number.isFinite(y0) ? snapTo(at.y - y0, snap) : 0;

  const idOf = new Map<string, string>();
  const nameOf = new Map<string, string>();
  const made: Selection[] = [];

  const components = new Map(
    (clip.components ?? []).map((component) => [componentKey(component.type, component.id), component]),
  );
  const remappedComponents = new Map<string, string>();
  const remapComponent = (id: string, ...types: string[]): string => {
    for (const type of types) {
      const key = componentKey(type, id);
      const mapped = remappedComponents.get(key);
      if (mapped !== undefined) return mapped;
      const snapshot = components.get(key);
      if (!snapshot) continue;
      const cableSnapshot = isCableEquipmentComponent(snapshot) ? snapshot : undefined;
      const suggested = cableSnapshot?.properties.connector;
      const localId = storeComponentSnapshot(
        doc,
        cableSnapshot && suggested
          ? {
              ...snapshot,
              properties: {
                ...cableSnapshot.properties,
                connector: { ...suggested, componentId: remapComponent(suggested.componentId, "connector") },
              },
            }
          : snapshot,
      );
      remappedComponents.set(key, localId);
      if (type === "connector" && !doc.connectorTypes?.some((connector) => connector.id === localId)) {
        const definition = documentConnectorTypes([{ ...snapshot, id: localId }], undefined)[0];
        if (definition) (doc.connectorTypes ??= []).push(definition);
      }
      return localId;
    }
    return id;
  };
  const remapContactParts = (contact: EndContactProtection): void => {
    if (contact.terminalId) contact.terminalId = remapComponent(contact.terminalId, "terminal");
    if (contact.insulatorId) contact.insulatorId = remapComponent(contact.insulatorId, "insulator");
    if (contact.heatShrink) {
      const id = contact.heatShrink.productId ?? "heat-shrink";
      const mapped = remapComponent(id, "heat-shrink");
      if (mapped !== id) contact.heatShrink.productId = mapped;
    }
  };

  // Names already spoken for, tables included: a table titled `C9` is read as
  // C9's pin-outs whether or not a connector of that name has been drawn yet,
  // so handing `C9` to a copy would quietly join the two.
  const taken = new Set<string>();
  for (const n of doc.nodes) if (n.name.trim()) taken.add(n.name.trim());
  for (const t of doc.tables) if (t.title?.trim()) taken.add(t.title.trim());
  const freeName = (like: string): string => {
    const prefix = /^[A-Za-z]+/.exec(like.trim())?.[0] ?? "C";
    let i = 1;
    while (taken.has(prefix + i)) i++;
    taken.add(prefix + i);
    return prefix + i;
  };

  const fittingCopies = new Map<HNode, JunctionFittingAssignment>();
  const copiedSegments = new Map<string, string>();
  const equipmentBodies = new Set(clip.equipment?.map(({ equipmentNodeId }) => equipmentNodeId));
  const equipmentByBody = new Map(
    clip.equipment?.map((instance) => [instance.equipmentNodeId, instance]) ?? [],
  );
  for (const node of clip.nodes) {
    const copy: HNode = { ...node, id: uid("n"), x: node.x + dx, y: node.y + dy };
    delete copy.mate;
    if (node.junctionProtection) {
      fittingCopies.set(copy, node.junctionProtection);
      delete copy.junctionProtection;
    }
    if (node.endProtection) {
      const endProtection = copyConnectorEndProtection(node.endProtection);
      if (endProtection) {
        if (endProtection.bootId) endProtection.bootId = remapComponent(endProtection.bootId, "boot");
        for (const contact of endProtection.contacts) remapContactParts(contact);
        copy.endProtection = endProtection;
      } else delete copy.endProtection;
    }
    if (equipmentBodies.has(node.id) || node.name.trim()) {
      if (equipmentBodies.has(node.id)) {
        const instance = equipmentByBody.get(node.id);
        const prefix =
          instance && isDirectEquipmentInstance(instance)
            ? equipmentDesignationPrefix(components.get(componentKey("equipment", instance.componentId)))
            : "S";
        copy.name = nextEquipmentName(doc, prefix);
      } else copy.name = freeName(node.name);
      taken.add(copy.name);
      nameOf.set(node.id, copy.name);
    }
    idOf.set(node.id, copy.id);
    doc.nodes.push(copy);
    made.push({ type: "node", id: copy.id });
  }
  // a pair copied together is still a pair, of the two copies
  for (const node of clip.nodes) {
    const self = idOf.get(node.id);
    const mate = node.mate ? idOf.get(node.mate) : undefined;
    if (!self || !mate) continue;
    const copy = doc.nodes.find((n) => n.id === self);
    if (copy) copy.mate = mate;
  }

  for (const seg of clip.segments) {
    const a = idOf.get(seg.a);
    const b = idOf.get(seg.b);
    if (!a || !b) continue;
    const copy: Segment = { ...seg, id: uid("s"), a, b };
    if (seg.points?.length) copy.points = seg.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    if (seg.protection) copy.protection = seg.protection.map((id) => remapComponent(id, "conduit", "tape"));
    idOf.set(seg.id, copy.id);
    if (fittingCopies.size) copiedSegments.set(seg.id, copy.id);
    doc.segments.push(copy);
    made.push({ type: "segment", id: copy.id });
  }
  for (const [node, fitting] of fittingCopies) {
    node.junctionProtection = remapJunctionProtection(fitting, (id) => copiedSegments.get(id));
    if (node.junctionProtection)
      node.junctionProtection.productId = remapComponent(node.junctionProtection.productId, "fitting");
  }

  for (const inline of clip.inlines) {
    // the copied branch when it came along, otherwise whatever branch the label
    // was told to go on; the caller finds one for a label pasted by itself
    const seg = idOf.get(inline.seg) ?? (doc.segments.some((s) => s.id === inline.seg) ? inline.seg : "");
    if (!seg) continue;
    const copy: Inline = { ...inline, id: uid("i"), seg };
    doc.inlines.push(copy);
    made.push({ type: "inline", id: copy.id });
  }

  for (const table of clip.tables) {
    const copy: Table = {
      ...table,
      id: uid("t"),
      x: table.x + dx,
      y: table.y + dy,
      rows: table.rows.map((row) => [...row]),
    };
    if (table.head) copy.head = [...table.head];
    if (copy.connectorTypeId) {
      copy.connectorTypeId = remapComponent(copy.connectorTypeId, "connector");
      // A factory cable end carries a canonical housing snapshot. The display
      // name will be regenerated from it, including in an empty legacy target.
      if (
        clip.equipment?.some(
          (instance) => isCableEquipmentInstance(instance) && instance.cableEndNodeId === table.node,
        )
      )
        delete copy.housing;
    }
    if (copy.legacyHousingId) copy.legacyHousingId = remapComponent(copy.legacyHousingId, "connector");
    const owner = table.node ? idOf.get(table.node) : undefined;
    if (owner) {
      copy.node = owner;
      const named = nameOf.get(table.node ?? "");
      if (named) copy.title = named;
    } else {
      delete copy.node;
      // the title alone is enough to make a table belong to a connector, so a
      // copy whose title still names one is given a free name instead
      if (nodeForTable(doc, copy)) copy.title = freeName(copy.title ?? "C");
    }
    doc.tables.push(copy);
    idOf.set(table.id, copy.id);
    made.push({ type: "table", id: copy.id });
  }

  const contactIds = new Map<string, string>();
  const usedContactIds = new Set((doc.contacts ?? []).map(({ id }) => id));
  for (const original of clip.nodes) {
    const copy = doc.nodes.find(({ id }) => id === idOf.get(original.id));
    const sourceTable = clip.tables.find((table) => table.node === original.id);
    const tableId = sourceTable && idOf.get(sourceTable.id);
    if (!copy || !tableId) continue;
    const remapContact = (sourceId: string): string | undefined => {
      const source = clip.contacts?.find(({ id }) => id === sourceId);
      if (!source?.cavity) return undefined;
      let contactId = contactIds.get(source.id);
      if (!contactId) {
        do contactId = uid("contact-");
        while (usedContactIds.has(contactId));
        usedContactIds.add(contactId);
        contactIds.set(source.id, contactId);
        (doc.contacts ??= []).push({ ...source, id: contactId, nodeId: copy.id, tableId, owner: copy.name });
      }
      return contactId;
    };
    for (const contact of clip.contacts ?? []) {
      if (contact.nodeId === original.id) remapContact(contact.id);
    }
    const groupIds = new Map<string, string>();
    for (const group of original.endProtection?.groups ?? []) {
      const members = group.contactIds.flatMap((id) => remapContact(id) ?? []);
      if (!members.length) continue;
      const id = newConnectorEndGroupId(doc);
      groupIds.set(group.id, id);
      ((copy.endProtection ??= { contacts: [] }).groups ??= []).push({ id, contactIds: members });
    }
    for (const assignment of original.endProtection?.contacts ?? []) {
      const contact = structuredCopy(assignment);
      // Only a terminal-level shrink belongs to a copied physical contact.
      // Wire-level shrink still needs the original wire IDs, which are outside the clipping.
      if (contact.heatShrink?.mode === "wires") delete contact.heatShrink;
      if (!contact.terminalId && !contact.insulatorId && !contact.heatShrink) continue;
      const contactId = groupIds.get(assignment.contactId) ?? remapContact(assignment.contactId);
      if (!contactId) continue;
      contact.contactId = contactId;
      remapContactParts(contact);
      (copy.endProtection ??= { contacts: [] }).contacts.push(contact);
    }
  }

  if (clip.equipment?.length) {
    const wireIds = new Map<string, string>();
    for (const wire of clip.wires ?? []) {
      const from = contactIds.get(wire.from);
      const to = contactIds.get(wire.to);
      if (!from || !to) continue;
      const copy: PhysicalWire = {
        ...structuredCopy(wire),
        id: uid("wire-"),
        from,
        to,
        sources: wire.sources?.flatMap(({ tableId, row }) => {
          const mapped = idOf.get(tableId);
          return mapped ? [{ tableId: mapped, row }] : [];
        }),
      };
      delete copy.cutApproval;
      (doc.wires ??= []).push(copy);
      wireIds.set(wire.id, copy.id);
    }
    for (const instance of clip.equipment) {
      const body = idOf.get(instance.equipmentNodeId);
      if (!body) continue;
      const componentId = remapComponent(instance.componentId, "equipment");
      if (isDirectEquipmentInstance(instance)) {
        const fuseSlots = Object.fromEntries(
          Object.entries(instance.fuseSlots).map(([slot, fuseId]) => [slot, remapComponent(fuseId, "fuse")]),
        );
        (doc.equipment ??= []).push({
          id: uid("equipment-"),
          componentId,
          ...(instance.displayName !== undefined && { displayName: instance.displayName }),
          equipmentNodeId: body,
          connection: "direct",
          fuseSlots,
        });
        continue;
      }
      if (!isCableEquipmentInstance(instance)) continue;
      const end = idOf.get(instance.cableEndNodeId);
      const segment = idOf.get(instance.cableSegmentId);
      if (!end || !segment) continue;
      (doc.equipment ??= []).push({
        id: uid("equipment-"),
        componentId,
        ...(instance.displayName !== undefined && { displayName: instance.displayName }),
        equipmentNodeId: body,
        cableEndNodeId: end,
        cableSegmentId: segment,
        wireIds: Object.fromEntries(
          Object.entries(instance.wireIds).flatMap(([conductor, wire]) => {
            const mapped = wireIds.get(wire);
            return mapped ? [[conductor, mapped]] : [];
          }),
        ),
      });
    }
    if (clip.equipment.some(isCableEquipmentInstance)) projectWiringToTables(doc);
  }
  return made;
}

/** A copy that shares nothing with the original, arrays and points included. */
function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
