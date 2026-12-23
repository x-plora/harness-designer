import { russianWireColorOf, wireColorKey } from "./colors";
import { notesColumn } from "./cavity-table";
import { connectorTypeForTable } from "./connector-types";
import {
  cell,
  findTable,
  isCavityTable,
  nodeForTable,
  NOT_CONNECTED_RE,
  ownerName,
  resolveDest,
  tableColumns,
} from "./doc";
import { createPhysicalWire, updatePhysicalWire } from "./wire-edit";
import type { WireFields } from "./wire-edit";
import { parseCsv } from "./wirelist";
import { contactLabel, labelColumn, projectWiringToTables } from "./wiring";
import { columnUnit, parseSize, sizeForCell, unitLabel, wireUnitOf } from "./wiresize";
import type { HarnessDoc, PhysicalWire, Table, WireContact, WireUnit } from "./types";

export type WireImportField =
  | "from"
  | "to"
  | "toPin"
  | "label"
  | "color"
  | "section"
  | "combined"
  | "func"
  | "type"
  | "route"
  | "fromTermination"
  | "toTermination"
  | "key";

export type WireImportColumns = Partial<Record<WireImportField, number>>;

type EndpointIssue = "missing-endpoint" | "unknown-endpoint" | "ambiguous-endpoint";

type ImportIssue =
  | EndpointIssue
  | "same-endpoint"
  | "invalid-combined"
  | "invalid-color"
  | "invalid-section"
  | "duplicate-key"
  | "endpoint-change"
  | "existing-wire"
  | "table-unavailable"
  | "ambiguous-row"
  | "invalid-cavity"
  | "ambiguous-column"
  | "source-table";

export interface WireImportRow {
  line: number;
  status: "add" | "update" | "contact" | "same" | "conflict" | "invalid";
  reason?: ImportIssue;
  fields?: WireFields;
  id?: string;
  table?: ContactTableEdit;
}

interface ImportedCell {
  heading: string;
  value?: string;
  /** Historical tables may use PIN for both the source and destination. */
  destinationPin?: true;
}

interface ContactTableEdit {
  id: string;
  contact: WireContact;
  cells: ImportedCell[];
}

export type WireImportOverrides = ReadonlyMap<number, Partial<Record<"from" | "to", string>>>;

/** Detect the separator in the first non-empty record, outside quoted cells. */
export function parseWireImport(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/^(?:[ \t]*(?:\r\n|\n|\r))+/, "");
  let quoted = false;
  let semicolons = 0;
  let commas = 0;
  for (const char of clean) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "\t") return parseCsv(clean, "\t", true);
    if (char === ";") semicolons++;
    if (char === ",") commas++;
    if (char === "\n" || char === "\r") break;
  }
  return parseCsv(clean, semicolons >= commas && semicolons > 0 ? ";" : ",", true);
}

const headings: Record<WireImportField, RegExp> = {
  from: /^(from|source|start|da|origine|откуда|начало|(?:узел|точка|контакт|разъем) [aа])$/,
  toPin: /^(destination pin|target pin|pin destinazione|пин назначения)$/i,
  to: /^(to|dest(?:ination)?|target|end|a|verso|destinazione|куда|конец|(?:узел|точка|контакт|разъем) [bбв])$/,
  label:
    /^(wire label|wire marking|label|marking|(?:circuit|circuito)(?:\s+(?:id|no\.?|number|nr|№)\s*\d*)?|цепь(?:\s*(?:id|no\.?|number|nr|№)\s*\d*)?|номер цепи|sigla filo|marcatura|маркировка(?: провода)?|метка|номер провода|провод)$/,
  color: /^(color|colour|colore|цвет)$/,
  section: /^(section|cross section|size|gauge|awg|sezione|сечение)(?: \(.+\))?$/,
  combined: /^(colou?r (?:and|&) (?:section|size)|colore e sezione|цвет (?:и|&) сечение)(?: \(.+\))?$/,
  func: /^(function|signal|description|funzione|funzione filo|funzione(?: del)? circuito|funzione(?: del)? circuito descrizione|circuit[ -](?:function|description)|circuito descrizione|функция|функция цепи|назначение|сигнал|описание)$/,
  type: /^(wire type|type|tipo(?: filo)?|тип(?: провода)?)$/,
  route: /^(route|path|percorso|путь|маршрут|трасса)$/,
  fromTermination:
    /^(from termination|source termination|terminal a|terminale a|(?:клемма|наконечник) [aа]|оконцевание начала)$/,
  toTermination:
    /^(to termination|destination termination|terminal b|terminale b|(?:клемма|наконечник) [bбв]|оконцевание конца)$/,
  key: /^(key|id|wire id|import key|source id|chiave|identificativo|идентификатор|ключ(?: импорта)?|id провода|no\.?|№)$/,
};

