import { cavityTables, cell, nodeForTable, NOT_CONNECTED_RE, resolveDest, writeDest } from "./doc";
import { wireColorKey } from "./colors";
import { uid } from "./ids";
import { columnUnit, sameSize, sizeForCell, unitLabel, wireUnitOf } from "./wiresize";
import type { HarnessDoc, PhysicalWire, RouteStep, WireContact } from "./types";

type WireSource = NonNullable<PhysicalWire["sources"]>[number];

interface LegacyWire extends Omit<PhysicalWire, "id"> {
  order: number;
  sources: WireSource[];
  knownId?: string;
}

const properties = ["label", "color", "section", "func", "type"] as const;
const metadata = ["importKey", "sourceRoute", "fromTermination", "toTermination"] as const;
const wireLabel = /^W\d+$/i;
const blank = (value: string | undefined): boolean => !value || NOT_CONNECTED_RE.test(value);
const pairKey = (from: string, to: string): string => JSON.stringify([from, to].sort());
const contactKey = (owner: string, cavity: string): string => JSON.stringify([owner, cavity]);
const sourceKey = (source: WireSource): string => JSON.stringify([source.tableId, source.row]);
/** An explicit wire-label heading always wins over the ambiguous "circuit" ones. */
const EXPLICIT_LABEL =
  /^(wire(?:[ -](?:label|marking|id))?|marking|label|filo|sigla filo|маркировка(?: провода)?|номер цепи)$/i;
const CIRCUIT_LABEL =
  /^(?:(?:circuit|circuito)(?:\s+(?:id|no\.?|number|nr|№)\s*\d*)?|цепь(?:\s*(?:id|no\.?|number|nr|№)\s*\d*)?)$/i;

/** A heading that names the wire rather than where it goes, even next to an explicit label column. */
export const isCircuitLabel = (heading: string): boolean => CIRCUIT_LABEL.test(heading.trim());

export const labelColumn = (head?: string[]): number | undefined => {
  if (!head) return undefined;
  const explicit = head.findIndex((heading) => EXPLICIT_LABEL.test(heading.trim()));
  return explicit >= 0 ? explicit : head.findIndex((heading) => CIRCUIT_LABEL.test(heading.trim()));
};

export const contactLabel = (contact: WireContact): string =>
  contact.cavity ? `${contact.owner}.${contact.cavity}` : contact.owner;

const cleanString = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validLength = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function parseManualRoute(value: unknown): RouteStep[] {
  const steps: RouteStep[] = [];
  if (!Array.isArray(value)) return steps;
  for (const step of value as unknown[]) {
    if (!isRecord(step)) return [];
    const segmentId = cleanString(step.segmentId);
    const direction = step.direction;
    if (!segmentId || (direction !== "forward" && direction !== "reverse")) return [];
    steps.push({ segmentId, direction });
  }
  return steps;
}

function normalizeRoutingFields(wire: PhysicalWire, candidate: Record<string, unknown>): void {
  if (candidate.manualRoute !== undefined) wire.manualRoute = parseManualRoute(candidate.manualRoute);
  if (isRecord(candidate.cutSettings)) {
    const { startMm, endMm, extraMm, roundUpMm } = candidate.cutSettings;
    if (validLength(startMm) && validLength(endMm) && validLength(extraMm)) {
      wire.cutSettings = { startMm, endMm, extraMm };
      if (validLength(roundUpMm) && roundUpMm > 0) wire.cutSettings.roundUpMm = roundUpMm;
    }
  }
  if (isRecord(candidate.cutApproval)) {
    const { lengthMm, basis } = candidate.cutApproval;
    if (validLength(lengthMm) && typeof basis === "string" && basis.trim()) {
      wire.cutApproval = { lengthMm, basis };
    }
  }
}

function freshId(prefix: string, used: Set<string>): string {
  let id = uid(prefix);
  while (used.has(id)) id = uid(prefix);
  used.add(id);
  return id;
}

