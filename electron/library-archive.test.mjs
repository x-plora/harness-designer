import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import yazl from "yazl";
import { buildLibrary, readLibraryFile, readLibrarySource } from "../shared/component-library.mjs";
import { assertSafeComponentSvg } from "../shared/component-svg.mjs";

const source = fileURLToPath(new URL("../libs/x-components/", import.meta.url));
const svgStart = '<svg xmlns="http://www.w3.org/2000/svg">';
const artwork = `${svgStart}<rect width="10" height="10"/></svg>`;
const manifest = {
  schemaVersion: 1,
  version: 1,
  id: "vendor.library",
  name: "Third-party library",
  categories: ["tapes"],
};
const descriptor = {
  schemaVersion: 1,
  type: "tape",
  id: "vendor.tape",
  partNumber: "PART-1",
  name: { en: "Tape", ru: "Лента", it: "Nastro" },
  shortName: { en: "Tape", ru: "Лента", it: "Nastro" },
  unit: "m",
  properties: {},
  views: { side: "item.svg" },
};

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "harness-library-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, "source");
  await mkdir(path.join(folder, "tapes"), { recursive: true });
  await writeFile(path.join(folder, "library.json"), JSON.stringify(manifest));
  await writeFile(path.join(folder, "tapes/item.json"), JSON.stringify(descriptor));
  await writeFile(path.join(folder, "tapes/item.svg"), artwork);
  return { directory, folder, archive: path.join(directory, "library.hdlib") };
}

async function makeZip(file, entries) {
  const zip = new yazl.ZipFile();
  for (const [name, data, options] of entries)
    zip.addBuffer(Buffer.from(data), name, { compress: false, ...options });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(file));
}

function archiveEntries() {
  return [
    ["library.json", JSON.stringify(manifest)],
    ["tapes/item.json", JSON.stringify(descriptor)],
    ["tapes/item.svg", artwork],
  ];
}

test("the shipped library can be built and read with identical contents", async (t) => {
  const { archive } = await fixture(t);
  const raw = await readLibrarySource(source);
  const built = await buildLibrary(source, archive);
  assert.deepEqual(built, raw);
  assert.deepEqual(await readLibraryFile(archive), raw);
  assert.equal(raw.manifest.id, "x-components");
  assert.ok(raw.components.length > 40);
});

test("arbitrary third-party source and ZIP entry order produce the same library", async (t) => {
  const { folder, archive } = await fixture(t);
  const fromSource = await readLibrarySource(folder);
  await makeZip(archive, archiveEntries().reverse());
  assert.deepEqual(await readLibraryFile(archive), fromSource);
  assert.equal(fromSource.components[0].artwork.side, artwork);
});

test("archives accept production wires and accessories with explicit units and order multiples", async (t) => {
  const { folder, archive } = await fixture(t);
  const wire = {
    ...descriptor,
    type: "wire",
    id: "vendor.wire",
    views: {},
    properties: { wireType: "TXL", color: "red", section: 0.5, sectionUnit: "mm2", orderMultiple: 50 },
  };
  const accessory = {
    ...descriptor,
    type: "accessory",
    id: "vendor.seal",
    unit: "piece",
    properties: { role: "seal", orderMultiple: 10 },
    views: {},
  };
  const wireFile = path.join(folder, "tapes/wire.json");
  const accessoryFile = path.join(folder, "tapes/seal.json");
  await writeFile(wireFile, JSON.stringify(wire));
  await writeFile(accessoryFile, JSON.stringify(accessory));
  const result = await buildLibrary(folder, archive);
  assert.deepEqual(result.components.find((entry) => entry.descriptor.id === wire.id).descriptor, wire);
  assert.deepEqual(
    result.components.find((entry) => entry.descriptor.id === accessory.id).descriptor,
    accessory,
  );
  assert.deepEqual(await readLibraryFile(archive), result);

  await writeFile(wireFile, JSON.stringify({ ...wire, unit: "piece" }));
  await assert.rejects(() => readLibrarySource(folder), /Invalid component descriptor/);
  await writeFile(
    wireFile,
    JSON.stringify({ ...wire, properties: { ...wire.properties, sectionUnit: "awg", section: 0 } }),
  );
  await readLibrarySource(folder);
  await writeFile(
    accessoryFile,
    JSON.stringify({ ...accessory, properties: { role: "seal", orderMultiple: 0.5 } }),
  );
  await assert.rejects(() => readLibrarySource(folder), /Invalid component descriptor/);
  await writeFile(
    accessoryFile,
    JSON.stringify({ ...accessory, unit: "m", properties: { role: "other", orderMultiple: 0.5 } }),
  );
  await readLibrarySource(folder);
});

test("an invalid update preserves a previously built archive", async (t) => {
  const { folder, archive } = await fixture(t);
  await buildLibrary(folder, archive);
  const previous = await readFile(archive);
  await writeFile(path.join(folder, "tapes/item.svg"), `${svgStart}<script>alert(1)</script></svg>`);
  await assert.rejects(() => buildLibrary(folder, archive), /Invalid SVG/);
  assert.deepEqual(await readFile(archive), previous);
});

