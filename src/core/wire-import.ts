import { wireColorKey } from "./colors";
import { createPhysicalWire, updatePhysicalWire } from "./wire-edit";
import type { WireFields } from "./wire-edit";
import { parseCsv } from "./wirelist";
import { contactLabel } from "./wiring";
import { parseSize, sizeForCell, unitLabel } from "./wiresize";
import type { HarnessDoc, PhysicalWire, WireContact } from "./types";

export type WireImportField =
  | "from"
  | "to"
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
  | "existing-wire";

export interface WireImportRow {
  line: number;
  status: "add" | "update" | "same" | "conflict" | "invalid";
  reason?: ImportIssue;
  fields?: WireFields;
  id?: string;
}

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
  to: /^(to|dest(?:ination)?|target|end|a|verso|destinazione|куда|конец|(?:узел|точка|контакт|разъем) [bбв])$/,
  label:
    /^(wire label|wire marking|label|marking|sigla filo|marcatura|маркировка|метка|номер провода|провод)$/,
  color: /^(color|colour|colore|цвет)$/,
  section: /^(section|cross section|size|gauge|awg|sezione|сечение)(?: \(.+\))?$/,
  combined: /^(colou?r (?:and|&) (?:section|size)|colore e sezione|цвет (?:и|&) сечение)(?: \(.+\))?$/,
  func: /^(function|signal|description|funzione|funzione filo|назначение|сигнал|функция|описание)$/,
  type: /^(wire type|type|tipo(?: filo)?|тип(?: провода)?)$/,
  route: /^(route|path|percorso|путь|маршрут)$/,
  fromTermination:
    /^(from termination|source termination|terminal a|terminale a|(?:клемма|наконечник) [aа])$/,
  toTermination:
    /^(to termination|destination termination|terminal b|terminale b|(?:клемма|наконечник) [bбв])$/,
  key: /^(key|id|wire id|import key|source id|chiave|identificativo|идентификатор|ключ|id провода|no\.?|№)$/,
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

const russianColors: Record<string, string> = {
  бел: "WH",
  бежев: "BEI",
  бирюзов: "TQ",
  голуб: "LBU",
  желт: "YE",
  зелен: "GN",
  коричнев: "BN",
  красн: "RD",
  оранжев: "OG",
  прозрачн: "CL",
  розов: "PK",
  сер: "GY",
  син: "BU",
  фиолетов: "VT",
  черн: "BK",
};

function importColor(value: string): string | null {
  if (!value || wireColorKey(value)) return value;
  const mapped = value
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[/,+\-–—]/)
    .map((part) => {
      const color = part.trim();
      const stem = color.replace(/(?:ый|ой|ий|ая|яя|ое|ее|ые|ие|о|е)$/u, "");
      return russianColors[stem] ?? color;
    })
    .join("/");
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
  /^(.+?)\s+((?:awg\s+)?(?:\d+[.,]\d+|\d\/0|\d+)(?:\s*(?:mm\s*[²2]|мм\s*[²2]|awg|ga|gauge|sq\s*mm))?)$/iu;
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
): WireImportRow[] {
  const contacts = endpointIndex(doc.contacts ?? []);
  const wiresByKey = new Map<string, PhysicalWire>();
  const duplicates = new Set<string>();
  const occupiedPairs = new Set<string>();
  for (const wire of doc.wires ?? []) {
    occupiedPairs.add(pair(wire.from, wire.to));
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
    const importKey = explicitKey || JSON.stringify([namespace, "pair", endpointPair, label ?? ""]);
    const previous = planned.get(importKey);
    if (previous || duplicates.has(importKey)) {
      if (previous) {
        previous.status = "conflict";
        previous.reason = "duplicate-key";
      }
      return { line, status: "conflict", reason: "duplicate-key" };
    }

    const old = wiresByKey.get(importKey);
    if (old && (old.from !== from.id || old.to !== to.id)) {
      return { line, status: "conflict", reason: "endpoint-change", id: old.id };
    }
    if (!old && !explicitKey && occupiedPairs.has(endpointPair)) {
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
    const metric = sectionText?.replace(/мм/giu, "mm");
    if (metric && !parseSize(metric, "mm2")) return { line, status: "invalid", reason: "invalid-section" };
    const section =
      metric === undefined
        ? (old?.section ?? "")
        : sizeForCell(metric, "mm2", doc.wireUnit ? unitLabel(doc.wireUnit) : undefined);

    const fields: WireFields = {
      from: from.id,
      to: to.id,
      label: label ?? old?.label ?? "",
      color,
      section,
      func: get("func") ?? old?.func ?? "",
      type: get("type") ?? old?.type,
      importKey,
      sourceRoute: route ?? old?.sourceRoute,
      fromTermination: get("fromTermination") ?? old?.fromTermination,
      toTermination: get("toTermination") ?? old?.toTermination,
    };
    const same = old && importFields.every((name) => (old[name] ?? "") === (fields[name] ?? ""));
    const result: WireImportRow = { line, status: old ? (same ? "same" : "update") : "add", fields };
    if (old) result.id = old.id;
    planned.set(importKey, result);
    return result;
  });
}

/** Apply a preview inside the caller's single Store edit. */
export function applyWireImport(doc: HarnessDoc, rows: readonly WireImportRow[]): number {
  const currentKeys = new Map(
    (doc.wires ?? []).filter((wire) => wire.importKey).map((wire) => [wire.importKey, wire]),
  );
  let changed = 0;
  for (const row of rows) {
    const fields = row.fields;
    if (!fields?.importKey) continue;
    const current = currentKeys.get(fields.importKey);
    if (row.status === "add" && !current) {
      const added = createPhysicalWire(doc, fields);
      if (added) {
        currentKeys.set(fields.importKey, added);
        changed++;
      }
    } else if (row.status === "update" && current && current.id === row.id) {
      if (
        current.from === fields.from &&
        current.to === fields.to &&
        updatePhysicalWire(doc, current.id, fields)
      ) {
        changed++;
      }
    }
  }
  return changed;
}