/** Reopen the canonical model without deriving it again from the table cells. */
export function normalizeWiring(doc: HarnessDoc, raw: Partial<HarnessDoc>): void {
  if (!Array.isArray(raw.contacts) || !Array.isArray(raw.wires)) return;
  const nodes = new Set(doc.nodes.map((node) => node.id));
  const byName = new Map(doc.nodes.filter((node) => node.name).map((node) => [node.name, node.id]));
  const tables = new Map(doc.tables.map((table) => [table.id, table]));
  const contacts = new Map<string, WireContact>();
  const positions = new Map<string, WireContact>();
  const aliases = new Map<string, string>();
  const wires = new Map<string, PhysicalWire>();

  for (const candidate of raw.contacts as unknown[]) {
    if (!isRecord(candidate)) continue;
    const id = cleanString(candidate.id);
    const owner = cleanString(candidate.owner);
    if (!id || !owner || aliases.has(id) || typeof candidate.cavity !== "string") continue;
    const cavity = candidate.cavity.trim();
    const nodeId = cleanString(candidate.nodeId);
    const tableId = cleanString(candidate.tableId);
    const linkedNode =
      (nodes.has(nodeId) ? nodeId : undefined) ?? tables.get(tableId)?.node ?? byName.get(owner);
    const key = JSON.stringify([linkedNode ? "node" : "owner", linkedNode ?? owner, cavity]);
    const contact = positions.get(key) ?? { id, owner, cavity };
    if (!contact.nodeId && nodes.has(nodeId)) contact.nodeId = nodeId;
    if (!contact.tableId && tables.has(tableId)) contact.tableId = tableId;
    if (candidate.unconfirmed === true) contact.unconfirmed = true;
    positions.set(key, contact);
    contacts.set(contact.id, contact);
    aliases.set(id, contact.id);
  }
  for (const candidate of raw.wires as unknown[]) {
    if (!isRecord(candidate)) continue;
    const id = cleanString(candidate.id);
    const from = aliases.get(cleanString(candidate.from));
    const to = aliases.get(cleanString(candidate.to));
    if (!id || wires.has(id) || !from || !to) continue;
    const wire: PhysicalWire = {
      id,
      from,
      to,
      label: cleanString(candidate.label),
      color: cleanString(candidate.color),
      section: cleanString(candidate.section),
      func: cleanString(candidate.func),
    };
    const type = cleanString(candidate.type);
    const toDisplay = cleanString(candidate.toDisplay);
    if (type) wire.type = type;
    if (toDisplay) wire.toDisplay = toDisplay;
    for (const key of metadata) {
      const value = candidate[key];
      if (typeof value === "string" && value.trim()) wire[key] = key === "sourceRoute" ? value : value.trim();
    }
    normalizeRoutingFields(wire, candidate);
    if (candidate.ambiguous === true) wire.ambiguous = true;
    if (Array.isArray(candidate.sources)) {
      const sources: WireSource[] = [];
      for (const source of candidate.sources as unknown[]) {
        if (!isRecord(source)) continue;
        const tableId = cleanString(source.tableId);
        const row = source.row;
        if (typeof row === "number" && Number.isInteger(row) && tables.get(tableId)?.rows[row]) {
          sources.push({ tableId, row });
        }
      }
      if (sources.length) wire.sources = sources;
    }
    wires.set(id, wire);
  }
  doc.contacts = [...contacts.values()];
  doc.wires = [...wires.values()];
  projectWiringToTables(doc);
}

interface WireProjectionEdit {
  wire: PhysicalWire;
  previous?: PhysicalWire;
  addedRows: WireSource[];
}

