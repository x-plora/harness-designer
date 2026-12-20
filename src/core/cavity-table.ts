import { isCavityTable, resolveDest, tableColumns, writeDest } from "./doc";
import type { HarnessDoc, Table, WireUnit } from "./types";
import { headingUnit, unitLabel } from "./wiresize";
import type { MessageKey, Translate } from "@/i18n";

/** Stable column IDs in the standard cavity-table order. */
const STANDARD_HEAD = [
  "cavity",
  "color",
  "section",
  "wire-type",
  "termination",
  "dest",
  "pin",
  "function",
  "notes",
] as const;

export const cavityHeadings = (unit?: WireUnit): string[] =>
  STANDARD_HEAD.map((heading) => (heading === "section" && unit ? `section:${unit}` : heading));

const LABEL_KEYS: Record<(typeof STANDARD_HEAD)[number] | "section:mm2" | "section:awg", MessageKey> = {
  cavity: "table.head.cavity",
  color: "table.head.color",
  section: "table.head.section",
  "section:mm2": "table.head.section",
  "section:awg": "table.head.section",
  "wire-type": "table.head.type",
  termination: "table.head.termination",
  dest: "table.head.dest",
  pin: "table.head.pin",
  function: "table.head.function",
  notes: "table.head.notes",
};

/** The first notes column, in the same legacy formats accepted on load and import. */
export function notesColumn(table: Table): number | undefined {
  const index = table.head?.findIndex((heading) => /^(notes?|nota|примечани[ея])$/i.test(heading.trim()));
  return index === -1 ? undefined : index;
}

/** Match the same legacy column roles used by wiring, plus the note column. */
function columnIndices(table: Table): (number | undefined)[] {
  const { cavity, color, section, type, termination, dest, destPin, func } = tableColumns(table);
  return [cavity, color, section, type, termination, dest, destPin, func, notesColumn(table)];
}

/** Extra columns keep their literal headings, even when they repeat a role. */
export function isStandardCavityHeading(table: Table, col: number): boolean {
  const heading = table.head?.[col];
  if (!heading || !Object.hasOwn(LABEL_KEYS, heading) || !isCavityTable(table)) return false;
  const role = heading.startsWith("section:") ? "section" : heading;
  const index = STANDARD_HEAD.findIndex((key) => key === role);
  return columnIndices(table)[index] === col;
}

export function tableHeadingLabel(table: Table, col: number, t: Translate): string {
  const heading = table.head?.[col] ?? "";
  if (!isStandardCavityHeading(table, col)) return heading;
  const label = t(LABEL_KEYS[heading as keyof typeof LABEL_KEYS]);
  const unit = heading.startsWith("section:") ? headingUnit(heading) : undefined;
  return unit ? `${label} (${unitLabel(unit)})` : label;
}

/** Reorder the columns without moving rows or changing any wire or contact ID. */
export function standardizeCavityTable(table: Table): void {
  if (!table.head || !isCavityTable(table)) return;
  const head = table.head;
  const oldCols = tableColumns(table);
  const indices = columnIndices(table);
  const known = new Set(indices);
  const width = Math.max(head.length, ...table.rows.map((row) => row.length));
  const extra = Array.from({ length: width }, (_, index) => index).filter((index) => !known.has(index));
  const unit = headingUnit(oldCols.section === undefined ? undefined : head[oldCols.section]);
  const headings = [...cavityHeadings(unit), ...extra.map((index) => head[index] ?? "")];
  const newCols = tableColumns({ ...table, head: headings });

  table.head = headings;
  table.rows = table.rows.map((row) => {
    const reordered = [
      ...indices.map((index) => (index === undefined ? "" : (row[index] ?? ""))),
      ...extra.map((index) => row[index] ?? ""),
    ];
    // A legacy combined destination is split only if there is no separate pin
    // value. Keep explicit pin text and unresolved destinations exactly as typed.
    if (oldCols.destPin === undefined || !row[oldCols.destPin]) {
      const destination = resolveDest(row, oldCols);
      if (destination) writeDest(reordered, newCols, destination);
    }
    return reordered;
  });
}

export function standardizeCavityTables(doc: HarnessDoc): void {
  for (const table of doc.tables) standardizeCavityTable(table);
}