test("manifest, descriptors, duplicate ids and missing views are verified", async (t) => {
  const { folder } = await fixture(t);
  const manifestPath = path.join(folder, "library.json");
  const itemPath = path.join(folder, "tapes/item.json");
  await writeFile(manifestPath, JSON.stringify({ ...manifest, id: "../vendor" }));
  await assert.rejects(() => readLibrarySource(folder), /Invalid library manifest/);
  await writeFile(manifestPath, JSON.stringify({ ...manifest, version: 0 }));
  await assert.rejects(() => readLibrarySource(folder), /Invalid library manifest/);
  await writeFile(manifestPath, JSON.stringify(manifest));
  await writeFile(itemPath, JSON.stringify({ ...descriptor, type: "terminal" }));
  await assert.rejects(() => readLibrarySource(folder), /Invalid component descriptor/);
  await writeFile(itemPath, JSON.stringify({ ...descriptor, views: { missing: "absent.svg" } }));
  await assert.rejects(() => readLibrarySource(folder), /Missing or invalid SVG view/);
  await writeFile(itemPath, JSON.stringify(descriptor));
  await writeFile(path.join(folder, "tapes/duplicate.json"), JSON.stringify(descriptor));
  await assert.rejects(() => readLibrarySource(folder), /Duplicate library component/);
});

test("connector contacts and intercomponent references are verified strictly", async (t) => {
  const { folder } = await fixture(t);
  const projection = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    ],
    contacts: [],
  };
  const connector = {
    ...descriptor,
    type: "connector",
    unit: "piece",
    properties: { catalogName: "Part", pins: ["A"], wireSide: projection, latchSide: projection },
  };
  const itemPath = path.join(folder, "tapes/item.json");
  await writeFile(itemPath, JSON.stringify(connector));
  await assert.rejects(() => readLibrarySource(folder), /Invalid connector contacts/);
  await writeFile(
    itemPath,
    JSON.stringify({
      ...descriptor,
      type: "insulator",
      unit: "piece",
      properties: { terminalId: "missing" },
    }),
  );
  await assert.rejects(() => readLibrarySource(folder), /Missing terminal for insulator/);
});

test("connector compatibility lists reference source IDs and only declared cavity labels", async (t) => {
  const { folder, archive } = await fixture(t);
  const projection = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    ],
    contacts: [
      { label: "A", x: 0, y: 0 },
      { label: "B", x: 1, y: 1 },
    ],
  };
  const properties = {
    catalogName: "Part",
    pins: ["A", "B"],
    wireSide: projection,
    latchSide: projection,
    compatibleTerminalIds: ["vendor.terminal", "1/02505-02"],
    compatibleTerminalIdsByPin: { A: ["another-library.terminal"] },
  };
  const connector = { ...descriptor, type: "connector", unit: "piece", properties };
  const itemPath = path.join(folder, "tapes/item.json");
  await writeFile(itemPath, JSON.stringify(connector));
  const built = await buildLibrary(folder, archive);
  assert.deepEqual(built.components[0].descriptor, connector);
  assert.deepEqual(await readLibraryFile(archive), built);

  for (const invalid of [
    { compatibleTerminalIds: [] },
    { compatibleTerminalIds: ["duplicate", "duplicate"] },
    { compatibleTerminalIds: [" "] },
    { compatibleTerminalIdsByPin: { A: [] } },
    { compatibleTerminalIdsByPin: { A: "vendor.terminal" } },
    { compatibleTerminalIdsByPin: { C: ["vendor.terminal"] } },
    { compatibleTerminalIdsByPin: { A: ["vendor.terminal "] } },
  ]) {
    await writeFile(itemPath, JSON.stringify({ ...connector, properties: { ...properties, ...invalid } }));
    await assert.rejects(
      () => readLibrarySource(folder),
      /Invalid component descriptor|Invalid terminal compatibility/,
    );
  }
});

test("ZIP rejects corrupted payloads, duplicate paths, unsafe paths and symbolic links", async (t) => {
  const { archive } = await fixture(t);
  await makeZip(archive, archiveEntries());
  const badCrc = await readFile(archive);
  const index = badCrc.indexOf(Buffer.from(artwork));
  assert.ok(index >= 0);
  badCrc[index + 10] ^= 1;
  await writeFile(archive, badCrc);
  await assert.rejects(() => readLibraryFile(archive), /CRC mismatch/);
  await makeZip(archive, [...archiveEntries(), ["tapes/ITEM.svg", artwork]]);
  await assert.rejects(() => readLibraryFile(archive), /Duplicate library path/);
  await makeZip(archive, [...archiveEntries(), ["tapes/link.svg", "../item.svg", { mode: 0o120777 }]]);
  await assert.rejects(() => readLibraryFile(archive), /Unsupported library entry type/);
  await makeZip(archive, [...archiveEntries(), ["aa/b.json", "{}"]]);
  const badPath = await readFile(archive);
  let offset = 0;
  let count = 0;
  while ((offset = badPath.indexOf(Buffer.from("aa/b.json"), offset)) >= 0) {
    badPath.write("../b.json", offset, "utf8");
    offset += "aa/b.json".length;
    count++;
  }
  assert.equal(count, 2);
  await writeFile(archive, badPath);
  await assert.rejects(() => readLibraryFile(archive), /invalid relative path/i);
});