/** Reconcile the existing source rows with a canonical document, preserving custom cells. */
export function projectWiringToTables(doc: HarnessDoc, edit?: WireProjectionEdit): void {
  const contacts = new Map((doc.contacts ?? []).map((contact) => [contact.id, contact]));
  const tables = new Map(cavityTables(doc).map((table) => [table.table.id, table]));
  const unit = wireUnitOf(doc);
  const claimed = new Map<string, number>();
  const added = new Set(edit?.addedRows.map(sourceKey));
  for (const wire of doc.wires ?? []) {
    for (const source of wire.sources ?? []) {
      const key = sourceKey(source);
      claimed.set(key, (claimed.get(key) ?? 0) + 1);
    }
  }
  for (const wire of edit ? [edit.wire] : (doc.wires ?? [])) {
    if (!wire.sources?.length) continue;
    const from = contacts.get(wire.from);
    const to = contacts.get(wire.to);
    if (!from || !to) continue;
    const sourceRows = wire.sources.flatMap((source) => {
      const ct = tables.get(source.tableId);
      const row = ct?.table.rows[source.row];
      if (!ct || !row || claimed.get(sourceKey(source)) !== 1) return [];
      const cavity = cell(row, ct.cols.cavity);
      return [from, to].some((contact) => ct.owner === contact.owner && cavity === contact.cavity)
        ? [{ ...ct, row }]
        : [];
    });
    const firstValue = (read: (source: (typeof sourceRows)[number]) => string): string => {
      let first: string | undefined;
      for (const source of sourceRows) {
        const value = read(source);
        first ??= value;
        if (!blank(value)) return value;
      }
      return first ?? "";
    };
    const previousLabel = firstValue(({ table, row }) => cell(row, labelColumn(table.head)));
    const previousSection = firstValue(({ table, cols, row }) => {
      const heading = table.head?.[cols.section ?? -1];
      return sizeForCell(cell(row, cols.section), columnUnit(heading, unit), unitLabel(unit));
    });
    // Keep distinct spellings and values at the two ends of an unchanged wire.
    const changes = edit?.previous
      ? {
          label: wire.label !== edit.previous.label,
          color: wire.color !== edit.previous.color,
          func: wire.func !== edit.previous.func,
          type: wire.type !== edit.previous.type,
          section: !sameSize(wire.section, unit, edit.previous.section, unit),
        }
      : {
          label:
            wire.label !==
            (previousLabel || (from.cavity === to.cavity && wireLabel.test(from.cavity) ? from.cavity : "")),
          color: wire.color !== firstValue(({ cols, row }) => cell(row, cols.color)),
          func: wire.func !== firstValue(({ cols, row }) => cell(row, cols.func)),
          type: (wire.type ?? "") !== firstValue(({ cols, row }) => cell(row, cols.type)),
          section: !sameSize(wire.section, unit, previousSection, unit),
        };
    wire.sources = wire.sources.filter((source) => {
      const ct = tables.get(source.tableId);
      if (!ct || claimed.get(sourceKey(source)) !== 1) return false;
      const { table, cols, owner } = ct;
      const row = table.rows[source.row];
      if (!row) return false;
      const cavity = cell(row, cols.cavity);
      const isFrom = from.owner === owner && from.cavity === cavity;
      const isTo = to.owner === owner && to.cavity === cavity;
      const other = isFrom ? to : isTo ? from : undefined;
      if (!other) {
        row[cols.dest] = "";
        if (cols.destPin !== undefined) row[cols.destPin] = "";
        return false;
      }

      const raw = cell(row, cols.dest);
      if (other.cavity) {
        const old = resolveDest(row, cols);
        if (old?.connector !== other.owner || old.cavity !== other.cavity) {
          writeDest(row, cols, { connector: other.owner, cavity: other.cavity });
        }
      } else {
        const value = (isFrom && wire.toDisplay) || other.owner;
        // Preserve an unresolved legacy annotation and its explicit pin text.
        // An actual endpoint change still clears the obsolete pin.
        const changed = value !== raw || !!resolveDest(row, cols);
        if (value !== raw) row[cols.dest] = value;
        if (changed && cols.destPin !== undefined && !blank(cell(row, cols.destPin))) row[cols.destPin] = "";
      }
      const write = (column: number | undefined, value: string): void => {
        if (column !== undefined && column >= 0 && cell(row, column) !== value) row[column] = value;
      };
      const addedRow = added.has(sourceKey(source));
      if (changes.label || addedRow) write(labelColumn(table.head), wire.label);
      if (changes.color || addedRow) write(cols.color, wire.color);
      if (changes.func || addedRow) write(cols.func, wire.func);
      if (changes.type || addedRow) write(cols.type, wire.type ?? "");
      const termination = isFrom ? "fromTermination" : "toTermination";
      if (wire[termination] !== undefined || edit?.previous?.[termination] !== undefined) {
        write(cols.termination, wire[termination] ?? "");
      }
      const heading = table.head?.[cols.section ?? -1];
      if (
        (changes.section || addedRow) &&
        !sameSize(cell(row, cols.section), columnUnit(heading, unit), wire.section, unit)
      ) {
        write(cols.section, sizeForCell(wire.section, unit, heading));
      }
      return true;
    });
    if (wire.sources.length === 0) delete wire.sources;
  }
}

