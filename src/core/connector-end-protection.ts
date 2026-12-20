import {
  isLibraryComponent,
  libraryComponents,
  onLibraryComponentsChanged,
  type ConnectorTerminalSelection,
  type LibraryComponent,
} from "./component-library";
import { connectorTerminalSelection } from "./connector-types";
import {
  assignedLibraryComponent,
  assignedComponentSnapshot,
  captureComponentChoice,
  documentComponentChoices,
  documentLibraryComponent,
  findComponentChoice,
} from "./document-components";
import { componentTerminalName, componentTerminalSymbol } from "./catalog";
import { cell, findNode, isCavityTable, tableColumns, tableForNode } from "./doc";
import { contactLabel } from "./wiring";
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
  label: string;
  color: string;
  section: string;
  destination?: string;
}

export interface ConnectorEndTarget {
  contactId: string;
  label: string;
  wires: readonly ConnectorEndWire[];
}

export function connectorEndTargets(doc: HarnessDoc, nodeId: string): readonly ConnectorEndTarget[] {
  const node = findNode(doc, nodeId);
  if (node?.kind !== "connector") return [];
  const table = tableForNode(doc, nodeId);
  const cavityColumn = table && isCavityTable(table) ? tableColumns(table).cavity : undefined;
  const declared = new Set(
    table && cavityColumn !== undefined ? table.rows.map((row) => cell(row, cavityColumn)) : [],
  );
  const assigned = new Set(node.endProtection?.contacts.map(({ contactId }) => contactId));
  const unambiguousName = node.name && doc.nodes.filter(({ name }) => name === node.name).length === 1;
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const owned = new Map<string, ConnectorEndWire[]>();
  const targets = new Map<string, { contactId: string; label: string; wires: ConnectorEndWire[] }>();
  for (const contact of contacts.values()) {
    const belongs = contact.nodeId
      ? contact.nodeId === nodeId
      : contact.tableId
        ? contact.tableId === table?.id
        : unambiguousName && contact.owner === node.name;
    if (!belongs) continue;
    const contactId = contact.cavity ? contact.id : "";
    // Local W-labelled rows and saved assignments remain valid even though the
    // physical pin numbering is unconfirmed. A remote inference alone is insufficient.
    if (contact.cavity && contact.unconfirmed && !declared.has(contact.cavity) && !assigned.has(contactId))
      continue;
    let target = targets.get(contactId);
    if (!target) {
      target = { contactId, label: contact.cavity, wires: [] };
      targets.set(contactId, target);
    }
    owned.set(contact.id, target.wires);
  }
  if (!targets.size) return [{ contactId: "", label: "", wires: [] }];

  for (const { id, from, to, label, color, section } of doc.wires ?? []) {
    const a = owned.get(from);
    const b = owned.get(to);
    const add = (wires: ConnectorEndWire[], other: string): void => {
      const peer = contacts.get(other);
      wires.push({ id, label, color, section, ...(peer ? { destination: contactLabel(peer) } : {}) });
    };
    if (a) add(a, to);
    if (b && b !== a) add(b, from);
  }
  return [...targets.values()];
}

export function connectorEndCanAssignTerminal(doc: HarnessDoc, nodeId: string): boolean {
  const node = findNode(doc, nodeId);
  return node?.kind === "connector" && node.style !== "splice";
}

function endTerminalSelection(doc: HarnessDoc, nodeId: string): ConnectorTerminalSelection | undefined {
  const table = tableForNode(doc, nodeId);
  return table && connectorTerminalSelection(doc, table);
}

function matchesTerminalSelection(
  component: DocumentComponent,
  selection: ConnectorTerminalSelection | undefined,
): boolean {
  if (!selection) return true;
  const properties = component.properties as Record<string, unknown> | undefined;
  return properties?.kind === selection.kind && properties.widthMm === selection.widthMm;
}

/** Include compatible saved and current variants without resolving assignments to newer releases. */
export function connectorEndTerminalChoices(doc: HarnessDoc, nodeId: string): EndTerminalProduct[] {
  if (!connectorEndCanAssignTerminal(doc, nodeId)) return [];
  const selection = endTerminalSelection(doc, nodeId);
  return documentComponentChoices(doc, "terminal")
    .filter((component) => matchesTerminalSelection(component, selection))
    .map((component) => terminalProduct(doc, component));
}

/** Custom terminal creation does not specify the mating dimensions required by constrained housings. */
export function connectorEndCanCreateTerminal(doc: HarnessDoc, nodeId: string): boolean {
  return connectorEndCanAssignTerminal(doc, nodeId) && !endTerminalSelection(doc, nodeId);
}

export interface ActiveEndContactProtection {
  contactId: string;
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
  const targets = new Map(
    protection.contacts.length
      ? connectorEndTargets(doc, node.id).map((target) => [target.contactId, target])
      : [],
  );
  const terminalAllowed = protection.contacts.length > 0 && connectorEndCanAssignTerminal(doc, node.id);
  const selection = terminalAllowed ? endTerminalSelection(doc, node.id) : undefined;
  for (const item of protection.contacts) {
    const target = targets.get(item.contactId);
    if (!target || conflictingContactIds.has(item.contactId)) continue;
    const contact: ActiveEndContactProtection = { contactId: item.contactId, label: target.label };
    const component =
      terminalAllowed && item.terminalId
        ? assignedComponentSnapshot(doc, item.terminalId, "terminal")
        : undefined;
    if (component && matchesTerminalSelection(component, selection)) {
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
  return protection.bootId || protection.contacts.length ? protection : undefined;
}

type EndProblemCode =
  | "checkNode"
  | "checkContact"
  | "checkPart"
  | "checkHousing"
  | "checkInsulator"
  | "checkWire"
  | "checkDuplicate";

export interface ConnectorEndProblem {
  code: EndProblemCode;
  nodeId: string;
  params: { contact?: string; part?: string; wire?: string };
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
  const targets = new Map(connectorEndTargets(doc, nodeId).map((target) => [target.contactId, target]));
  const terminalAllowed = connectorEndCanAssignTerminal(doc, nodeId);
  const selection = terminalAllowed ? endTerminalSelection(doc, nodeId) : undefined;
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
      if (!terminalAllowed || (component && !matchesTerminalSelection(component, selection)))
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
  for (const { key } of protectionProblems(doc, node, node.endProtection))
    current.set(key, (current.get(key) ?? 0) + 1);
  for (const { key } of protectionProblems(doc, node, candidate, true)) {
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
