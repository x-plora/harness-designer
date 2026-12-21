import {
  isLibraryComponent,
  libraryComponents,
  onLibraryComponentsChanged,
  type LibraryComponent,
} from "./component-library";
import { connectorTerminalRules, type ConnectorTerminalRule } from "./connector-types";
import {
  assignedLibraryComponent,
  assignedComponentSnapshot,
  captureComponentChoice,
  documentComponentChoices,
  documentLibraryComponent,
  findComponentChoice,
  sourceComponentId,
} from "./document-components";
import { componentTerminalName, componentTerminalSymbol } from "./catalog";
import { cell, findNode, isCavityTable, tableColumns, tableForNode } from "./doc";
import { uid } from "./ids";
import { reconcileTerminationProductionSettings, type TerminationGroupChange } from "./production-settings";
import { terminalWireRange, terminalWireRangeContains } from "./terminal-range";
import { contactLabel } from "./wiring";
import { parseSize, wireUnitOf } from "./wiresize";
import type {
  ConnectorEndProtection,
  DocumentComponent,
  EndContactProtection,
  HarnessDoc,
  HNode,
} from "./types";

interface EndProduct {
  id: string;
  partNumber: string;
}

export interface EndTerminalProduct extends EndProduct {
  kind?: "male" | "female" | "ring" | "ferrule";
  name?: string;
  symbol?: string;
}

export interface EndInsulatorProduct extends EndProduct {
  terminalId: string;
}

function terminalCatalogue(): EndTerminalProduct[] {
  return libraryComponents
    .filter((component) => component.type === "terminal")
    .map(({ id, partNumber, properties: { kind } }) => ({ id, partNumber, kind }));
}

function endProduct({ id, partNumber }: LibraryComponent): EndProduct {
  return { id, partNumber };
}

function bootCatalogue(): EndProduct[] {
  return libraryComponents.filter((component) => component.type === "boot").map(endProduct);
}

function insulatorProduct({
  id,
  partNumber,
  properties: { terminalId },
}: Extract<LibraryComponent, { type: "insulator" }>): EndInsulatorProduct {
  return { id, partNumber, terminalId };
}

function insulatorCatalogue(): EndInsulatorProduct[] {
  return libraryComponents.filter((component) => component.type === "insulator").map(insulatorProduct);
}

function heatShrinkCatalogue(): EndProduct[] {
  return libraryComponents
    .filter(
      (component) =>
        component.type === "heat-shrink" && typeof component.properties.adhesiveLined === "boolean",
    )
    .map(endProduct);
}

export let END_TERMINAL_CATALOGUE: readonly EndTerminalProduct[] = terminalCatalogue();
export let END_BOOT_CATALOGUE: readonly EndProduct[] = bootCatalogue();
export let END_INSULATOR_CATALOGUE: readonly EndInsulatorProduct[] = insulatorCatalogue();
export let END_HEAT_SHRINK_CATALOGUE: readonly EndProduct[] = heatShrinkCatalogue();
onLibraryComponentsChanged(() => {
  END_TERMINAL_CATALOGUE = terminalCatalogue();
  END_BOOT_CATALOGUE = bootCatalogue();
  END_INSULATOR_CATALOGUE = insulatorCatalogue();
  END_HEAT_SHRINK_CATALOGUE = heatShrinkCatalogue();
});

export function connectorBootProduct(doc: HarnessDoc, id: string, choice = false): EndProduct | undefined {
  const lookup = choice ? documentLibraryComponent : assignedLibraryComponent;
  const part = lookup(doc, id, "boot");
  return part ? endProduct(part) : undefined;
}

export function connectorInsulatorProduct(
  doc: HarnessDoc,
  id: string,
  choice = false,
): EndInsulatorProduct | undefined {
  const lookup = choice ? documentLibraryComponent : assignedLibraryComponent;
  const part = lookup(doc, id, "insulator");
  return part ? insulatorProduct(part) : undefined;
}

export function connectorHeatShrinkProduct(
  doc: HarnessDoc,
  id: string,
  choice = false,
): EndProduct | undefined {
  const lookup = choice ? documentLibraryComponent : assignedLibraryComponent;
  const part = lookup(doc, id, "heat-shrink");
  const lookupSnapshot = choice ? findComponentChoice : assignedComponentSnapshot;
  const source = lookupSnapshot(doc, id, "heat-shrink")?.sourceComponentId ?? id;
  return part && (typeof part.properties.adhesiveLined === "boolean" || source === "heat-shrink")
    ? endProduct(part)
    : undefined;
}

export function connectorBootChoices(doc: HarnessDoc): EndProduct[] {
  return documentComponentChoices(doc, "boot").flatMap((component) =>
    isLibraryComponent(component) && component.type === "boot" ? [endProduct(component)] : [],
  );
}

export function connectorInsulatorChoices(doc: HarnessDoc): EndInsulatorProduct[] {
  return documentComponentChoices(doc, "insulator").flatMap((component) =>
    isLibraryComponent(component) && component.type === "insulator" ? [insulatorProduct(component)] : [],
  );
}