function contactRegistry(doc: HarnessDoc, existing: readonly WireContact[]) {
  const contacts = new Map<string, WireContact>();
  const used = new Set(existing.map((contact) => contact.id));
  const matched = new Set<string>();
  const nodes = new Map<string, string>();
  for (const node of doc.nodes) if (node.name && !nodes.has(node.name)) nodes.set(node.name, node.id);
  const tableOwners = new Map<string, { tableId: string; nodeId?: string }>();
  const declared = new Set<string>();
  for (const { owner, table, cols } of cavityTables(doc)) {
    const nodeId = nodeForTable(doc, table)?.id;
    if (!tableOwners.has(owner)) tableOwners.set(owner, { tableId: table.id, nodeId });
    for (const row of table.rows) {
      const cavity = cell(row, cols.cavity);
      if (cavity) declared.add(contactKey(owner, cavity));
    }
  }

  function get(owner: string, cavity: string): WireContact {
    const key = contactKey(owner, cavity);
    const found = contacts.get(key);
    if (found) return found;
    const table = cavity ? tableOwners.get(owner) : undefined;
    const nodeId = table?.nodeId ?? nodes.get(owner);
    const prior = existing.find(
      (contact) =>
        !matched.has(contact.id) &&
        contact.cavity === cavity &&
        (nodeId && contact.nodeId
          ? nodeId === contact.nodeId
          : table?.tableId && contact.tableId
            ? table.tableId === contact.tableId
            : owner === contact.owner),
    );
    const id = prior?.id ?? freshId("contact-", used);
    if (prior) matched.add(id);
    const contact: WireContact = { id, owner, cavity };
    if (nodeId) contact.nodeId = nodeId;
    if (table) contact.tableId = table.tableId;
    if (prior?.unconfirmed || (!prior && cavity && (wireLabel.test(cavity) || !declared.has(key)))) {
      contact.unconfirmed = true;
    }
    contacts.set(key, contact);
    return contact;
  }

  return { contacts, get };
}

function legacyDeclarations(
  doc: HarnessDoc,
  getContact: (owner: string, cavity: string) => WireContact,
  known: ReadonlyMap<string, string>,
): Map<string, LegacyWire[]> {
  const declarations = new Map<string, LegacyWire[]>();
  let order = 0;
  const unit = wireUnitOf(doc);
  const listHeading = doc.wireUnit ? unitLabel(doc.wireUnit) : undefined;
  for (const { table, cols, owner } of cavityTables(doc)) {
    const sourceUnit = columnUnit(table.head?.[cols.section ?? -1], unit);
    const labelIndex = labelColumn(table.head);
    table.rows.forEach((row, index) => {
      const cavity = cell(row, cols.cavity);
      if (!cavity) return;
      const from = getContact(owner, cavity);
      const raw = cell(row, cols.dest);
      if (blank(raw)) return;

      const destination = resolveDest(row, cols);
      // Bare terminals and annotated destinations use the leading connector
      // name for connectivity, while the sheet and export keep the full text.
      const target = destination?.connector ?? /^([A-Za-z0-9_+-]+)/.exec(raw)?.[1] ?? raw;
      const to = getContact(target, destination?.cavity ?? "");
      const label =
        cell(row, labelIndex) ||
        (wireLabel.test(cavity) && (cavity === to.cavity || !to.cavity) ? cavity : "");
      const source = { tableId: table.id, row: index };
      const wire: LegacyWire = {
        order: order++,
        from: from.id,
        to: to.id,
        label,
        color: cell(row, cols.color),
        section: sizeForCell(cell(row, cols.section), sourceUnit, listHeading),
        func: cell(row, cols.func),
        sources: [source],
      };
      const knownId = known.get(sourceKey(source));
      if (knownId) wire.knownId = knownId;
      const type = cell(row, cols.type);
      if (type) wire.type = type;
      const termination = cell(row, cols.termination);
      if (termination) wire.fromTermination = termination;
      if (!destination && raw !== target) wire.toDisplay = raw;
      const key = pairKey(wire.from, wire.to);
      const group = declarations.get(key);
      if (group) group.push(wire);
      else declarations.set(key, [wire]);
    });
  }
  return declarations;
}