test("ZIP rejects inconsistent local names, CRC, sizes, flags and compression methods", async (t) => {
  const { archive } = await fixture(t);
  await makeZip(archive, archiveEntries());
  const original = await readFile(archive);
  assert.equal(original.readUInt32LE(0), 0x04034b50);
  assert.equal(original.readUInt16LE(26), 12);
  assert.equal(original.subarray(30, 42).toString(), "library.json");
  const changes = [
    (bytes) => bytes.write("../evil.json", 30),
    (bytes) => bytes.writeUInt32LE(123, 14),
    (bytes) => bytes.writeUInt32LE(bytes.readUInt32LE(18) + 1, 18),
    (bytes) => bytes.writeUInt32LE(bytes.readUInt32LE(22) + 1, 22),
    (bytes) => bytes.writeUInt16LE(bytes.readUInt16LE(6) | 8, 6),
    (bytes) => bytes.writeUInt16LE(8, 8),
  ];
  for (const change of changes) {
    const bytes = Buffer.from(original);
    change(bytes);
    await writeFile(archive, bytes);
    await assert.rejects(() => readLibraryFile(archive), /ZIP local header/);
  }
});

test("ZIP accepts streaming data descriptors and ZIP64 archives, rejects corrupt descriptors", async (t) => {
  const { folder, archive } = await fixture(t);
  const expected = await readLibrarySource(folder);
  for (const forceZip64Format of [false, true]) {
    const zip = new yazl.ZipFile();
    for (const [name, data] of archiveEntries()) {
      zip.addReadStream(Readable.from([Buffer.from(data)]), name, { forceZip64Format });
    }
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(archive));
    assert.deepEqual(await readLibraryFile(archive), expected);
    const bytes = await readFile(archive);
    assert.ok(bytes.readUInt16LE(6) & 8);
    const offset = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]));
    assert.ok(offset > 0);
    bytes.writeUInt32LE((bytes.readUInt32LE(offset + 4) + 1) >>> 0, offset + 4);
    await writeFile(archive, bytes);
    await assert.rejects(() => readLibraryFile(archive), /ZIP data descriptor mismatch/);
  }
});

test("ZIP64 streaming empty entry checks both 64-bit sizes", async (t) => {
  const { archive } = await fixture(t);
  const zip = new yazl.ZipFile();
  zip.addReadStream(Readable.from([]), "component.schema.json", { forceZip64Format: true });
  for (const [name, data] of archiveEntries()) zip.addBuffer(Buffer.from(data), name);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(archive));
  await readLibraryFile(archive);
  const bytes = await readFile(archive);
  const offset = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]));
  assert.ok(offset > 0);
  assert.equal(bytes.readBigUInt64LE(offset + 16), 0n);
  bytes.writeBigUInt64LE(123n, offset + 16);
  await writeFile(archive, bytes);
  await assert.rejects(() => readLibraryFile(archive), /ZIP data descriptor mismatch/);
});

test("SVG permits local paint and use references and rejects active, remote and malformed artwork", () => {
  assert.doesNotThrow(() =>
    assertSafeComponentSvg(
      `${svgStart}<defs><pattern id="local"/><g id="shape"><rect fill="url(#local)"/></g></defs><use href="#shape"/></svg>`,
    ),
  );
  const bad = [
    "<script>alert(1)</script>",
    "<foreignObject><p>HTML</p></foreignObject>",
    '<rect onclick="alert(1)"/>',
    '<rect fill="url(https://example.com/image)"/>',
    "<rect style=\"mask:image-set('https://example.com/image')\"/>",
    '<use href="file:///private.svg#shape"/>',
    '<use href="#unknown"/>',
    '<g id="self"><use href="#self"/></g>',
    "<style>rect{fill:red}</style>",
    '<g xmlns="http://www.w3.org/1999/xhtml"/>',
    '<?xml-stylesheet href="https://example.com/css"?>',
    '<rect xml:base="https://example.com/"/>',
    "<g>",
  ];
  for (const payload of bad)
    assert.throws(() => assertSafeComponentSvg(`${svgStart}${payload}</svg>`), payload);
  assert.throws(() =>
    assertSafeComponentSvg(
      `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///private">]>${svgStart}<text>&x;</text></svg>`,
    ),
  );
});

test("SVG reference expansion is bounded even when the XML source is small", () => {
  let body = '<g id="a0"><rect/></g>';
  for (let i = 1; i < 20; i++) body += `<g id="a${i}"><use href="#a${i - 1}"/><use href="#a${i - 1}"/></g>`;
  assert.throws(
    () => assertSafeComponentSvg(`${svgStart}<defs>${body}</defs><use href="#a19"/></svg>`),
    /too complex/,
  );
});
