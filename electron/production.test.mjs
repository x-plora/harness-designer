import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import yauzl from "yauzl";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { createFileService } from "./files.mjs";
import { createProductionService } from "./production.mjs";
import { packDrawingArchive, unpackDrawingArchive } from "../shared/drawing-archive.mjs";
import {
  RELEASE_REPORT_IDS,
  productionLabelSvg,
  productionPdfDocument,
  validateProductionData,
} from "../shared/production-export.mjs";
import { projectProductionRows } from "../shared/production-table.mjs";
import { canonicalJson, revisionChecksumPayload, validRevisionId } from "../shared/revision-checksum.mjs";

const pdf = Buffer.from("%PDF-1.7\nFake PDF");
const label = {
  widthMm: 101.6,
  heightMm: 50.8,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="101.6mm" height="50.8mm" viewBox="0 0 101.6 50.8"><rect width="50" height="15"/><text>A &amp; B</text></svg>',
};
const graphic = '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="30"><text>Pin 1</text></svg>';
const diagnostic = { code: "partial", message: "Missing <material>", blocking: false };
const table = (id = "table") => ({
  id,
  title: "../CON: <danger> / [sheet]",
  columns: [
    { id: "text", label: "Text" },
    { id: "num", label: "Number" },
  ],
  rows: [
    ["=1+1", 12.5],
    ['hello; "world"\nmore', null],
    ["-danger", -3],
  ],
});

function sharedTerminalTable() {
  return {
    id: "groups",
    title: "Physical terminals",
    columns: [
      { id: "contact", label: "Contact" },
      { id: "terminal", label: "Terminal" },
      { id: "wireId", label: "Wire" },
      { id: "stripMm", label: "Strip" },
      { id: "tool", label: "Tool" },
      { id: "contactId", label: "Contact ID" },
    ],
    rows: [
      ["E28", "RING", "W01", 3, "Tool A", "g1"],
      ["E28", "RING", "W21", 4, "Tool A", "g1"],
      ["E28", "RING", "W07", 5, "Tool A", "c7"],
      ["E32", "RING", "W27", 3, "Tool A", "g2"],
      ["E32", "RING", "W28", 6, "Tool A", "g2"],
      ["C2 · 1C", "PIN", "W03", 2, "Tool B", "pin1"],
      ["C2 · 1C", "PIN", "W04", 2, "Tool B", "pin1"],
      ["C2 · 2C", null, "", null, null, "pin2"],
      ["C2 · 8C", "PIN", "W05", 7, "Tool B", "pin8"],
      ["C2 · 8C", "PIN", "W06", 8, "Tool B", "pin8"],
    ],
    sharedTerminalColumnLabel: "Общая клемма",
    sharedTerminalGroups: [
      { startRow: 0, rowCount: 2, columns: [0, 1, 4, 5], label: "E28 · W01 + W21" },
      { startRow: 3, rowCount: 2, columns: [0, 1, 4, 5], label: "E32 · W27 + W28" },
      { startRow: 5, rowCount: 2, columns: [0, 1, 4, 5], label: "C2 · 1C" },
      { startRow: 8, rowCount: 2, columns: [0, 1, 4, 5], label: "C2 · 8C" },
    ],
  };
}

function assemblyColorTable() {
  return {
    id: "color-card",
    title: "Connector C4",
    columns: [
      { id: "connector", label: "Connector" },
      { id: "cavity", label: "Cavity" },
      { id: "terminal", label: "Terminal" },
      { id: "color", label: "Color" },
    ],
    rows: [
      ["C4", "1", "PIN", "BN"],
      ["C4", "1", "PIN", "WH/BK/RD/BU"],
      ["C4", "2", "PIN", "unknown <color>"],
      ["C4", "3", null, ""],
      ["C4", "4", "PIN", "WH"],
    ],
    sharedTerminalGroups: [{ startRow: 0, rowCount: 2, columns: [0, 1, 2], label: "C4 · 1" }],
    sharedTerminalColumnLabel: "Shared terminal",
    colorSwatches: [["#a0522d"], ["#ffffff", "#000000", "#ff0000", "#0000ff"], null, null, ["#ffffff"]],
  };
}

function reports(revision = "A", status = "approved", parentId) {
  const ids = [...RELEASE_REPORT_IDS, ...(parentId ? ["comparison"] : [])];
  return {
    title: "Harness <A>",
    partNumber: "PN-001",
    revision,
    locale: "en",
    status,
    issues: [diagnostic],
    reports: ids.map((id) => ({
      id,
      title: id,
      issues: [],
      tables:
        id === "assembly"
          ? [{ ...table("../harm"), connectorNodeId: "node", graphicSvg: graphic }, table("second")]
          : [table()],
      ...(id === "marking" ? { labelPages: [label, label] } : {}),
    })),
  };
}

function snapshot(revision = "A", parentId, projectId = "project-unique") {
  const doc = {
    version: 2,
    meta: { title: "Harness <A>", partNumber: "PN-001", revision },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    revisionInfo: {
      projectId,
      ...(parentId ? { parentId } : {}),
      release: {
        id: revision,
        author: "Engineer",
        approvedAt: "2026-12-20T12:00:00.000Z",
        locale: "en",
        checksum: "",
      },
    },
  };
  doc.revisionInfo.release.checksum = createHash("sha256").update(revisionChecksumPayload(doc)).digest("hex");
  return JSON.stringify(doc, null, 2);
}

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

function workingDoc(revision = "A", projectId = "project-unique") {
  return {
    version: 2,
    meta: { title: "Harness <A>", partNumber: "PN-001", revision },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    ...(projectId ? { revisionInfo: { projectId } } : {}),
  };
}

function assetHash() {
  return createHash("sha256").update(SVG, "utf8").digest("hex");
}

