import { cell, jsonEqual, nodeForTable, ownerName, tableColumns, tableForNode } from "./doc";
import { componentName, documentComponentLabel } from "./component-library";
import {
  assignedComponentSnapshot,
  captureComponentChoice,
  documentComponentChoices,
  findComponentChoice,
} from "./document-components";
import { builtInConnectorTypes, connectorTypeChoices } from "./connector-types";
import { activeConnectorEndProtection, connectorEndGroupId } from "./connector-end-protection";
import type { ConnectorTypeDefinition, DocumentComponent, HarnessDoc, HNode, Table } from "./types";

/**
 * The two catalogues a drawing keeps of what its connectors are made of.
 *
 * A housing is the plastic: the shell with its cavities, which a connector is
 * built on. A termination is the metal: the contact crimped on the end of a
 * wire, which sits in one cavity. They are kept apart because they vary
 * independently (one housing takes several sizes of contact, and one relay is
 * wired with two sizes of faston), so a connector's cavity table points at one
 * housing, and each of its rows points at its own termination.
 *
 * Both are ordinary tables on the sheet. What the cavity tables say about them
 * is by name, and the two columns that count the uses (`quantity`, `whereUsed`)
 * are not typed: `syncCatalogs` writes them after every edit from what the
 * cavity tables say, so they are always right and print like any other cell.
 */

export const CATALOG_KINDS = ["housings", "terminations"] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];

/** What each column of a housing table holds, in order. The columns are found by place, not by heading. */
export const HOUSING_FIELDS = [
  "name",
  "cavities",
  "partNumber",
  "manufacturer",
  "series",
  "form",
  "description",
  "quantity",
  "whereUsed",
] as const;

export const TERMINATION_FIELDS = [
  "name",
  "partNumber",
  "manufacturer",
  "description",
  "quantity",
  "whereUsed",
] as const;

export type CatalogField = (typeof HOUSING_FIELDS)[number] | (typeof TERMINATION_FIELDS)[number];

export const catalogFields = (kind: CatalogKind): readonly CatalogField[] =>
  kind === "housings" ? HOUSING_FIELDS : TERMINATION_FIELDS;

export const catalogWidth = (kind: CatalogKind): number => catalogFields(kind).length;

export const isCatalog = (table: Table): table is Table & { kind: CatalogKind } =>
  table.kind === "housings" || table.kind === "terminations";

/** The column a field sits in, or -1. */
export const fieldColumn = (kind: CatalogKind, field: CatalogField): number =>
  catalogFields(kind).indexOf(field);

/** Quantity and where-used are worked out, so they are never typed. */
export const isDerivedColumn = (kind: CatalogKind, col: number): boolean => {
  const field = catalogFields(kind)[col];
  return field === "quantity" || field === "whereUsed";
};

/** The housing table or the termination table, if the drawing has one. */
export const catalogOf = (doc: HarnessDoc, kind: CatalogKind): Table | undefined =>
  doc.tables.find((t) => t.kind === kind);

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The row an entry is on, by name; names are compared the way a person would, without case or padding. */
export function entryRow(table: Table, name: string): number {
  if (!name.trim()) return -1;
  return table.rows.findIndex((row) => same(row[0] ?? "", name));
}

export const entryNames = (table: Table): string[] =>
  table.rows.map((row) => (row[0] ?? "").trim()).filter(Boolean);

/* ============================ who uses what ============================ */

export interface Usage {
  /** housings: connectors using it; terminations: cavities using it */
  count: number;
  /** the connectors, each once, in the order they come on the sheet */
  owners: string[];
}

const ownerLabel = (doc: HarnessDoc, table: Table): string =>
  ownerName(doc, table) || (table.title ?? "").trim() || "?";

/** The cavity tables that can name a housing or terminations: the ordinary tables. */
const cavityLike = (doc: HarnessDoc): Table[] => doc.tables.filter((t) => t.kind === "table");

/** The uses of every entry of a catalogue at once, keyed by lower-case name. */
export function usageMap(doc: HarnessDoc, kind: CatalogKind): Map<string, Usage> {
  if (doc.componentAssignments)
    return new Map(
      componentUses(doc, kind).map(({ name, count, owners }) => [name.toLowerCase(), { count, owners }]),
    );
  const out = new Map<string, Usage>();
  const note = (name: string, owner: string): void => {
    const key = name.trim().toLowerCase();
    if (!key) return;
    const usage = out.get(key) ?? { count: 0, owners: [] };
    usage.count++;
    if (!usage.owners.includes(owner)) usage.owners.push(owner);
    out.set(key, usage);
  };

  for (const table of cavityLike(doc)) {
    if (kind === "housings") {
      if (table.housing) note(table.housing, ownerLabel(doc, table));
      continue;
    }
    const cols = tableColumns(table);
    if (cols.termination === undefined) continue;
    const owner = ownerLabel(doc, table);
    const usedCavities = new Set<string>();
    for (const row of table.rows) {
      const name = cell(row, cols.termination);
      if (!name) continue;
      const cavity = doc.contacts ? cell(row, cols.cavity) : "";
      if (cavity) {
        if (usedCavities.has(cavity)) continue;
        usedCavities.add(cavity);
      }
      note(name, owner);
    }
  }
  return out;
}

export function usageOf(doc: HarnessDoc, kind: CatalogKind, name: string): Usage {
  return usageMap(doc, kind).get(name.trim().toLowerCase()) ?? { count: 0, owners: [] };
}

/** How many assignments the whole catalogue holds, for the question asked before it is deleted. */
export function totalUsage(doc: HarnessDoc, kind: CatalogKind): Usage {
  const all: Usage = { count: 0, owners: [] };
  for (const usage of usageMap(doc, kind).values()) {
    all.count += usage.count;
    for (const owner of usage.owners) if (!all.owners.includes(owner)) all.owners.push(owner);
  }
  return all;
}