export function guessWireImportColumns(header: readonly string[]): WireImportColumns {
  const columns: WireImportColumns = {};
  const fields = Object.keys(headings) as WireImportField[];
  header.forEach((value, index) => {
    const name = value.trim().toLowerCase().replace(/ё/g, "е").replace(/[_-]/g, " ").replace(/\s+/g, " ");
    const field = fields.find((candidate) => headings[candidate].test(name));
    if (field && columns[field] === undefined) columns[field] = index;
  });
  return columns;
}

/** Map the historical connector-table format, including its split destination PIN. */
export function guessContactWireImportColumns(header: readonly string[]): WireImportColumns {
  const columns = guessWireImportColumns(header);
  const legacy = tableColumns({ id: "", x: 0, y: 0, kind: "table", head: [...header], rows: [] });
  const fields = {
    from: legacy.cavity,
    to: legacy.dest,
    toPin: legacy.destPin,
    color: legacy.color,
    section: legacy.section,
    func: legacy.func,
    type: legacy.type,
    fromTermination: legacy.termination,
  };
  for (const [field, index] of Object.entries(fields)) {
    if (index !== undefined) columns[field as WireImportField] = index;
  }
  return columns;
}

function importColor(value: string): string | null {
  if (!value) return value;
  let includesRussianName = false;
  const mapped = value
    .split(/[/,+\-–—]/)
    .map((part) => {
      const russian = russianWireColorOf(part);
      if (russian) includesRussianName = true;
      return russian?.code ?? part.trim();
    })
    .join("/");
  // Keep the historical IEC normalization for imported Russian colour names.
  if (!includesRussianName && wireColorKey(value)) return value;
  return wireColorKey(mapped) ? mapped.toUpperCase() : null;
}

function routeEnds(route: string): [string, string] {
  const points = /^(?:E?\d+-)+E?\d+$/i.test(route)
    ? route.split("-")
    : route.split(/\s+[-–—]\s+|\s*(?:→|⇒|->)\s*/u);
  if (points.length < 2) return ["", ""];
  const asEndpoint = (value: string): string => (/^\d+$/.test(value) ? `E${value}` : value);
  return [asEndpoint(points[0]?.trim() ?? ""), asEndpoint(points.at(-1)?.trim() ?? "")];
}

interface Endpoints {
  byId: Map<string, WireContact>;
  byLabel: Map<string, WireContact[]>;
  byOwner: Map<string, WireContact[]>;
}

function endpointIndex(contacts: readonly WireContact[]): Endpoints {
  const byId = new Map<string, WireContact>();
  const byLabel = new Map<string, WireContact[]>();
  const byOwner = new Map<string, WireContact[]>();
  const add = (map: Map<string, WireContact[]>, value: string, contact: WireContact): void => {
    const key = value.toLowerCase();
    const list = map.get(key);
    if (list) list.push(contact);
    else map.set(key, [contact]);
  };
  for (const contact of contacts) {
    byId.set(contact.id, contact);
    add(byLabel, contactLabel(contact), contact);
    add(byOwner, contact.owner, contact);
  }
  return { byId, byLabel, byOwner };
}

function resolveEndpoint(endpoints: Endpoints, label: string): WireContact | EndpointIssue {
  if (!label) return "missing-endpoint";
  const id = endpoints.byId.get(label);
  if (id) return id;
  const key = label.toLowerCase();
  const matches = endpoints.byLabel.get(key) ?? endpoints.byOwner.get(key);
  if (!matches?.length) return "unknown-endpoint";
  return matches.length === 1 ? matches[0]! : "ambiguous-endpoint";
}

const importFields = [
  "from",
  "to",
  "label",
  "color",
  "section",
  "func",
  "type",
  "importKey",
  "sourceRoute",
  "fromTermination",
  "toTermination",
] as const;
const combinedPattern =
  /^(.+?)\s+((?:awg\s+)?(?:\d+[.,]\d+|\d\/0|\d+)(?:\s*(?:mm\s*[²2]|мм\s*[²2]|awg|ga|gauge|sq\s*mm|кв\.?\s*мм))?)$/iu;