export function connectorHeatShrinkChoices(doc: HarnessDoc): EndProduct[] {
  return documentComponentChoices(doc, "heat-shrink").flatMap((component) =>
    isLibraryComponent(component) &&
    component.type === "heat-shrink" &&
    typeof component.properties.adhesiveLined === "boolean"
      ? [endProduct(component)]
      : [],
  );
}

export function connectorInsulatorMatchesTerminal(
  doc: HarnessDoc,
  insulatorId: string,
  terminalId: string,
  choice = false,
): boolean {
  const insulator = connectorInsulatorProduct(doc, insulatorId, choice);
  const lookup = choice ? findComponentChoice : assignedComponentSnapshot;
  const terminal = lookup(doc, terminalId, "terminal");
  return !!insulator && !!terminal && insulator.terminalId === (terminal.sourceComponentId ?? terminal.id);
}

function terminalProduct(doc: HarnessDoc, component: DocumentComponent): EndTerminalProduct {
  const saved = doc.components?.some(({ id, type }) => id === component.id && type === "terminal");
  const properties = component.properties as Record<string, unknown> | undefined;
  const kind = properties?.kind;
  const symbol = componentTerminalSymbol(component);
  return {
    id: component.id,
    ...(saved ? { name: componentTerminalName(doc, component.id) } : {}),
    partNumber: typeof component.partNumber === "string" ? component.partNumber : "",
    ...(kind === "male" || kind === "female" || kind === "ring" || kind === "ferrule" ? { kind } : {}),
    ...(saved && symbol ? { symbol } : {}),
  };
}

/** Saved terminal components take precedence over library descriptions. */
export function connectorTerminalChoices(doc: HarnessDoc): EndTerminalProduct[] {
  return documentComponentChoices(doc, "terminal").map((component) => terminalProduct(doc, component));
}

export function connectorTerminalProduct(
  doc: HarnessDoc,
  id: string,
  choice = false,
): EndTerminalProduct | undefined {
  const lookup = choice ? findComponentChoice : assignedComponentSnapshot;
  const component = lookup(doc, id, "terminal");
  return component ? terminalProduct(doc, component) : undefined;
}

export interface ConnectorEndWire {
  id: string;
  contactId: string;
  side: "from" | "to";
  label: string;
  color: string;
  section: string;
  destination?: string;
}

export interface ConnectorEndTarget {
  /** Physical group ID, or the legacy independent contact ID. */
  contactId: string;
  contactIds: readonly string[];
  label: string;
  wires: readonly ConnectorEndWire[];
  assignment?: EndContactProtection;
  explicit: boolean;
}

/** Resolve a canonical (numbered) contact to the stored physical assignment key. */
export function connectorEndGroupId(
  protection: ConnectorEndProtection | undefined,
  contactId: string,
): string {
  return protection?.groups?.find((group) => group.contactIds.includes(contactId))?.id ?? contactId;
}

export function newConnectorEndGroupId(doc: HarnessDoc, draft?: ConnectorEndProtection | null): string {
  const taken = new Set([
    ...(doc.contacts ?? []).map(({ id }) => id),
    ...doc.nodes.flatMap((node) => (node.endProtection?.groups ?? []).map(({ id }) => id)),
    ...(draft?.groups ?? []).map(({ id }) => id),
  ]);
  let id = uid("termination-group-");
  while (taken.has(id)) id = uid("termination-group-");
  return id;
}

