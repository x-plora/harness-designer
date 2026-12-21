import {
  addEntry,
  catalogOf,
  entryRow,
  fieldColumn,
  fitCavityRows,
  legacyHousingChoices,
  nameIsFree,
} from "./catalog";
import type { LegacyHousingChoice } from "./catalog";
import {
  connectorEndGroupId,
  connectorEndHasSharedGroup,
  connectorEndTargets,
  useConnectorPinAssignments,
} from "./connector-end-protection";
import { reconcileTerminationProductionSettings } from "./production-settings";
import {
  isLibraryComponent,
  libraryComponents,
  onLibraryComponentsChanged,
  type ConnectorTerminalSelection,
  type LibraryComponent,
} from "./component-library";
import {
  assignedLibraryComponent,
  captureComponentChoice,
  findComponentChoice,
  libraryComponentChoices,
} from "./document-components";
import {
  cavityTables,
  cell,
  isCavityTable,
  nextName,
  NOT_CONNECTED_RE,
  ownerName,
  resolveDest,
  findNode,
  isTerminalNode,
  tableForNode,
  tableColumns,
  writeDest,
} from "./doc";
import type { CavityTable } from "./doc";
import { catalogTable, cavityTableFor } from "./factories";
import { uid } from "./ids";
import { endpointConnector } from "./routing";
import { projectWiringToTables } from "./wiring";
import type {
  ConnectorProjection,
  ConnectorTypeDefinition,
  HarnessDoc,
  HNode,
  PhysicalWire,
  Point,
  Table,
  WireContact,
} from "./types";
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

function normalizeProjection(
  raw: unknown,
  pins: Set<string>,
  requireAllContacts = true,
): ConnectorProjection | undefined {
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
  // Both electrical faces must identify every contact. A top view can hide them.
  return !requireAllContacts || seen.size === pins.size ? { outlines, contacts } : undefined;
}

