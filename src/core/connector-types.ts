import { addEntry, catalogOf, entryRow, fieldColumn, nameIsFree } from "./catalog";
import packedTypes from "./connector-types.json";
import { cavityTables, cell, isCavityTable, nextName, ownerName, resolveDest, tableColumns } from "./doc";
import { catalogTable, cavityTableFor } from "./factories";
import { uid } from "./ids";
import type { ConnectorProjection, ConnectorTypeDefinition, HarnessDoc, HNode, Point, Table } from "./types";
import type { Translate } from "@/i18n";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const trim = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const same = (value: string, other: string): boolean =>
  value.trim().toLowerCase() === other.trim().toLowerCase();

function normalizedPoint(value: unknown): Point | undefined {
  if (!record(value)) return undefined;
  const { x, y } = value;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
    return undefined;
  }
  return x >= 0 && x <= 100 && y >= 0 && y <= 100 ? { x, y } : undefined;
}

function normalizeProjection(raw: unknown, pins: Set<string>): ConnectorProjection | undefined {
  if (!record(raw) || !Array.isArray(raw.outlines) || !Array.isArray(raw.contacts)) return undefined;
  const outlines: Point[][] = [];
  for (const stroke of raw.outlines) {
    if (!Array.isArray(stroke) || stroke.length < 2) continue;
    const points = stroke.map(normalizedPoint);
    // Omit an invalid stroke rather than connect its neighbours across a missing point.
    if (points.every((point) => point !== undefined)) outlines.push(points);
  }
  if (!outlines.length) return undefined;

  const contacts: ConnectorProjection["contacts"] = [];
  const seen = new Set<string>();
  for (const item of raw.contacts) {
    if (!record(item)) continue;
    const label = trim(item.label);
    if (!pins.has(label) || seen.has(label)) continue;
    const point = normalizedPoint(item);
    if (!point) continue;
    contacts.push({ label, ...point });
    seen.add(label);
  }
  // Both projections must identify every contact on the physical housing.
  return seen.size === pins.size ? { outlines, contacts } : undefined;
}

function normalizeType(raw: unknown): ConnectorTypeDefinition | undefined {
  if (!record(raw) || !Array.isArray(raw.pins)) return undefined;
  const id = trim(raw.id);
  const name = trim(raw.name);
  const pins = new Set(raw.pins.map(trim).filter(Boolean));
  if (!id || !name || !pins.size) return undefined;
  const wireSide = normalizeProjection(raw.wireSide, pins);
  const latchSide = normalizeProjection(raw.latchSide, pins);
  if (!wireSide || !latchSide) return undefined;
  return {
    id,
    name,
    manufacturer: trim(raw.manufacturer),
    series: trim(raw.series),
    partNumber: trim(raw.partNumber),
    pins: [...pins],
    wireSide,
    latchSide,
  };
}

/** Rebuild portable snapshots from JSON and leave out types with incomplete geometry. */
export function normalizeConnectorTypes(raw: unknown): ConnectorTypeDefinition[] {
  const types = new Map<string, ConnectorTypeDefinition>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const type = normalizeType(item);
      if (type && !types.has(type.id)) types.set(type.id, type);
    }
  }
  return [...types.values()];
}

const builtIn = normalizeConnectorTypes(packedTypes);

export function connectorTypeChoices(doc: HarnessDoc): ConnectorTypeDefinition[] {
  const snapshots = doc.connectorTypes ?? [];
  const saved = new Set(snapshots.map((type) => type.id));
  return [...snapshots, ...builtIn.filter((type) => !saved.has(type.id))];
}

const identifyingFields = ["partNumber", "manufacturer", "series", "cavities"] as const;
type HousingField = (typeof identifyingFields)[number] | "entry" | "type";

function housingDifferences(row: string[] | undefined, definition: ConnectorTypeDefinition): HousingField[] {
  if (!row) return ["entry"];
  return identifyingFields.filter((field) => {
    const value = trim(row[fieldColumn("housings", field)]);
    return field === "cavities" ? Number(value) !== definition.pins.length : !same(value, definition[field]);
  });
}

function assignedType(doc: HarnessDoc, table: Table): ConnectorTypeDefinition | undefined {
  const id = table.connectorTypeId;
  return id
    ? (doc.connectorTypes?.find((type) => type.id === id) ?? builtIn.find((type) => type.id === id))
    : undefined;
}

export interface ConnectorTypeConflict {
  kind: "pin" | "housing";
  name: string;
  part: string;
  tableId: string;
  pin?: string;
  wireId?: string;
  housingField?: HousingField;
}