/* ============================ editing ============================ */

/** Takes every use of an entry away: a cavity table loses its housing, a cavity its termination. */
export function unassignEntry(doc: HarnessDoc, kind: CatalogKind, name: string): void {
  if (doc.componentAssignments) return;
  for (const table of cavityLike(doc)) {
    if (kind === "housings") {
      if (table.housing && same(table.housing, name)) {
        delete table.housing;
        delete table.connectorTypeId;
      }
      continue;
    }
    const col = tableColumns(table).termination;
    if (col === undefined) continue;
    for (const row of table.rows) if (same(cell(row, col), name)) row[col] = "";
  }
}

/** Renames an entry and everything that points at it, so nothing is left naming a thing that is gone. */
export function renameEntry(doc: HarnessDoc, table: Table, from: string, to: string): void {
  if (doc.componentAssignments || !isCatalog(table) || !from.trim() || same(from, to)) return;
  for (const other of cavityLike(doc)) {
    if (table.kind === "housings") {
      if (other.housing && same(other.housing, from)) other.housing = to.trim();
      continue;
    }
    const col = tableColumns(other).termination;
    if (col === undefined) continue;
    for (const row of other.rows) if (same(cell(row, col), from)) row[col] = to.trim();
  }
  if (table.symbols) {
    const key = Object.keys(table.symbols).find((k) => same(k, from));
    if (key !== undefined) {
      const symbol = table.symbols[key];
      delete table.symbols[key];
      if (symbol && to.trim()) table.symbols[to.trim()] = symbol;
    }
  }
}

/** Whether a row may be called `name`: there has to be one, and no other row may already have it. */
export function nameIsFree(table: Table, name: string, row = -1): boolean {
  if (!name.trim()) return false;
  return !table.rows.some((r, i) => i !== row && same(r[0] ?? "", name));
}

/**
 * Deletes a row of a catalogue, letting go of everything that used it first.
 * Returns what it let go of, which is what the question before it quoted.
 */
export function removeEntry(doc: HarnessDoc, table: Table, row: number): Usage {
  const none: Usage = { count: 0, owners: [] };
  if (!isCatalog(table) || row < 0 || row >= table.rows.length || doc.componentAssignments) return none;
  const name = (table.rows[row]?.[0] ?? "").trim();
  const usage = name ? usageOf(doc, table.kind, name) : none;
  if (name) unassignEntry(doc, table.kind, name);
  table.rows.splice(row, 1);
  if (name && table.symbols) {
    const key = Object.keys(table.symbols).find((k) => same(k, name));
    if (key !== undefined) delete table.symbols[key];
    if (!Object.keys(table.symbols).length) delete table.symbols;
  }
  return usage;
}

/** What a new entry is given. Quantity and where-used are not here: they are worked out. */
export type EntryValues = Partial<Record<Exclude<CatalogField, "quantity" | "whereUsed">, string>>;

/** Adds an entry to the end of a catalogue. Returns its row, or -1 when its name is missing or taken. */
export function addEntry(table: Table, values: EntryValues, symbol?: string): number {
  if (!isCatalog(table)) return -1;
  const name = (values.name ?? "").trim();
  if (!nameIsFree(table, name)) return -1;

  const row = catalogFields(table.kind).map((field) => {
    const value = (values as Record<string, string | undefined>)[field];
    return field === "quantity" ? "0" : (value ?? "").trim();
  });
  table.rows.push(row);
  if (symbol) (table.symbols ??= {})[name] = symbol;
  return table.rows.length - 1;
}

/* ============================ keeping it true ============================ */

/**
 * The symbol a connector is drawn with, when its cavity table says what it is
 * made of: the symbol of its housing, or, with none, of the first contact it
 * names. `undefined` when the table says nothing, which leaves the connector
 * drawn as it was.
 */
export function symbolFor(doc: HarnessDoc, table: Table): string | undefined {
  const housings = catalogOf(doc, "housings");
  if (table.housing && housings) {
    const at = entryRow(housings, table.housing);
    if (at >= 0) return symbolOf(housings, housings.rows[at]?.[0] ?? "") ?? "plug";
  }
  const terminations = catalogOf(doc, "terminations");
  const col = tableColumns(table).termination;
  if (terminations && col !== undefined) {
    for (const row of table.rows) {
      const at = entryRow(terminations, cell(row, col));
      if (at >= 0) return symbolOf(terminations, terminations.rows[at]?.[0] ?? "") ?? "pin";
    }
  }
  return undefined;
}

function symbolOf(table: Table, name: string): string | undefined {
  const key = Object.keys(table.symbols ?? {}).find((k) => same(k, name));
  return key === undefined ? undefined : table.symbols?.[key];
}

function sameCatalogNodes(doc: HarnessDoc, previous: HarnessDoc): boolean {
  if (doc.nodes.length !== previous.nodes.length) return false;
  return doc.nodes.every((node, index) => {
    const old = previous.nodes[index];
    return (
      old !== undefined &&
      node.id === old.id &&
      node.name === old.name &&
      node.kind === old.kind &&
      node.style === old.style &&
      jsonEqual(node.endProtection, old.endProtection)
    );
  });
}

function sameCatalogState(doc: HarnessDoc, previous: HarnessDoc): boolean {
  return (
    doc.wireUnit === previous.wireUnit &&
    sameCatalogNodes(doc, previous) &&
    jsonEqual(doc.components, previous.components) &&
    jsonEqual(doc.connectorTypes, previous.connectorTypes) &&
    jsonEqual(doc.tables, previous.tables) &&
    jsonEqual(doc.contacts, previous.contacts) &&
    jsonEqual(doc.wires, previous.wires)
  );
}

