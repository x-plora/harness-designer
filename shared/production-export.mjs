import { Buffer } from "node:buffer";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import yazl from "yazl";
import { assertSafeComponentSvg } from "./component-svg.mjs";
import { projectProductionRows, SHARED_TERMINAL_COLUMNS } from "./production-table.mjs";

export const RELEASE_REPORT_IDS = Object.freeze(["bom", "crimp", "marking", "continuity", "assembly"]);
const REPORT_IDS = new Set([...RELEASE_REPORT_IDS, "comparison"]);
const MAX_ROWS = 1_048_576;
const MAX_COLUMNS = 16_384;
const MAX_REQUEST_BYTES = 128 * 1024 * 1024;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const translations = {
  en: ["Title", "Part number", "Revision", "Status", "Draft", "Approved", "Issues", "Report"],
  it: ["Titolo", "Codice articolo", "Revisione", "Stato", "Bozza", "Approvato", "Problemi", "Documento"],
  ru: ["Название", "Артикул", "Ревизия", "Статус", "Черновик", "Утверждено", "Замечания", "Отчёт"],
};

const words = (locale) => {
  const language = locale.toLowerCase().split("-")[0];
  return Object.hasOwn(translations, language) ? translations[language] : translations.en;
};
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string";
const fail = () => {
  throw new Error("Invalid production report data");
};
const cell = (value) =>
  value === null || text(value) || (typeof value === "number" && Number.isFinite(value));
const issue = (value) =>
  object(value) &&
  text(value.code) &&
  text(value.message) &&
  (value.ref === undefined || text(value.ref)) &&
  typeof value.blocking === "boolean";
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

function svgDocument(source) {
  assertSafeComponentSvg(source);
  return new DOMParser({
    onError: (_level, message) => {
      throw new Error(message);
    },
  }).parseFromString(source, "image/svg+xml");
}

function labelDocument(page) {
  if (!object(page) || !positive(page.widthMm) || !positive(page.heightMm)) fail();
  const doc = svgDocument(page.svg);
  const physicalMm = (attribute) => {
    const value = doc.documentElement.getAttribute(attribute);
    if (!value?.endsWith("mm")) fail();
    return Number(value.slice(0, -2));
  };
  if (physicalMm("width") !== page.widthMm || physicalMm("height") !== page.heightMm) fail();
  // The coordinate space is in millimetres, independent of display resolution.
  const viewBox = doc.documentElement
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    viewBox?.length !== 4 ||
    viewBox[0] !== 0 ||
    viewBox[1] !== 0 ||
    viewBox[2] !== page.widthMm ||
    viewBox[3] !== page.heightMm
  )
    fail();
  return doc;
}

function validateSharedTerminalGroups(table, reportId) {
  const { sharedTerminalGroups: groups, sharedTerminalColumnLabel: label } = table;
  if (groups === undefined && label === undefined) return;
  if (reportId !== "crimp" && reportId !== "assembly") fail();
  if (label !== undefined && (!text(label) || !label.trim())) fail();
  if (groups === undefined) return;
  if (!Array.isArray(groups) || (groups.length && label === undefined)) fail();
  if (!groups.length) return;

  const identityIds = reportId === "crimp" ? ["contactId"] : ["connector", "cavity"];
  const identityColumns = identityIds.map((id) => {
    const matches = table.columns.flatMap((column, index) => (column.id === id ? [index] : []));
    if (matches.length !== 1) fail();
    return matches[0];
  });
  const commonColumns = SHARED_TERMINAL_COLUMNS[reportId];

  let end = 0;
  for (const group of groups) {
    if (
      !object(group) ||
      !Number.isInteger(group.startRow) ||
      group.startRow < end ||
      !Number.isInteger(group.rowCount) ||
      group.rowCount < 2 ||
      group.startRow + group.rowCount > table.rows.length ||
      !text(group.label) ||
      !group.label.trim() ||
      !Array.isArray(group.columns) ||
      !group.columns.length ||
      new Set(group.columns).size !== group.columns.length
    )
      fail();

    end = group.startRow + group.rowCount;
    for (const column of group.columns) {
      if (!Number.isInteger(column) || column < 0 || column >= table.columns.length) fail();
      if (!commonColumns.includes(table.columns[column]?.id)) fail();
    }
    for (const column of new Set([...identityColumns, ...group.columns])) {
      const value = table.rows[group.startRow]?.[column];
      if (!cell(value)) fail();
      if (identityColumns.includes(column) && (!text(value) || !value.trim())) fail();
      for (let row = group.startRow + 1; row < end; row++) {
        if (table.rows[row]?.[column] !== value) fail();
      }
    }
  }
}

