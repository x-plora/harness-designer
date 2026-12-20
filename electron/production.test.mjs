import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import yauzl from "yauzl";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { createProductionService } from "./production.mjs";
import {
  RELEASE_REPORT_IDS,
  productionLabelSvg,
  productionPdfDocument,
  validateProductionData,
} from "../shared/production-export.mjs";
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

async function fixture(t, operations) {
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
  const owner = Symbol("owner");
  const service = createProductionService(
    {
      pickFolder() {
        state.calls.push("folder");
        return state.folder;
      },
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
    },
    operations,
  );
  return { project, state, window, owner, service };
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

test("publish stages every report, preserves the exact snapshot and prevents concurrent/duplicate publication", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const other = Symbol("other");
  const { projectToken } = await service.browse(owner, window);
  const otherGrant = await service.browse(other, window);
  const request = { projectToken, snapshotText: snapshot(), data: reports() };
  let releasePdf;
  let rendering;
  const pending = new Promise((resolve) => {
    rendering = resolve;
  });
  state.pdf = () => {
    rendering();
    return new Promise((resolve) => {
      releasePdf = resolve;
    });
  };
  const publication = service.publish(owner, window, request);
  await pending;
  assert.ok(!(await readdir(path.join(project, "revisions"))).some((name) => name.startsWith("Rev-")));
  await assert.rejects(
    service.publish(other, window, { ...request, projectToken: otherGrant.projectToken }),
    /EEXIST/,
  );
  state.pdf = pdf;
  releasePdf(pdf);
  const result = await publication;
  assert.equal(result.directory, path.join(project, "revisions", "Rev-A"));
  assert.deepEqual(await readdir(project), ["revisions"]);
  assert.deepEqual(await readdir(path.join(project, "revisions")), ["Rev-A"]);
  assert.equal(await readFile(path.join(result.directory, "harness.json"), "utf8"), request.snapshotText);
  const files = await readdir(result.directory);
  for (const id of RELEASE_REPORT_IDS) {
    assert.ok(files.includes(`${id}.xlsx`));
    assert.ok(files.includes(`${id}.pdf`));
  }
  assert.ok(files.includes("assembly-001.csv") && files.includes("assembly-002.csv"));
  assert.ok(files.includes("marking-approved-002.svg"));
  await assert.rejects(service.publish(owner, window, request), /Revision already exists/);
  assert.equal(await readFile(path.join(result.directory, "harness.json"), "utf8"), request.snapshotText);
});

test("publication rejects bad checksum/metadata/blockers before writing and rolls back failed or cancelled stages", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const { projectToken } = await service.browse(owner, window);
  const request = { projectToken, snapshotText: snapshot(), data: reports() };
  await assert.rejects(
    service.publish(owner, window, {
      ...request,
      snapshotText: request.snapshotText.replace("PN-001", "bad"),
    }),
    /checksum mismatch/,
  );
  await assert.rejects(
    service.publish(owner, window, { ...request, data: { ...request.data, revision: "Z" } }),
    /does not match/,
  );
  await assert.rejects(
    service.publish(owner, window, {
      ...request,
      data: { ...request.data, issues: [{ ...diagnostic, blocking: true }] },
    }),
    /blocking/,
  );
  assert.deepEqual(await readdir(project), []);
  state.pdf = ({ reportId }) => {
    if (reportId === "assembly") throw new Error("PDF engine failure");
    return pdf;
  };
  await assert.rejects(service.publish(owner, window, request), /PDF engine failure/);
  assert.deepEqual(await readdir(project), []);
  state.pdf = "cancelled";
  assert.equal(await service.publish(owner, window, request), null);
  assert.deepEqual(await readdir(project), []);
  state.pdf = pdf;
  await service.publish(owner, window, request);
  const before = await readdir(path.join(project, "revisions", "Rev-A"));
  const childGrant = await service.browse(owner, window);
  state.pdf = Buffer.from("invalid");
  await assert.rejects(
    service.publish(owner, window, {
      projectToken: childGrant.projectToken,
      snapshotText: snapshot("B", "A"),
      data: reports("B", "approved", "A"),
    }),
    /Invalid generated PDF/,
  );
  assert.deepEqual(await readdir(path.join(project, "revisions")), ["Rev-A"]);
  assert.deepEqual(await readdir(path.join(project, "revisions", "Rev-A")), before);
});