/**
 * Brings everything worked out from the cavity tables up to date, and is cheap
 * enough to run after every edit (the store does).
 *
 * - A cavity table whose housing is no longer in the housing table has none.
 * - Quantity and where-used are rewritten from what the cavity tables say.
 * - A catalogue symbol kept for a name no row has any more is let go.
 * - A connector is drawn with the symbol its cavity table asks for.
 *
 * A termination named in a cavity that no row of the termination table has is
 * left alone, though: that cell is what somebody typed, and quietly emptying it
 * would lose it. It simply counts for nothing.
 */
export function syncCatalogs(doc: HarnessDoc, previous?: HarnessDoc): void {
  if (doc.componentAssignments) {
    if (previous?.componentAssignments && sameCatalogState(doc, previous)) return;
    syncComponentCatalogs(doc, previous);
    return;
  }
  if (
    !doc.tables.some(isCatalog) &&
    !doc.tables.some((table) => table.kind === "table" && table.housing !== undefined)
  )
    return;
  const housings = catalogOf(doc, "housings");
  for (const table of cavityLike(doc)) {
    if (table.housing === undefined) continue;
    const at = housings ? entryRow(housings, table.housing) : -1;
    if (at < 0) {
      // Keep a broken saved assignment for repair. Removing a known entry in
      // the current edit, on the other hand, explicitly detaches its housing.
      if (table.connectorTypeId) {
        const old = previous?.tables.find((candidate) => candidate.id === table.id);
        const catalog = previous && catalogOf(previous, "housings");
        if (
          !old?.housing ||
          !same(old.housing, table.housing) ||
          !catalog ||
          entryRow(catalog, old.housing) < 0
        ) {
          continue;
        }
      }
      delete table.housing;
      delete table.connectorTypeId;
    } else table.housing = (housings?.rows[at]?.[0] ?? "").trim();
  }

  for (const kind of CATALOG_KINDS) {
    const table = catalogOf(doc, kind);
    if (!table) continue;
    const usage = usageMap(doc, kind);
    const quantity = fieldColumn(kind, "quantity");
    const whereUsed = fieldColumn(kind, "whereUsed");
    const width = catalogWidth(kind);
    for (const row of table.rows) {
      while (row.length < width) row.push("");
      const used = usage.get((row[0] ?? "").trim().toLowerCase());
      row[quantity] = String(used?.count ?? 0);
      row[whereUsed] = used?.owners.join(", ") ?? "";
    }
    if (table.symbols) {
      for (const key of Object.keys(table.symbols)) {
        if (entryRow(table, key) < 0) delete table.symbols[key];
      }
      if (!Object.keys(table.symbols).length) delete table.symbols;
    }
  }

  for (const node of doc.nodes) {
    if (node.kind !== "connector" || node.style === "splice") continue;
    const table = tableForNode(doc, node.id);
    if (!table || table.kind !== "table") continue;
    const symbol = symbolFor(doc, table);
    if (symbol && node.style !== symbol) node.style = symbol;
  }
}

/** Whether any cavity of the table names a termination, whether or not the termination table has it. */
export function namesATermination(table: Table): boolean {
  const col = tableColumns(table).termination;
  return col !== undefined && table.rows.some((row) => cell(row, col) !== "");
}

/* ============================ housings and their cavities ============================ */

/** How many cavities a housing has, when its row says: a blank or a non-number says nothing. */
export function housingCavities(doc: HarnessDoc, name: string): number | undefined {
  if (doc.componentAssignments) {
    const id = componentUses(doc, "housings").find((use) => same(use.name, name))?.id;
    if (!id) return undefined;
    const definition = doc.connectorTypes?.find((item) => item.id === id);
    return definition?.pins.length ?? legacyHousingChoices(doc).find((item) => item.id === id)?.cavities;
  }
  const housings = catalogOf(doc, "housings");
  const at = housings ? entryRow(housings, name) : -1;
  const value = at < 0 ? "" : (housings?.rows[at]?.[fieldColumn("housings", "cavities")] ?? "").trim();
  const n = /^\d+$/.test(value) ? Number.parseInt(value, 10) : 0;
  return n > 0 ? n : undefined;
}

export interface Fitted {
  added: number;
  removed: number;
  /** cavity positions still over the count, because something is written in them */
  over: number;
}

/**
 * Fits the physical cavity positions to the housing. Several wire rows can
 * share one position, and only empty rows may be removed.
 */
export function fitCavityRows(
  table: Table,
  count: number,
  protectedLabels: ReadonlySet<string> = new Set(),
): Fitted {
  const cavity = tableColumns(table).cavity;
  const none: Fitted = { added: 0, removed: 0, over: 0 };
  if (table.kind !== "table" || cavity === undefined) return none;

  const width = Math.max(table.head?.length ?? 0, ...table.rows.map((r) => r.length), 1);
  const empty = (row: string[]): boolean => row.every((c, i) => i === cavity || c.trim() === "");
  const positions = new Map<string, number>();
  for (const row of table.rows) {
    const name = cell(row, cavity);
    if (name) positions.set(name, (positions.get(name) ?? 0) + 1);
  }

  let added = 0;
  let next = 1;
  while (positions.size < count) {
    while (positions.has(String(next))) next++;
    const row = new Array<string>(width).fill("");
    const name = String(next++);
    row[cavity] = name;
    positions.set(name, 1);
    table.rows.push(row);
    added++;
  }
  let removed = 0;
  while (positions.size > count) {
    const last = table.rows[table.rows.length - 1];
    if (!last || !empty(last)) break;
    const name = cell(last, cavity);
    if (protectedLabels.has(name)) break;
    const used = positions.get(name) ?? 0;
    if (used > 1) positions.set(name, used - 1);
    else positions.delete(name);
    table.rows.pop();
    removed++;
  }
  return { added, removed, over: Math.max(0, positions.size - count) };
}

/**
 * Which of the contacts a cavity table uses are pins and which are sockets, by
 * the symbol each termination is drawn with. Both in one connector is a mistake
 * a drawing is better told about than left to a crimper to find.
 */
