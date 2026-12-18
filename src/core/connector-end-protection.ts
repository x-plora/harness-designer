import { t as translate, type Translate } from "@/i18n";
import { addEntry, catalogOf, entryRow, fieldColumn } from "./catalog";
import { componentById, componentName, libraryComponents } from "./component-library";
import { builtInConnectorTypes, connectorTypeForTable } from "./connector-types";
import { cell, findNode, findTable, isCavityTable, nodeForTable, tableColumns, tableForNode } from "./doc";
import { catalogTable } from "./factories";
import { contactLabel } from "./wiring";
import type { ConnectorEndProtection, EndContactProtection, HarnessDoc, HNode, WireContact } from "./types";

interface EndProduct {
  id: string;
  partNumber: string;
}

export interface EndTerminalProduct extends EndProduct {
  kind: "male" | "female" | "ring" | "ferrule";
}

export interface EndInsulatorProduct extends EndProduct {
  terminalId: string;
}

export const END_TERMINAL_CATALOGUE: readonly EndTerminalProduct[] = libraryComponents
  .filter((component) => component.type === "terminal")
  .map(({ id, partNumber, properties: { kind } }) => ({ id, partNumber, kind }));

export const END_BOOT_CATALOGUE: readonly EndProduct[] = libraryComponents
  .filter((component) => component.type === "boot")
  .map(({ id, partNumber }) => ({ id, partNumber }));

export const END_INSULATOR_CATALOGUE: readonly EndInsulatorProduct[] = libraryComponents
  .filter((component) => component.type === "insulator")
  .map(({ id, partNumber, properties: { terminalId } }) => ({ id, partNumber, terminalId }));

export const END_HEAT_SHRINK_CATALOGUE: readonly EndProduct[] = libraryComponents
  .filter(
    (component) =>
      component.type === "heat-shrink" && typeof component.properties.adhesiveLined === "boolean",
  )
  .map(({ id, partNumber }) => ({ id, partNumber }));

const terminals = new Map(END_TERMINAL_CATALOGUE.map((product) => [product.id, product]));
const boots = new Map(END_BOOT_CATALOGUE.map((product) => [product.id, product]));
const insulators = new Map(END_INSULATOR_CATALOGUE.map((product) => [product.id, product]));
const heatShrinks = new Set(END_HEAT_SHRINK_CATALOGUE.map(({ id }) => id));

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

function ownedContacts(doc: HarnessDoc, node: HNode): WireContact[] {
  const table = tableForNode(doc, node.id);
  const cavityColumn = table && isCavityTable(table) ? tableColumns(table).cavity : undefined;
  const declared = new Set(
    table && cavityColumn !== undefined ? table.rows.map((row) => cell(row, cavityColumn)) : [],
  );
  const unambiguousName = node.name && doc.nodes.filter(({ name }) => name === node.name).length === 1;
  return (doc.contacts ?? []).filter((contact) => {
    const belongs = contact.nodeId
      ? contact.nodeId === node.id
      : contact.tableId
        ? contact.tableId === table?.id
        : unambiguousName && contact.owner === node.name;
    // Legacy W-numbered cavities are unconfirmed even with a real local row.
    // Allow protection on those declarations without confirming an inferred pin.
    return belongs && (!contact.cavity || !contact.unconfirmed || declared.has(contact.cavity));
  });
}