function mirrored(a: LegacyWire, b: LegacyWire): boolean {
  return a !== b && a.from === b.to && a.to === b.from && a.from !== a.to;
}

/** Parallel declarations need positive evidence in addition to reversed endpoints. */
function matchingProperties(a: LegacyWire, b: LegacyWire): boolean {
  let known = false;
  for (const key of properties) {
    const left = a[key];
    const right = b[key];
    if (blank(left) || blank(right)) continue;
    if (left !== right) {
      if (key !== "color") return false;
      const color = wireColorKey(left ?? "");
      if (!color || color !== wireColorKey(right ?? "")) return false;
    }
    known = true;
  }
  return known;
}

function mergeMirrors(a: LegacyWire, b: LegacyWire): LegacyWire {
  const wire: LegacyWire = { ...a, sources: [...a.sources, ...b.sources] };
  if (b.fromTermination) wire.toTermination = b.fromTermination;
  if (!wire.knownId && b.knownId) wire.knownId = b.knownId;
  for (const key of properties) {
    const value = b[key];
    if (blank(wire[key]) && value !== undefined && !blank(value)) wire[key] = value;
  }
  return wire;
}

/** Bind the explicit new declarations of a schematic wire before reconciliation.
 * The ordinary legacy pairing rules cannot distinguish identical parallel wires. */
export function bindNewWireRows(doc: HarnessDoc, sources: readonly WireSource[]): string | undefined {
  if (!doc.wires) return undefined;
  const { contacts, get } = contactRegistry(doc, doc.contacts ?? []);
  const selected = new Set(sources.map(sourceKey));
  const declarations = [...legacyDeclarations(doc, get, new Map()).values()]
    .flat()
    .filter((draft) => draft.sources.some((source) => selected.has(sourceKey(source))));
  const first = declarations[0];
  if (!first) return undefined;
  const mirror = declarations.find((draft) => mirrored(first, draft));
  const draft = mirror ? mergeMirrors(first, mirror) : first;
  const { from, to, label, color, section, func, type, toDisplay, fromTermination, toTermination } = draft;
  const wire: PhysicalWire = {
    id: freshId("wire-", new Set(doc.wires.map(({ id }) => id))),
    from,
    to,
    label,
    color,
    section,
    func,
    sources: draft.sources,
    ...(type ? { type } : {}),
    ...(toDisplay ? { toDisplay } : {}),
    ...(fromTermination ? { fromTermination } : {}),
    ...(toTermination ? { toTermination } : {}),
  };
  const existing = (doc.contacts ??= []);
  const ids = new Set(existing.map(({ id }) => id));
  for (const contact of contacts.values()) {
    if ((contact.id === from || contact.id === to) && !ids.has(contact.id)) existing.push(contact);
  }
  doc.wires.push(wire);
  return wire.id;
}

function physicalWires(groups: Map<string, LegacyWire[]>): LegacyWire[] {
  const wires: LegacyWire[] = [];
  for (const group of groups.values()) {
    const matches = (entry: LegacyWire): LegacyWire[] =>
      group.filter((other) => {
        if (!mirrored(entry, other)) return false;
        if (entry.knownId && other.knownId) return entry.knownId === other.knownId;
        if (!blank(entry.label) && !blank(other.label) && entry.label !== other.label) return false;
        return group.length === 2 || matchingProperties(entry, other);
      });
    const merged = new Set<LegacyWire>();
    for (const entry of group) {
      if (merged.has(entry)) continue;
      const candidates = matches(entry);
      const exact = entry.knownId && candidates.find((candidate) => candidate.knownId === entry.knownId);
      const other = candidates[0];
      if (exact) {
        merged.add(exact);
        wires.push(mergeMirrors(entry, exact));
      } else if (other && candidates.length === 1 && matches(other).length === 1) {
        merged.add(other);
        wires.push(mergeMirrors(entry, other));
      } else {
        // Keep each unresolved declaration and its original table row for review.
        wires.push(group.length > 1 && !entry.knownId ? { ...entry, ambiguous: true } : entry);
      }
    }
  }
  return wires.sort((a, b) => a.order - b.order);
}