/** Project physical terminations without changing their electrical contact or wire identities. */
export function connectorEndTargets(
  doc: HarnessDoc,
  nodeId: string,
  draft?: ConnectorEndProtection | null,
): readonly ConnectorEndTarget[] {
  const node = findNode(doc, nodeId);
  if (node?.kind !== "connector") return [];
  const protection = draft === undefined ? node.endProtection : draft;
  const table = tableForNode(doc, nodeId);
  const cavityColumn = table && isCavityTable(table) ? tableColumns(table).cavity : undefined;
  const declared = new Set(
    table && cavityColumn !== undefined ? table.rows.map((row) => cell(row, cavityColumn)) : [],
  );
  const assigned = new Set(node.endProtection?.contacts.map(({ contactId }) => contactId));
  for (const group of node.endProtection?.groups ?? []) for (const id of group.contactIds) assigned.add(id);
  const groupOf = new Map<string, string>();
  for (const group of protection?.groups ?? []) {
    for (const id of group.contactIds) {
      if (!groupOf.has(id)) groupOf.set(id, group.id);
    }
  }
  const unambiguousName = node.name && doc.nodes.filter(({ name }) => name === node.name).length === 1;
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const owned = new Map<string, ConnectorEndWire[]>();
  const targets = new Map<
    string,
    {
      contactId: string;
      contactIds: string[];
      labels: string[];
      wires: ConnectorEndWire[];
      explicit: boolean;
    }
  >();
  for (const contact of contacts.values()) {
    const belongs = contact.nodeId
      ? contact.nodeId === nodeId
      : contact.tableId
        ? contact.tableId === table?.id
        : unambiguousName && contact.owner === node.name;
    if (!belongs) continue;
    const contactId = contact.cavity ? (groupOf.get(contact.id) ?? contact.id) : "";
    // Local W-labelled rows and saved assignments remain valid even though the
    // physical pin numbering is unconfirmed. A remote inference alone is insufficient.
    if (contact.cavity && contact.unconfirmed && !declared.has(contact.cavity) && !assigned.has(contact.id))
      continue;
    let target = targets.get(contactId);
    if (!target) {
      target = { contactId, contactIds: [], labels: [], wires: [], explicit: groupOf.has(contact.id) };
      targets.set(contactId, target);
    }
    target.contactIds.push(contact.id);
    if (!target.labels.includes(contact.cavity)) target.labels.push(contact.cavity);
    owned.set(contact.id, target.wires);
  }
  const assignment = (id: string): EndContactProtection | undefined =>
    protection?.contacts.find(({ contactId }) => contactId === id);
  if (!targets.size) {
    const bare = assignment("");
    return [
      {
        contactId: "",
        contactIds: [],
        label: "",
        wires: [],
        explicit: false,
        ...(bare && { assignment: bare }),
      },
    ];
  }

  for (const { id, from, to, label, color, section } of doc.wires ?? []) {
    const a = owned.get(from);
    const b = owned.get(to);
    const add = (wires: ConnectorEndWire[], contactId: string, side: "from" | "to", other: string): void => {
      const peer = contacts.get(other);
      wires.push({
        id,
        contactId,
        side,
        label,
        color,
        section,
        ...(peer ? { destination: contactLabel(peer) } : {}),
      });
    };
    if (a) add(a, from, "from", to);
    if (b) add(b, to, "to", from);
  }
  return [...targets.values()].map(({ labels, ...target }) => {
    const part = assignment(target.contactId);
    const membership = protection?.groups?.find(({ id }) => id === target.contactId);
    const contactIds =
      membership?.contactIds.filter((id) => target.contactIds.includes(id)) ?? target.contactIds;
    return { ...target, contactIds, label: labels.join(", "), ...(part && { assignment: part }) };
  });
}

/** A housing pin already denotes one physical contact. Only ring ends have explicit shared groups. */
export function connectorEndCanGroup(doc: HarnessDoc, nodeId: string): boolean {
  const node = findNode(doc, nodeId);
  return (
    node?.kind === "connector" &&
    node.style !== "splice" &&
    !tableForNode(doc, nodeId)?.connectorTypeId &&
    (node.style === "ring" || !!node.endProtection?.groups?.length)
  );
}

/** A shared ring has to be separated before a housing with individual pins can be assigned. */
export function connectorEndHasSharedGroup(doc: HarnessDoc, nodeId: string): boolean {
  return !!findNode(doc, nodeId)?.endProtection?.groups?.some(({ contactIds }) => contactIds.length > 1);
}

function restrictAssignment(
  entry: EndContactProtection | undefined,
  id: string,
  wires: readonly ConnectorEndWire[],
): EndContactProtection | undefined {
  if (!entry) return undefined;
  const result = structuredClone(entry);
  result.contactId = id;
  if (result.heatShrink?.mode === "wires" && result.heatShrink.wireIds.length) {
    const wireIds = new Set(wires.map(({ id }) => id));
    result.heatShrink.wireIds = result.heatShrink.wireIds.filter((wireId) => wireIds.has(wireId));
    if (!result.heatShrink.wireIds.length) delete result.heatShrink;
  }
  return result;
}

/** Merge two physical groups in an editor draft. The caller confirms assignment replacement. */
export function mergeConnectorEndGroups(
  doc: HarnessDoc,
  nodeId: string,
  draft: ConnectorEndProtection | null,
  activeId: string,
  otherId: string,
): ConnectorEndProtection | null {
  if (!connectorEndCanGroup(doc, nodeId) || !activeId || !otherId || activeId === otherId) return null;
  const targets = connectorEndTargets(doc, nodeId, draft);
  const active = targets.find(({ contactId }) => contactId === activeId);
  const other = targets.find(({ contactId }) => contactId === otherId);
  if (!active?.wires.length || !other?.wires.length) return null;
  if (
    [active, other].some((target) =>
      draft?.groups
        ?.find(({ id }) => id === target.contactId)
        ?.contactIds.some((id) => !target.contactIds.includes(id)),
    )
  )
    return null;
  const result: ConnectorEndProtection = structuredClone(draft ?? { contacts: [] });
  const merged = new Set([activeId, otherId]);
  if (
    [activeId, otherId].some((id) => result.contacts.filter(({ contactId }) => contactId === id).length > 1)
  )
    return null;
  const id = active.explicit ? activeId : newConnectorEndGroupId(doc, draft);
  result.groups = (result.groups ?? []).filter((group) => !merged.has(group.id));
  result.groups.push({ id, contactIds: [...active.contactIds, ...other.contactIds] });
  result.contacts = result.contacts.filter(({ contactId }) => !merged.has(contactId));
  const assignment = restrictAssignment(active.assignment, id, [...active.wires, ...other.wires]);
  if (assignment) {
    const a = assignment.heatShrink;
    const b = other.assignment?.heatShrink;
    if (a?.mode === "wires" && b?.mode === "wires" && a.productId === b.productId) {
      const live = new Set(other.wires.map(({ id }) => id));
      a.wireIds = [...new Set([...a.wireIds, ...b.wireIds.filter((wireId) => live.has(wireId))])];
    }
    result.contacts.push(assignment);
  }
  return result;
}