/** Check the active housing assignments without changing the original table or wiring data. */
export function connectorTypeConflicts(doc: HarnessDoc): ConnectorTypeConflict[] {
  const typed = doc.tables.filter((table) => table.kind === "table" && table.connectorTypeId);
  if (!typed.length) return [];

  const conflicts: ConnectorTypeConflict[] = [];
  const byTable = new Map<
    string,
    { base: Pick<ConnectorTypeConflict, "name" | "part" | "tableId">; pins: Set<string> }
  >();
  const byNode = new Map<string, string>();
  const byOwner = new Map<string, string>();
  const housing = catalogOf(doc, "housings");
  for (const table of typed) {
    const definition = assignedType(doc, table);
    const owner = ownerName(doc, table);
    const base = {
      name: owner || table.title || table.id,
      part: definition?.partNumber || definition?.name || table.connectorTypeId!,
      tableId: table.id,
    };
    if (!definition) {
      conflicts.push({ ...base, kind: "housing", housingField: "type" });
      continue;
    }

    if (table.housing) {
      const row = housing?.rows[entryRow(housing, table.housing)];
      for (const housingField of housingDifferences(row, definition)) {
        conflicts.push({ ...base, kind: "housing", housingField });
      }
    }
    const pins = new Set(definition.pins);
    const column = tableColumns(table).cavity;
    const present = new Set(table.rows.map((row) => cell(row, column)).filter(Boolean));
    for (const pin of present) if (!pins.has(pin)) conflicts.push({ ...base, kind: "pin", pin });
    for (const pin of pins) if (!present.has(pin)) conflicts.push({ ...base, kind: "pin", pin });
    byTable.set(table.id, { base, pins });
    if (table.node) byNode.set(table.node, table.id);
    if (owner) byOwner.set(owner, table.id);
  }

  const invalidContacts = new Map<string, ConnectorTypeConflict>();
  for (const contact of doc.contacts ?? []) {
    const tableId =
      contact.tableId && byTable.has(contact.tableId)
        ? contact.tableId
        : (contact.nodeId && byNode.get(contact.nodeId)) || byOwner.get(contact.owner);
    const type = tableId ? byTable.get(tableId) : undefined;
    if (type && !type.pins.has(contact.cavity)) {
      const conflict: ConnectorTypeConflict = { ...type.base, kind: "pin", pin: contact.cavity };
      invalidContacts.set(contact.id, conflict);
      conflicts.push(conflict);
    }
  }
  if (doc.wires) {
    for (const wire of doc.wires) {
      const from = invalidContacts.get(wire.from);
      const to = invalidContacts.get(wire.to);
      if (from) conflicts.push({ ...from, wireId: wire.id });
      if (to && to !== from) conflicts.push({ ...to, wireId: wire.id });
    }
  } else {
    for (const { table, cols } of cavityTables(doc)) {
      table.rows.forEach((row, index) => {
        const dest = resolveDest(row, cols);
        const tableId = dest && byOwner.get(dest.connector);
        const type = tableId ? byTable.get(tableId) : undefined;
        if (dest && type && !type.pins.has(dest.cavity)) {
          conflicts.push({ ...type.base, kind: "pin", pin: dest.cavity, wireId: `${table.id}:${index}` });
        }
      });
    }
  }
  return conflicts;
}

/** Resolve the assigned projection, preferring the drawing's snapshot. */
export function connectorTypeForTable(
  doc: HarnessDoc,
  table: Table,
  conflicts?: ReadonlySet<string>,
): ConnectorTypeDefinition | undefined {
  const type = assignedType(doc, table);
  if (!type) return undefined;
  const invalid =
    conflicts?.has(table.id) ?? connectorTypeConflicts(doc).some((item) => item.tableId === table.id);
  return invalid ? undefined : type;
}

function ensureHousing(
  doc: HarnessDoc,
  t: Translate,
  definition: ConnectorTypeDefinition,
  at: Point,
): string {
  let catalog = catalogOf(doc, "housings");
  if (!catalog) {
    catalog = catalogTable(t, "housings", at.x + 60, at.y + 120);
    doc.tables.push(catalog);
  }
  const existing =
    definition.partNumber && catalog.rows.find((row) => !housingDifferences(row, definition).length);
  if (existing?.[0]) return existing[0].trim();
  if (!definition.partNumber) {
    // A type without an article number can only identify its own prior entry.
    const previous = doc.tables.find((table) => table.connectorTypeId === definition.id && table.housing);
    const row = previous?.housing ? catalog.rows[entryRow(catalog, previous.housing)] : undefined;
    if (row?.[0] && !housingDifferences(row, definition).length) return row[0];
  }

  let name = definition.name;
  if (!nameIsFree(catalog, name)) {
    const qualified = definition.partNumber ? `${name} (${definition.partNumber})` : name;
    name = qualified;
    for (let suffix = 2; !nameIsFree(catalog, name); suffix++) name = `${qualified} ${suffix}`;
  }
  addEntry(catalog, {
    name,
    partNumber: definition.partNumber,
    manufacturer: definition.manufacturer,
    series: definition.series,
    cavities: String(definition.pins.length),
  });
  return name;
}

/** Place a typed instance in the caller's single store transaction. */
export function placeTypedConnector(
  doc: HarnessDoc,
  t: Translate,
  definition: ConnectorTypeDefinition,
  boardAt: Point,
  schematicAt: Point,
): { node: HNode; table: Table } {
  const saved = doc.connectorTypes?.find((type) => type.id === definition.id);
  const snapshot = saved ?? normalizeType(definition);
  if (!snapshot) throw new TypeError("Invalid connector type");
  if (!saved) (doc.connectorTypes ??= []).push(snapshot);

  const owners = new Set(doc.nodes.map((node) => node.name.toLowerCase()));
  for (const table of doc.tables) {
    if (isCavityTable(table)) owners.add(ownerName(doc, table).toLowerCase());
  }
  let name = nextName(doc, "C");
  for (let suffix = Number(name.slice(1)) + 1; owners.has(name.toLowerCase()); suffix++) name = `C${suffix}`;

  const node: HNode = {
    id: uid("n"),
    name,
    kind: "connector",
    style: "plug",
    refs: "",
    x: boardAt.x,
    y: boardAt.y,
  };
  const table = cavityTableFor(t, node, doc.wireUnit);
  table.connectorTypeId = snapshot.id;
  table.housing = ensureHousing(doc, t, snapshot, boardAt);
  table.rows = snapshot.pins.map((label) => {
    const row = Array<string>(table.head?.length ?? 0).fill("");
    row[0] = label;
    return row;
  });
  doc.nodes.push(node);
  doc.tables.push(table);
  (doc.schematic ??= {})[name] = { ...schematicAt };
  return { node, table };
}
