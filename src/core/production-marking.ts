import type { Translate } from "@/i18n";
import { equipmentForWire } from "./equipment";
import { labelSettings, productionColumns, productionIssue } from "./production-settings";
import { LABEL_FIELDS } from "./production-types";
import type { LabelField, ProductionLabelSettings, ProductionReport } from "./production-types";
import type { HarnessDoc, PhysicalWire, WireContact, WireUnit } from "./types";
import { contactLabel } from "./wiring";
import { sizeForCell, wireUnitOf } from "./wiresize";

const fontSizeMm = 2.5;
const lineHeightMm = 3;
const paddingMm = 1;

interface LabelLayout {
  columns: number;
  capacity: number;
}

function layout(settings: ProductionLabelSettings): LabelLayout | undefined {
  const { paperWidthMm, paperHeightMm, widthMm, heightMm, marginMm, gapMm } = settings;
  if (
    ![paperWidthMm, paperHeightMm, widthMm, heightMm].every((n) => Number.isFinite(n) && n > 0) ||
    ![marginMm, gapMm].every((n) => Number.isFinite(n) && n >= 0)
  )
    return undefined;
  const fit = (paper: number, label: number): number => {
    const count = (paper - 2 * marginMm + gapMm) / (label + gapMm);
    // Account for decimal millimetres represented in binary floating point.
    return Math.floor(count + Number.EPSILON * Math.max(1, count));
  };
  const columns = fit(paperWidthMm, widthMm);
  const rows = fit(paperHeightMm, heightMm);
  const capacity = columns * rows;
  return columns >= 1 && rows >= 1 && Number.isSafeInteger(capacity) ? { columns, capacity } : undefined;
}

const escapeXml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!,
  );