test("revision tokens are scoped, revalidate identity and project lineage, and reject unsafe directories", async (t) => {
  const { project, window, owner, service } = await fixture(t);
  const { projectToken } = await service.browse(owner, window);
  await assert.rejects(
    service.publish(owner, window, {
      projectToken,
      snapshotText: snapshot("B", "A"),
      data: reports("B", "approved", "A"),
    }),
    /parent revision is missing/,
  );
  await service.publish(owner, window, { projectToken, snapshotText: snapshot(), data: reports() });
  const browse = await service.browse(owner, window, "project-unique");
  const entry = browse.entries[0];
  assert.equal(entry.name, "Rev-A");
  assert.equal(entry.text, snapshot());
  const file = await service.revisionPath(owner, entry.token);
  assert.equal(file, path.join(project, "revisions", "Rev-A", "harness.json"));
  const stranger = Symbol("stranger");
  await assert.rejects(service.revisionPath(stranger, entry.token), /Unauthorized/);
  await assert.rejects(
    service.publish(stranger, window, { projectToken, snapshotText: snapshot(), data: reports() }),
    /Unauthorized/,
  );
  await assert.rejects(service.browse(owner, window, "different"), /Different project identifier/);
  await assert.rejects(
    service.publish(owner, window, {
      projectToken: browse.projectToken,
      snapshotText: snapshot("B", "A", "different"),
      data: reports("B", "approved", "A"),
    }),
    /Different project identifier/,
  );
  await service.publish(owner, window, {
    projectToken: browse.projectToken,
    snapshotText: snapshot("B", "A"),
    data: reports("B", "approved", "A"),
  });
  assert.ok((await readdir(path.join(project, "revisions", "Rev-B"))).includes("comparison.xlsx"));
  await rename(file, path.join(path.dirname(file), "old.json"));
  await writeFile(file, snapshot());
  await assert.rejects(service.revisionPath(owner, entry.token), /changed revision/);
  service.revokeOwner(owner);
  await assert.rejects(service.revisionPath(owner, entry.token), /Unauthorized/);
  const unsafe = path.join(project, "revisions", "Rev-Z");
  await mkdir(path.join(project, "outside"));
  await symlink(path.join(project, "outside"), unsafe, "junction");
  await assert.rejects(service.browse(owner, window), /Rev-Z: Missing or unsafe/);
});

test("release output is independently rebuilt and trusted blockers cannot be suppressed by the renderer", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const { projectToken } = await service.browse(owner, window);
  const proposed = reports();
  proposed.reports[0].tables[0].rows = [["FORGED ROW", 9999]];
  const canonical = state.trusted;
  state.trusted = (...args) => ({ ...canonical(...args), issues: [{ ...diagnostic, blocking: true }] });
  const request = { projectToken, snapshotText: snapshot(), data: proposed };
  await assert.rejects(service.publish(owner, window, request), /blocking/);
  assert.deepEqual(await readdir(project), []);
  state.trusted = (...args) => {
    const data = canonical(...args);
    data.reports.pop();
    return data;
  };
  await assert.rejects(service.publish(owner, window, request), /does not match/);
  assert.deepEqual(await readdir(project), []);
  state.trusted = canonical;
  state.pdf = ({ data }) => {
    assert.deepEqual(data, canonical(snapshot(), undefined, "en"));
    return pdf;
  };
  const published = await service.publish(owner, window, request);
  const csv = await readFile(path.join(published.directory, "bom.csv"), "utf8");
  assert.ok(csv.includes("'=1+1;12.5"));
  assert.ok(!csv.includes("FORGED ROW"));
  const xlsx = await archive(path.join(published.directory, "bom.xlsx"));
  assert.ok(xlsx.get("xl/worksheets/sheet2.xml").includes("=1+1"));
  assert.ok(!xlsx.get("xl/worksheets/sheet2.xml").includes("FORGED ROW"));
});