const samePair = (a: Omit<PhysicalWire, "id">, b: PhysicalWire): boolean =>
  (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);

const sameSources = (a: LegacyWire, b: PhysicalWire): boolean =>
  a.sources.some((source) =>
    b.sources?.some((old) => old.tableId === source.tableId && old.row === source.row),
  );

function reuseIds(drafts: LegacyWire[], previous: PhysicalWire[]): Map<LegacyWire, PhysicalWire> {
  const matched = new Map<LegacyWire, PhysicalWire>();
  const available = new Set(previous);
  const use = (test: (draft: LegacyWire, wire: PhysicalWire) => boolean, unique = false): void => {
    for (const draft of drafts) {
      if (matched.has(draft)) continue;
      let wire: PhysicalWire | undefined;
      for (const candidate of available) {
        if (!test(draft, candidate)) continue;
        if (wire) {
          wire = undefined;
          break;
        }
        wire = candidate;
        if (!unique) break;
      }
      if (!wire) continue;
      if (unique && drafts.some((other) => other !== draft && !matched.has(other) && test(other, wire)))
        continue;
      matched.set(draft, wire);
      available.delete(wire);
    }
  };
  const sameDetails = (draft: LegacyWire, wire: PhysicalWire): boolean =>
    samePair(draft, wire) && properties.every((key) => draft[key] === wire[key]);
  // Match by contents before using row positions, which change when a table is sorted.
  use((draft, wire) => draft.knownId === wire.id, true);
  use((draft, wire) => sameDetails(draft, wire) && sameSources(draft, wire));
  use(sameDetails);
  use((draft, wire) => samePair(draft, wire) && sameSources(draft, wire));
  use(samePair, true);
  use(
    (draft, wire) =>
      sameSources(draft, wire) &&
      (draft.from === wire.from || draft.from === wire.to || draft.to === wire.from || draft.to === wire.to),
    true,
  );
  return matched;
}

const tableFields = [...properties, "toDisplay", "ambiguous"] as const;

/** Accept a table edit only when the corresponding physical field was left untouched. */
function retainCanonicalFields(
  wire: PhysicalWire,
  current: PhysicalWire,
  previous?: PhysicalWire,
  before?: LegacyWire,
): void {
  for (const key of tableFields) {
    if (previous && current[key] === previous[key] && (!before || wire[key] !== before[key])) continue;
    if (key === "ambiguous") {
      if (current.ambiguous) wire.ambiguous = true;
      else delete wire.ambiguous;
    } else if (current[key] === undefined) {
      if (key === "type" || key === "toDisplay") delete wire[key];
    } else {
      wire[key] = current[key];
    }
  }
}

function findMovedRows(before: string[][], after: string[][]): Map<number, number> {
  const result = new Map<number, number>();
  const beforeKeys = before.map((row) => JSON.stringify(row));
  const afterKeys = after.map((row) => JSON.stringify(row));
  const available = new Set(after.keys());
  const assign = (old: number, next: number): void => {
    result.set(old, next);
    available.delete(next);
  };
  beforeKeys.forEach((key, index) => {
    if (key === afterKeys[index]) assign(index, index);
  });
  beforeKeys.forEach((key, index) => {
    if (result.has(index)) return;
    const next = afterKeys.findIndex((value, row) => value === key && available.has(row));
    if (next >= 0) assign(index, next);
  });
  if (before.length === after.length) {
    before.forEach((_, index) => {
      if (!result.has(index) && available.has(index)) assign(index, index);
    });
    if (available.size === 1) {
      const old = before.findIndex((_, row) => !result.has(row));
      const next = available.values().next().value;
      if (old >= 0 && next !== undefined) assign(old, next);
    }
  }
  return result;
}