function normalizeType(raw: unknown): ConnectorTypeDefinition | undefined {
  if (!record(raw) || !Array.isArray(raw.pins)) return undefined;
  const id = trim(raw.id);
  const name = trim(raw.name);
  const pins = new Set(raw.pins.map(trim).filter(Boolean));
  if (!id || !name || !pins.size) return undefined;
  const wireSide = normalizeProjection(raw.wireSide, pins);
  const latchSide = normalizeProjection(raw.latchSide, pins);
  const topSide = raw.topSide === undefined ? undefined : normalizeProjection(raw.topSide, pins, false);
  if (!wireSide || !latchSide || (raw.topSide !== undefined && !topSide)) return undefined;
  return {
    id,
    name,
    manufacturer: trim(raw.manufacturer),
    series: trim(raw.series),
    partNumber: trim(raw.partNumber),
    pins: [...pins],
    wireSide,
    latchSide,
    ...(topSide ? { topSide } : {}),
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

function connectorDefinition({
  id,
  manufacturer,
  series,
  partNumber,
  properties,
}: Extract<LibraryComponent, { type: "connector" }>): ConnectorTypeDefinition | undefined {
  return normalizeType({
    id,
    name: properties.catalogName,
    manufacturer,
    series,
    partNumber,
    pins: properties.pins,
    wireSide: properties.wireSide,
    latchSide: properties.latchSide,
    topSide: properties.topSide,
  });
}

function catalogueConnectorTypes(): ConnectorTypeDefinition[] {
  return libraryComponents
    .filter((component) => component.type === "connector")
    .map((component) => {
      const type = connectorDefinition(component);
      if (!type) throw new TypeError(`Invalid connector projections: ${component.id}`);
      return type;
    });
}

export let builtInConnectorTypes: readonly ConnectorTypeDefinition[] = catalogueConnectorTypes();
onLibraryComponentsChanged(() => {
  builtInConnectorTypes = catalogueConnectorTypes();
});

export function connectorTypeChoices(doc: HarnessDoc): ConnectorTypeDefinition[] {
  const snapshots = doc.connectorTypes ?? [];
  const saved = new Set(snapshots.map((type) => type.id));
  const current = libraryComponentChoices(doc, "connector").flatMap((component) => {
    if (!isLibraryComponent(component) || component.type !== "connector" || saved.has(component.id))
      return [];
    const definition = connectorDefinition(component);
    return definition ? [definition] : [];
  });
  return [...snapshots, ...current];
}

/** A direct/custom caller may supply its own geometry under a known ID. Only capture matching library choices. */
function rememberConnectorDefinition(doc: HarnessDoc, definition: ConnectorTypeDefinition): void {
  const choice = findComponentChoice(doc, definition.id, "connector");
  if (
    isLibraryComponent(choice) &&
    choice.type === "connector" &&
    JSON.stringify(connectorDefinition(choice)) === JSON.stringify(definition)
  ) {
    captureComponentChoice(doc, definition.id, "connector");
  }
  (doc.connectorTypes ??= []).push(definition);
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
    ? (doc.connectorTypes?.find((type) => type.id === id) ??
        (doc.componentAssignments ? undefined : builtInConnectorTypes.find((type) => type.id === id)))
    : undefined;
}

/** A list of source IDs takes precedence over the legacy dimension rule. */
export type ConnectorTerminalRule = string[] | ConnectorTerminalSelection;

/** Use compatibility metadata only from the actual assigned housing version. */
export function connectorTerminalRules(
  doc: HarnessDoc,
  table: Table,
): ((cavity?: string) => ConnectorTerminalRule | undefined) | undefined {
  if (!table.connectorTypeId) return undefined;
  const component = assignedLibraryComponent(doc, table.connectorTypeId, "connector");
  if (!component) return undefined;
  const { compatibleTerminalIds, compatibleTerminalIdsByPin, terminalSelection } = component.properties;
  if (!compatibleTerminalIds && !compatibleTerminalIdsByPin && !terminalSelection) return undefined;
  const type = assignedType(doc, table);
  if (!type || JSON.stringify(connectorDefinition(component)) !== JSON.stringify(type)) return undefined;
  return (cavity) => {
    if (
      cavity !== undefined &&
      compatibleTerminalIdsByPin &&
      Object.hasOwn(compatibleTerminalIdsByPin, cavity)
    )
      return compatibleTerminalIdsByPin[cavity];
    return compatibleTerminalIds ?? terminalSelection;
  };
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
      if (
        doc.componentAssignments &&
        legacyHousingChoices(doc).some(({ id }) => id === table.connectorTypeId)
      )
        continue;
      conflicts.push({ ...base, kind: "housing", housingField: "type" });
      continue;
    }

    if (doc.componentAssignments && table.legacyHousingId) {
      conflicts.push({ ...base, kind: "housing", housingField: "entry" });
    } else if (!doc.componentAssignments && table.housing) {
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
  if (doc.componentAssignments) return definition.name;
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

export function nextConnectorName(doc: HarnessDoc): string {
  const owners = new Set(doc.nodes.map((node) => node.name.toLowerCase()));
  for (const table of doc.tables) {
    if (isCavityTable(table)) owners.add(ownerName(doc, table).toLowerCase());
  }
  let name = nextName(doc, "C");
  for (let suffix = Number(name.slice(1)) + 1; owners.has(name.toLowerCase()); suffix++) name = `C${suffix}`;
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
  if (!saved) rememberConnectorDefinition(doc, snapshot);

  const name = nextConnectorName(doc);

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

export interface ConnectorAssignmentPin {
  label: string;
  required: boolean;
  /** Changing this label would alter a mated connector's electrical connection. */
  fixed?: boolean;
}

export type ConnectorCatalogueChoice = ConnectorTypeDefinition | LegacyHousingChoice;

export function connectorCatalogueChoices(doc: HarnessDoc): ConnectorCatalogueChoice[] {
  const types = connectorTypeChoices(doc);
  const ids = new Set(types.map(({ id }) => id));
  return [...types, ...legacyHousingChoices(doc).filter(({ id }) => !ids.has(id))];
}

/** A previously saved part without projections may specify a count, but its exact pin numbering is unknown. */
export function assignCatalogueConnector(
  doc: HarnessDoc,
  t: Translate,
  owner: string,
  choice: ConnectorCatalogueChoice,
  mappings: ReadonlyMap<string, string>,
): boolean {
  if (!("legacy" in choice)) return assignTypedConnector(doc, t, owner, choice, mappings);
  const target = assignmentTarget(doc, owner);
  if (!target || !legacyHousingChoices(doc).some(({ id }) => id === choice.id)) return false;
  if (connectorEndHasSharedGroup(doc, target.node.id)) return false;
  useConnectorPinAssignments(doc, target.node);
  const table = target.current?.table ?? cavityTableFor(t, target.node, doc.wireUnit);
  table.node = target.node.id;
  if (!target.current) {
    const width = table.head?.length ?? 0;
    table.rows = target.contacts
      .filter(({ cavity }) => !!cavity)
      .map(({ cavity }) => {
        const row = Array<string>(width).fill("");
        row[0] = cavity;
        return row;
      });
    if (!choice.cavities && !table.rows.length) table.rows.push(Array<string>(width).fill(""));
  }
  if (choice.cavities) {
    const required = new Set(
      collectAssignmentPins(doc, target)
        .filter(({ required }) => required)
        .map(({ label }) => label),
    );
    fitCavityRows(table, choice.cavities, required);
  }
  table.connectorTypeId = choice.id;
  table.housing = choice.name;
  delete table.legacyHousingId;
  target.node.style = choice.symbol || "plug";
  if (!target.current) doc.tables.push(table);
  if (!catalogOf(doc, "housings"))
    doc.tables.push(catalogTable(t, "housings", target.node.x + 60, target.node.y + 120));
  return true;
}

export function placeCatalogueConnector(
  doc: HarnessDoc,
  t: Translate,
  choice: ConnectorCatalogueChoice,
  boardAt: Point,
  schematicAt: Point,
): { node: HNode; table: Table } {
  if (!("legacy" in choice)) return placeTypedConnector(doc, t, choice, boardAt, schematicAt);
  const name = nextConnectorName(doc);
  const node: HNode = {
    id: uid("n"),
    name,
    kind: "connector",
    style: choice.symbol || "plug",
    refs: "",
    ...boardAt,
  };
  doc.nodes.push(node);
  if (!assignCatalogueConnector(doc, t, name, choice, new Map()))
    throw new TypeError("Unknown connector component");
  (doc.schematic ??= {})[name] = { ...schematicAt };
  return { node, table: tableForNode(doc, node.id)! };
}

/** Remove installed physical components while preserving independently shrunk wires. */
export function stripConnectorComponents(doc: HarnessDoc, nodeId: string): boolean {
  const node = findNode(doc, nodeId);
  if (!node) return false;
  const before = node.endProtection?.groups?.length ? connectorEndTargets(doc, nodeId) : undefined;
  const table = tableForNode(doc, nodeId);
  if (table) {
    clearHousingAssignment(table);
    const col = tableColumns(table).termination;
    if (col !== undefined) for (const row of table.rows) row[col] = "";
  }
  const contacts = (node.endProtection?.contacts ?? [])
    .filter(({ heatShrink }) => heatShrink?.mode === "wires")
    .flatMap(({ contactId, heatShrink }) => {
      const membership = node.endProtection?.groups?.find(({ id }) => id === contactId);
      if (!membership || heatShrink?.mode !== "wires") return [{ contactId, heatShrink }];
      const target = connectorEndTargets(doc, nodeId).find((target) => target.contactId === contactId);
      return membership.contactIds.flatMap((id) => {
        const live = new Set(target?.wires.filter((wire) => wire.contactId === id).map((wire) => wire.id));
        const wireIds = heatShrink.wireIds.filter((wireId) => live.has(wireId));
        return wireIds.length ? [{ contactId: id, heatShrink: { ...heatShrink, wireIds } }] : [];
      });
    });
  if (contacts.length) node.endProtection = { contacts };
  else delete node.endProtection;
  if (before) reconcileTerminationProductionSettings(doc, nodeId, before, connectorEndTargets(doc, nodeId));
  const ids = new Set(
    doc.contacts?.filter((contact) => ownedContact(contact, node, table)).map(({ id }) => id),
  );
  for (const wire of doc.wires ?? []) {
    if (ids.has(wire.from)) delete wire.fromTermination;
    if (ids.has(wire.to)) delete wire.toTermination;
  }
  return true;
}

function clearHousingAssignment(table: Table): void {
  delete table.connectorTypeId;
  delete table.housing;
  delete table.legacyHousingId;
}

/** Remove the housing alone, letting catalogue synchronization restore the terminal symbol. */
export function clearConnectorHousing(doc: HarnessDoc, nodeId: string): boolean {
  const node = findNode(doc, nodeId);
  if (!node || !isTerminalNode(doc, nodeId)) return false;
  const target = assignmentTarget(doc, node.name);
  if (!target || target.node.id !== nodeId) return false;
  if (target.current) clearHousingAssignment(target.current.table);
  node.style = "none";
  return true;
}

export type ConnectorAssignmentWire = Pick<PhysicalWire, "id" | "label" | "color" | "section">;

function connected(cellValue: string): boolean {
  return cellValue !== "" && !NOT_CONNECTED_RE.test(cellValue);
}

function referenceTo(row: string[], cols: CavityTable["cols"], owner: string): string | undefined {
  const resolved = resolveDest(row, cols);
  if (resolved) return resolved.connector === owner ? resolved.cavity : undefined;
  const raw = cell(row, cols.dest);
  return connected(raw) && endpointConnector(raw) === owner ? "" : undefined;
}

function ownedContact(contact: WireContact, node: HNode, table: Table | undefined): boolean {
  if (contact.nodeId) return contact.nodeId === node.id;
  return (!!table && contact.tableId === table.id) || contact.owner === node.name;
}

function assignmentTarget(doc: HarnessDoc, owner: string) {
  if (!owner.trim()) return null;
  const nodes = doc.nodes.filter((node) => node.name === owner);
  const node = nodes[0];
  if (nodes.length !== 1 || !node || node.kind !== "connector" || node.style === "splice") return null;

  const allTables = cavityTables(doc);
  const candidates = allTables.filter((ct) => ct.owner === owner || ct.table.node === node.id);
  if (candidates.length > 1) return null;
  const current = candidates[0];
  if (doc.tables.some((table) => table.node === node.id && table !== current?.table)) return null;
  const contacts = (doc.contacts ?? []).filter((contact) => ownedContact(contact, node, current?.table));
  if (new Set(contacts.map((contact) => contact.cavity)).size !== contacts.length) return null;
  return { node, current, contacts, allTables };
}

function collectAssignmentPins(
  doc: HarnessDoc,
  { node, current, contacts, allTables }: NonNullable<ReturnType<typeof assignmentTarget>>,
): ConnectorAssignmentPin[] {
  const pins = new Map<string, ConnectorAssignmentPin>();
  const live = new Set<string>();
  const add = (label: string, required: boolean): void => {
    const previous = pins.get(label);
    if (previous) previous.required ||= required;
    else pins.set(label, { label, required });
  };
  if (current) {
    const { cols, table } = current;
    for (const row of table.rows) {
      const label = cell(row, cols.cavity);
      const hasWire = connected(cell(row, cols.dest));
      if (label || hasWire) {
        const hasData = row.some((value, i) => {
          if (i === cols.cavity) return false;
          const trimmed = value.trim();
          return i === cols.dest || i === cols.destPin ? connected(trimmed) : trimmed !== "";
        });
        add(label, hasData);
      }
      if (hasWire) live.add(label);
    }
  }
  const wireEnds = new Set((doc.wires ?? []).flatMap((wire) => [wire.from, wire.to]));
  const protectedContacts = new Set(node.endProtection?.contacts.map(({ contactId }) => contactId));
  // The unnumbered physical end can already have an assigned part even before any wire exists.
  if (protectedContacts.has("")) add("", true);
  for (const contact of contacts) {
    const hasWire = wireEnds.has(contact.id);
    const hasProtection = protectedContacts.has(
      contact.cavity ? connectorEndGroupId(node.endProtection, contact.id) : "",
    );
    if (contact.cavity || hasWire || hasProtection) add(contact.cavity, hasWire || hasProtection);
    if (hasWire) live.add(contact.cavity);
  }
  for (const { table, cols } of allTables)
    for (const row of table.rows) {
      const label = referenceTo(row, cols, node.name);
      if (label !== undefined) {
        add(label, true);
        live.add(label);
      }
    }
  const mate = node.mate && doc.nodes.find((other) => other.id === node.mate);
  if (mate) {
    const mateTable = allTables.find((ct) => ct.owner === mate.name);
    const matePins = new Set(mateTable?.table.rows.map((row) => cell(row, mateTable.cols.cavity)));
    for (const contact of doc.contacts ?? []) {
      if (ownedContact(contact, mate, mateTable?.table)) matePins.add(contact.cavity);
    }
    for (const pin of pins.values())
      if (live.has(pin.label) || matePins.has(pin.label)) {
        pin.required = true;
        pin.fixed = true;
      }
  }
  return [...pins.values()];
}

export function connectorAssignmentPins(doc: HarnessDoc, owner: string): ConnectorAssignmentPin[] | null {
  const target = assignmentTarget(doc, owner);
  return target ? collectAssignmentPins(doc, target) : null;
}

export function connectorAssignmentWires(
  doc: HarnessDoc,
  owner: string,
): ReadonlyMap<string, readonly ConnectorAssignmentWire[]> {
  const target = assignmentTarget(doc, owner);
  if (!target || !doc.wires?.length) return new Map();

  const cavities = new Map(target.contacts.map(({ id, cavity }) => [id, cavity]));
  const byCavity = new Map<string, Map<string, ConnectorAssignmentWire>>();
  for (const { id, from, to, label, color, section } of doc.wires) {
    for (const contact of [from, to]) {
      const cavity = cavities.get(contact);
      if (cavity === undefined) continue;
      let wires = byCavity.get(cavity);
      if (!wires) {
        wires = new Map();
        byCavity.set(cavity, wires);
      }
      wires.set(id, { id, label, color, section });
    }
  }
  return new Map([...byCavity].map(([cavity, wires]) => [cavity, [...wires.values()]]));
}

/** Reassign a housing in one store edit, preserving the placed node and its wire ends. */
export function assignTypedConnector(
  doc: HarnessDoc,
  t: Translate,
  owner: string,
  definition: ConnectorTypeDefinition,
  mappings: ReadonlyMap<string, string>,
): boolean {
  const target = assignmentTarget(doc, owner);
  const saved = doc.connectorTypes?.find((type) => type.id === definition.id);
  const snapshot = saved ?? normalizeType(definition);
  if (!target || !snapshot) return false;
  if (connectorEndHasSharedGroup(doc, target.node.id)) return false;
  const pins = collectAssignmentPins(doc, target);
  const byLabel = new Map(pins.map((pin) => [pin.label, pin]));
  const options = new Set(snapshot.pins);
  const assigned = new Set<string>();
  for (const [label, next] of mappings) {
    const pin = byLabel.get(label);
    if (!pin || !options.has(next) || assigned.has(next) || (pin.fixed && label !== next)) return false;
    assigned.add(next);
  }
  if (pins.some(({ label, required }) => required && !mappings.has(label))) return false;

  const { node, current, contacts, allTables } = target;
  useConnectorPinAssignments(doc, node);
  const table = current?.table ?? cavityTableFor(t, node, doc.wireUnit);
  const cavity = current?.cols.cavity ?? 0;
  const rows: string[][] = [];
  const kept = new Set<string>();
  const newIndex = new Map<number, number>();
  for (const [i, row] of (current?.table.rows ?? []).entries()) {
    const label = cell(row, cavity);
    const next = label || connected(cell(row, current?.cols.dest)) ? mappings.get(label) : undefined;
    if (next === undefined && label) continue;
    newIndex.set(i, rows.length);
    if (next !== undefined) {
      row[cavity] = next;
      kept.add(next);
    }
    rows.push(row);
  }
  for (const label of snapshot.pins)
    if (!kept.has(label)) {
      const row = Array<string>(table.head?.length ?? 0).fill("");
      row[cavity] = label;
      rows.push(row);
    }
  table.node = node.id;
  table.rows = rows;
  if (!current) doc.tables.push(table);

  for (const ct of allTables)
    for (const row of ct.table.rows) {
      const old = referenceTo(row, ct.cols, owner);
      const label = old === undefined ? undefined : mappings.get(old);
      if (label !== undefined && label !== old) writeDest(row, ct.cols, { connector: owner, cavity: label });
    }

  const dropped = new Set<string>();
  for (const contact of contacts) {
    const label = mappings.get(contact.cavity);
    if (label === undefined) {
      dropped.add(contact.id);
      continue;
    }
    if (!contact.cavity && label) {
      for (const protection of node.endProtection?.contacts ?? [])
        if (!protection.contactId) protection.contactId = contact.id;
    }
    contact.cavity = label;
    contact.owner = owner;
    contact.nodeId = node.id;
    contact.tableId = table.id;
    delete contact.unconfirmed;
  }
  if (dropped.size && doc.contacts) doc.contacts = doc.contacts.filter((contact) => !dropped.has(contact.id));
  const bareProtection = node.endProtection?.contacts.filter(({ contactId }) => !contactId) ?? [];
  const mappedBare = mappings.get("");
  if (mappedBare !== undefined && bareProtection.length) {
    // There may be no prior electrical contact at all when the user selected a terminal on a bare end.
    const existing = doc.contacts?.find(
      (contact) => ownedContact(contact, node, table) && contact.cavity === mappedBare,
    );
    let contactId = existing?.id;
    if (!contactId) {
      contactId = uid("contact-");
      (doc.contacts ??= []).push({
        id: contactId,
        owner,
        cavity: mappedBare,
        nodeId: node.id,
        tableId: table.id,
      });
    }
    for (const protection of bareProtection) protection.contactId = contactId;
  }
  for (const wire of doc.wires ?? []) {
    for (const source of wire.sources ?? []) {
      if (source.tableId !== table.id) continue;
      const index = newIndex.get(source.row);
      if (index !== undefined) source.row = index;
    }
  }

  if (!current) {
    // A formerly bare end had no reverse row. Allocate one declaration per
    // physical wire in the new table, reusing spare positions where possible.
    const byId = new Map(contacts.map((contact) => [contact.id, contact]));
    const spare = new Map(rows.map((row, i) => [cell(row, cavity), i]));
    for (const wire of doc.wires ?? []) {
      const contact = byId.get(wire.from) ?? byId.get(wire.to);
      if (!contact) continue;
      let row = spare.get(contact.cavity);
      if (row === undefined) {
        row = rows.length;
        const cells = Array<string>(table.head?.length ?? 0).fill("");
        cells[cavity] = contact.cavity;
        rows.push(cells);
      } else {
        spare.delete(contact.cavity);
      }
      const source = { tableId: table.id, row };
      wire.sources = [...(wire.sources ?? []), source];
      projectWiringToTables(doc, { wire, previous: wire, addedRows: [source] });
    }
  }

  if (!saved) rememberConnectorDefinition(doc, snapshot);
  table.housing = ensureHousing(doc, t, snapshot, node);
  table.connectorTypeId = snapshot.id;
  delete table.legacyHousingId;
  return true;
}