/** Split one W-labelled contact from the shared ring termination and copy its parts. */
export function splitConnectorEndGroup(
  doc: HarnessDoc,
  nodeId: string,
  draft: ConnectorEndProtection | null,
  groupId: string,
  wireId: string,
): ConnectorEndProtection | null {
  if (!draft || !connectorEndCanGroup(doc, nodeId)) return null;
  const group = connectorEndTargets(doc, nodeId, draft).find(({ contactId }) => contactId === groupId);
  const wire = group?.wires.find(({ id }) => id === wireId);
  if (!group || !wire) return null;
  if (group.wires.filter(({ contactId }) => contactId === wire.contactId).length !== 1) return null;
  return splitConnectorEndMember(draft, group, wire.contactId);
}

/** An existing W-labelled contact remains separable after its wire has been disconnected. */
export function splitEmptyConnectorEndGroupMember(
  doc: HarnessDoc,
  nodeId: string,
  draft: ConnectorEndProtection | null,
  groupId: string,
  contactId: string,
): ConnectorEndProtection | null {
  if (!draft || !connectorEndCanGroup(doc, nodeId)) return null;
  const group = connectorEndTargets(doc, nodeId, draft).find(({ contactId }) => contactId === groupId);
  if (!group || group.wires.some((wire) => wire.contactId === contactId)) return null;
  return splitConnectorEndMember(draft, group, contactId);
}

function splitConnectorEndMember(
  draft: ConnectorEndProtection,
  group: ConnectorEndTarget,
  memberId: string,
): ConnectorEndProtection | null {
  if (!group.explicit || group.contactIds.length < 2 || !group.contactIds.includes(memberId)) return null;
  const groupId = group.contactId;
  if (draft.contacts.filter(({ contactId }) => contactId === groupId).length > 1) return null;
  const result = structuredClone(draft);
  const membership = result.groups?.find(({ id }) => id === groupId);
  if (!membership) return null;
  if (membership.contactIds.some((id) => !group.contactIds.includes(id))) return null;
  membership.contactIds = membership.contactIds.filter((id) => id !== memberId);
  result.contacts = result.contacts.filter(({ contactId }) => contactId !== groupId);
  const remaining = restrictAssignment(
    group.assignment,
    groupId,
    group.wires.filter(({ contactId }) => contactId !== memberId),
  );
  const separated = restrictAssignment(
    group.assignment,
    memberId,
    group.wires.filter(({ contactId }) => contactId === memberId),
  );
  if (remaining) result.contacts.push(remaining);
  if (separated) result.contacts.push(separated);
  return result;
}

function populatedAssignment(entry: EndContactProtection): boolean {
  return !!(entry.terminalId || entry.insulatorId || entry.heatShrink);
}

/** Retire group members without altering the identity or common parts of the remaining termination. */
function withoutGroupMembers(
  doc: HarnessDoc,
  nodeId: string,
  draft: ConnectorEndProtection,
  groupId: string,
  removed: ReadonlySet<string>,
): ConnectorEndProtection {
  const result = structuredClone(draft);
  const group = result.groups?.find(({ id }) => id === groupId);
  if (!group || !result.groups) return result;
  group.contactIds = group.contactIds.filter((id) => !removed.has(id));
  if (!group.contactIds.length) {
    result.groups = result.groups.filter(({ id }) => id !== groupId);
    if (!result.groups.length) delete result.groups;
    result.contacts = result.contacts.filter(({ contactId }) => contactId !== groupId);
    return result;
  }
  const target = connectorEndTargets(doc, nodeId, result).find(({ contactId }) => contactId === groupId);
  if (target) {
    result.contacts = result.contacts.flatMap((entry) => {
      if (entry.contactId !== groupId) return [entry];
      const retained = restrictAssignment(entry, groupId, target.wires);
      return retained && populatedAssignment(retained) ? [retained] : [];
    });
  }
  return result;
}

/** Repair a saved group record whose member is no longer an available canonical contact. */
export function removeMissingConnectorEndGroupMember(
  doc: HarnessDoc,
  nodeId: string,
  draft: ConnectorEndProtection | null,
  groupId: string,
  contactId: string,
): ConnectorEndProtection | null {
  const group = draft?.groups?.find(({ id }) => id === groupId);
  if (!draft || !group?.contactIds.includes(contactId)) return null;
  const current = connectorEndTargets(doc, nodeId, draft).find(({ contactId }) => contactId === groupId);
  if (current?.contactIds.includes(contactId)) return null;
  return withoutGroupMembers(doc, nodeId, draft, groupId, new Set([contactId]));
}