const pair = (from: string, to: string): string => JSON.stringify([from, to].sort());

function field(
  row: readonly string[],
  columns: WireImportColumns,
  name: WireImportField,
): string | undefined {
  const index = columns[name];
  return index === undefined ? undefined : (row[index] ?? "").trim();
}

/** Plan a batch without changing the model. Only mapped fields are replaced on updates. */
export function previewWireImport(
  doc: HarnessDoc,
  dataRows: readonly (readonly string[])[],
  columns: WireImportColumns,
  source = "",
  options: { reuseExistingPairs?: boolean; sectionUnit?: WireUnit } = {},
): WireImportRow[] {
  const contacts = endpointIndex(doc.contacts ?? []);
  const wiresByKey = new Map<string, PhysicalWire>();
  const duplicates = new Set<string>();
  const occupiedPairs = new Map<string, PhysicalWire[]>();
  for (const wire of doc.wires ?? []) {
    const key = pair(wire.from, wire.to);
    const group = occupiedPairs.get(key) ?? [];
    group.push(wire);
    occupiedPairs.set(key, group);
    if (wire.importKey) {
      if (wiresByKey.has(wire.importKey)) duplicates.add(wire.importKey);
      wiresByKey.set(wire.importKey, wire);
    }
  }
  const namespace = source.trim();
  const explicit = dataRows.map((row) => field(row, columns, "key") ?? "");
  const sourceKeys = new Set<string>();
  for (const key of explicit) {
    if (!key) continue;
    const importKey = JSON.stringify([namespace, "key", key]);
    if (sourceKeys.has(importKey)) duplicates.add(importKey);
    sourceKeys.add(importKey);
  }

  const incomingPairs = new Map<string, string[]>();
  if (options.reuseExistingPairs) {
    dataRows.forEach((row, i) => {
      if (explicit[i]) return;
      const [routeFrom, routeTo] = routeEnds(field(row, columns, "route") ?? "");
      const from = resolveEndpoint(contacts, field(row, columns, "from") || routeFrom);
      const to = resolveEndpoint(contacts, field(row, columns, "to") || routeTo);
      if (typeof from === "string" || typeof to === "string") return;
      const key = pair(from.id, to.id);
      const labels = incomingPairs.get(key) ?? [];
      labels.push(field(row, columns, "label") ?? "");
      incomingPairs.set(key, labels);
    });
  }
  const planned = new Map<string, WireImportRow>();
  return dataRows.map((row, i) => {
    const line = i + 2;
    const get = (name: WireImportField): string | undefined => field(row, columns, name);
    const explicitKey = explicit[i] ? JSON.stringify([namespace, "key", explicit[i]]) : "";
    if (explicitKey && duplicates.has(explicitKey))
      return { line, status: "conflict", reason: "duplicate-key" };

    const route = get("route");
    const [routeFrom, routeTo] = routeEnds(route ?? "");
    const from = resolveEndpoint(contacts, get("from") || routeFrom);
    const to = resolveEndpoint(contacts, get("to") || routeTo);
    if (typeof from === "string") return { line, status: "conflict", reason: from };
    if (typeof to === "string") return { line, status: "conflict", reason: to };
    if (from.id === to.id || from.owner === to.owner || (from.nodeId && from.nodeId === to.nodeId)) {
      return { line, status: "invalid", reason: "same-endpoint" };
    }

    const endpointPair = pair(from.id, to.id);
    const label = get("label");
    let importKey = explicitKey || JSON.stringify([namespace, "pair", endpointPair, label ?? ""]);
    let old = wiresByKey.get(importKey);
    let distinctParallel = false;
    if (options.reuseExistingPairs && !explicitKey) {
      const incoming = incomingPairs.get(endpointPair) ?? [];
      if (incoming.length > 1 && (incoming.includes("") || new Set(incoming).size !== incoming.length)) {
        return { line, status: "conflict", reason: "duplicate-key" };
      }
      if (!old) {
        const existing = occupiedPairs.get(endpointPair) ?? [];
        const matching = label ? existing.filter((wire) => wire.label === label) : [];
        if (matching.length === 1) old = matching[0];
        else if (matching.length === 0 && existing.length === 1 && !label) old = existing[0];
        else if (
          matching.length === 0 &&
          existing.length === 1 &&
          !existing[0]?.label &&
          incoming.length === 1
        ) {
          old = existing[0];
        } else if (matching.length === 0 && label) {
          const labels = existing.map((wire) => wire.label);
          distinctParallel = labels.every(Boolean) && new Set(labels).size === labels.length;
        }
      }
      if (old?.importKey) importKey = old.importKey;
    }
    const identity = old?.id ?? importKey;
    const previous = planned.get(identity);
    if (previous || duplicates.has(importKey)) {
      if (previous) {
        previous.status = "conflict";
        previous.reason = "duplicate-key";
      }
      return { line, status: "conflict", reason: "duplicate-key" };
    }

    const reversed = !!(options.reuseExistingPairs && old?.from === to.id && old?.to === from.id);
    if (old && !reversed && (old.from !== from.id || old.to !== to.id)) {
      return { line, status: "conflict", reason: "endpoint-change", id: old.id };
    }
    if (!old && !explicitKey && !distinctParallel && occupiedPairs.has(endpointPair)) {
      return { line, status: "conflict", reason: "existing-wire" };
    }

    const combined = get("combined");
    const col = get("color");
    const sec = get("section");
    const parts = combined && (!col || !sec) ? combinedPattern.exec(combined) : null;
    if (combined && (!col || !sec) && !parts) return { line, status: "invalid", reason: "invalid-combined" };
    const colorText = col || (parts?.[1] ?? col);
    const sectionText = sec || (parts?.[2] ?? sec);
    const color = colorText === undefined ? (old?.color ?? "") : importColor(colorText);
    if (color === null) return { line, status: "invalid", reason: "invalid-color" };
    const sectionUnit = options.sectionUnit ?? "mm2";
    if (sectionText && !parseSize(sectionText, sectionUnit))
      return { line, status: "invalid", reason: "invalid-section" };
    const section =
      sectionText === undefined
        ? (old?.section ?? "")
        : sizeForCell(sectionText, sectionUnit, doc.wireUnit ? unitLabel(doc.wireUnit) : undefined);

    const fields: WireFields = {
      from: reversed ? to.id : from.id,
      to: reversed ? from.id : to.id,
      label: label ?? old?.label ?? "",
      color,
      section,
      func: get("func") ?? old?.func ?? "",
      type: get("type") ?? old?.type,
      importKey,
      sourceRoute: route ?? old?.sourceRoute,
      fromTermination: get(reversed ? "toTermination" : "fromTermination") ?? old?.fromTermination,
      toTermination: get(reversed ? "fromTermination" : "toTermination") ?? old?.toTermination,
    };
    const same = old && importFields.every((name) => (old[name] ?? "") === (fields[name] ?? ""));
    const result: WireImportRow = { line, status: old ? (same ? "same" : "update") : "add", fields };
    if (old) result.id = old.id;
    planned.set(identity, result);
    return result;
  });
}