export function contactGenders(doc: HarnessDoc, table: Table): { pins: boolean; sockets: boolean } {
  if (doc.componentAssignments) {
    const node = nodeForTable(doc, table);
    if (!node) return { pins: false, sockets: false };
    const terminals = activeConnectorEndProtection(doc, node).contacts.flatMap((contact) =>
      contact.terminal ? [contact.terminal] : [],
    );
    return {
      pins: terminals.some((terminal) => terminal.kind === "male" || terminal.symbol === "pin"),
      sockets: terminals.some((terminal) => terminal.kind === "female" || terminal.symbol === "socket"),
    };
  }
  const terminations = catalogOf(doc, "terminations");
  const col = tableColumns(table).termination;
  const out = { pins: false, sockets: false };
  if (!terminations || col === undefined) return out;
  for (const row of table.rows) {
    const at = entryRow(terminations, cell(row, col));
    const symbol = at < 0 ? undefined : symbolOf(terminations, terminations.rows[at]?.[0] ?? "");
    if (symbol === "pin") out.pins = true;
    if (symbol === "socket") out.sockets = true;
  }
  return out;
}

/** Resolve saved component definitions first, keeping the drawing portable. */
export function assignedComponent(
  doc: HarnessDoc,
  id: string,
  type: "connector" | "terminal",
): DocumentComponent | undefined {
  return assignedComponentSnapshot(doc, id, type);
}

const componentProps = (component: DocumentComponent): Record<string, unknown> =>
  component.properties && typeof component.properties === "object" && !Array.isArray(component.properties)
    ? (component.properties as Record<string, unknown>)
    : {};
const textValue = (value: unknown): string => (typeof value === "string" ? value : "");
const legacyRow = (component: DocumentComponent): string[] | undefined => {
  const row = componentProps(component).legacyCatalogRow;
  return Array.isArray(row) && row.every((cell) => typeof cell === "string") ? row : undefined;
};

export interface LegacyHousingChoice {
  legacy: true;
  id: string;
  name: string;
  partNumber: string;
  manufacturer: string;
  series: string;
  cavities?: number;
  symbol?: string;
}

export function legacyHousingChoices(doc: HarnessDoc): LegacyHousingChoice[] {
  return (doc.components ?? []).flatMap((component) => {
    if (component.type !== "connector") return [];
    const row = legacyRow(component);
    if (!row) return [];
    const at = (field: CatalogField) => cell(row, fieldColumn("housings", field));
    const cavities = Number(at("cavities"));
    const symbol = textValue(componentProps(component).symbol);
    return [
      {
        legacy: true as const,
        id: component.id,
        name: at("name"),
        partNumber: at("partNumber"),
        manufacturer: at("manufacturer"),
        series: at("series"),
        ...(Number.isSafeInteger(cavities) && cavities > 0 ? { cavities } : {}),
        ...(symbol ? { symbol } : {}),
      },
    ];
  });
}

export function componentTerminalSymbol(component: DocumentComponent): string | undefined {
  const properties = componentProps(component);
  return (
    textValue(properties.symbol) ||
    ({ male: "pin", female: "socket", ring: "ring", ferrule: "pin" } as Record<string, string>)[
      textValue(properties.kind)
    ]
  );
}

export function componentTerminalName(doc: HarnessDoc, id: string, choice = false): string {
  const part = choice ? findComponentChoice(doc, id, "terminal") : assignedComponent(doc, id, "terminal");
  return part
    ? legacyRow(part)?.[0] ||
        textValue(componentProps(part).catalogName) ||
        documentComponentLabel([part], id, "terminal", "name") ||
        componentName(id)
    : id;
}

function legacyPart(
  doc: HarnessDoc,
  kind: CatalogKind,
  name: string,
  row?: readonly string[],
  symbol?: string,
): string {
  const type = kind === "housings" ? "connector" : "terminal";
  const value = row ? Array.from(row) : [name];
  // Retain every original cell, including user-entered descriptions and extra columns.
  const idBase = `legacy-${type}-${encodeURIComponent(name.trim().toLowerCase())}`;
  const existing = doc.components?.find(
    (part) =>
      part.type === type &&
      part.id.startsWith(idBase) &&
      JSON.stringify(legacyRow(part)) === JSON.stringify(value) &&
      textValue(componentProps(part).symbol) === (symbol ?? ""),
  );
  if (existing) return existing.id;
  let id = idBase;
  for (let suffix = 2; findComponentChoice(doc, id, type); suffix++) id = `${idBase}-${suffix}`;
  const properties: Record<string, unknown> = { catalogName: name, legacyCatalogRow: value };
  if (symbol) properties.symbol = symbol;
  const terminalKind = ({ pin: "male", socket: "female", ring: "ring" } as Record<string, string>)[
    symbol ?? ""
  ];
  if (type === "terminal" && terminalKind) properties.kind = terminalKind;
  (doc.components ??= []).push({
    id,
    type,
    schemaVersion: 1,
    name: { en: name, it: name, ru: name },
    shortName: { en: name, it: name, ru: name },
    unit: "piece",
    views: {},
    partNumber: cell(value, fieldColumn(kind, "partNumber")),
    manufacturer: cell(value, fieldColumn(kind, "manufacturer")),
    ...(kind === "housings" ? { series: cell(value, fieldColumn(kind, "series")) } : {}),
    properties,
  });
  return id;
}