async function fixture(t) {
  const project = await realpath(await mkdtemp(path.join(tmpdir(), "harness-production-")));
  t.after(() => rm(project, { recursive: true, force: true }));
  const state = {
    folder: project,
    file: null,
    pdf,
    calls: [],
    trusted(snapshotText, parentText, locale) {
      const {
        revisionInfo: { parentId },
        meta,
      } = JSON.parse(snapshotText);
      assert.equal(locale, "en");
      assert.equal(parentId, parentText ? JSON.parse(parentText).meta.revision : undefined);
      return reports(meta.revision, "approved", parentId);
    },
  };
  const window = { isDestroyed: () => false };
  const owner = "owner";
  const pickers = {
    pickOpen: async () => null,
    pickSave: async () => null,
    pickFolder: async () => null,
  };
  const fileService = createFileService(pickers);
  fileService.registerOwner(owner);
  const service = createProductionService({
    fileService,
    showSaveDialog(_window, options) {
      state.calls.push(options);
      return { canceled: !state.file, filePath: state.file };
    },
    async renderPdf(_window, request) {
      state.calls.push(request.reportId);
      return typeof state.pdf === "function" ? state.pdf(request) : state.pdf;
    },
    buildTrustedReleaseReports(...args) {
      return state.trusted(...args);
    },
  });
  const openBound = async (bytes, name = "drawing.hdraw") => {
    const file = path.join(project, name);
    if (bytes instanceof Uint8Array) await writeFile(file, bytes);
    else await writeFile(file, bytes);
    const entry = await fileService.prepareOpen(file);
    const opened = fileService.grantOpen(owner, entry);
    const read = await fileService.invoke(owner, "read", opened.token.token);
    assert.equal(read.ok, true, JSON.stringify(read));
    const bound = await fileService.invoke(owner, "bind", opened.token.token, read.value.revision);
    assert.equal(bound.ok, true, JSON.stringify(bound));
    return { file, token: opened.token.token, snapshot: read.value };
  };
  return { project, state, window, owner, service, fileService, openBound };
}