function normalizedHeading(heading: string): string {
  return heading.trim().toLowerCase();
}

function emptyCavityRows(table: Table, cavity: string): number[] {
  const cols = tableColumns(table);
  return table.rows.flatMap((row, index) => {
    const dest = cell(row, cols.dest);
    const pin = cell(row, cols.destPin);
    return cell(row, cols.cavity) === cavity &&
      (!dest || NOT_CONNECTED_RE.test(dest)) &&
      (!pin || NOT_CONNECTED_RE.test(pin))
      ? [index]
      : [];
  });
}

function projectedColumns(table: Table): WireImportColumns {
  const cols = tableColumns(table);
  const label = labelColumn(table.head);
  return {
    label: label !== undefined && label >= 0 ? label : undefined,
    color: cols.color,
    section: cols.section,
    func: cols.func,
    type: cols.type,
    fromTermination: cols.termination,
    to: cols.dest,
    toPin: cols.destPin,
  };
}

function importedColumn(table: Table, imported: ImportedCell): number {
  if (imported.destinationPin) return tableColumns(table).destPin ?? -1;
  return table.head?.findIndex((h) => normalizedHeading(h) === normalizedHeading(imported.heading)) ?? -1;
}

function ambiguousImportHeadings(header: readonly string[], columns: WireImportColumns): boolean {
  const groups = new Map<string, number[]>();
  header.forEach((value, index) => {
    const heading = normalizedHeading(value);
    if (!heading) return;
    const group = groups.get(heading) ?? [];
    group.push(index);
    groups.set(heading, group);
  });
  return [...groups].some(([heading, indexes]) => {
    if (indexes.length < 2) return false;
    return !(
      /^(pin|пин)$/i.test(heading) &&
      indexes.length === 2 &&
      indexes.includes(columns.from ?? -1) &&
      indexes.includes(columns.toPin ?? -1)
    );
  });
}