function printable(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

/** Explicit physical text length keeps the SVG independent of local font metrics.
 * Allow more space for glyphs outside the Latin, Greek and Cyrillic ranges.
 */
function textWidthMm(value: string): number {
  return (
    [...value].reduce((width, char) => width + (char.codePointAt(0)! <= 0x052f ? 0.65 : 1), 0) * fontSizeMm
  );
}

function validXmlText(value: string): boolean {
  return [...value].every((char) => {
    const cp = char.codePointAt(0)!;
    return (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || cp >= 0x10000;
  });
}

function labelValues(
  wire: PhysicalWire,
  contacts: ReadonlyMap<string, WireContact>,
  reverse: boolean,
  unit: WireUnit,
): Record<LabelField, string> {
  const start = contacts.get(wire.from);
  const finish = contacts.get(wire.to);
  const from = start ? contactLabel(start) : "";
  const to = finish ? contactLabel(finish) : "";
  return {
    label: wire.label,
    id: wire.id,
    from: reverse ? to : from,
    to: reverse ? from : to,
    color: wire.color,
    section: sizeForCell(wire.section, unit, undefined),
    function: wire.func,
  };
}

function labelGraphic(
  lines: readonly string[],
  settings: ProductionLabelSettings,
  x: number,
  y: number,
): string {
  const { widthMm, heightMm } = settings;
  // The border lies wholly inside the physical label, even on a marginless page.
  return `<g transform="translate(${x} ${y})"><rect x="0.1" y="0.1" width="${widthMm - 0.2}" height="${heightMm - 0.2}" fill="white" stroke="black" stroke-width="0.2"/>${lines
    .map(
      (line, i) =>
        `<text x="${paddingMm}" y="${paddingMm + fontSizeMm + i * lineHeightMm}" font-family="monospace" font-size="${fontSizeMm}" textLength="${textWidthMm(line)}" lengthAdjust="spacingAndGlyphs" fill="black" xml:space="preserve">${escapeXml(line)}</text>`,
    )
    .join("")}</g>`;
}

export function buildMarkingReport(doc: HarnessDoc, t: Translate): ProductionReport {
  const report: ProductionReport = {
    id: "marking",
    title: t("production.report.marking"),
    tables: [],
    issues: [],
    labelPages: [],
  };
  const issue = (code: string, ref?: string): void => {
    report.issues.push(productionIssue(t, code, ref));
  };
  if (!doc.contacts || !doc.wires) issue("wiringRequired");
  const contacts = new Map<string, WireContact>();
  const duplicateContacts = new Set<string>();
  for (const contact of doc.contacts ?? []) {
    if (!contact.id.trim() || contacts.has(contact.id)) duplicateContacts.add(contact.id);
    contacts.set(contact.id, contact);
  }
  for (const id of duplicateContacts) {
    issue("duplicateContactId", id);
    contacts.delete(id);
  }
  const wires = new Map<string, PhysicalWire>();
  for (const wire of doc.wires ?? []) {
    if (!wire.id.trim() || wires.has(wire.id)) {
      issue("duplicateWireId", wire.id);
      continue;
    }
    wires.set(wire.id, wire);
    if (wire.ambiguous) issue("wireAmbiguous", wire.id);
    if (!contacts.has(wire.from) || !contacts.has(wire.to)) issue("wireEndpointInvalid", wire.id);
  }

  const settings = labelSettings(doc);
  const unit = wireUnitOf(doc);
  const fields = [...new Set(settings.fields.filter((field) => LABEL_FIELDS.includes(field)))];
  const hasFields = fields.length > 0;
  if (!hasFields) issue("labelFieldsEmpty");
  // A repeated or absent marking must still identify its physical wire.
  const markings = [...wires.values()].map(({ label }) => printable(label));
  if (
    !fields.includes("id") &&
    (!fields.includes("label") || markings.includes("") || new Set(markings).size !== markings.length)
  ) {
    fields.push("id");
  }
  const printableIds = [...wires.keys()].map(printable);
  if (fields.includes("id") && new Set(printableIds).size !== printableIds.length) issue("duplicateWireId");
  const placement = layout(settings);
  if (!placement) issue("labelDimensions");
  const table = {
    id: "marking",
    title: t("production.table.marking"),
    columns: productionColumns(t, ["page", "end", ...fields]),
    rows: [] as (string | number | null)[][],
  };
  report.tables.push(table);
  const pages: string[][] = [];
  let textFits = true;
  for (const wire of wires.values()) {
    const equipment = equipmentForWire(doc, wire.id);
    for (const reverse of [false, true]) {
      const end = contacts.get(reverse ? wire.to : wire.from);
      if (equipment && end?.nodeId === equipment.equipmentNodeId) continue;
      const values = labelValues(wire, contacts, reverse, unit);
      const index = table.rows.length;
      const page = placement ? Math.floor(index / placement.capacity) : undefined;
      table.rows.push([
        page === undefined ? null : page + 1,
        t(reverse ? "production.value.toEnd" : "production.value.fromEnd"),
        ...fields.map((field) => values[field]),
      ]);
      if (!placement || page === undefined) continue;
      const lines = fields.map((field) => printable(`${t(`production.column.${field}`)} ${values[field]}`));
      const labelFits =
        lines.length * lineHeightMm + 2 * paddingMm <= settings.heightMm &&
        lines.every((line) => validXmlText(line) && textWidthMm(line) <= settings.widthMm - 2 * paddingMm);
      if (!labelFits) {
        issue(
          "labelTextOverflow",
          `${wire.id} / ${t(reverse ? "production.value.toEnd" : "production.value.fromEnd")}`,
        );
        textFits = false;
        continue;
      }
      const position = index % placement.capacity;
      const x = settings.marginMm + (position % placement.columns) * (settings.widthMm + settings.gapMm);
      const y =
        settings.marginMm + Math.floor(position / placement.columns) * (settings.heightMm + settings.gapMm);
      (pages[page] ??= []).push(labelGraphic(lines, settings, x, y));
    }
  }
  if (textFits && placement && hasFields && !report.issues.some(({ code }) => code === "duplicateWireId")) {
    report.labelPages = pages.map((labels) => ({
      widthMm: settings.paperWidthMm,
      heightMm: settings.paperHeightMm,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${settings.paperWidthMm}mm" height="${settings.paperHeightMm}mm" viewBox="0 0 ${settings.paperWidthMm} ${settings.paperHeightMm}">${labels.join("")}</svg>`,
    }));
  }
  return report;
}