/** Add a user-defined component to this drawing using the same portable descriptor as migrated rows. */
export function addUserComponent(
  doc: HarnessDoc,
  kind: CatalogKind,
  values: EntryValues,
  symbol: string,
): DocumentComponent | undefined {
  const name = values.name?.trim();
  if (!name) return undefined;
  const article = values.partNumber?.trim();
  const count = values.cavities?.trim();
  if (
    kind === "housings" &&
    count &&
    (!/^\d+$/.test(count) || !Number.isSafeInteger(Number(count)) || Number(count) < 1)
  )
    return undefined;
  const rows =
    kind === "housings"
      ? [...connectorTypeChoices(doc), ...legacyHousingChoices(doc)].map((item) => item.name)
      : documentComponentChoices(doc, "terminal").map(({ id }) => componentTerminalName(doc, id, true));
  if (rows.some((item) => same(item, name))) return undefined;
  const value = catalogFields(kind).map((field) =>
    field === "quantity" || field === "whereUsed" ? "" : (values[field] ?? "").trim(),
  );
  if (article) value[fieldColumn(kind, "partNumber")] = article;
  const id = legacyPart(doc, kind, name, value, symbol);
  return assignedComponent(doc, id, kind === "housings" ? "connector" : "terminal");
}

function terminalPart(doc: HarnessDoc, name: string, known: Map<string, string> = new Map()): string {
  const id = known.get(name.trim().toLowerCase());
  if (id) return id;
  const part = findComponentChoice(doc, name, "terminal");
  if (part) {
    captureComponentChoice(doc, part.id, "terminal");
    return part.id;
  }
  if (doc.componentAssignments) {
    const projected = componentUses(doc, "terminations").find((use) => same(use.name, name));
    if (projected) return projected.id;
  }
  const choices = documentComponentChoices(doc, "terminal");
  const matching = new Set(
    choices
      .filter(
        (candidate) =>
          same(textValue(candidate.partNumber), name) ||
          same(componentTerminalName(doc, candidate.id, true), name),
      )
      .map(({ id }) => id),
  );
  if (matching.size === 1) {
    const id = [...matching][0]!;
    captureComponentChoice(doc, id, "terminal");
    return id;
  }
  return legacyPart(doc, "terminations", name);
}

function addMigratedTerminal(node: HNode, contactId: string, terminalId: string): void {
  const protection = (node.endProtection ??= { contacts: [] });
  contactId = connectorEndGroupId(protection, contactId);
  const sameContact = protection.contacts.filter((entry) => entry.contactId === contactId);
  if (sameContact.some((entry) => entry.terminalId === terminalId)) return;
  const incomplete = sameContact.find((entry) => !entry.terminalId);
  if (incomplete) incomplete.terminalId = terminalId;
  else protection.contacts.push({ contactId, terminalId });
}

function contactOwners(doc: HarnessDoc): Map<string, HNode> {
  const nodes = doc.nodes.filter((node) => node.kind === "connector" && node.style !== "splice");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const byName = new Map<string, HNode | undefined>();
  for (const node of nodes) byName.set(node.name, byName.has(node.name) ? undefined : node);
  const byTable = new Map(
    doc.tables.filter((table) => table.kind === "table").map((table) => [table.id, nodeForTable(doc, table)]),
  );
  const result = new Map<string, HNode>();
  for (const contact of doc.contacts ?? []) {
    const node = contact.nodeId
      ? byId.get(contact.nodeId)
      : contact.tableId
        ? byTable.get(contact.tableId)
        : byName.get(contact.owner);
    if (node && byId.has(node.id)) result.set(contact.id, node);
  }
  return result;
}

function rememberCatalogueMetadata(
  doc: HarnessDoc,
  id: string,
  type: "connector" | "terminal",
  row: string[],
  symbol?: string,
): void {
  const existing = doc.components?.find((part) => part.id === id && part.type === type);
  const bundled = findComponentChoice(doc, id, type);
  const props = {
    ...(existing ? componentProps(existing) : bundled ? componentProps(bundled) : {}),
    legacyCatalogRow: row.slice(),
    ...(symbol ? { symbol } : {}),
  };
  if (existing) existing.properties = props;
  else (doc.components ??= []).push({ ...(bundled ?? {}), id, type, properties: props });
}

/** A separate legacy catalogue identity can reuse the same validated connector geometry. */
function rememberConnectorAlias(
  doc: HarnessDoc,
  type: ConnectorTypeDefinition,
  row: string[],
  symbol?: string,
): string {
  const name = cell(row, 0).trim();
  const idBase = `legacy-connector-${encodeURIComponent(name.toLowerCase())}`;
  let id = idBase;
  for (
    let suffix = 2;
    findComponentChoice(doc, id, "connector") || doc.connectorTypes?.some((snapshot) => snapshot.id === id);
    suffix++
  )
    id = `${idBase}-${suffix}`;
  const snapshot = { ...structuredClone(type), id, name };
  (doc.connectorTypes ??= []).push(snapshot);
  const source = assignedComponent(doc, type.id, "connector");
  const sourceProperties = source ? structuredClone(componentProps(source)) : {};
  delete sourceProperties.symbol;
  delete sourceProperties.topSide;
  const properties = {
    ...sourceProperties,
    catalogName: name,
    pins: snapshot.pins,
    wireSide: snapshot.wireSide,
    latchSide: snapshot.latchSide,
    ...(snapshot.topSide ? { topSide: snapshot.topSide } : {}),
    sourceConnectorId: type.id,
    legacyCatalogRow: row.slice(),
    ...(symbol ? { symbol } : {}),
  };
  const labels = { en: name, it: name, ru: name };
  (doc.components ??= []).push({
    ...(source ? structuredClone(source) : {}),
    schemaVersion: 1,
    id,
    type: "connector",
    name: labels,
    shortName: labels,
    unit: "piece",
    partNumber: snapshot.partNumber,
    manufacturer: snapshot.manufacturer,
    series: snapshot.series,
    properties,
  });
  return id;
}