function tableCells(
  table: Table,
  header: readonly string[],
  row: readonly string[],
  columns: WireImportColumns,
  hasWire: boolean,
): ImportedCell[] {
  const existing = projectedColumns(table);
  const sourceTable = { ...table, head: [...header] };
  const imported = projectedColumns(sourceTable);
  const sourceNotes = notesColumn(sourceTable);
  const targetNotes = notesColumn(table);
  const projected = new Set<WireImportField>([
    "label",
    "color",
    "section",
    "func",
    "type",
    "fromTermination",
  ]);
  const excluded = new Set<WireImportField>(["from", ...(hasWire ? (["to", "toPin"] as const) : [])]);
  return header.flatMap((sourceHeading, index): ImportedCell[] => {
    const field = (Object.keys(columns) as WireImportField[]).find((key) => columns[key] === index);
    if (!sourceHeading.trim() || (field && excluded.has(field))) return [];
    if (!hasWire && field === "toPin" && existing.toPin === undefined && !row[index]?.trim()) return [];
    const projectedField = field && imported[field] === index;
    const target = projectedField ? existing[field] : index === sourceNotes ? targetNotes : undefined;
    const heading = table.head?.[target ?? -1] ?? sourceHeading;
    // Only the columns read by projectWiringToTables can rely on populated
    // projections. Mapped custom headers (e.g. Description, Type) keep their
    // own cells as well as importing the corresponding wire attributes.
    if (hasWire && field && projected.has(field) && projectedField) return [{ heading }];
    return [{ heading, value: row[index] ?? "", ...(field === "toPin" ? { destinationPin: true } : {}) }];
  });
}

function cellsChanged(table: Table, row: number | undefined, cells: readonly ImportedCell[]): boolean {
  return (
    row === undefined ||
    cells.some((imported) => {
      const col = importedColumn(table, imported);
      return col < 0 || (imported.value !== undefined && (table.rows[row]?.[col] ?? "") !== imported.value);
    })
  );
}