async function archive(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const entries = new Map();
      zip.on("error", reject);
      zip.on("end", () => resolve(entries));
      zip.on("entry", (entry) => {
        zip.openReadStream(entry, (error, stream) => {
          if (error) return reject(error);
          const chunks = [];
          stream.on("data", (chunk) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            entries.set(entry.fileName, Buffer.concat(chunks).toString("utf8"));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

function xml(source) {
  return new DOMParser({
    onError: (_level, message) => {
      throw new Error(message);
    },
  }).parseFromString(source, "application/xml");
}

test("canonical checksum is stable across object key ordering, preserves arrays and covers all fields except checksum", () => {
  assert.equal(canonicalJson({ b: 2, a: [{ z: 1, a: 2 }] }), '{"a":[{"a":2,"z":1}],"b":2}');
  const raw = JSON.parse(snapshot());
  const payload = revisionChecksumPayload(raw);
  raw.revisionInfo.release.checksum = "ignored";
  assert.equal(revisionChecksumPayload(raw), payload);
  assert.equal(raw.revisionInfo.release.checksum, "ignored");
  raw.meta.title += " changed";
  assert.notEqual(revisionChecksumPayload(raw), payload);
  for (const id of ["..", "../A", "A/child", "A\\child", "A.", "A ", "A:"])
    assert.equal(validRevisionId(id), false);
});

test("all table exports retain metadata, UTF8, numeric cells, valid XML, and inert formula-looking strings", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const data = reports("A", "draft");
  const csv = path.join(project, "data.csv");
  state.file = csv;
  assert.equal(
    await service.exportReport(owner, window, { data, format: "csv", reportId: "assembly" }),
    "done",
  );
  const contents = await readFile(csv, "utf8");
  assert.ok(contents.startsWith("\ufeff"));
  assert.ok(contents.includes("Status;Draft"));
  assert.ok(contents.includes("Missing <material>"));
  assert.equal(contents.split("Text;Number").length, 3);
  assert.ok(contents.includes("'=1+1;12.5"));
  assert.ok(contents.includes("'-danger;-3"));
  assert.ok(contents.includes('"hello; ""world""\nmore";'));
  const xlsx = path.join(project, "data.xlsx");
  state.file = xlsx;
  await service.exportReport(owner, window, { data, format: "xlsx", reportId: "assembly" });
  const entries = await archive(xlsx);
  for (const contents of entries.values()) xml(contents);
  assert.ok(!entries.has("xl/styles.xml"));
  assert.ok(!entries.get("xl/_rels/workbook.xml.rels").includes("styles.xml"));
  assert.ok(!entries.get("[Content_Types].xml").includes("styles.xml"));
  const workbook = xml(entries.get("xl/workbook.xml"));
  const sheets = [...Array.from(workbook.getElementsByTagName("sheet"))];
  assert.equal(sheets.length, 3);
  assert.equal(new Set(sheets.map((entry) => entry.getAttribute("name"))).size, 3);
  assert.ok(entries.get("xl/worksheets/sheet1.xml").includes("Draft"));
  assert.ok(
    entries
      .get("xl/worksheets/sheet2.xml")
      .includes('<c r="A4" t="inlineStr"><is><t xml:space="preserve">=1+1</t>'),
  );
  assert.ok(entries.get("xl/worksheets/sheet2.xml").includes('<c r="B4"><v>12.5</v></c>'));
  assert.ok(!entries.get("xl/worksheets/sheet2.xml").includes("<f>"));
});

test("assembly color samples share one cell with the original code in PDF and Excel, and CSV remains plain", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const data = reports("A", "draft");
  const colorTable = assemblyColorTable();
  const report = data.reports.find(({ id }) => id === "assembly");
  report.tables = [colorTable, table("legacy")];
  const original = structuredClone(data);
  assert.equal(validateProductionData(data), data);

  state.file = path.join(project, "card.csv");
  assert.equal(
    await service.exportReport(owner, window, { data, format: "csv", reportId: "assembly" }),
    "done",
  );
  const csv = await readFile(state.file, "utf8");
  assert.ok(
    csv.includes(
      [
        "Connector;Cavity;Terminal;Color;Shared terminal",
        "C4;1;PIN;BN;C4 · 1",
        "C4;1;PIN;WH/BK/RD/BU;C4 · 1",
        "C4;2;PIN;unknown <color>;",
        "C4;3;;;",
        "C4;4;PIN;WH;",
      ].join("\r\n"),
    ),
  );
  assert.ok(!csv.includes("█"));
  assert.ok(!csv.includes("#a0522d"));

  state.file = path.join(project, "card.xlsx");
  assert.equal(
    await service.exportReport(owner, window, { data, format: "xlsx", reportId: "assembly" }),
    "done",
  );
  const entries = await archive(state.file);
  for (const contents of entries.values()) xml(contents);
  assert.ok(entries.get("[Content_Types].xml").includes('PartName="/xl/styles.xml"'));
  assert.ok(entries.get("xl/_rels/workbook.xml.rels").includes('/styles" Target="styles.xml"'));
  const styles = xml(entries.get("xl/styles.xml"));
  const cellStyle = styles.getElementsByTagName("cellXfs").item(0).getElementsByTagName("xf").item(1);
  assert.equal(cellStyle.getElementsByTagName("alignment").item(0).getAttribute("wrapText"), "1");
  assert.equal(cellStyle.getAttribute("applyAlignment"), "1");
  assert.equal(
    styles
      .getElementsByTagName("fill")
      .item(Number(cellStyle.getAttribute("fillId")))
      .getElementsByTagName("fgColor")
      .item(0)
      .getAttribute("rgb"),
    "FFF2F2F2",
  );
  const sheet = xml(entries.get("xl/worksheets/sheet2.xml"));
  const swatchColumn = sheet.getElementsByTagName("col").item(0);
  assert.equal(swatchColumn.getAttribute("min"), "4");
  assert.equal(swatchColumn.getAttribute("max"), "4");
  assert.ok(Number(swatchColumn.getAttribute("width")) >= 16);
  const cells = new Map(
    Array.from(sheet.getElementsByTagName("c"), (entry) => [entry.getAttribute("r"), entry]),
  );
  for (const [address, colors, code] of [
    ["D4", ["FFA0522D"], "BN"],
    ["D5", ["FFFFFFFF", "FF000000", "FFFF0000", "FF0000FF"], "WH/BK/RD/BU"],
    ["D8", ["FFFFFFFF"], "WH"],
  ]) {
    const colored = cells.get(address);
    assert.equal(colored.getAttribute("s"), "1");
    assert.equal(colored.getAttribute("t"), "inlineStr");
    const runs = Array.from(colored.getElementsByTagName("r"));
    assert.deepEqual(
      runs.slice(0, -1).map((run) => run.getElementsByTagName("color").item(0).getAttribute("rgb")),
      colors,
    );
    assert.ok(runs.slice(0, -1).every((run) => run.textContent === "██"));
    assert.equal(runs.at(-1).textContent, `\n${code}`);
    assert.ok(Number(colored.parentNode.getAttribute("ht")) >= 30);
  }
  assert.equal(cells.get("D6").hasAttribute("s"), false);
  assert.equal(cells.get("D6").textContent, "unknown <color>");
  assert.equal(cells.get("D7").hasAttribute("s"), false);
  assert.equal(cells.get("D7").textContent, "");
  assert.deepEqual(
    Array.from(sheet.getElementsByTagName("mergeCell"), (entry) => entry.getAttribute("ref")),
    ["A4:A5", "B4:B5", "C4:C5"],
  );
  assert.ok(!entries.get("xl/worksheets/sheet3.xml").includes("<rPr>"));
  assert.ok(!entries.get("xl/worksheets/sheet3.xml").includes("<cols>"));

  const html = productionPdfDocument(data, "assembly");
  assert.ok(html.includes('rowspan="2"'));
  assert.ok(
    html.includes(
      '<td><span class="wire-color-swatch"><span style="background-color:#a0522d"></span></span><br>BN</td>',
    ),
  );
  assert.ok(
    html.includes(
      '<tr><td><span class="wire-color-swatch"><span style="background-color:#ffffff"></span><span style="background-color:#000000"></span><span style="background-color:#ff0000"></span><span style="background-color:#0000ff"></span></span><br>WH/BK/RD/BU</td></tr>',
    ),
  );
  assert.ok(html.includes("<td>unknown &lt;color&gt;</td>"));
  assert.equal((html.match(/class="wire-color-swatch"/g) ?? []).length, 3);
  assert.ok(html.includes("print-color-adjust: exact"));
  assert.ok(!productionPdfDocument(data, "bom").includes('class="wire-color-swatch"'));
  assert.deepEqual(data, original);

  // The export service forwards the validated data to the PDF renderer.
  state.pdf = ({ data: requestData, reportId }) => {
    assert.equal(productionPdfDocument(requestData, reportId), html);
    return pdf;
  };
  state.file = path.join(project, "card.pdf");
  assert.equal(
    await service.exportReport(owner, window, { data, format: "pdf", reportId: "assembly" }),
    "done",
  );
  assert.deepEqual(await readFile(state.file), pdf);

  // An all-null optional array has no swatch styling even if supplied.
  colorTable.colorSwatches = colorTable.rows.map(() => null);
  state.file = path.join(project, "plain.xlsx");
  await service.exportReport(owner, window, { data, format: "xlsx", reportId: "assembly" });
  assert.ok(!(await archive(state.file)).has("xl/styles.xml"));
});

test("native export rejects malformed swatch metadata and accepts legacy reports without it", () => {
  assert.doesNotThrow(() => validateProductionData(reports()));
  const invalid = (mutate) => {
    const data = reports();
    const assembly = data.reports.find(({ id }) => id === "assembly");
    const card = assemblyColorTable();
    assembly.tables = [card];
    mutate(data, card);
    assert.throws(() => validateProductionData(data), /Invalid production report data/);
  };
  for (const metadata of [null, {}, "red", [], [null]]) {
    invalid((_data, card) => {
      card.colorSwatches = metadata;
    });
  }
  for (const entry of [
    undefined,
    "#ff0000",
    [],
    [1],
    [null],
    ["red"],
    ["#fff"],
    ["#FF0000"],
    ["#ff0000\n"],
    ['#ff0000" onload="bad'],
    Array(5).fill("#a0522d"),
    Array(1),
  ]) {
    invalid((_data, card) => {
      card.colorSwatches[0] = entry;
    });
  }
  invalid((_data, card) => {
    delete card.colorSwatches[0];
  });
  invalid((_data, card) => {
    card.columns[3].id = "missing-color";
  });
  invalid((_data, card) => {
    card.columns[2].id = "color";
    card.sharedTerminalGroups[0].columns = [0, 1];
  });
  for (const value of ["", " ", null, 123]) {
    invalid((_data, card) => {
      card.rows[0][3] = value;
    });
  }
  invalid((data, card) => {
    data.reports.find(({ id }) => id === "bom").tables = [
      { ...card, sharedTerminalGroups: undefined, sharedTerminalColumnLabel: undefined },
    ];
  });
});

test("shared terminals merge physical contact cells while preserving every wire in PDF, XLSX and CSV", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const data = reports("A", "draft");
  const shared = sharedTerminalTable();
  const singleton = {
    ...table("singleton"),
    title: "Single terminals",
    sharedTerminalColumnLabel: shared.sharedTerminalColumnLabel,
  };
  const legacy = { ...table("legacy"), title: "Earlier report" };
  const crimp = data.reports.find(({ id }) => id === "crimp");
  crimp.tables = [shared, singleton, legacy];
  const original = structuredClone(data);
  assert.equal(validateProductionData(data), data);

  const csv = path.join(project, "groups.csv");
  state.file = csv;
  await service.exportReport(owner, window, { data, format: "csv", reportId: "crimp" });
  const contents = await readFile(csv, "utf8");
  assert.ok(
    contents.includes(
      [
        "Physical terminals",
        "Contact;Terminal;Wire;Strip;Tool;Contact ID;Общая клемма",
        "E28;RING;W01;3;Tool A;g1;E28 · W01 + W21",
        "E28;RING;W21;4;Tool A;g1;E28 · W01 + W21",
        "E28;RING;W07;5;Tool A;c7;",
        "E32;RING;W27;3;Tool A;g2;E32 · W27 + W28",
        "E32;RING;W28;6;Tool A;g2;E32 · W27 + W28",
        "C2 · 1C;PIN;W03;2;Tool B;pin1;C2 · 1C",
        "C2 · 1C;PIN;W04;2;Tool B;pin1;C2 · 1C",
        "C2 · 2C;;;;;pin2;",
        "C2 · 8C;PIN;W05;7;Tool B;pin8;C2 · 8C",
        "C2 · 8C;PIN;W06;8;Tool B;pin8;C2 · 8C",
      ].join("\r\n"),
    ),
  );
  assert.ok(contents.includes("Single terminals\r\nText;Number;Общая клемма\r\n'=1+1;12.5;\r\n"));
  assert.ok(contents.includes("Earlier report\r\nText;Number\r\n'=1+1;12.5\r\n"));

  const xlsx = path.join(project, "groups.xlsx");
  state.file = xlsx;
  await service.exportReport(owner, window, { data, format: "xlsx", reportId: "crimp" });
  const files = await archive(xlsx);
  const worksheet = xml(files.get("xl/worksheets/sheet2.xml"));
  const mergeCells = worksheet.getElementsByTagName("mergeCells").item(0);
  assert.equal(mergeCells.previousSibling.nodeName, "sheetData");
  assert.equal(mergeCells.getAttribute("count"), "16");
  assert.deepEqual(
    Array.from(mergeCells.getElementsByTagName("mergeCell"), (entry) => entry.getAttribute("ref")),
    [
      "A4:A5",
      "B4:B5",
      "E4:E5",
      "F4:F5",
      "A7:A8",
      "B7:B8",
      "E7:E8",
      "F7:F8",
      "A9:A10",
      "B9:B10",
      "E9:E10",
      "F9:F10",
      "A12:A13",
      "B12:B13",
      "E12:E13",
      "F12:F13",
    ],
  );
  const bodyRows = Array.from(worksheet.getElementsByTagName("row")).slice(3);
  assert.equal(bodyRows.length, shared.rows.length);
  assert.deepEqual(
    bodyRows.map((row) =>
      Object.fromEntries(
        Array.from(row.getElementsByTagName("c"), (entry) => [entry.getAttribute("r"), entry.textContent]),
      ),
    ),
    [
      { A4: "E28", B4: "RING", C4: "W01", D4: "3", E4: "Tool A", F4: "g1" },
      { C5: "W21", D5: "4" },
      { A6: "E28", B6: "RING", C6: "W07", D6: "5", E6: "Tool A", F6: "c7" },
      { A7: "E32", B7: "RING", C7: "W27", D7: "3", E7: "Tool A", F7: "g2" },
      { C8: "W28", D8: "6" },
      { A9: "C2 · 1C", B9: "PIN", C9: "W03", D9: "2", E9: "Tool B", F9: "pin1" },
      { C10: "W04", D10: "2" },
      { A11: "C2 · 2C", C11: "", F11: "pin2" },
      { A12: "C2 · 8C", B12: "PIN", C12: "W05", D12: "7", E12: "Tool B", F12: "pin8" },
      { C13: "W06", D13: "8" },
    ],
  );
  for (const index of [1, 3, 4])
    assert.ok(!files.get(`xl/worksheets/sheet${index}.xml`).includes("mergeCells"));

  const html = productionPdfDocument(data, "crimp");
  assert.equal((html.match(/rowspan="2"/g) ?? []).length, 16);
  assert.ok(
    html.includes(
      '<tr><td rowspan="2">E28</td><td rowspan="2">RING</td><td>W01</td><td>3</td><td rowspan="2">Tool A</td><td rowspan="2">g1</td></tr><tr><td>W21</td><td>4</td></tr>',
    ),
  );
  assert.ok(
    html.includes("<tr><td>E28</td><td>RING</td><td>W07</td><td>5</td><td>Tool A</td><td>c7</td></tr>"),
  );
  assert.ok(html.includes("<tr><td>C2 · 2C</td><td></td><td></td><td></td><td></td><td>pin2</td></tr>"));
  assert.ok(!productionPdfDocument(data, "bom").includes("rowspan="));
  assert.deepEqual(data, original);
});

test("shared terminal projection accounts for hidden first members, singleton results and distinct groups", () => {
  const source = sharedTerminalTable();
  const projected = projectProductionRows(source, [1, 2, 4, 5, 6, 9]);
  assert.deepEqual(
    projected.map(({ rowIndex }) => rowIndex),
    [1, 2, 4, 5, 6, 9],
  );
  assert.deepEqual(projected[0].cells, [
    { column: 0, value: "E28", rowSpan: 1 },
    { column: 1, value: "RING", rowSpan: 1 },
    { column: 2, value: "W21", rowSpan: 1 },
    { column: 3, value: 4, rowSpan: 1 },
    { column: 4, value: "Tool A", rowSpan: 1 },
    { column: 5, value: "g1", rowSpan: 1 },
  ]);
  assert.deepEqual(
    projected[3].cells.map(({ rowSpan }) => rowSpan),
    [2, 2, 1, 1, 2, 2],
  );
  assert.deepEqual(projected[4].cells, [
    { column: 2, value: "W04", rowSpan: 1 },
    { column: 3, value: 2, rowSpan: 1 },
  ]);
  assert.equal(projected[5].cells[0].value, "C2 · 8C");
  assert.deepEqual(projectProductionRows(source, []), []);
  assert.deepEqual(projectProductionRows(table(), [2]), [
    {
      rowIndex: 2,
      cells: [
        { column: 0, value: "-danger", rowSpan: 1 },
        { column: 1, value: -3, rowSpan: 1 },
      ],
    },
  ]);
});

test("native production validation rejects invalid shared terminal metadata", () => {
  const data = reports();
  assert.equal(validateProductionData(data), data);
  const crimp = data.reports.find(({ id }) => id === "crimp");
  crimp.tables = [sharedTerminalTable()];
  assert.equal(validateProductionData(data), data);
  for (const modify of [
    (table) => {
      delete table.sharedTerminalColumnLabel;
    },
    (table) => {
      table.sharedTerminalColumnLabel = 7;
    },
    (table) => {
      table.sharedTerminalGroups = null;
    },
    (table) => {
      table.sharedTerminalGroups[0] = null;
    },
    (table) => {
      table.sharedTerminalGroups[0].startRow = -1;
    },
    (table) => {
      table.sharedTerminalGroups[0].startRow = 0.5;
    },
    (table) => {
      table.sharedTerminalGroups[0].rowCount = 1;
    },
    (table) => {
      table.sharedTerminalGroups[0].rowCount = 100;
    },
    (table) => {
      table.sharedTerminalGroups[0].label = "";
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = [];
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = [0, 0];
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = [6];
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = [-1];
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = ["0"];
    },
    (table) => {
      table.sharedTerminalGroups[0].columns = [2];
    },
    (table) => {
      table.sharedTerminalGroups[1].startRow = 1;
    },
    (table) => {
      table.sharedTerminalGroups.reverse();
    },
    (table) => {
      table.rows[1][1] = "Different terminal";
    },
  ]) {
    const invalid = structuredClone(data);
    modify(invalid.reports.find(({ id }) => id === "crimp").tables[0]);
    assert.throws(() => validateProductionData(invalid), /Invalid production report data/);
  }
  data.reports.find(({ id }) => id === "bom").tables = [sharedTerminalTable()];
  assert.throws(() => validateProductionData(data), /Invalid production report data/);
});

test("shared terminals require stable physical identities and may not merge equal per-wire values", () => {
  for (const [reportId, identityIds] of [
    ["crimp", ["contactId"]],
    ["assembly", ["connector", "cavity"]],
  ]) {
    const data = reports();
    const report = data.reports.find(({ id }) => id === reportId);
    const individualIds = ["wireId", "wireLabel", "destination", "color", "section"];
    if (reportId === "crimp") individualIds.push("stripMm");
    const ids = [...identityIds, "terminal", ...individualIds];
    const values = ids.map((id) => (id === "stripMm" ? 3 : `${id}-value`));
    const source = {
      id: "groups",
      title: reportId,
      columns: ids.map((id) => ({ id, label: id })),
      rows: [values.slice(), values.slice()],
      sharedTerminalColumnLabel: "Shared terminal",
      // Only the terminal cell is merged, but the physical identity must still agree.
      sharedTerminalGroups: [{ startRow: 0, rowCount: 2, columns: [identityIds.length], label: "group" }],
    };
    report.tables = [source];
    assert.equal(validateProductionData(data), data);
    assert.equal((productionPdfDocument(data, reportId).match(/rowspan="2"/g) ?? []).length, 1);
    const invalid = (modify) => {
      report.tables = [structuredClone(source)];
      modify(report.tables[0]);
      assert.throws(() => validateProductionData(data), /Invalid production report data/);
    };
    for (const id of individualIds) {
      invalid((table) => {
        table.sharedTerminalGroups[0].columns.push(ids.indexOf(id));
      });
    }
    for (const id of identityIds) {
      const index = ids.indexOf(id);
      invalid((table) => {
        table.rows[1][index] = "different physical identity";
      });
      invalid((table) => {
        table.rows[0][index] = table.rows[1][index] = "";
      });
      invalid((table) => {
        table.rows[0][index] = table.rows[1][index] = null;
      });
      invalid((table) => {
        table.columns[index].id = "missingIdentity";
      });
      invalid((table) => {
        table.columns.at(-1).id = id;
      });
    }
  }
});

test("SVG export retains separate physical sheets with metadata, and PDF uses structured escaped content", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const data = reports("A", "draft");
  const zip = path.join(project, "labels.zip");
  state.file = zip;
  assert.equal(
    await service.exportReport(owner, window, { data, format: "svg", reportId: "marking" }),
    "done",
  );
  const files = await archive(zip);
  assert.deepEqual([...files.keys()], ["marking-draft-001.svg", "marking-draft-002.svg"]);
  for (const source of files.values()) {
    const doc = xml(source);
    assert.equal(doc.documentElement.getAttribute("width"), "101.6mm");
    assert.equal(doc.documentElement.getAttribute("height"), "50.8mm");
    assert.ok(doc.getElementsByTagName("desc").item(0).textContent.includes("Draft"));
    assert.ok(Array.from(doc.getElementsByTagName("text")).some((entry) => entry.textContent === "Draft"));
  }
  const html = productionPdfDocument(data, "marking");
  assert.ok(html.includes("@page label1 { size: 101.6mm 50.8mm; margin: 0; }"));
  assert.ok(html.includes("@page label2 { size: 101.6mm 50.8mm; margin: 0; }"));
  assert.equal(html.split('class="paper label').length - 1, 2);
  assert.ok(html.includes("@page labelSummary { size: 101.6mm 50.8mm;"));
  assert.ok(html.includes('<article class="label-summary">'));
  assert.ok(html.includes("Status: Draft"));
  assert.ok(html.includes("Missing &lt;material&gt;"));
  for (const [, embedded] of html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)) {
    const svg = Buffer.from(embedded, "base64").toString("utf8");
    assert.ok(svg.includes('class="draft-watermark"'));
  }
  const approved = productionPdfDocument(reports(), "marking");
  assert.ok(!approved.includes("label-summary"));
  assert.equal(approved.split('class="paper label').length - 1, 2);
  for (const [, embedded] of approved.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)) {
    assert.ok(!Buffer.from(embedded, "base64").toString("utf8").includes('class="draft-watermark"'));
  }
  const assembly = productionPdfDocument(data, "assembly");
  assert.ok(assembly.includes("&lt;danger&gt;"));
  assert.ok(assembly.includes("&lt;material&gt;"));
  assert.ok(assembly.includes("data:image/svg+xml;base64,"));
  state.file = path.join(project, "report.pdf");
  assert.equal(
    await service.exportReport(owner, window, { data, format: "pdf", reportId: "assembly" }),
    "done",
  );
  assert.deepEqual(await readFile(state.file), pdf);
});