/** Retain legacy catalogue definitions and explicitly reconcile their assignments once. */
export function migrateLegacyComponents(doc: HarnessDoc): void {
  if (doc.componentAssignments || !doc.contacts) return;
  const maps = new Map<CatalogKind, Map<string, string>>();
  const typedAliases = new Map<string, { originalId: string; assignedId: string }>();
  const migratedTypeIds = new Set<string>();
  for (const kind of CATALOG_KINDS) {
    const names = new Map<string, string>();
    maps.set(kind, names);
    const catalogue = catalogOf(doc, kind);
    if (!catalogue) continue;
    for (const row of catalogue.rows) {
      const name = cell(row, 0).trim();
      if (!name) continue;
      if (kind === "housings") {
        const typed = cavityLike(doc).find(
          (table) => table.connectorTypeId && table.housing && same(table.housing, name),
        );
        const type =
          typed &&
          (doc.connectorTypes?.find(({ id }) => id === typed.connectorTypeId) ??
            builtInConnectorTypes.find(({ id }) => id === typed.connectorTypeId));
        if (
          type &&
          Number(cell(row, fieldColumn(kind, "cavities"))) === type.pins.length &&
          ["partNumber", "manufacturer", "series"].every((field) =>
            same(
              cell(row, fieldColumn(kind, field as CatalogField)),
              type[field as "partNumber" | "manufacturer" | "series"],
            ),
          )
        ) {
          const symbol = symbolOf(catalogue, name);
          const needsMetadata =
            name !== type.name ||
            !!symbol ||
            !!cell(row, fieldColumn(kind, "description")) ||
            !!cell(row, fieldColumn(kind, "form")) ||
            row.length > catalogWidth(kind);
          // Distinct old entries can share a single typed snapshot. Preserve the first ID and
          // create a separate descriptor with identical projections for every subsequent entry.
          let assignedId = type.id;
          if (migratedTypeIds.has(type.id)) {
            assignedId = rememberConnectorAlias(doc, type, row, symbol);
          } else if (needsMetadata) {
            rememberCatalogueMetadata(doc, type.id, "connector", row, symbol);
          }
          migratedTypeIds.add(type.id);
          if (!names.has(name.toLowerCase())) {
            names.set(name.toLowerCase(), assignedId);
            typedAliases.set(name.toLowerCase(), { originalId: type.id, assignedId });
          }
          continue;
        }
      } else {
        const article = cell(row, fieldColumn(kind, "partNumber"));
        const symbol = symbolOf(catalogue, name);
        const maker = cell(row, fieldColumn(kind, "manufacturer"));
        const matches = [
          ...new Set(
            documentComponentChoices(doc, "terminal")
              .filter((part) => !!article && same(textValue(part.partNumber), article))
              .map(({ id }) => id),
          ),
        ];
        const matched = matches.length === 1 ? findComponentChoice(doc, matches[0]!, "terminal") : undefined;
        if (
          matched &&
          (!maker || same(maker, textValue(matched.manufacturer))) &&
          (!symbol || symbol === componentTerminalSymbol(matched)) &&
          ![...names.values()].includes(matched.id) &&
          !legacyRow(matched)
        ) {
          rememberCatalogueMetadata(doc, matched.id, "terminal", row, symbol);
          names.set(name.toLowerCase(), matched.id);
          continue;
        }
      }
      names.set(name.toLowerCase(), legacyPart(doc, kind, name, row, symbolOf(catalogue, name)));
    }
  }
  for (const table of cavityLike(doc)) {
    if (table.housing) {
      const id =
        maps.get("housings")?.get(table.housing.toLowerCase()) ?? legacyPart(doc, "housings", table.housing);
      const alias = typedAliases.get(table.housing.toLowerCase());
      if (!table.connectorTypeId) table.connectorTypeId = id;
      else if (alias?.originalId === table.connectorTypeId) table.connectorTypeId = alias.assignedId;
      else if (table.connectorTypeId !== id) table.legacyHousingId = id;
    }
    migrateTableTerminals(doc, table, maps.get("terminations"));
  }
  reconcileWireTerminals(doc, undefined, maps.get("terminations"));
  doc.componentAssignments = true;
}

function migrateTableTerminals(doc: HarnessDoc, table: Table, names?: Map<string, string>): void {
  const cols = tableColumns(table);
  if (cols.termination === undefined) return;
  const node = nodeForTable(doc, table);
  if (!node || node.kind !== "connector" || node.style === "splice") return;
  for (const row of table.rows) {
    const name = cell(row, cols.termination);
    if (!name) continue;
    const cavity = cell(row, cols.cavity);
    const contact = doc.contacts?.find(
      (entry) =>
        entry.cavity === cavity &&
        (entry.tableId === table.id || entry.nodeId === node.id || entry.owner === node.name),
    );
    if (contact) addMigratedTerminal(node, cavity ? contact.id : "", terminalPart(doc, name, names));
  }
  // Old independent tables can carry terminal declarations only in wire metadata.
  const owners = contactOwners(doc);
  const owned = new Map(
    (doc.contacts ?? [])
      .filter((entry) => owners.get(entry.id)?.id === node.id)
      .map((entry) => [entry.id, entry]),
  );
  for (const wire of doc.wires ?? []) {
    for (const [end, field] of [
      ["from", "fromTermination"],
      ["to", "toTermination"],
    ] as const) {
      const contact = owned.get(wire[end]);
      const name = wire[field];
      if (contact && name)
        addMigratedTerminal(node, contact.cavity ? contact.id : "", terminalPart(doc, name, names));
    }
  }
}