/** Reconcile ordinary wiring edits, preserving historic invalid records for explicit repair. */
export function reconcileRemovedConnectorEndGroupMembers(doc: HarnessDoc, previous: HarnessDoc): void {
  const currentIds = new Set(doc.contacts?.map(({ id }) => id));
  const removed = new Set(
    (previous.contacts ?? []).filter(({ id }) => !currentIds.has(id)).map(({ id }) => id),
  );
  if (!removed.size) return;
  for (const node of doc.nodes) {
    const protection = node.endProtection;
    if (!protection) continue;
    const changed = protection.groups?.filter(({ contactIds }) => contactIds.some((id) => removed.has(id)));
    if (!changed?.length) continue;
    const before = connectorEndTargets(previous, node.id);
    let updated = protection;
    for (const group of changed) updated = withoutGroupMembers(doc, node.id, updated, group.id, removed);
    const after = connectorEndTargets(doc, node.id, updated);
    reconcileTerminationProductionSettings(doc, node.id, before, after);
    if (updated.bootId || updated.contacts.length || updated.groups?.length) node.endProtection = updated;
    else delete node.endProtection;
  }
}

/** Convert separated singleton ring records to the canonical contact keys used by housing pins. */
export function useConnectorPinAssignments(doc: HarnessDoc, node: HNode): void {
  const protection = node.endProtection;
  if (!protection?.groups?.length) return;
  const before = connectorEndTargets(doc, node.id);
  const singletons = new Map(
    protection.groups
      .filter(({ contactIds }) => contactIds.length === 1)
      .map(({ id, contactIds }) => [id, contactIds[0]!]),
  );
  const result = structuredClone(protection);
  result.contacts = result.contacts.map((entry) => ({
    ...entry,
    contactId: singletons.get(entry.contactId) ?? entry.contactId,
  }));
  result.groups = result.groups?.filter(({ id }) => !singletons.has(id));
  if (!result.groups?.length) delete result.groups;
  const after = connectorEndTargets(doc, node.id, result);
  reconcileTerminationProductionSettings(doc, node.id, before, after);
  if (result.bootId || result.contacts.length || result.groups?.length) node.endProtection = result;
  else delete node.endProtection;
}

export function connectorEndCanAssignTerminal(doc: HarnessDoc, nodeId: string): boolean {
  const node = findNode(doc, nodeId);
  return node?.kind === "connector" && node.style !== "splice";
}

function endTerminalRules(doc: HarnessDoc, nodeId: string) {
  const table = tableForNode(doc, nodeId);
  return table && connectorTerminalRules(doc, table);
}

function targetCavity(target?: ConnectorEndTarget): string | undefined {
  return target?.contactIds.length === 1 ? target.label : undefined;
}

function matchesTerminalRule(component: DocumentComponent, rule: ConnectorTerminalRule | undefined): boolean {
  if (!rule) return true;
  if (Array.isArray(rule)) return rule.includes(sourceComponentId(component));
  const properties = component.properties as Record<string, unknown> | undefined;
  return properties?.kind === rule.kind && properties.widthMm === rule.widthMm;
}

function endTerminalChoiceRule(
  doc: HarnessDoc,
  nodeId: string,
  contactId?: string,
): ConnectorTerminalRule | undefined {
  const rules = endTerminalRules(doc, nodeId);
  if (!rules) return undefined;
  const target =
    contactId === undefined
      ? undefined
      : connectorEndTargets(doc, nodeId).find((target) => target.contactId === contactId);
  return rules(targetCavity(target));
}

/** Include compatible saved and current variants without resolving assignments to newer releases. */
export function connectorEndTerminalChoices(
  doc: HarnessDoc,
  nodeId: string,
  contactId?: string,
): EndTerminalProduct[] {
  if (!connectorEndCanAssignTerminal(doc, nodeId)) return [];
  const rule = endTerminalChoiceRule(doc, nodeId, contactId);
  return documentComponentChoices(doc, "terminal")
    .filter((component) => matchesTerminalRule(component, rule))
    .map((component) => terminalProduct(doc, component));
}

/** Custom terminal creation does not specify the mating dimensions required by constrained housings. */
export function connectorEndCanCreateTerminal(doc: HarnessDoc, nodeId: string, contactId?: string): boolean {
  return connectorEndCanAssignTerminal(doc, nodeId) && !endTerminalChoiceRule(doc, nodeId, contactId);
}

export interface ActiveEndContactProtection {
  contactId: string;
  contactIds: readonly string[];
  label: string;
  terminal?: EndTerminalProduct;
  insulator?: EndInsulatorProduct;
  heatShrink?: EndContactProtection["heatShrink"];
}