test("draft label watermarks use a free margin or overlay marginless sheets without altering label geometry", () => {
  const serializer = new XMLSerializer();
  for (const margin of [8, 0]) {
    const page = {
      ...label,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="101.6mm" height="50.8mm" viewBox="0 0 101.6 50.8"><g transform="translate(${margin} ${margin})"><rect x="0.1" y="0.1" width="50" height="15" fill="white"/><text x="1" y="3.5" font-size="2.5" textLength="8" lengthAdjust="spacingAndGlyphs">Wire A1</text></g></svg>`,
    };
    const original = xml(page.svg);
    const originalGroup = serializer.serializeToString(original.getElementsByTagName("g").item(0));
    for (const [locale, status] of [
      ["en", "Draft"],
      ["it", "Bozza"],
      ["ru", "Черновик"],
    ]) {
      const data = { ...reports("A", "draft"), locale };
      const marking = data.reports.find(({ id }) => id === "marking");
      const output = xml(productionLabelSvg(data, marking, page));
      const watermark = Array.from(output.getElementsByTagName("text")).find(
        (entry) => entry.getAttribute("class") === "draft-watermark",
      );
      assert.equal(watermark.textContent, status);
      assert.equal(Number(watermark.getAttribute("x")), page.widthMm / 2);
      assert.equal(Number(watermark.getAttribute("y")), margin ? margin / 2 : page.heightMm / 2);
      assert.equal(Number(watermark.getAttribute("fill-opacity")), margin ? 0.7 : 0.2);
      assert.equal(
        output.documentElement.getAttribute("width"),
        original.documentElement.getAttribute("width"),
      );
      assert.equal(
        output.documentElement.getAttribute("height"),
        original.documentElement.getAttribute("height"),
      );
      assert.equal(
        output.documentElement.getAttribute("viewBox"),
        original.documentElement.getAttribute("viewBox"),
      );
      assert.equal(serializer.serializeToString(output.getElementsByTagName("g").item(0)), originalGroup);
      const approved = xml(productionLabelSvg({ ...data, status: "approved" }, marking, page));
      assert.equal(approved.getElementsByTagName("text").length, 1);
      assert.equal(serializer.serializeToString(approved.getElementsByTagName("g").item(0)), originalGroup);
    }
  }
});

test("invalid markup, physical-size mismatch, report identifiers and destinations cannot escape the structured export", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  for (const source of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/image"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///x">]><svg xmlns="http://www.w3.org/2000/svg"/>',
  ]) {
    const data = reports();
    data.reports.at(-1).tables[0].graphicSvg = source;
    assert.throws(() => validateProductionData(data));
  }
  const wrong = reports();
  wrong.reports.find(({ id }) => id === "marking").labelPages[0] = { ...label, widthMm: 99 };
  assert.throws(() => validateProductionData(wrong), /Invalid production report/);
  await assert.rejects(
    service.exportReport(owner, window, { data: reports(), format: "csv", reportId: "../evil" }),
    /Unknown production report/,
  );
  state.file = path.join(project, "harness.json");
  await writeFile(state.file, "untouched");
  await assert.rejects(
    service.exportReport(owner, window, { data: reports(), format: "csv" }),
    /Invalid production export destination/,
  );
  assert.equal(await readFile(state.file, "utf8"), "untouched");
});

test("publish appends a revision to the same linked hdraw without writing reports", async (t) => {
  const { project, state, window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("A"), {
    revisions: [{ id: "A", text: snapshot("A") }],
    assets: { [assetHash()]: SVG },
  });
  const before = await unpackDrawingArchive(initial);
  const { file, snapshot: bound } = await openBound(initial);
  const result = await service.publish(owner, window, {
    snapshotText: snapshot("B", "A"),
    data: reports("B", "approved", "A"),
    expectedRevision: bound.revision,
  });
  assert.equal(result.revisionId, "B");
  assert.equal(result.checksum, JSON.parse(snapshot("B", "A")).revisionInfo.release.checksum);
  assert.match(result.fileRevision, /^[a-f0-9]{64}$/);
  assert.equal(result.fileName, "drawing.hdraw");
  assert.doesNotMatch(result.fileRevision, /^missing$/);
  assert.deepEqual(await readdir(project), ["drawing.hdraw"]);
  assert.deepEqual(state.calls, []);
  const bytes = await readFile(file);
  const after = await unpackDrawingArchive(bytes);
  assert.deepEqual(after.document, before.document);
  assert.deepEqual(
    after.revisions.map(({ id }) => id),
    ["A", "B"],
  );
  const oldA = before.revisions.find(({ id }) => id === "A");
  const newA = after.revisions.find(({ id }) => id === "A");
  assert.deepEqual(newA.bytes, oldA.bytes);
  assert.equal(newA.sha256, oldA.sha256);
  assert.deepEqual(after.assets, { [assetHash()]: SVG });
  assert.deepEqual(
    after.manifest.revisions.map(({ id }) => id),
    ["A", "B"],
  );
  const newB = after.revisions.find(({ id }) => id === "B");
  assert.equal(newB.checksum, result.checksum);
  assert.deepEqual(JSON.parse(after.revisions[1].text).revisionInfo.projectId, "project-unique");
});

test("browse returns hydrated revisions from the linked archive and filters foreign projects", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("B"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  await openBound(initial);
  const result = await service.browse(owner, window);
  assert.equal(result.entries.length, 1);
  const entry = result.entries[0];
  assert.equal(entry.name, "Rev-A");
  assert.equal(typeof entry.token, "string");
  assert.deepEqual(JSON.parse(entry.text), JSON.parse(snapshot("A")));
  assert.equal("projectToken" in result, false);
  assert.equal((await service.browse(owner, window, "project-unique")).entries.length, 1);
  await assert.rejects(service.browse(owner, window, "different"), /Different project identifier/);
});

test("publish rejects duplicate, missing parent, root, foreign project and tampered snapshots without changing the file", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("A"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  const { file, snapshot: bound } = await openBound(initial);
  const request = (snapshotText, data, expectedRevision = bound.revision) => ({
    snapshotText,
    data,
    expectedRevision,
  });
  await assert.rejects(
    service.publish(owner, window, request(snapshot("A"), reports("A"))),
    /Revision already exists/,
  );
  await assert.rejects(
    service.publish(owner, window, request(snapshot("B", "missing"), reports("B", "approved", "missing"))),
    /parent revision is missing/,
  );
  await assert.rejects(
    service.publish(owner, window, request(snapshot("B"), reports("B"))),
    /already contains approved revisions/,
  );
  await assert.rejects(
    service.publish(owner, window, request(snapshot("B", "A", "different"), reports("B", "approved", "A"))),
    /Different project identifier/,
  );
  await assert.rejects(
    service.publish(
      owner,
      window,
      request(snapshot("B", "A").replace("PN-001", "bad"), reports("B", "approved", "A")),
    ),
    /checksum mismatch/,
  );
  await assert.rejects(
    service.publish(
      owner,
      window,
      request(snapshot("B", "A"), { ...reports("B", "approved", "A"), revision: "Z" }),
    ),
    /does not match/,
  );
  await assert.rejects(
    service.publish(
      owner,
      window,
      request(snapshot("B", "A"), {
        ...reports("B", "approved", "A"),
        issues: [{ ...diagnostic, blocking: true }],
      }),
    ),
    /blocking/,
  );
  assert.deepEqual(await readFile(file), Buffer.from(initial));
});

test("trusted release reports cannot be forged or suppress blocking issues", async (t) => {
  const { state, window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("A"));
  const { file, snapshot: bound } = await openBound(initial);
  const proposed = reports();
  proposed.reports[0].tables[0].rows = [["FORGED ROW", 9999]];
  const canonical = state.trusted;
  let trustedArgs;
  state.trusted = (...args) => {
    trustedArgs = args;
    return { ...canonical(...args), issues: [{ ...diagnostic, blocking: true }] };
  };
  const request = {
    snapshotText: snapshot(),
    data: proposed,
    expectedRevision: bound.revision,
  };
  await assert.rejects(service.publish(owner, window, request), /blocking/);
  assert.deepEqual(await readFile(file), Buffer.from(initial));
  state.trusted = (...args) => {
    const data = canonical(...args);
    data.reports.pop();
    return data;
  };
  await assert.rejects(service.publish(owner, window, request), /does not match/);
  assert.deepEqual(await readFile(file), Buffer.from(initial));
  state.trusted = (...args) => {
    trustedArgs = args;
    return canonical(...args);
  };
  const published = await service.publish(owner, window, request);
  assert.equal(published.revisionId, "A");
  assert.deepEqual(trustedArgs, [snapshot(), undefined, "en"]);
  assert.deepEqual(state.calls, []);
  const after = await unpackDrawingArchive(await readFile(file));
  assert.deepEqual(JSON.parse(after.revisions[0].text), JSON.parse(snapshot()));
  assert.ok(!after.revisions[0].text.includes("FORGED ROW"));
});

test("external changes and concurrent publication become stale without losing revisions or overwriting", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("A"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  const { file, snapshot: bound } = await openBound(initial);
  const first = await service.publish(owner, window, {
    snapshotText: snapshot("B", "A"),
    data: reports("B", "approved", "A"),
    expectedRevision: bound.revision,
  });
  const external = await packDrawingArchive(workingDoc("Z"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  await writeFile(file, external);
  await assert.rejects(
    service.publish(owner, window, {
      snapshotText: snapshot("C", "B"),
      data: reports("C", "approved", "B"),
      expectedRevision: first.fileRevision,
    }),
    { code: "stale" },
  );
  assert.deepEqual(await readFile(file), Buffer.from(external));

  const concurrent = await fixture(t);
  const concurrentInitial = await packDrawingArchive(workingDoc("A"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  const concurrentBound = await concurrent.openBound(concurrentInitial);
  const outcomes = await Promise.allSettled([
    concurrent.service.publish(concurrent.owner, concurrent.window, {
      snapshotText: snapshot("B", "A"),
      data: reports("B", "approved", "A"),
      expectedRevision: concurrentBound.snapshot.revision,
    }),
    concurrent.service.publish(concurrent.owner, concurrent.window, {
      snapshotText: snapshot("C", "A"),
      data: reports("C", "approved", "A"),
      expectedRevision: concurrentBound.snapshot.revision,
    }),
  ]);
  const fulfilled = outcomes.filter((outcome) => outcome.status === "fulfilled");
  const rejected = outcomes.filter((outcome) => outcome.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, "stale");
  const after = await unpackDrawingArchive(await readFile(concurrentBound.file));
  const ids = after.revisions.map(({ id }) => id);
  assert.equal(ids.length, 2);
  assert.ok(ids.includes("A"));
  assert.ok(ids.includes(fulfilled[0].value.revisionId));
  const originalA = (await unpackDrawingArchive(concurrentInitial)).revisions[0].bytes;
  assert.deepEqual(after.revisions.find(({ id }) => id === "A").bytes, originalA);
});

test("revision tokens are owner-scoped and tied to the checked archive content", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const initial = await packDrawingArchive(workingDoc("B"), {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  const { file } = await openBound(initial);
  const { entries } = await service.browse(owner, window);
  const entry = entries[0];
  const opened = await service.openRevision(owner, entry.token);
  assert.equal(opened.path, file);
  assert.equal(opened.revision, "A");
  assert.equal(opened.name, "drawing.hdraw");
  assert.match(opened.digest, /^[a-f0-9]{64}$/);
  const stranger = Symbol("stranger");
  await assert.rejects(service.openRevision(stranger, entry.token), /Unauthorized/);
  await assert.rejects(
    service.publish(stranger, window, {
      snapshotText: snapshot(),
      data: reports(),
      expectedRevision: "a".repeat(64),
    }),
    /No linked drawing file/,
  );
  const replacement = JSON.parse(snapshot("A"));
  replacement.meta.title = "Substituted";
  replacement.revisionInfo.release.checksum = createHash("sha256")
    .update(revisionChecksumPayload(replacement))
    .digest("hex");
  const swapped = await packDrawingArchive(workingDoc("B"), {
    revisions: [{ id: "A", text: JSON.stringify(replacement) }],
  });
  await writeFile(file, swapped);
  await assert.rejects(service.openRevision(owner, entry.token), /changed in the drawing archive/);
  const missing = await packDrawingArchive(workingDoc("B"));
  await writeFile(file, missing);
  await assert.rejects(service.openRevision(owner, entry.token), /missing from the drawing archive/);
  service.revokeOwner(owner);
  await assert.rejects(service.openRevision(owner, entry.token), /Unauthorized/);
});

test("protected archives, non-archive files and unbound tabs refuse production mutations", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const approvedDoc = JSON.parse(snapshot("A"));
  const approved = await packDrawingArchive(approvedDoc);
  const protectedFile = await openBound(approved);
  const before = await readFile(protectedFile.file);
  await assert.rejects(
    service.publish(owner, window, {
      snapshotText: snapshot("B", "A"),
      data: reports("B", "approved", "A"),
      expectedRevision: protectedFile.snapshot.revision,
    }),
    { code: "permission" },
  );
  assert.deepEqual(await readFile(protectedFile.file), before);

  const second = await fixture(t);
  const jsonPath = path.join(second.project, "legacy.json");
  await writeFile(jsonPath, JSON.stringify({ version: 2, meta: { title: "JSON" } }));
  const entry = await second.fileService.prepareOpen(jsonPath);
  const opened = second.fileService.grantOpen(second.owner, entry);
  const read = await second.fileService.invoke(second.owner, "read", opened.token.token);
  await second.fileService.invoke(second.owner, "bind", opened.token.token, read.value.revision);
  await assert.rejects(second.service.browse(second.owner, second.window), /not a \.hdraw/);
  await assert.rejects(
    second.service.publish(second.owner, second.window, {
      snapshotText: snapshot(),
      data: reports(),
      expectedRevision: read.value.revision,
    }),
    /not a \.hdraw/,
  );

  const unbound = await fixture(t);
  await assert.rejects(unbound.service.browse(unbound.owner, unbound.window), /No linked drawing file/);
  await assert.rejects(
    unbound.service.publish(unbound.owner, unbound.window, {
      snapshotText: snapshot(),
      data: reports(),
      expectedRevision: "a".repeat(64),
    }),
    /No linked drawing file/,
  );
  void service;
  void window;
  void owner;
});

test("sequential publications preserve every earlier revision and shared asset byte-for-byte", async (t) => {
  const { window, owner, service, openBound } = await fixture(t);
  const withArtwork = workingDoc("A");
  withArtwork.components = [{ id: "c1", type: "connector", artwork: { wireSide: SVG } }];
  const initial = await packDrawingArchive(withArtwork, {
    revisions: [{ id: "A", text: snapshot("A") }],
  });
  const before = await unpackDrawingArchive(initial);
  const { file, snapshot: bound } = await openBound(initial);
  const b = await service.publish(owner, window, {
    snapshotText: snapshot("B", "A"),
    data: reports("B", "approved", "A"),
    expectedRevision: bound.revision,
  });
  const afterB = await unpackDrawingArchive(await readFile(file));
  const bBytes = afterB.revisions.find(({ id }) => id === "B").bytes;
  const c = await service.publish(owner, window, {
    snapshotText: snapshot("C", "B"),
    data: reports("C", "approved", "B"),
    expectedRevision: b.fileRevision,
  });
  assert.equal(c.revisionId, "C");
  const afterC = await unpackDrawingArchive(await readFile(file));
  assert.deepEqual(
    afterC.revisions.map(({ id }) => id),
    ["A", "B", "C"],
  );
  assert.deepEqual(afterC.revisions.find(({ id }) => id === "A").bytes, before.revisions[0].bytes);
  assert.deepEqual(afterC.revisions.find(({ id }) => id === "B").bytes, bBytes);
  assert.deepEqual(afterC.assets, { [assetHash()]: SVG });
  assert.deepEqual(afterC.document, before.document);
  assert.deepEqual(afterC.manifest.assets, before.manifest.assets);
});