function validateColorSwatches(table, reportId) {
  const swatches = table.colorSwatches;
  if (swatches === undefined) return;
  const columns = table.columns.flatMap(({ id }, index) => (id === "color" ? [index] : []));
  if (
    reportId !== "assembly" ||
    columns.length !== 1 ||
    !Array.isArray(swatches) ||
    swatches.length !== table.rows.length
  )
    fail();
  for (const [index, bands] of swatches.entries()) {
    if (bands === null) continue;
    const value = table.rows[index]?.[columns[0]];
    if (!text(value) || !value.trim() || !Array.isArray(bands) || !bands.length || bands.length > 4) fail();
    for (const band of bands) if (!text(band) || band.length !== 7 || !/^#[0-9a-f]{6}$/.test(band)) fail();
  }
}

/** Validate the renderer payload before it is used by a native export or publication. */
export function validateProductionData(data) {
  if (
    !object(data) ||
    ![data.title, data.partNumber, data.revision, data.locale].every(text) ||
    !/^[a-z0-9-]{1,64}$/i.test(data.locale) ||
    !["draft", "approved"].includes(data.status) ||
    !Array.isArray(data.reports) ||
    !data.reports.length ||
    !Array.isArray(data.issues) ||
    !data.issues.every(issue)
  )
    fail();
  if (Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_REQUEST_BYTES) fail();
  const reportIds = new Set();
  for (const report of data.reports) {
    if (
      !object(report) ||
      !REPORT_IDS.has(report.id) ||
      reportIds.has(report.id) ||
      !text(report.title) ||
      !Array.isArray(report.tables) ||
      !Array.isArray(report.issues) ||
      !report.issues.every(issue)
    )
      fail();
    reportIds.add(report.id);
    const tableIds = new Set();
    for (const table of report.tables) {
      if (
        !object(table) ||
        !text(table.id) ||
        tableIds.has(table.id) ||
        !text(table.title) ||
        !Array.isArray(table.columns) ||
        !table.columns.length ||
        table.columns.length > MAX_COLUMNS ||
        !table.columns.every((column) => object(column) && text(column.id) && text(column.label)) ||
        !Array.isArray(table.rows) ||
        table.rows.length >= MAX_ROWS ||
        !table.rows.every(
          (row) => Array.isArray(row) && row.length === table.columns.length && row.every(cell),
        )
      )
        fail();
      tableIds.add(table.id);
      if (table.connectorNodeId !== undefined && !text(table.connectorNodeId)) fail();
      if (table.graphicSvg !== undefined) assertSafeComponentSvg(table.graphicSvg);
      validateSharedTerminalGroups(table, report.id);
      validateColorSwatches(table, report.id);
    }
    if (report.labelPages !== undefined) {
      if (report.id !== "marking" || !Array.isArray(report.labelPages)) fail();
      for (const page of report.labelPages) labelDocument(page);
    }
  }
  return data;
}

export function selectedReports(data, reportId) {
  if (reportId === undefined) return data.reports;
  const report = data.reports.find(({ id }) => id === reportId);
  if (!report) throw new Error("Unknown production report");
  return [report];
}

export function reportIssues(data, reports) {
  const distinct = new Map();
  for (const entry of [...data.issues, ...reports.flatMap(({ issues }) => issues)]) {
    distinct.set(JSON.stringify([entry.code, entry.ref, entry.message, entry.blocking]), entry);
  }
  return [...distinct.values()];
}

function metadataRows(data, reports) {
  const [title, part, revision, status, draft, approved, issues] = words(data.locale);
  const rows = [
    [title, data.title],
    [part, data.partNumber],
    [revision, data.revision],
    [status, data.status === "approved" ? approved : draft],
  ];
  const diagnostics = reportIssues(data, reports);
  if (diagnostics.length) rows.push([issues], ...diagnostics.map((entry) => [entry.message]));
  return rows;
}

function tableRows(table) {
  return [[table.title], table.columns.map(({ label }) => label), ...table.rows];
}

function csvTableRows(table) {
  if (table.sharedTerminalColumnLabel === undefined) return tableRows(table);
  const labels = Array(table.rows.length).fill("");
  for (const group of table.sharedTerminalGroups ?? [])
    labels.fill(group.label, group.startRow, group.startRow + group.rowCount);
  return [
    [table.title],
    [...table.columns.map(({ label }) => label), table.sharedTerminalColumnLabel],
    ...table.rows.map((row, index) => [...row, labels[index]]),
  ];
}

function csvCell(value) {
  let content = value === null ? "" : String(value);
  // Quoting alone does not stop spreadsheets from evaluating formula-looking text.
  if (typeof value === "string" && (/^[\s\uFEFF]*[=+\-@]/u.test(content) || /^[\t\r\n]/.test(content)))
    content = `'${content}`;
  return /[;"\r\n]/.test(content) ? `"${content.replace(/"/g, '""')}"` : content;
}

export function productionCsv(data, reports, table) {
  const rows = metadataRows(data, reports);
  for (const report of reports) {
    rows.push([], [report.title]);
    for (const entry of table ? [table] : report.tables) rows.push([], ...csvTableRows(entry));
  }
  return Buffer.from("\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n"), "utf8");
}

function escapeXml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character],
  );
}

function xmlText(value) {
  return escapeXml(
    [...String(value)]
      .map((character) => {
        const cp = character.codePointAt(0);
        return cp === 9 ||
          cp === 10 ||
          cp === 13 ||
          (cp >= 32 && cp <= 0xd7ff) ||
          (cp >= 0xe000 && cp <= 0xfffd) ||
          cp >= 0x10000
          ? character
          : "\uFFFD";
      })
      .join(""),
  );
}

// OOXML's string escape convention preserves otherwise unrepresentable XML
// controls and literal text resembling an OOXML escape sequence.
function excelText(value) {
  if (value.length > 32_767) throw new Error("Production Excel cell exceeds the 32767 character limit");
  const escaped = value
    .replace(/_x[\da-f]{4}_/gi, (match) => `_x005F_${match.slice(1)}`)
    .replace(
      // eslint-disable-next-line no-control-regex -- OOXML explicitly encodes XML-disallowed controls.
      /[\x00-\x08\x0b\x0c\x0d\x0e-\x1f\ufffe\uffff]/g,
      (character) => `_x${character.charCodeAt(0).toString(16).padStart(4, "0")}_`,
    );
  return xmlText(escaped);
}

function sheetName(title, index) {
  const safe = title
    // eslint-disable-next-line no-control-regex -- worksheet names cannot contain control characters.
    .replace(/[\\/?*[\]:\x00-\x1f]/g, " ")
    .trim()
    .replace(/'+$/g, "");
  return `${index + 1} ${safe}`.slice(0, 31).replace(/'+$/, "");
}

function cellAddress(row, column) {
  let name = "";
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return `${name}${row + 1}`;
}

function swatchString(value, bands) {
  const block = "██";
  if (value.length + block.length * bands.length + 1 > 32_767)
    throw new Error("Production Excel cell exceeds the 32767 character limit");
  return `<is>${bands.map((band) => `<r><rPr><rFont val="Courier New"/><color rgb="FF${band.slice(1).toUpperCase()}"/></rPr><t>${block}</t></r>`).join("")}<r><t xml:space="preserve">\n${excelText(value)}</t></r></is>`;
}

function worksheet(rows, merges = [], colorColumn, colorByRow) {
  if (rows.length > MAX_ROWS) throw new Error("Production Excel sheet exceeds its row limit");
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`
    : "";
  const columnXml = colorByRow?.size
    ? `<cols><col min="${colorColumn + 1}" max="${colorColumn + 1}" width="26" customWidth="1"/></cols>`
    : "";
  // Inline strings keep every textual cell inert, including strings beginning with '='.
  return `${XML_HEADER}<worksheet xmlns="${SHEET_NS}">${columnXml}<sheetData>${rows
    .map((row, i) => {
      const bands = colorByRow?.get(i);
      // Reserve room for the sample and the wrapped original code. Longer
      // color names can occupy several lines even with the widened column.
      const height = bands
        ? Math.min(
            409,
            15 *
              (1 +
                String(row[colorColumn])
                  .split(/\r\n|\r|\n/)
                  .reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / 20)), 0)),
          )
        : 0;
      return `<row r="${i + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${row
        .map((value, j) => {
          if (value === null) return "";
          const address = cellAddress(i, j);
          if (bands && j === colorColumn)
            return `<c r="${address}" s="1" t="inlineStr">${swatchString(value, bands)}</c>`;
          return typeof value === "number"
            ? `<c r="${address}"><v>${value}</v></c>`
            : `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${excelText(value)}</t></is></c>`;
        })
        .join("")}</row>`;
    })
    .join("")}</sheetData>${mergeXml}</worksheet>`;
}

function tableSheet(report, table) {
  const rows = [[report.title], ...tableRows(table)];
  const offset = rows.length - table.rows.length;
  const merges = [];
  for (const group of table.sharedTerminalGroups ?? []) {
    const start = offset + group.startRow;
    const end = start + group.rowCount - 1;
    for (const column of group.columns)
      merges.push(`${cellAddress(start, column)}:${cellAddress(end, column)}`);
    for (let index = start + 1; index <= end; index++) {
      const row = [...rows[index]];
      for (const column of group.columns) row[column] = null;
      rows[index] = row;
    }
  }
  const colorColumn = table.columns.findIndex(({ id }) => id === "color");
  const colorByRow = new Map(
    table.colorSwatches?.flatMap((bands, index) => (bands ? [[offset + index, bands]] : [])),
  );
  return { name: table.title, rows, merges, colorColumn, colorByRow };
}

/** Existing ZIP writer packages deterministic entries for workbook and SVG sets. */
export async function zipFiles(entries) {
  const zip = new yazl.ZipFile();
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    zip.outputStream.on("data", (chunk) => chunks.push(chunk));
    zip.outputStream.once("error", reject);
    zip.outputStream.once("end", () => resolve(Buffer.concat(chunks)));
    zip.once("error", reject);
  });
  for (const [name, bytes] of entries)
    zip.addBuffer(Buffer.from(bytes), name, { mtime: new Date("2000-01-01T00:00:00Z") });
  zip.end();
  return result;
}

export async function productionXlsx(data, reports) {
  const sheets = [{ name: words(data.locale)[3], rows: metadataRows(data, reports) }];
  for (const report of reports) {
    for (const table of report.tables) sheets.push(tableSheet(report, table));
  }
  const entries = new Map();
  const styled = sheets.some(({ colorByRow }) => colorByRow?.size);
  const styleType = styled
    ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    : "";
  const styleRel = styled
    ? `<Relationship Id="rId${sheets.length + 1}" Type="${OFFICE_REL_NS}/styles" Target="styles.xml"/>`
    : "";
  const sheetPaths = sheets.map((_sheet, i) => `worksheets/sheet${i + 1}.xml`);
  entries.set(
    "[Content_Types].xml",
    `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetPaths.map((file) => `<Override PartName="/xl/${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}${styleType}</Types>`,
  );
  entries.set(
    "_rels/.rels",
    `${XML_HEADER}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  entries.set(
    "xl/workbook.xml",
    `${XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${xmlText(sheetName(name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  );
  entries.set(
    "xl/_rels/workbook.xml.rels",
    `${XML_HEADER}<Relationships xmlns="${REL_NS}">${sheetPaths.map((file, i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE_REL_NS}/worksheet" Target="${file}"/>`).join("")}${styleRel}</Relationships>`,
  );
  if (styled) {
    // A neutral background keeps even a white conductor visible. Style 0
    // remains the default cell style; style 1 wraps the two-line sample.
    entries.set(
      "xl/styles.xml",
      `${XML_HEADER}<styleSheet xmlns="${SHEET_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    );
  }
  sheets.forEach(({ rows, merges, colorColumn, colorByRow }, i) =>
    entries.set(`xl/${sheetPaths[i]}`, worksheet(rows, merges, colorColumn, colorByRow)),
  );
  return zipFiles(entries);
}

function labelMetadata(data, report) {
  return metadataRows(data, [report])
    .map((row) => row.join(": "))
    .join("\n");
}

/** Marking layouts consist of translated label groups in millimetre space. */
function labelTopMargin(root, heightMm) {
  const groups = Array.from(root.childNodes).filter((node) => node.nodeType === 1);
  if (!groups.length) return 0;
  let margin = heightMm;
  for (const group of groups) {
    const position = /^translate\(\s*([^\s,]+)[\s,]+([^\s,]+)\s*\)$/.exec(group.getAttribute("transform"));
    if (group.localName !== "g" || !position) return 0;
    const y = Number(position[2]);
    if (!Number.isFinite(y) || y < 0 || y > heightMm) return 0;
    margin = Math.min(margin, y);
  }
  return margin;
}

function markDraftLabelPage(doc, page, locale) {
  const root = doc.documentElement;
  const status = words(locale)[4];
  const { widthMm, heightMm } = page;
  const margin = labelTopMargin(root, heightMm);
  const marginFont = Math.min(5, margin * 0.65, widthMm / status.length);
  const inMargin = marginFont >= 2.8;
  const font = inMargin ? marginFont : Math.min(18, heightMm / 5, widthMm / status.length);
  const watermark = doc.createElementNS("http://www.w3.org/2000/svg", "text");
  const attributes = {
    class: "draft-watermark",
    x: widthMm / 2,
    y: inMargin ? margin / 2 : heightMm / 2,
    "text-anchor": "middle",
    "dominant-baseline": "central",
    "font-family": "sans-serif",
    "font-size": font,
    "font-weight": "bold",
    fill: "black",
    "fill-opacity": inMargin ? 0.7 : 0.2,
  };
  for (const [name, value] of Object.entries(attributes)) watermark.setAttribute(name, String(value));
  watermark.appendChild(doc.createTextNode(status));
  root.appendChild(watermark);
}

/** Keep the SVG paper geometry and annotate draft sheets without moving any label. */
export function productionLabelSvg(data, report, page) {
  const doc = labelDocument(page);
  if (data.status === "draft") markDraftLabelPage(doc, page, data.locale);
  for (const [name, contents] of [
    ["title", `${report.title} — ${data.status}`],
    ["desc", labelMetadata(data, report)],
  ]) {
    const element = doc.createElementNS("http://www.w3.org/2000/svg", name);
    element.appendChild(
      // eslint-disable-next-line no-control-regex -- reject non-XML text controls before serialization.
      doc.createTextNode(contents.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "\uFFFD")),
    );
    doc.documentElement.insertBefore(element, doc.documentElement.firstChild);
  }
  const serialized = new XMLSerializer().serializeToString(doc.documentElement);
  assertSafeComponentSvg(serialized);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}

function image(source, className) {
  // A validated SVG is still embedded as an image, keeping fragment identifiers
  // local and ensuring it never passes through the HTML parser as markup.
  return `<img class="${className}" alt="" src="data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}">`;
}

function htmlTable(table) {
  return `<section class="table"><h3>${xmlText(table.title)}</h3>${table.graphicSvg ? image(table.graphicSvg, "connector") : ""}<table><thead><tr>${table.columns.map(({ label }) => `<th>${xmlText(label)}</th>`).join("")}</tr></thead><tbody>${projectProductionRows(
    table,
  )
    .map(
      ({ rowIndex, cells }) =>
        `<tr>${cells
          .map(({ column, value, rowSpan }) => {
            const bands = table.columns[column].id === "color" ? table.colorSwatches?.[rowIndex] : null;
            const sample = bands
              ? `<span class="wire-color-swatch">${bands.map((band) => `<span style="background-color:${band}"></span>`).join("")}</span><br>`
              : "";
            return `<td${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ""}>${sample}${xmlText(value ?? "")}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table></section>`;
}

function htmlMetadata(data, report) {
  return metadataRows(data, [report])
    .map((row) => `<p>${xmlText(row.join(": "))}</p>`)
    .join("");
}

/** Only generated HTML, escaped structured text and passive SVG are sent to the isolated print view. */
export function productionPdfDocument(rawData, reportId) {
  const data = validateProductionData(rawData);
  const reports = selectedReports(data, reportId);
  const status = words(data.locale)[data.status === "approved" ? 5 : 4];
  const title = `${reports.map((report) => report.title).join(" / ")} – ${data.title} – ${data.revision} – ${status}`;
  const css = [];
  const body = [];
  let sheet = 0;
  for (const report of reports) {
    if (report.labelPages?.length) {
      if (data.status === "draft") {
        // Keep the diagnostics visible without altering a single label's
        // placement or feeding a different paper size into a label printer.
        const { widthMm, heightMm } = report.labelPages[0];
        const margin = Math.min(4, widthMm / 10, heightMm / 10);
        const font = Math.min(3, heightMm / 12, widthMm / 15);
        css.push(`@page labelSummary { size: ${widthMm}mm ${heightMm}mm; margin: ${margin}mm; }
          .label-summary { page: labelSummary; font-size: ${font}mm; overflow-wrap: anywhere; }
          .label-summary h1 { font-size: 1.3em; margin: 0 0 .4em; }
          .label-summary p { margin: 0 0 .2em; }`);
        body.push(
          `<article class="label-summary"><h1>${xmlText(report.title)}</h1>${htmlMetadata(data, report)}</article>`,
        );
      }
      for (const page of report.labelPages) {
        const name = `label${++sheet}`;
        css.push(
          `@page ${name} { size: ${page.widthMm}mm ${page.heightMm}mm; margin: 0; } .${name} { page: ${name}; width: ${page.widthMm}mm; height: ${page.heightMm}mm; }`,
        );
        body.push(
          `<section class="paper ${name}">${image(productionLabelSvg(data, report, page), "labels")}</section>`,
        );
      }
    } else {
      body.push(
        `<article><h1>${xmlText(report.title)}</h1><div>${htmlMetadata(data, report)}</div>${report.tables.map(htmlTable).join("")}</article>`,
      );
    }
  }
  return `<!doctype html><html lang="${xmlText(data.locale)}"><head><meta charset="utf-8"><title>${xmlText(title)}</title><style>
@page { size: A4 landscape; margin: 12mm; }
html, body { margin: 0; padding: 0; color: #000; background: #fff; font: 10pt sans-serif; }
article { page: auto; } article + article, article + .paper, .paper + article, .paper + .paper { break-before: page; }
p { margin: 2mm 0; } h1, h3 { break-after: avoid; } h3 { margin-top: 6mm; } table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { padding: 1.5mm; border: 0.2mm solid #666; text-align: left; vertical-align: top; overflow-wrap: anywhere; white-space: pre-wrap; }
thead { display: table-header-group; } tr { break-inside: avoid; } th { background: #eee; }
.wire-color-swatch { display: inline-flex; height: 3mm; width: 10mm; max-width: 100%; border: 0.2mm solid #555; vertical-align: middle; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.wire-color-swatch > span { flex: 1 1 0; min-width: 0; }
.connector { display: block; max-width: 100%; max-height: 100mm; width: auto; height: auto; margin: 2mm auto; break-inside: avoid; }
.paper { display: block; margin: 0; padding: 0; break-inside: avoid; } .labels { display: block; width: 100%; height: 100%; }
${css.join("\n")}</style></head><body>${body.join("")}</body></html>`;
}