test("a parent changed after browse or during rendering invalidates the grant before commit", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const initial = await service.browse(owner, window);
  await service.publish(owner, window, {
    projectToken: initial.projectToken,
    snapshotText: snapshot(),
    data: reports(),
  });
  const parentFile = path.join(project, "revisions", "Rev-A", "harness.json");
  let grant = await service.browse(owner, window);
  const modified = JSON.parse(snapshot());
  modified.meta.title = "Externally modified";
  modified.revisionInfo.release.checksum = createHash("sha256")
    .update(revisionChecksumPayload(modified))
    .digest("hex");
  const modifiedText = JSON.stringify(modified);
  await writeFile(parentFile, modifiedText);
  const request = { snapshotText: snapshot("B", "A"), data: reports("B", "approved", "A") };
  await assert.rejects(
    service.publish(owner, window, { ...request, projectToken: grant.projectToken }),
    /changed revision/,
  );
  assert.deepEqual(await readdir(path.join(project, "revisions")), ["Rev-A"]);
  await writeFile(parentFile, snapshot());
  grant = await service.browse(owner, window);
  state.pdf = async ({ reportId }) => {
    if (reportId === "bom") await writeFile(parentFile, modifiedText);
    return pdf;
  };
  await assert.rejects(
    service.publish(owner, window, { ...request, projectToken: grant.projectToken }),
    /changed revision/,
  );
  assert.deepEqual(await readdir(path.join(project, "revisions")), ["Rev-A"]);
  assert.equal(await readFile(parentFile, "utf8"), modifiedText);
});

test("generic exports and nested publication cannot write in immutable revision directories or aliases", async (t) => {
  const { project, state, window, owner, service } = await fixture(t);
  const { projectToken } = await service.browse(owner, window);
  const publication = await service.publish(owner, window, {
    projectToken,
    snapshotText: snapshot(),
    data: reports(),
  });
  const existing = path.join(publication.directory, "bom.csv");
  const bytes = await readFile(existing);
  const alias = path.join(project, "alias");
  await symlink(publication.directory, alias, "junction");
  for (const target of [existing, path.join(publication.directory, "new.csv"), path.join(alias, "bom.csv")]) {
    state.file = target;
    await assert.rejects(service.exportReport(owner, window, { data: reports(), format: "csv" }), {
      code: "EACCES",
    });
  }
  assert.deepEqual(await readFile(existing), bytes);
  assert.ok(!(await readdir(publication.directory)).includes("new.csv"));
  state.folder = publication.directory;
  const nested = await service.browse(owner, window);
  await assert.rejects(
    service.publish(owner, window, {
      projectToken: nested.projectToken,
      snapshotText: snapshot(),
      data: reports(),
    }),
    { code: "EACCES" },
  );
  assert.ok(!(await readdir(publication.directory)).includes("revisions"));
});

test("post-rename sync failure rolls back only the newly committed revision", async (t) => {
  let fail = false;
  const { project, window, owner, service } = await fixture(t, {
    sync: async (directory) => {
      if (fail && path.basename(directory) === "revisions") throw new Error("sync failed");
    },
  });
  const first = await service.browse(owner, window);
  await service.publish(owner, window, {
    projectToken: first.projectToken,
    snapshotText: snapshot(),
    data: reports(),
  });
  const parent = await service.browse(owner, window);
  fail = true;
  await assert.rejects(
    service.publish(owner, window, {
      projectToken: parent.projectToken,
      snapshotText: snapshot("B", "A"),
      data: reports("B", "approved", "A"),
    }),
    /sync failed/,
  );
  assert.deepEqual(await readdir(path.join(project, "revisions")), ["Rev-A"]);
  assert.deepEqual(await readdir(project), ["revisions"]);
  assert.equal(await readFile(path.join(project, "revisions", "Rev-A", "harness.json"), "utf8"), snapshot());
});

test("a complete visible release reports committed with warnings if rollback or lock cleanup fails", async (t) => {
  const { project, window, owner, service } = await fixture(t, {
    sync: async (directory) => {
      if (path.basename(directory) === "revisions") throw new Error("sync failed");
    },
    move: async (from, to) => {
      if (path.basename(from).startsWith("Rev-")) throw new Error("rollback blocked");
      await rename(from, to);
    },
    removeLock: async () => {
      throw new Error("lock cleanup blocked");
    },
  });
  const { projectToken } = await service.browse(owner, window);
  const published = await service.publish(owner, window, {
    projectToken,
    snapshotText: snapshot(),
    data: reports(),
  });
  assert.ok(published.warning.includes("sync failed"));
  assert.ok(published.warning.includes("rollback blocked"));
  assert.ok(published.warning.includes("lock cleanup blocked"));
  assert.equal(published.directory, path.join(project, "revisions", "Rev-A"));
  assert.equal(await readFile(path.join(published.directory, "harness.json"), "utf8"), snapshot());
  assert.ok((await readdir(published.directory)).includes("assembly.pdf"));
});