/** Match confirmed projections by source rows even after the table is reordered. */
function knownRows(
  doc: HarnessDoc,
  previous?: HarnessDoc,
  relabelled?: ReadonlySet<string>,
  protectedAmbiguous?: ReadonlySet<string>,
): Map<string, string> {
  const rows = new Map<string, string>();
  const moved = new Map<string, Map<number, number>>();
  const oldTables = new Map(previous?.tables.map((table) => [table.id, table]));
  const currentTables = new Map(doc.tables.map((table) => [table.id, table]));
  const oldWires = new Map(previous?.wires?.map((wire) => [wire.id, wire]));
  for (const wire of doc.wires ?? []) {
    const pinChanged = relabelled?.has(wire.from) || relabelled?.has(wire.to);
    if (wire.ambiguous && !pinChanged && !protectedAmbiguous?.has(wire.id)) continue;
    const old = oldWires.get(wire.id);
    const unchanged = !pinChanged && old && JSON.stringify(old) === JSON.stringify(wire);
    for (const source of wire.sources ?? []) {
      let row: number | undefined = source.row;
      const oldTable = oldTables.get(source.tableId);
      const current = currentTables.get(source.tableId);
      if (oldTable && current && unchanged) {
        let index = moved.get(source.tableId);
        if (!index) {
          index = findMovedRows(oldTable.rows, current.rows);
          moved.set(source.tableId, index);
        }
        row = index.get(source.row);
      }
      if (row === undefined) continue;
      rows.set(sourceKey({ tableId: source.tableId, row }), wire.id);
    }
  }
  return rows;
}