/** Project only currently applicable parts for the board and specification. */
export function activeConnectorEndProtection(
  doc: HarnessDoc,
  node: HNode,
): {
  boot?: EndProduct;
  contacts: readonly ActiveEndContactProtection[];
  conflictingContactIds: ReadonlySet<string>;
} {
  const active: ActiveEndContactProtection[] = [];
  const conflictingContactIds = new Set<string>();
  const protection = node.endProtection;
  if (!protection || node.kind !== "connector") return { contacts: active, conflictingContactIds };
  const boot = protection.bootId ? connectorBootProduct(doc, protection.bootId) : undefined;
  const seen = new Set<string>();
  for (const { contactId } of protection.contacts) {
    if (seen.has(contactId)) conflictingContactIds.add(contactId);
    seen.add(contactId);
  }
  const memberOwners = new Map<string, string>();
  const groups = new Set<string>();
  const canonicalIds = new Set(doc.contacts?.map(({ id }) => id));
  const elsewhere = new Set(
    doc.nodes
      .filter(({ id }) => id !== node.id)
      .flatMap(({ endProtection }) => (endProtection?.groups ?? []).map(({ id }) => id)),
  );
  for (const group of protection.groups ?? []) {
    if (groups.has(group.id) || canonicalIds.has(group.id) || elsewhere.has(group.id))
      conflictingContactIds.add(group.id);
    groups.add(group.id);
    for (const id of group.contactIds) {
      const owner = memberOwners.get(id);
      if (owner !== undefined) {
        conflictingContactIds.add(owner);
        conflictingContactIds.add(group.id);
      }
      memberOwners.set(id, group.id);
    }
  }
  const targets = new Map(
    protection.contacts.length
      ? connectorEndTargets(doc, node.id).map((target) => [target.contactId, target])
      : [],
  );
  const terminalAllowed = protection.contacts.length > 0 && connectorEndCanAssignTerminal(doc, node.id);
  const rules = terminalAllowed ? endTerminalRules(doc, node.id) : undefined;
  for (const item of protection.contacts) {
    const target = targets.get(item.contactId);
    if (!target || conflictingContactIds.has(item.contactId)) continue;
    const contact: ActiveEndContactProtection = {
      contactId: item.contactId,
      contactIds: target.contactIds,
      label: target.label,
    };
    const component =
      terminalAllowed && item.terminalId
        ? assignedComponentSnapshot(doc, item.terminalId, "terminal")
        : undefined;
    if (component && matchesTerminalRule(component, rules?.(targetCavity(target)))) {
      const terminal = terminalProduct(doc, component);
      contact.terminal = terminal;
      const insulator = item.insulatorId ? connectorInsulatorProduct(doc, item.insulatorId) : undefined;
      if (insulator && connectorInsulatorMatchesTerminal(doc, insulator.id, terminal.id))
        contact.insulator = insulator;
    }
    const shrink = item.heatShrink;
    if (shrink && (!shrink.productId || connectorHeatShrinkProduct(doc, shrink.productId))) {
      if (shrink.mode === "terminal") contact.heatShrink = { ...shrink };
      else {
        const live = new Set(target.wires.map(({ id }) => id));
        const wireIds = [...new Set(shrink.wireIds.filter((id) => live.has(id)))];
        if (wireIds.length) contact.heatShrink = { ...shrink, wireIds };
      }
    }
    active.push(contact);
  }
  return { ...(boot ? { boot } : {}), contacts: active, conflictingContactIds };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPartId(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function normalizeConnectorEndProtection(value: unknown): ConnectorEndProtection | undefined {
  if (!isRecord(value)) return undefined;
  const protection: ConnectorEndProtection = { contacts: [] };
  if (isPartId(value.bootId)) protection.bootId = value.bootId;
  if (Array.isArray(value.groups)) {
    for (const group of value.groups as unknown[]) {
      if (!isRecord(group) || !isPartId(group.id) || !Array.isArray(group.contactIds)) continue;
      const contactIds = (group.contactIds as unknown[]).filter(isPartId);
      if (contactIds.length) (protection.groups ??= []).push({ id: group.id, contactIds });
    }
  }
  if (Array.isArray(value.contacts)) {
    for (const contact of value.contacts as unknown[]) {
      if (!isRecord(contact) || typeof contact.contactId !== "string") continue;
      const entry: EndContactProtection = { contactId: contact.contactId };
      if (isPartId(contact.terminalId)) entry.terminalId = contact.terminalId;
      if (isPartId(contact.insulatorId)) entry.insulatorId = contact.insulatorId;
      const shrink = contact.heatShrink;
      if (isRecord(shrink)) {
        const material = isPartId(shrink.productId) ? { productId: shrink.productId } : {};
        if (shrink.mode === "terminal") entry.heatShrink = { mode: "terminal", ...material };
        if (shrink.mode === "wires" && Array.isArray(shrink.wireIds)) {
          const wireIds = [...new Set((shrink.wireIds as unknown[]).filter(isPartId))];
          if (wireIds.length) entry.heatShrink = { mode: "wires", wireIds, ...material };
        }
      }
      if (entry.terminalId || entry.insulatorId || entry.heatShrink) protection.contacts.push(entry);
    }
  }
  return protection.bootId || protection.contacts.length || protection.groups?.length
    ? protection
    : undefined;
}

export interface ConnectorEndRangeWarning {
  area: number;
  min?: number;
  max?: number;
  exact?: number;
}

/** A multi-wire terminal range is a suitability warning, independent of crimp technology approval. */
export function connectorEndRangeWarning(
  doc: HarnessDoc,
  target: ConnectorEndTarget,
  choice = false,
): ConnectorEndRangeWarning | undefined {
  const terminalId = target.assignment?.terminalId;
  if (!terminalId || target.wires.length < 2) return undefined;
  const lookup = choice ? findComponentChoice : assignedComponentSnapshot;
  const terminal = lookup(doc, terminalId, "terminal");
  const range = terminal && terminalWireRange(terminal);
  if (!range) return undefined;
  const sections = target.wires.map(({ section }) => parseSize(section, wireUnitOf(doc))?.area);
  if (sections.some((area) => area === undefined || !Number.isFinite(area) || area <= 0)) return undefined;
  const area = sections.reduce<number>((total, section) => total + (section ?? 0), 0);
  return terminalWireRangeContains(range, area) ? undefined : { area, ...range };
}

type EndProblemCode =
  | "checkNode"
  | "checkContact"
  | "checkPart"
  | "checkHousing"
  | "checkHousingGroup"
  | "checkInsulator"
  | "checkWire"
  | "checkDuplicate"
  | "checkSection";

export interface ConnectorEndProblem {
  code: EndProblemCode;
  nodeId: string;
  params: {
    contact?: string;
    part?: string;
    wire?: string;
    area?: string;
    min?: string;
    max?: string;
    exact?: string;
  };
}

interface TrackedProblem extends ConnectorEndProblem {
  key: string;
}

function protectionProblems(
  doc: HarnessDoc,
  node: HNode,
  protection: ConnectorEndProtection | undefined,
  choice = false,
): TrackedProblem[] {
  if (!protection) return [];
  const nodeId = node.id;
  const issues: TrackedProblem[] = [];
  const add = (code: EndProblemCode, params: ConnectorEndProblem["params"], subject: unknown): void => {
    issues.push({ code, nodeId, params, key: JSON.stringify([code, subject, params]) });
  };
  if (node.kind !== "connector") {
    add("checkNode", {}, protection);
    return issues;
  }
  if (protection.bootId && !connectorBootProduct(doc, protection.bootId, choice))
    add("checkPart", { part: protection.bootId }, "boot");
  const targets = new Map(
    connectorEndTargets(doc, nodeId, protection).map((target) => [target.contactId, target]),
  );
  const groupIds = new Set<string>();
  const members = new Set<string>();
  const canonicalIds = new Set(doc.contacts?.map(({ id }) => id));
  const elsewhere = new Set(
    doc.nodes
      .filter(({ id }) => id !== nodeId)
      .flatMap(({ endProtection }) => (endProtection?.groups ?? []).map(({ id }) => id)),
  );
  for (const group of protection.groups ?? []) {
    const target = targets.get(group.id);
    if (groupIds.has(group.id) || canonicalIds.has(group.id) || elsewhere.has(group.id))
      add("checkDuplicate", { contact: group.id }, group.id);
    groupIds.add(group.id);
    if (!connectorEndCanGroup(doc, nodeId))
      add("checkHousingGroup", { contact: target?.label ?? group.id }, group.id);
    for (const contactId of group.contactIds) {
      if (members.has(contactId)) add("checkDuplicate", { contact: contactId }, [group.id, contactId]);
      members.add(contactId);
      if (!target?.contactIds.includes(contactId))
        add("checkContact", { contact: contactId }, [group.id, contactId]);
    }
  }
  const terminalAllowed = connectorEndCanAssignTerminal(doc, nodeId);
  const rules = terminalAllowed ? endTerminalRules(doc, nodeId) : undefined;
  const lookup = choice ? findComponentChoice : assignedComponentSnapshot;
  const seen = new Set<string>();
  for (const entry of protection.contacts) {
    const { contactId, terminalId, insulatorId, heatShrink } = entry;
    const target = targets.get(contactId);
    const contact = target?.label ?? contactId;
    if (seen.has(contactId)) add("checkDuplicate", { contact }, entry);
    seen.add(contactId);
    if (!target) {
      add("checkContact", { contact }, entry);
      continue;
    }
    if (terminalId) {
      const component = lookup(doc, terminalId, "terminal");
      if (!component) add("checkPart", { part: terminalId }, [contactId, "terminal"]);
      if (!terminalAllowed || (component && !matchesTerminalRule(component, rules?.(targetCavity(target)))))
        add("checkHousing", { contact, part: terminalId }, contactId);
    }
    if (insulatorId) {
      const matching = connectorInsulatorProduct(doc, insulatorId, choice);
      if (!matching) add("checkPart", { part: insulatorId }, [contactId, "insulator"]);
      else if (!terminalId || !connectorInsulatorMatchesTerminal(doc, matching.id, terminalId, choice))
        add("checkInsulator", { contact, part: insulatorId }, [contactId, terminalId]);
    }
    if (heatShrink?.productId && !connectorHeatShrinkProduct(doc, heatShrink.productId, choice)) {
      add("checkPart", { part: heatShrink.productId }, [contactId, "heat-shrink"]);
    }
    if (heatShrink?.mode === "wires") {
      const wireIds = new Set(target.wires.map(({ id }) => id));
      for (const wire of heatShrink.wireIds)
        if (!wireIds.has(wire)) add("checkWire", { contact, wire }, contactId);
    }
  }
  for (const target of targets.values()) {
    const warning = connectorEndRangeWarning(doc, target, choice);
    const terminalId = target.assignment?.terminalId;
    if (warning && terminalId) {
      const terminal = connectorTerminalProduct(doc, terminalId, choice);
      add(
        "checkSection",
        {
          contact: target.label,
          part: terminal?.partNumber || terminalId,
          area: String(Number(warning.area.toFixed(5))),
          ...(warning.min === undefined ? {} : { min: String(warning.min) }),
          ...(warning.max === undefined ? {} : { max: String(warning.max) }),
          ...(warning.exact === undefined ? {} : { exact: String(warning.exact) }),
        },
        target.contactId,
      );
    }
  }
  return issues;
}

export function connectorEndProtectionProblems(doc: HarnessDoc): ConnectorEndProblem[] {
  return doc.nodes.flatMap((node) =>
    protectionProblems(doc, node, node.endProtection).map(({ code, nodeId, params }) => ({
      code,
      nodeId,
      params,
    })),
  );
}

/** Existing diagnostics may remain while the user clears or repairs other fields. */
export function canSetConnectorEndProtection(
  doc: HarnessDoc,
  nodeId: string,
  assignment: ConnectorEndProtection | null,
): boolean {
  const node = findNode(doc, nodeId);
  if (!node) return false;
  if (
    assignment?.contacts.some(
      ({ heatShrink }) => heatShrink?.mode === "wires" && !heatShrink.wireIds.some(isPartId),
    )
  ) {
    return false;
  }
  const candidate = normalizeConnectorEndProtection(assignment);
  if (!candidate) return true;
  const current = new Map<string, number>();
  for (const { key, code } of protectionProblems(doc, node, node.endProtection)) {
    if (code === "checkSection") continue;
    current.set(key, (current.get(key) ?? 0) + 1);
  }
  for (const { key, code } of protectionProblems(doc, node, candidate, true)) {
    if (code === "checkSection") continue;
    const count = current.get(key) ?? 0;
    if (!count) return false;
    current.set(key, count - 1);
  }
  return true;
}

export function setConnectorEndProtection(
  doc: HarnessDoc,
  nodeId: string,
  assignment: ConnectorEndProtection | null,
  groupChanges?: readonly TerminationGroupChange[],
): boolean {
  const node = findNode(doc, nodeId);
  if (!node || !canSetConnectorEndProtection(doc, nodeId, assignment)) return false;
  const protection = normalizeConnectorEndProtection(assignment);
  let captured = false;
  if (protection) {
    if (protection.bootId && captureComponentChoice(doc, protection.bootId, "boot")) captured = true;
    for (const contact of protection.contacts) {
      if (contact.terminalId && captureComponentChoice(doc, contact.terminalId, "terminal")) captured = true;
      if (contact.insulatorId && captureComponentChoice(doc, contact.insulatorId, "insulator"))
        captured = true;
      if (
        contact.heatShrink &&
        captureComponentChoice(doc, contact.heatShrink.productId ?? "heat-shrink", "heat-shrink")
      )
        captured = true;
    }
  }
  if (JSON.stringify(protection) === JSON.stringify(node.endProtection)) return captured;
  const before = connectorEndTargets(doc, nodeId);
  const after = connectorEndTargets(doc, nodeId, protection ?? null);
  if (groupChanges?.length) {
    for (const change of groupChanges)
      reconcileTerminationProductionSettings(doc, nodeId, change.before, change.after, change.activeId);
    reconcileTerminationProductionSettings(doc, nodeId, groupChanges[groupChanges.length - 1]!.after, after);
  } else if (JSON.stringify(protection?.groups) !== JSON.stringify(node.endProtection?.groups)) {
    reconcileTerminationProductionSettings(doc, nodeId, before, after);
  }
  // An old orphan record has no projected contact. Removing its last missing
  // member still retires the production settings belonging to its physical ID.
  const removedOrphans = (node.endProtection?.groups ?? []).flatMap((group): ConnectorEndTarget[] => {
    if (
      before.some(({ contactId }) => contactId === group.id) ||
      protection?.groups?.some(({ id }) => id === group.id)
    )
      return [];
    return [
      { contactId: group.id, contactIds: group.contactIds, label: group.id, wires: [], explicit: true },
    ];
  });
  if (removedOrphans.length) reconcileTerminationProductionSettings(doc, nodeId, removedOrphans, []);
  if (protection) node.endProtection = protection;
  else delete node.endProtection;
  return true;
}

/** The clipboard copies physical parts but has no canonical contact or wire ID map. */
export function copyConnectorEndProtection(
  protection: ConnectorEndProtection,
): ConnectorEndProtection | undefined {
  return normalizeConnectorEndProtection({
    bootId: protection.bootId,
    contacts: protection.contacts
      .filter(({ contactId }) => contactId === "")
      .map((contact) => ({
        ...contact,
        heatShrink: contact.heatShrink?.mode === "terminal" ? contact.heatShrink : undefined,
      })),
  });
}

export function hasConnectorEndMergeConflict(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
): boolean {
  const merged = new Set(ids);
  merged.add(intoId);
  return doc.nodes.filter(({ id, endProtection }) => merged.has(id) && endProtection).length > 1;
}