/** Preview a historical contact-table CSV through the same physical-wire importer. */
export function previewContactTableImport(
  doc: HarnessDoc,
  tableId: string,
  header: readonly string[],
  dataRows: readonly (readonly string[])[],
  columns: WireImportColumns,
  overrides: WireImportOverrides = new Map(),
): WireImportRow[] {
  const table = findTable(doc, tableId);
  const owner = table ? ownerName(doc, table) : "";
  const unavailable = !table || !isCavityTable(table) || !owner;
  if (unavailable || ambiguousImportHeadings(header, columns)) {
    return dataRows.map((_, index) => ({
      line: index + 2,
      status: "conflict",
      reason: unavailable ? "table-unavailable" : "ambiguous-column",
    }));
  }
  const type = connectorTypeForTable(doc, table);
  const contacts = [...(doc.contacts ?? [])];
  const index = endpointIndex(contacts);
  const ids = new Set(contacts.map(({ id }) => id));
  const node = nodeForTable(doc, table);
  const auxiliary = header.length;
  const wireInputs: string[][] = [];
  const wireLines: number[] = [];
  const results: WireImportRow[] = [];
  const edits = new Map<number, ContactTableEdit>();
  const emptyRows = new Map<string, WireImportRow>();

  dataRows.forEach((source, rowIndex) => {
    const line = rowIndex + 2;
    const issue = (reason: ImportIssue): void => {
      results.push({ line, status: "conflict", reason });
    };
    if (source.some((value, col) => value.trim() !== "" && !header[col]?.trim())) {
      issue("ambiguous-column");
      return;
    }
    const override = overrides.get(line);
    const raw = field(source, columns, "from") ?? "";
    const current = resolveEndpoint(
      index,
      override?.from ?? (index.byId.has(raw) || raw.startsWith(`${owner}.`) ? raw : `${owner}.${raw}`),
    );
    let contact = typeof current === "string" ? undefined : current;
    if (contact && contact.owner !== owner) {
      issue("source-table");
      return;
    }
    if (!contact) {
      if (override?.from || (raw.includes(".") && !raw.startsWith(`${owner}.`))) {
        issue("source-table");
        return;
      }
      const cavity = raw.startsWith(`${owner}.`) ? raw.slice(owner.length + 1) : raw;
      if (!cavity) {
        issue("missing-endpoint");
        return;
      }
      const matching = contacts.filter(
        (candidate) => candidate.owner === owner && candidate.cavity === cavity,
      );
      if (matching.length > 1) {
        issue("ambiguous-endpoint");
        return;
      }
      contact = matching[0];
      if (!contact) {
        if (type && !type.pins.includes(cavity)) {
          issue("invalid-cavity");
          return;
        }
        const prefix = `contact-import-${encodeURIComponent(tableId)}-${encodeURIComponent(cavity)}`;
        let id = prefix;
        for (let suffix = 2; ids.has(id); suffix++) id = `${prefix}-${suffix}`;
        ids.add(id);
        contact = { id, owner, cavity, tableId, ...(node ? { nodeId: node.id } : {}) };
        contacts.push(contact);
      }
    }
    if (!contact.cavity || (type && !type.pins.includes(contact.cavity))) {
      issue("invalid-cavity");
      return;
    }
    const dest = field(source, columns, "to") ?? "";
    const pin = field(source, columns, "toPin") ?? "";
    const resolved = resolveDest([...source], { dest: columns.to, destPin: columns.toPin });
    const to = override?.to ?? (resolved ? `${resolved.connector}.${resolved.cavity}` : dest);
    const hasWire =
      !!(to && !NOT_CONNECTED_RE.test(to)) ||
      !!field(source, columns, "route") ||
      !!(pin && !NOT_CONNECTED_RE.test(pin));
    const candidates = emptyCavityRows(table, contact.cavity);
    const edit = { id: tableId, contact, cells: tableCells(table, header, source, columns, hasWire) };
    const cellHeadings = edit.cells
      .filter((cell) => !cell.destinationPin)
      .map(({ heading }) => normalizedHeading(heading));
    const targetHeadings = table.head?.map(normalizedHeading) ?? [];
    if (
      new Set(cellHeadings).size !== cellHeadings.length ||
      cellHeadings.some((heading) => targetHeadings.filter((h) => h === heading).length > 1)
    ) {
      issue("ambiguous-column");
      return;
    }
    edits.set(line, edit);
    if (!hasWire) {
      const previous = emptyRows.get(contact.id);
      if (previous || candidates.length > 1) {
        if (previous) {
          previous.status = "conflict";
          previous.reason = "ambiguous-row";
        }
        issue("ambiguous-row");
        return;
      }
      const result: WireImportRow = {
        line,
        status: cellsChanged(table, candidates[0], edit.cells) ? "contact" : "same",
        table: edit,
      };
      emptyRows.set(contact.id, result);
      results.push(result);
      return;
    }
    const row = [...source];
    row[auxiliary] = contact.id;
    row[auxiliary + 1] = to;
    wireInputs.push(row);
    wireLines.push(line);
  });

  const previewDoc = { ...doc, contacts };
  const sectionHeading = header[columns.section ?? columns.combined ?? -1];
  const wireRows = previewWireImport(
    previewDoc,
    wireInputs,
    { ...columns, from: auxiliary, to: auxiliary + 1 },
    `contact-table:${tableId}`,
    { reuseExistingPairs: true, sectionUnit: columnUnit(sectionHeading, wireUnitOf(doc)) },
  );
  wireRows.forEach((result, index) => {
    result.line = wireLines[index]!;
    const edit = edits.get(result.line)!;
    const wire = result.id && doc.wires?.find(({ id }) => id === result.id);
    const sources = wire ? (wire.sources?.filter(({ tableId: id }) => id === tableId) ?? []) : [];
    const candidates = emptyCavityRows(table, edit.contact.cavity);
    if (result.fields && (sources.length > 1 || (!sources.length && candidates.length > 1))) {
      result.status = "conflict";
      result.reason = "ambiguous-row";
    }
    if (result.status === "add" || result.status === "update" || result.status === "same") {
      result.table = edit;
      if (result.status === "same" && cellsChanged(table, sources[0]?.row, edit.cells))
        result.status = "update";
    }
    results.push(result);
  });
  return results.sort((a, b) => a.line - b.line);
}