/** Bring the canonical model up to date after opening or editing legacy contact rows. */
export function syncWiringFromTables(doc: HarnessDoc, previous?: HarnessDoc): void {
  const oldPins = new Map(previous?.contacts?.map(({ id, cavity }) => [id, cavity]));
  const relabelled = new Set(
    doc.contacts
      ?.filter(({ id, cavity }) => oldPins.has(id) && oldPins.get(id) !== cavity)
      .map(({ id }) => id),
  );
  // An import or another canonical edit can create contacts and their contact
  // table rows together. Preserve these explicit contact IDs in reconciliation.
  const priorContacts = doc.contacts ?? previous?.contacts ?? [];
  const { contacts, get } = contactRegistry(doc, priorContacts);
  const oldWires = doc.wires ?? previous?.wires ?? [];
  const used = new Set(oldWires.map((wire) => wire.id));
  const currentWires = new Map(oldWires.map((wire) => [wire.id, wire]));
  const previousWires = new Map(previous?.wires?.map((wire) => [wire.id, wire]));
  // Physical wire edits identify the wire explicitly. Reconciliation must
  // keep the unresolved legacy declarations separate until the user edits
  // the table declarations themselves or chooses new endpoints for a wire.
  const canonicalEdit = oldWires.some((wire) => {
    const old = previousWires.get(wire.id);
    if (!old) return !!previous;
    return (
      JSON.stringify({ ...old, sources: undefined, ambiguous: undefined }) !==
      JSON.stringify({ ...wire, sources: undefined, ambiguous: undefined })
    );
  });
  const protectedAmbiguous = new Set(
    canonicalEdit ? oldWires.filter(({ ambiguous }) => ambiguous).map(({ id }) => id) : [],
  );
  const drafts = physicalWires(
    legacyDeclarations(doc, get, knownRows(doc, previous, relabelled, protectedAmbiguous)),
  );
  const canonicalOnly = oldWires.filter((wire) => !wire.sources?.length);
  const referenced = new Set(canonicalOnly.flatMap((wire) => [wire.from, wire.to]));
  const before = new Map<string, LegacyWire>();
  const beforeContacts = new Set<string>();
  if (previous?.wires) {
    const { contacts: priorContacts, get: getPreviousContact } = contactRegistry(
      previous,
      previous.contacts ?? [],
    );
    const previousDrafts = physicalWires(
      legacyDeclarations(previous, getPreviousContact, knownRows(previous)),
    );
    for (const contact of priorContacts.values()) beforeContacts.add(contact.id);
    for (const [draft, wire] of reuseIds(
      previousDrafts,
      previous.wires.filter((wire) => wire.sources?.length),
    )) {
      before.set(wire.id, draft);
    }
  }

  // Match a reordered legacy row to its previous table contents. A canonical
  // field may deliberately differ from the old value in that row.
  const identities = oldWires
    .filter((wire) => wire.sources?.length)
    .map((wire) => {
      const prior = before.get(wire.id);
      if (!prior) return wire;
      const { label, color, section, func, type } = prior;
      return { ...wire, label, color, section, func, type };
    });
  const matched = reuseIds(drafts, identities);

  const owners = new Map(doc.nodes.map((node) => [node.id, node.name]));
  doc.contacts = [...contacts.values()];
  const active = new Set(doc.contacts.map((contact) => contact.id));
  for (const contact of priorContacts) {
    if (!active.has(contact.id) && (referenced.has(contact.id) || !beforeContacts.has(contact.id))) {
      const owner = (contact.nodeId && owners.get(contact.nodeId)) || contact.owner;
      doc.contacts.push(owner === contact.owner ? contact : { ...contact, owner });
    }
  }
  doc.wires = [
    ...drafts.map((draft) => {
      const match = matched.get(draft);
      const current = match && currentWires.get(match.id);
      const { from, to, label, color, section, func, type, toDisplay, sources, ambiguous } = draft;
      const wire: PhysicalWire = {
        id: current?.id ?? freshId("wire-", used),
        from,
        to,
        label,
        color,
        section,
        func,
        sources,
      };
      if (type) wire.type = type;
      if (toDisplay) wire.toDisplay = toDisplay;
      if (ambiguous) wire.ambiguous = true;
      const prior = before.get(wire.id);
      if (current) {
        const previous = previousWires.get(wire.id);
        const pinChanged = relabelled.has(current.from) || relabelled.has(current.to);
        const endpointsChanged = previous && (previous.from !== current.from || previous.to !== current.to);
        // Housing assignments and explicit moves can change table-derived
        // labels and other projected values. Keep the physical wire's fields.
        const preserveFields = pinChanged || endpointsChanged || protectedAmbiguous.has(wire.id);
        retainCanonicalFields(wire, current, preserveFields ? undefined : previous, prior);
        if (
          (!wire.toDisplay || pinChanged) &&
          wire.from !== current.from &&
          wire.to !== current.to &&
          (wire.from === current.to || wire.to === current.from)
        ) {
          [wire.from, wire.to] = [wire.to, wire.from];
          const { fromTermination, toTermination } = draft;
          if (toTermination !== undefined) wire.fromTermination = toTermination;
          if (fromTermination !== undefined) wire.toTermination = fromTermination;
        } else {
          if (draft.fromTermination !== undefined) wire.fromTermination = draft.fromTermination;
          if (draft.toTermination !== undefined) wire.toTermination = draft.toTermination;
        }
        if (current.importKey !== undefined) wire.importKey = current.importKey;
        if (current.sourceRoute !== undefined) wire.sourceRoute = current.sourceRoute;
        if (current.manualRoute !== undefined) wire.manualRoute = current.manualRoute;
        if (current.cutSettings !== undefined) wire.cutSettings = current.cutSettings;
        if (current.cutApproval !== undefined) wire.cutApproval = current.cutApproval;
        const priorReversed = prior?.from === wire.to && prior.to === wire.from;
        for (const key of ["fromTermination", "toTermination"] as const) {
          const other = key === "fromTermination" ? "toTermination" : "fromTermination";
          if (
            preserveFields ||
            !previous ||
            current[key] !== previous[key] ||
            wire[key] === prior?.[priorReversed ? other : key]
          ) {
            if (current[key] !== undefined) wire[key] = current[key];
            else delete wire[key];
          }
        }
      } else {
        if (draft.fromTermination !== undefined) wire.fromTermination = draft.fromTermination;
        if (draft.toTermination !== undefined) wire.toTermination = draft.toTermination;
      }
      return wire;
    }),
    ...canonicalOnly,
  ];
}