/** Convert terminal values supplied in the imported contact table, including rows without wires. */
function reconcileImportedTerminalRows(
  doc: HarnessDoc,
  previous: HarnessDoc,
  changedNodes: ReadonlySet<string>,
  authoritativeContacts: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  const owners = contactOwners(doc);
  for (const table of cavityLike(doc)) {
    const node = nodeForTable(doc, table);
    if (!node || node.kind !== "connector" || node.style === "splice") continue;
    if (changedNodes.has(node.id)) continue;
    const cols = tableColumns(table);
    if (cols.termination === undefined) continue;
    const oldTable = previous.tables.find(({ id }) => id === table.id);
    const oldCols = oldTable && tableColumns(oldTable);
    const oldValues = new Set(
      (oldTable?.rows ?? []).map((row) =>
        JSON.stringify([cell(row, oldCols?.cavity), cell(row, oldCols?.termination)]),
      ),
    );
    for (const row of table.rows) {
      const name = cell(row, cols.termination);
      const cavity = cell(row, cols.cavity);
      if (!name || oldValues.has(JSON.stringify([cavity, name]))) continue;
      const contact = doc.contacts?.find(
        (entry) => entry.cavity === cavity && owners.get(entry.id)?.id === node.id,
      );
      if (contact && !authoritativeContacts.get(node.id)?.has(cavity ? contact.id : ""))
        addMigratedTerminal(node, cavity ? contact.id : "", terminalPart(doc, name));
    }
  }
}

/** Import terminal metadata supplied by external wire imports into the physical contact. */
function reconcileWireTerminals(
  doc: HarnessDoc,
  previous?: HarnessDoc,
  names?: Map<string, string>,
  changedNodes: ReadonlySet<string> = new Set(),
  authoritativeContacts: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): void {
  const owners = contactOwners(doc);
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const oldWires = new Map(previous?.wires?.map((wire) => [wire.id, wire]));

  for (const wire of doc.wires ?? []) {
    for (const [end, field] of [
      ["from", "fromTermination"],
      ["to", "toTermination"],
    ] as const) {
      const name = wire[field];
      if (!name) continue;
      const old = oldWires.get(wire.id);
      if (previous && old?.[field] === name) continue;
      const contact = contacts.get(wire[end]);
      const node = contact && owners.get(contact.id);
      if (!contact || !node) continue;
      if (
        changedNodes.has(node.id) ||
        authoritativeContacts.get(node.id)?.has(contact.cavity ? contact.id : "")
      )
        continue;
      addMigratedTerminal(node, contact.cavity ? contact.id : "", terminalPart(doc, name, names));
    }
  }
}

interface ComponentUse {
  id: string;
  name: string;
  count: number;
  owners: string[];
}

export function componentUses(doc: HarnessDoc, kind: CatalogKind): ComponentUse[] {
  const out = new Map<string, ComponentUse>();
  const usedNames = new Set<string>();
  const note = (id: string, owner: string, name: string) => {
    let use = out.get(id);
    if (!use) {
      let label = name || id;
      for (let suffix = 2; usedNames.has(label.toLowerCase()); suffix++) label = `${name || id} (${suffix})`;
      usedNames.add(label.toLowerCase());
      use = { id, name: label, count: 0, owners: [] };
      out.set(id, use);
    }
    use.count++;
    if (!use.owners.includes(owner)) use.owners.push(owner);
  };
  if (kind === "housings") {
    for (const table of cavityLike(doc)) {
      if (!table.connectorTypeId) continue;
      const id = table.legacyHousingId ?? table.connectorTypeId;
      const definition =
        doc.connectorTypes?.find((type) => type.id === id) ??
        (doc.componentAssignments ? undefined : builtInConnectorTypes.find((type) => type.id === id));
      const part = assignedComponent(doc, id, "connector");
      note(
        id,
        ownerLabel(doc, table),
        (part && legacyRow(part)?.[0]) ?? definition?.name ?? table.housing ?? id,
      );
    }
  } else {
    for (const node of doc.nodes) {
      const active = activeConnectorEndProtection(doc, node);
      for (const contact of active.contacts)
        if (contact.terminal)
          note(contact.terminal.id, node.name || "?", componentTerminalName(doc, contact.terminal.id));
    }
  }
  return [...out.values()];
}

function componentReportRow(
  doc: HarnessDoc,
  kind: CatalogKind,
  use: ComponentUse,
): { row: string[]; symbol?: string } {
  const component = assignedComponent(doc, use.id, kind === "housings" ? "connector" : "terminal");
  const definition =
    kind === "housings"
      ? (doc.connectorTypes?.find((type) => type.id === use.id) ??
        (doc.componentAssignments ? undefined : builtInConnectorTypes.find((type) => type.id === use.id)))
      : undefined;
  const original = component && legacyRow(component);
  const row = original?.slice() ?? new Array<string>(catalogWidth(kind)).fill("");
  while (row.length < catalogWidth(kind)) row.push("");
  const assign = (field: CatalogField, value: string) => {
    const col = fieldColumn(kind, field);
    if (col >= 0) row[col] = value;
  };
  assign("name", use.name);
  if (!original) {
    assign("partNumber", definition?.partNumber ?? textValue(component?.partNumber));
    assign("manufacturer", definition?.manufacturer ?? textValue(component?.manufacturer));
    assign("series", definition?.series ?? textValue(component?.series));
    if (definition) assign("cavities", String(definition.pins.length));
  }
  assign("quantity", String(use.count));
  assign("whereUsed", use.owners.join(", "));
  const symbol = component
    ? kind === "housings"
      ? textValue(componentProps(component).symbol)
      : componentTerminalSymbol(component)
    : undefined;
  return { row, ...(symbol ? { symbol } : {}) };
}