export function connectorEndTargets(doc: HarnessDoc, nodeId: string): readonly ConnectorEndTarget[] {
  const node = findNode(doc, nodeId);
  if (node?.kind !== "connector") return [];
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const owned = new Map<string, ConnectorEndWire[]>();
  const targets = new Map<string, { contactId: string; label: string; wires: ConnectorEndWire[] }>();
  for (const contact of ownedContacts(doc, node)) {
    const contactId = contact.cavity ? contact.id : "";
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

export function connectorEndTerminalChoices(doc: HarnessDoc, nodeId: string): readonly EndTerminalProduct[] {
  if (findNode(doc, nodeId)?.kind !== "connector") return [];
  const table = tableForNode(doc, nodeId);
  if (!table?.housing && !table?.connectorTypeId) return END_TERMINAL_CATALOGUE;
  const housing = table.connectorTypeId ? componentById(table.connectorTypeId) : undefined;
  const selection = housing?.type === "connector" ? housing.properties.terminalSelection : undefined;
  if (!selection) return [];
  const definition = connectorTypeForTable(doc, table);
  const bundled = builtInConnectorTypes.find(({ id }) => id === table.connectorTypeId);
  // A custom housing may use the same id as a bundled part. Its dimensions and
  // contacts must actually match the documented housing to use this selection.
  if (!definition || JSON.stringify(definition) !== JSON.stringify(bundled)) return [];
  return END_TERMINAL_CATALOGUE.filter(({ id, kind }) => {
    const component = componentById(id);
    return kind === selection.kind && component?.properties.widthMm === selection.widthMm;
  });
}

export function connectorEndCanAssignTerminal(doc: HarnessDoc, nodeId: string): boolean {
  return connectorEndTerminalChoices(doc, nodeId).length > 0;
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
  const boot = protection.bootId ? boots.get(protection.bootId) : undefined;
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
  const allowedTerminals = new Set(connectorEndTerminalChoices(doc, node.id).map(({ id }) => id));
  for (const item of protection.contacts) {
    const target = targets.get(item.contactId);
    if (!target || conflictingContactIds.has(item.contactId)) continue;
    const contact: ActiveEndContactProtection = { contactId: item.contactId, label: target.label };
    const terminal =
      item.terminalId && allowedTerminals.has(item.terminalId) ? terminals.get(item.terminalId) : undefined;
    if (terminal) {
      contact.terminal = terminal;
      const insulator = item.insulatorId ? insulators.get(item.insulatorId) : undefined;
      if (insulator?.terminalId === terminal.id) contact.insulator = insulator;
    }
    const shrink = item.heatShrink;
    if (shrink && (!shrink.productId || heatShrinks.has(shrink.productId))) {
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

/** A new wire can inherit a valid existing selection at its own contact. */
export function connectorEndTerminalForContact(
  doc: HarnessDoc,
  contact: WireContact,
): EndTerminalProduct | undefined {
  let node: HNode | undefined;
  if (contact.nodeId) node = findNode(doc, contact.nodeId);
  else if (contact.tableId) {
    const table = findTable(doc, contact.tableId);
    if (table) node = nodeForTable(doc, table);
  } else {
    const matching = doc.nodes.filter(({ name }) => name === contact.owner);
    if (matching.length === 1) node = matching[0];
  }
  if (!node?.endProtection || !ownedContacts(doc, node).some(({ id }) => id === contact.id)) return undefined;
  const contactId = contact.cavity ? contact.id : "";
  return activeConnectorEndProtection(doc, node).contacts.find((item) => item.contactId === contactId)
    ?.terminal;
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
  if (protection.bootId && !boots.has(protection.bootId))
    add("checkPart", { part: protection.bootId }, "boot");
  const targets = new Map(connectorEndTargets(doc, nodeId).map((target) => [target.contactId, target]));
  const allowedTerminals = new Set(connectorEndTerminalChoices(doc, nodeId).map(({ id }) => id));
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
    if (terminalId && !terminals.has(terminalId)) {
      add("checkPart", { part: terminalId }, [contactId, "terminal"]);
    }
    if (
      terminalId &&
      !allowedTerminals.has(terminalId) &&
      (terminals.has(terminalId) || !allowedTerminals.size)
    )
      add("checkHousing", { contact, part: terminalId }, contactId);
    if (insulatorId) {
      const matching = insulators.get(insulatorId);
      if (!matching) add("checkPart", { part: insulatorId }, [contactId, "insulator"]);
      else if (terminalId !== matching.terminalId)
        add("checkInsulator", { contact, part: insulatorId }, [contactId, terminalId]);
    }
    if (heatShrink?.productId && !heatShrinks.has(heatShrink.productId)) {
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

interface TerminalChange {
  contactId: string;
  before?: string;
  after?: string;
}

/** Do not infer a terminal from conflicting historical assignments. */
function uniqueTerminals(protection: ConnectorEndProtection | undefined): Map<string, string | undefined> {
  const byContact = new Map<string, string | undefined>();
  for (const entry of protection?.contacts ?? []) {
    byContact.set(entry.contactId, byContact.has(entry.contactId) ? undefined : entry.terminalId);
  }
  return byContact;
}

function terminalChanges(
  previous: ConnectorEndProtection | undefined,
  next: ConnectorEndProtection | undefined,
): TerminalChange[] {
  const before = uniqueTerminals(previous);
  const after = uniqueTerminals(next);
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].flatMap((contactId) => {
    const old = before.get(contactId);
    const current = after.get(contactId);
    if (old === current || (next?.contacts.filter((entry) => entry.contactId === contactId).length ?? 0) > 1)
      return [];
    return [{ contactId, before: old, after: current }];
  });
}

function catalogAcceptsTerminal(doc: HarnessDoc, terminal: EndTerminalProduct): boolean {
  const catalog = catalogOf(doc, "terminations");
  if (!catalog) return true;
  const part = cell(catalog.rows[entryRow(catalog, terminal.id)], fieldColumn("terminations", "partNumber"));
  return !part || part.toLowerCase() === terminal.partNumber.trim().toLowerCase();
}

/** The catalogue uses the designation as its key, but keeps the actual article separately. */
function ensureTerminalEntry(doc: HarnessDoc, node: HNode, terminal: EndTerminalProduct, t: Translate): void {
  let catalog = catalogOf(doc, "terminations");
  if (!catalog) {
    catalog = catalogTable(t, "terminations", node.x + 60, node.y + 120);
    doc.tables.push(catalog);
  }
  const component = componentById(terminal.id);
  const values = {
    name: terminal.id,
    partNumber: terminal.partNumber,
    manufacturer: component?.manufacturer ?? "",
    description: componentName(terminal.id),
  };
  const row = catalog.rows[entryRow(catalog, terminal.id)];
  if (!row) addEntry(catalog, values);
  else {
    for (const field of ["partNumber", "manufacturer", "description"] as const) {
      const col = fieldColumn("terminations", field);
      if (!cell(row, col) && values[field]) row[col] = values[field];
    }
  }
}

function writeTerminalAssignments(doc: HarnessDoc, node: HNode, changes: readonly TerminalChange[]): void {
  const table = tableForNode(doc, node.id);
  const cols = table && tableColumns(table);
  const changesByContact = new Map(changes.map((change) => [change.contactId, change]));
  const byId = new Map<string, TerminalChange>();
  for (const contact of ownedContacts(doc, node)) {
    const change = changesByContact.get(contact.cavity ? contact.id : "");
    if (!change) continue;
    byId.set(contact.id, change);
    if (table && cols?.termination !== undefined && contact.cavity) {
      for (const row of table.rows) {
        if (cell(row, cols.cavity) !== contact.cavity) continue;
        if (change.after || cell(row, cols.termination) === change.before)
          row[cols.termination] = change.after ?? "";
      }
    }
  }

  // The canonical wire carries its own termination at each end, even when
  // the connector has no cavity table or the wire has no source row.
  for (const wire of doc.wires ?? []) {
    for (const [end, field] of [
      ["from", "fromTermination"],
      ["to", "toTermination"],
    ] as const) {
      const change = byId.get(wire[end]);
      if (!change) continue;
      if (change.after) wire[field] = change.after;
      else if (wire[field] === change.before) delete wire[field];
    }
  }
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
  for (const { key } of protectionProblems(doc, node, candidate)) {
    const count = current.get(key) ?? 0;
    if (!count) return false;
    current.set(key, count - 1);
  }
  for (const { after } of terminalChanges(node.endProtection, candidate)) {
    const product = after ? terminals.get(after) : undefined;
    if (product && !catalogAcceptsTerminal(doc, product)) return false;
  }
  return true;
}

export function setConnectorEndProtection(
  doc: HarnessDoc,
  nodeId: string,
  assignment: ConnectorEndProtection | null,
  t: Translate = translate,
): boolean {
  const node = findNode(doc, nodeId);
  if (!node || !canSetConnectorEndProtection(doc, nodeId, assignment)) return false;
  const protection = normalizeConnectorEndProtection(assignment);
  if (JSON.stringify(protection) === JSON.stringify(node.endProtection)) return false;
  const changes = terminalChanges(node.endProtection, protection);
  const allowed = new Set(connectorEndTerminalChoices(doc, nodeId).map(({ id }) => id));
  const writable = changes.filter(({ after }) => !after || allowed.has(after));
  for (const { after } of writable) {
    const product = after ? terminals.get(after) : undefined;
    if (product) ensureTerminalEntry(doc, node, product, t);
  }
  writeTerminalAssignments(doc, node, writable);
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