function prepareImportedContact(doc: HarnessDoc, edit: ContactTableEdit): Table | undefined {
  const table = findTable(doc, edit.id);
  if (!table || !isCavityTable(table)) return undefined;
  const contacts = (doc.contacts ??= []);
  if (!contacts.some(({ id: contactId }) => contactId === edit.contact.id))
    contacts.push({ ...edit.contact });
  const head = (table.head ??= []);
  const width = Math.max(head.length, ...table.rows.map((row) => row.length));
  while (head.length < width) head.push("");
  for (const imported of edit.cells) {
    if (importedColumn(table, imported) < 0) {
      head.push(imported.heading);
      for (const row of table.rows) while (row.length < head.length) row.push("");
    }
  }
  return table;
}

function putImportedCells(table: Table, row: number, cells: readonly ImportedCell[]): void {
  const values = table.rows[row]!;
  for (const imported of cells) {
    if (imported.value === undefined) continue;
    const col = importedColumn(table, imported);
    if (col >= 0) values[col] = imported.value;
  }
}

function newContactRow(table: Table, cavity: string): number {
  const values = new Array<string>(table.head?.length ?? 0).fill("");
  values[tableColumns(table).cavity!] = cavity;
  return table.rows.push(values) - 1;
}

/** Apply a preview inside the caller's single Store edit. */
export function applyWireImport(doc: HarnessDoc, rows: readonly WireImportRow[]): number {
  const currentKeys = new Map(
    (doc.wires ?? []).filter((wire) => wire.importKey).map((wire) => [wire.importKey, wire]),
  );
  let changed = 0;
  // Protect existing unwired records represented separately in the CSV. The
  // wire editor normally reuses a free row on the contact when it adds a wire.
  const reserved = new Map<string, { row: number; values: string[] }>();
  for (const row of rows) {
    if (!row.table || row.fields || (row.status !== "contact" && row.status !== "same")) continue;
    const table = findTable(doc, row.table.id);
    if (!table) continue;
    const candidates = emptyCavityRows(table, row.table.contact.cavity);
    if (candidates.length === 1) {
      const index = candidates[0]!;
      reserved.set(row.table.contact.id, { row: index, values: [...table.rows[index]!] });
    }
  }
  // Project wires before importing new unwired rows so a new wire cannot
  // consume a contact-only record from the same input file.
  for (const row of rows) {
    if (row.status !== "add" && row.status !== "update") continue;
    const fields = row.fields;
    if (!fields?.importKey) continue;
    const edit = row.table;
    const table = edit && prepareImportedContact(doc, edit);
    if (edit && !table) continue;
    const current =
      edit && row.id ? doc.wires?.find(({ id }) => id === row.id) : currentKeys.get(fields.importKey);
    let wire: PhysicalWire | undefined;
    let wireChanged = false;
    if (row.status === "add" && !current) {
      wire = createPhysicalWire(doc, fields);
      if (wire) {
        currentKeys.set(fields.importKey, wire);
        wireChanged = true;
      }
    } else if (
      row.status === "update" &&
      current &&
      current.id === row.id &&
      current.from === fields.from &&
      current.to === fields.to
    ) {
      wireChanged = updatePhysicalWire(doc, current.id, fields);
      wire = current;
    }
    if (edit && table && wire) {
      let source = wire.sources?.find(({ tableId }) => tableId === table.id);
      if (!source) {
        const rowIndex =
          emptyCavityRows(table, edit.contact.cavity)[0] ?? newContactRow(table, edit.contact.cavity);
        source = { tableId: table.id, row: rowIndex };
        (wire.sources ??= []).push(source);
      }
      const preserved = reserved.get(edit.contact.id);
      if (preserved?.row === source.row) {
        table.rows[source.row] = [...preserved.values];
        source.row = newContactRow(table, edit.contact.cavity);
      }
      projectWiringToTables(doc, { wire, previous: wire, addedRows: [source] });
      putImportedCells(table, source.row, edit.cells);
      changed++;
    } else if (wireChanged) changed++;
  }
  for (const row of rows) {
    if (row.status !== "contact" || !row.table) continue;
    const table = prepareImportedContact(doc, row.table);
    if (!table) continue;
    const index =
      emptyCavityRows(table, row.table.contact.cavity)[0] ?? newContactRow(table, row.table.contact.cavity);
    putImportedCells(table, index, row.table.cells);
    changed++;
  }
  return changed;
}