function syncComponentCatalogs(doc: HarnessDoc, previous?: HarnessDoc): void {
  if (previous) {
    for (const table of cavityLike(doc)) {
      const old = previous.tables.find(({ id }) => id === table.id);
      if (old && !nodeForTable(previous, old) && nodeForTable(doc, table)) migrateTableTerminals(doc, table);
    }
    const oldNodes = new Map(previous.nodes.map((node) => [node.id, node]));
    const changedNodes = new Set(
      doc.nodes
        .filter(
          (node) =>
            oldNodes.has(node.id) &&
            JSON.stringify(node.endProtection) !== JSON.stringify(oldNodes.get(node.id)?.endProtection),
        )
        .map(({ id }) => id),
    );
    // A pasted/new node may already carry its exact terminal snapshots. Its projected
    // table text is not an independent imported assignment for those contacts.
    const authoritativeContacts = new Map<string, ReadonlySet<string>>();
    for (const node of doc.nodes) {
      if (oldNodes.has(node.id)) continue;
      const contactIds = (node.endProtection?.contacts ?? [])
        .filter(({ terminalId }) => !!terminalId)
        .flatMap(
          ({ contactId }) =>
            node.endProtection?.groups?.find(({ id }) => id === contactId)?.contactIds ?? [contactId],
        );
      if (contactIds.length) authoritativeContacts.set(node.id, new Set(contactIds));
    }
    reconcileWireTerminals(doc, previous, undefined, changedNodes, authoritativeContacts);
    reconcileImportedTerminalRows(doc, previous, changedNodes, authoritativeContacts);
  }
  const houses = componentUses(doc, "housings");
  const terminalUses = componentUses(doc, "terminations");
  const houseNames = new Map(houses.map((use) => [use.id, use.name]));
  const terminalNames = new Map(terminalUses.map((use) => [use.id, use.name]));
  // A vacant row can carry an independent historical declaration. Use
  // the former authoritative projection to distinguish it from a normal part change.
  let formerAssignments: Map<string, string> | undefined;
  const formerAssignment = (id: string): string | undefined => {
    if (!previous) return undefined;
    if (!formerAssignments) {
      formerAssignments = new Map();
      const formerNames = new Map(componentUses(previous, "terminations").map(({ id, name }) => [id, name]));
      for (const node of previous.nodes) {
        for (const { contactIds, terminal } of activeConnectorEndProtection(previous, node).contacts) {
          if (!terminal) continue;
          const name = formerNames.get(terminal.id) ?? componentTerminalName(previous, terminal.id);
          for (const contactId of contactIds) formerAssignments.set(contactId, name);
        }
      }
    }
    return formerAssignments.get(id);
  };
  const claimed = new Map<string, Set<number>>();
  for (const wire of doc.wires ?? []) {
    for (const { tableId, row } of wire.sources ?? []) {
      let rows = claimed.get(tableId);
      if (!rows) claimed.set(tableId, (rows = new Set()));
      rows.add(row);
    }
  }
  for (const table of cavityLike(doc)) {
    if (table.connectorTypeId)
      table.housing =
        houseNames.get(table.legacyHousingId ?? table.connectorTypeId) ??
        table.housing ??
        table.connectorTypeId;
    else delete table.housing;
  }
  // The components are authoritative. Rebuild the old table cells and wire metadata as display projections.
  const assignments = new Map<string, string>();
  const owners = contactOwners(doc);
  for (const node of doc.nodes) {
    if (node.kind !== "connector" || node.style === "splice") continue;
    const active = activeConnectorEndProtection(doc, node);
    for (const contact of doc.contacts ?? []) {
      if (owners.get(contact.id)?.id !== node.id) continue;
      const id = contact.cavity ? connectorEndGroupId(node.endProtection, contact.id) : "";
      if (active.conflictingContactIds.has(id)) continue;
      const terminal = active.contacts.find((entry) => entry.contactId === id)?.terminal;
      if (
        !terminal &&
        node.endProtection?.contacts.some((entry) => entry.contactId === id && entry.terminalId)
      )
        continue;
      assignments.set(
        contact.id,
        terminal ? (terminalNames.get(terminal.id) ?? componentTerminalName(doc, terminal.id)) : "",
      );
    }
    const table = tableForNode(doc, node.id);
    if (!table?.connectorTypeId) {
      const terminal = active.contacts.find((entry) => entry.terminal)?.terminal;
      const part = terminal && assignedComponent(doc, terminal.id, "terminal");
      if (part) node.style = componentTerminalSymbol(part) ?? node.style;
      else if (
        !node.endProtection?.contacts.some(({ terminalId }) => terminalId) &&
        previous?.nodes
          .find(({ id }) => id === node.id)
          ?.endProtection?.contacts.some(({ terminalId }) => terminalId)
      )
        node.style = "none";
    } else if (table.connectorTypeId) {
      const part = assignedComponent(doc, table.connectorTypeId, "connector");
      node.style = (part && textValue(componentProps(part).symbol)) || "plug";
    }
  }
  for (const table of cavityLike(doc)) {
    const node = nodeForTable(doc, table);
    const cols = tableColumns(table);
    if (cols.termination === undefined || !node) continue;
    for (const [index, row] of table.rows.entries()) {
      const contact = doc.contacts?.find(
        (entry) => entry.cavity === cell(row, cols.cavity) && owners.get(entry.id)?.id === node.id,
      );
      if (!contact || !assignments.has(contact.id)) continue;
      const value = assignments.get(contact.id)!;
      const declared = cell(row, cols.termination);
      if (
        declared &&
        declared !== value &&
        contact.cavity &&
        !cell(row, cols.dest) &&
        !cell(row, cols.destPin) &&
        !claimed.get(table.id)?.has(index) &&
        declared !== formerAssignment(contact.id)
      )
        continue;
      row[cols.termination] = value;
    }
  }
  for (const wire of doc.wires ?? []) {
    for (const [end, field] of [
      ["from", "fromTermination"],
      ["to", "toTermination"],
    ] as const) {
      const value = assignments.get(wire[end]);
      if (value) wire[field] = value;
      else if (value !== undefined) delete wire[field];
    }
  }
  for (const [kind, uses] of [
    ["housings", houses],
    ["terminations", terminalUses],
  ] as const) {
    const table = catalogOf(doc, kind);
    if (!table) continue;
    const items = uses.map((use) => componentReportRow(doc, kind, use));
    table.rows = items.map(({ row }) => row);
    const symbols = Object.fromEntries(
      items.filter(({ symbol }) => symbol).map(({ row, symbol }) => [row[0]!, symbol!]),
    );
    if (Object.keys(symbols).length) table.symbols = symbols;
    else delete table.symbols;
  }
}
