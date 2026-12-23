import { describe, expect, it } from "vitest";
import { zipSync, unzipSync } from "fflate";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { revisionChecksumPayload } from "../shared/revision-checksum.mjs";
import {
  DrawingArchiveError,
  appendDrawingArchiveRevision,
  hydrateArchiveDocument,
  hydrateArchiveDocumentText,
  inspectDrawingArchive,
  isDrawingArchive,
  listDrawingArchiveRevisions,
  packDrawingArchive,
  unpackDrawingArchive,
} from "../shared/drawing-archive.mjs";
import type {
  DrawingArchiveContents,
  DrawingArchiveErrorCode,
  DrawingArchiveRevision,
} from "../shared/drawing-archive.mjs";

const encoder = new TextEncoder();
const SVG_RECT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>';
const SVG_CIRCLE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';

function hashBytes(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

function hashText(text: string): string {
  return hashBytes(encoder.encode(text));
}

function zipOf(entries: Record<string, string | Uint8Array>): Uint8Array {
  const zippable: Record<string, [Uint8Array, { level: 6; mtime: Date }]> = {};
  for (const [name, value] of Object.entries(entries)) {
    zippable[name] = [
      typeof value === "string" ? encoder.encode(value) : value,
      { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) },
    ];
  }
  return zipSync(zippable);
}

function manualZip(entries: { name: string; data?: Uint8Array; uncompressedSize?: number }[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data ?? new Uint8Array(0);
    const uncompressed = entry.uncompressedSize ?? data.length;
    const local = new Uint8Array(30 + name.length + data.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, uncompressed, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, uncompressed, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  const result = new Uint8Array(offset + centralSize + 22);
  let position = 0;
  for (const local of locals) {
    result.set(local, position);
    position += local.length;
  }
  for (const central of centrals) {
    result.set(central, position);
    position += central.length;
  }
  result.set(eocd, position);
  return result;
}

async function expectArchiveCode(promise: Promise<unknown>, code: DrawingArchiveErrorCode): Promise<void> {
  await expect(promise).rejects.toMatchObject({ name: "DrawingArchiveError", code });
}

function expectSyncCode(fn: () => unknown, code: DrawingArchiveErrorCode): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DrawingArchiveError);
  expect((caught as DrawingArchiveError).code).toBe(code);
}

interface ReleaseOptions {
  projectId?: string;
  parentId?: string;
  title?: string;
  artwork?: Record<string, string>;
}

function releaseSnapshot(id: string, options: ReleaseOptions = {}) {
  const revisionInfo: {
    projectId: string;
    parentId?: string;
    release: {
      id: string;
      author: string;
      approvedAt: string;
      locale: string;
      checksum: string;
    };
  } = {
    projectId: options.projectId ?? "project-1",
    ...(options.parentId ? { parentId: options.parentId } : {}),
    release: {
      id,
      author: "QA",
      approvedAt: "2026-01-02T03:04:05.000Z",
      locale: "en",
      checksum: "",
    },
  };
  const doc: Record<string, unknown> = {
    version: 2,
    meta: { title: options.title ?? `Drawing ${id}`, partNumber: "PN-1", revision: id },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [
      {
        type: "accessory",
        id: "c1",
        artwork: options.artwork ?? { body: SVG_RECT },
      },
    ],
    revisionInfo,
  };
  revisionInfo.release.checksum = hashText(revisionChecksumPayload(doc));
  return { doc, checksum: revisionInfo.release.checksum, text: JSON.stringify(doc, null, 1) };
}

function revisionRaw(
  id: string,
  options: {
    projectId?: string;
    parentId?: string;
    artwork?: Record<string, string>;
    checksum?: string;
    approvedAt?: string;
    author?: string;
  } = {},
): string {
  return JSON.stringify({
    version: 2,
    meta: { title: `Revision ${id}`, partNumber: "PN-1", revision: id },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: options.artwork ? [{ type: "accessory", id: "c1", artwork: options.artwork }] : [],
    revisionInfo: {
      projectId: options.projectId ?? "project-1",
      ...(options.parentId ? { parentId: options.parentId } : {}),
      release: {
        id,
        author: options.author ?? "QA",
        approvedAt: options.approvedAt ?? "2026-01-02T03:04:05.000Z",
        locale: "en",
        checksum: options.checksum ?? "a".repeat(64),
      },
    },
  });
}

function baseDocument(): Record<string, unknown> {
  return {
    version: 2,
    meta: { title: "Base", partNumber: "PN-1", revision: "1" },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    customField: "keep-order",
  };
}

describe("drawing archive round trip", () => {
  it("packs and unpacks a simple document without changing its fields or order", async () => {
    const doc = baseDocument();
    const before = JSON.stringify(doc);
    const packed = await packDrawingArchive(doc);
    expect(JSON.stringify(doc)).toBe(before);
    expect(isDrawingArchive(packed)).toBe(true);
    expect(packed[0]).toBe(0x50);
    expect(packed[1]).toBe(0x4b);

    const contents = await unpackDrawingArchive(packed);
    expect(contents).toEqual({
      formatVersion: 1,
      document: doc,
      documentRaw: JSON.stringify(doc),
      revisions: [],
      assets: {},
      manifest: {
        format: "hdraw",
        formatVersion: 1,
        document: "document.json",
        documentSha256: hashBytes(encoder.encode(JSON.stringify(doc))),
        revisions: [],
        assets: [],
      },
    });
    expect(Object.keys(contents.document as object)).toEqual(Object.keys(doc));
    expect(contents.manifest.documentSha256).toBe(hashBytes(encoder.encode(contents.documentRaw)));
  });

  it("deduplicates SVG assets, preserves non-string artwork and hydrates the original document", async () => {
    const doc: Record<string, unknown> = {
      version: 2,
      meta: { title: "Мульти 🚀", partNumber: "PN-М", revision: "1" },
      nodes: [],
      segments: [],
      inlines: [],
      tables: [],
      contacts: [],
      wires: [],
      components: [
        { type: "accessory", id: "a", artwork: { body: SVG_RECT, top: SVG_RECT } },
        { type: "accessory", id: "b", artwork: { body: SVG_CIRCLE, side: SVG_RECT, extra: 42 } },
      ],
      payload: "Ж".repeat(50_000),
    };
    const before = JSON.stringify(doc);
    const packed = await packDrawingArchive(doc);
    expect(JSON.stringify(doc)).toBe(before);

    const contents = await unpackDrawingArchive(packed);
    expect(contents.document).toEqual(doc);
    expect(JSON.stringify(contents.document)).toBe(before);
    expect(JSON.stringify(doc)).toBe(before);
    expect(Object.keys(contents.assets)).toEqual(
      [hashText(SVG_RECT), hashText(SVG_CIRCLE)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(contents.assets[hashText(SVG_RECT)]).toBe(SVG_RECT);
    expect(contents.assets[hashText(SVG_CIRCLE)]).toBe(SVG_CIRCLE);
    expect(contents.manifest.assets).toHaveLength(2);
    for (const asset of contents.manifest.assets) {
      expect(asset.path).toBe(`assets/${asset.sha256}.svg`);
      expect(asset.bytes).toBe(encoder.encode(contents.assets[asset.sha256]).length);
    }

    const rawDocument = JSON.parse(contents.documentRaw) as {
      components: { artwork: Record<string, unknown> }[];
    };
    expect(rawDocument.components[0]?.artwork.body).toBe(`asset:sha256:${hashText(SVG_RECT)}`);
    expect(rawDocument.components[1]?.artwork.side).toBe(`asset:sha256:${hashText(SVG_RECT)}`);
    expect(rawDocument.components[1]?.artwork.body).toBe(`asset:sha256:${hashText(SVG_CIRCLE)}`);
    expect(rawDocument.components[1]?.artwork.extra).toBe(42);

    const entries = unzipSync(packed);
    expect(Object.keys(entries).sort()).toEqual(
      [
        "assets/" + hashText(SVG_RECT) + ".svg",
        "assets/" + hashText(SVG_CIRCLE) + ".svg",
        "document.json",
        "manifest.json",
      ].sort(),
    );

    const repackedFromRefs = await packDrawingArchive(rawDocument, { assets: contents.assets });
    expect(repackedFromRefs).toEqual(packed);
    const again = await unpackDrawingArchive(repackedFromRefs);
    expect(again.document).toEqual(doc);
  });

  it("is deterministic for identical input and preserves Unicode and large strings", async () => {
    const doc: Record<string, unknown> = {
      version: 2,
      meta: {
        title: "Чертёж 日本語 🚀",
        partNumber: "PN-Ю",
        revision: "1",
        notes: "строка ".repeat(20_000),
      },
      nodes: [],
      segments: [],
      inlines: [],
      tables: [],
      contacts: [],
      wires: [],
      components: [
        {
          type: "accessory",
          id: "ю-1",
          artwork: {
            body: '<svg xmlns="http://www.w3.org/2000/svg"><text x="0" y="10">Привет 🚀</text></svg>',
          },
        },
      ],
    };
    const first = await packDrawingArchive(doc);
    const second = await packDrawingArchive(structuredClone(doc));
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    const contents = await unpackDrawingArchive(second);
    expect(contents.document).toEqual(doc);
  });
});

describe("drawing archive validation and limits", () => {
  it("rejects missing, malformed, empty and unsafe inline artwork", async () => {
    await expectArchiveCode(
      packDrawingArchive({ ...baseDocument(), components: [{ type: "x", id: "c", artwork: { body: "" } }] }),
      "invalid-asset",
    );
    await expectArchiveCode(
      packDrawingArchive({
        ...baseDocument(),
        components: [{ type: "x", id: "c", artwork: { body: "<svg" } }],
      }),
      "invalid-asset",
    );
    await expectArchiveCode(
      packDrawingArchive({
        ...baseDocument(),
        components: [
          {
            type: "x",
            id: "c",
            artwork: { body: `<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>` },
          },
        ],
      }),
      "invalid-asset",
    );
    const zeroHash = "0".repeat(64);
    await expectArchiveCode(
      packDrawingArchive({
        ...baseDocument(),
        components: [{ type: "x", id: "c", artwork: { body: `asset:sha256:${zeroHash}` } }],
      }),
      "invalid-asset",
    );
    await expectArchiveCode(
      packDrawingArchive(baseDocument(), { assets: { [zeroHash]: SVG_RECT } }),
      "invalid-asset",
    );
    await expectArchiveCode(packDrawingArchive([]), "invalid-archive");
  });

  it("enforces configurable pack limits", async () => {
    const doc = {
      ...baseDocument(),
      components: [{ type: "x", id: "c", artwork: { body: SVG_RECT } }],
    };
    await expectArchiveCode(packDrawingArchive(doc, { limits: { maxAssetBytes: 10 } }), "too-large");
    await expectArchiveCode(packDrawingArchive(doc, { limits: { maxUnpackedBytes: 10 } }), "too-large");
    await expectArchiveCode(packDrawingArchive(doc, { limits: { maxEntries: 2 } }), "too-large");
    await expectArchiveCode(packDrawingArchive(doc, { limits: { maxArchiveBytes: 100 } }), "too-large");
  });

  it("rejects zip bombs and oversized entries from the central directory before decompressing", async () => {
    const bomb = manualZip([
      {
        name: "manifest.json",
        data: encoder.encode("{}"),
        uncompressedSize: 200 * 1024 * 1024,
      },
      { name: "document.json", data: encoder.encode("{}") },
    ]);
    await expectArchiveCode(unpackDrawingArchive(bomb), "too-large");
    expectSyncCode(() => inspectDrawingArchive(bomb), "too-large");

    const valid = await packDrawingArchive(baseDocument());
    await expectArchiveCode(unpackDrawingArchive(valid, { limits: { maxArchiveBytes: 10 } }), "too-large");
    await expectArchiveCode(unpackDrawingArchive(valid, { limits: { maxUnpackedBytes: 10 } }), "too-large");
    await expectArchiveCode(unpackDrawingArchive(valid, { limits: { maxEntries: 1 } }), "too-large");
  });

  it("rejects duplicate, unsafe, extra and missing entries", async () => {
    const duplicate = manualZip([
      { name: "manifest.json", data: encoder.encode("{}") },
      { name: "manifest.json", data: encoder.encode("{}") },
    ]);
    await expectArchiveCode(unpackDrawingArchive(duplicate), "invalid-entry");

    const unsafeNames = [
      "../evil.json",
      "/absolute.json",
      "./manifest.json",
      "revisions\\Rev-A.json",
      "revisions%2FRev-A.json",
      "assets/../x.svg",
      "revisions/Rev-A.json/",
      "revisions/Rev-.json",
      "assets/" + "A".repeat(64) + ".svg",
      "assets/é.svg",
      "manifest.json ",
    ];
    for (const name of unsafeNames) {
      const archive = zipOf({ "manifest.json": "{}", "document.json": "{}", [name]: "x" });
      await expectArchiveCode(unpackDrawingArchive(archive), "invalid-entry");
    }

    const packed = await packDrawingArchive(baseDocument());
    const entries = unzipSync(packed);
    const extra = zipOf({ ...entries, "extra.txt": "x" });
    await expectArchiveCode(unpackDrawingArchive(extra), "invalid-entry");
    const undeclaredRevision = zipOf({ ...entries, "revisions/Rev-Z.json": "{}" });
    await expectArchiveCode(unpackDrawingArchive(undeclaredRevision), "invalid-entry");
    const withoutDocument = zipOf({ "manifest.json": entries["manifest.json"] ?? new Uint8Array() });
    await expectArchiveCode(unpackDrawingArchive(withoutDocument), "invalid-entry");
  });

  it("validates the manifest format, version and hashes", async () => {
    const document = encoder.encode(JSON.stringify(baseDocument()));
    const documentSha256 = hashBytes(document);
    const manifest = {
      format: "hdraw",
      formatVersion: 1,
      document: "document.json",
      documentSha256,
      revisions: [],
      assets: [],
    };
    const archiveWith = (value: unknown) =>
      zipOf({
        "manifest.json": JSON.stringify(value),
        "document.json": document,
      });
    await expectArchiveCode(
      unpackDrawingArchive(archiveWith({ ...manifest, formatVersion: 2 })),
      "unsupported-version",
    );
    await expectArchiveCode(
      unpackDrawingArchive(archiveWith({ ...manifest, formatVersion: "1" })),
      "invalid-manifest",
    );
    await expectArchiveCode(
      unpackDrawingArchive(archiveWith({ ...manifest, format: "zip" })),
      "invalid-manifest",
    );
    await expectArchiveCode(
      unpackDrawingArchive(archiveWith({ ...manifest, extra: true })),
      "invalid-manifest",
    );
    await expectArchiveCode(
      unpackDrawingArchive(archiveWith({ ...manifest, documentSha256: "0".repeat(64) })),
      "invalid-archive",
    );
    await expectArchiveCode(
      unpackDrawingArchive(zipOf({ "manifest.json": JSON.stringify(manifest), "document.json": "{broken" })),
      "invalid-archive",
    );
    await expectArchiveCode(
      unpackDrawingArchive(zipOf({ "manifest.json": "{broken", "document.json": "{}" })),
      "invalid-manifest",
    );
  });

  it("rejects tampered assets, document, references and unsafe SVG content", async () => {
    const doc = {
      ...baseDocument(),
      components: [{ type: "x", id: "c", artwork: { body: SVG_RECT } }],
    };
    const packed = await packDrawingArchive(doc);
    const entries = unzipSync(packed);
    const assetPath = `assets/${hashText(SVG_RECT)}.svg`;

    const tamperedAsset = zipOf({
      ...entries,
      [assetPath]: SVG_RECT.replace("red", "blu"),
    });
    await expectArchiveCode(unpackDrawingArchive(tamperedAsset), "invalid-asset");

    const manifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"])) as Record<
      string,
      unknown
    >;
    const tamperedDocument = zipOf({
      ...entries,
      "document.json": JSON.stringify({ ...doc, meta: { title: "Changed" } }),
    });
    await expectArchiveCode(unpackDrawingArchive(tamperedDocument), "invalid-archive");

    const missingAssetDoc = JSON.stringify({
      version: 2,
      components: [{ type: "x", id: "c", artwork: { body: `asset:sha256:${"0".repeat(64)}` } }],
    });
    const missingAssetManifest = {
      format: "hdraw",
      formatVersion: 1,
      document: "document.json",
      documentSha256: hashText(missingAssetDoc),
      revisions: [],
      assets: [],
    };
    await expectArchiveCode(
      unpackDrawingArchive(
        zipOf({
          "manifest.json": JSON.stringify(missingAssetManifest),
          "document.json": missingAssetDoc,
        }),
      ),
      "invalid-asset",
    );

    const unsafeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>';
    const unsafeHash = hashText(unsafeSvg);
    const unsafeDoc = JSON.stringify({
      version: 2,
      components: [{ type: "x", id: "c", artwork: { body: `asset:sha256:${unsafeHash}` } }],
    });
    await expectArchiveCode(
      unpackDrawingArchive(
        zipOf({
          "manifest.json": JSON.stringify({
            format: "hdraw",
            formatVersion: 1,
            document: "document.json",
            documentSha256: hashText(unsafeDoc),
            revisions: [],
            assets: [
              {
                path: `assets/${unsafeHash}.svg`,
                sha256: unsafeHash,
                bytes: encoder.encode(unsafeSvg).length,
              },
            ],
          }),
          "document.json": unsafeDoc,
          [`assets/${unsafeHash}.svg`]: unsafeSvg,
        }),
      ),
      "invalid-asset",
    );
    expect(manifest.format).toBe("hdraw");
  });

  it("validates raw options for packing with revisions", async () => {
    const doc = baseDocument();
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [
          { id: "A", text: revisionRaw("A") },
          { id: "A", text: revisionRaw("A") },
        ],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: revisionRaw("A", { parentId: "Z" }) }],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [
          { id: "A", text: revisionRaw("A", { projectId: "project-1" }) },
          { id: "B", text: revisionRaw("B", { projectId: "project-2" }) },
        ],
      }),
      "invalid-revision",
    );
    const otherProjectDoc = {
      ...doc,
      revisionInfo: { projectId: "project-9" },
    };
    await expectArchiveCode(
      packDrawingArchive(otherProjectDoc, { revisions: [{ id: "A", text: revisionRaw("A") }] }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: revisionRaw("A", { approvedAt: "not-a-date" }) }],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: revisionRaw("A", { author: "" }) }],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: revisionRaw("A"), checksum: "b".repeat(64) }],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: revisionRaw("A"), sha256: "b".repeat(64) }],
      }),
      "invalid-revision",
    );
    await expectArchiveCode(
      packDrawingArchive(doc, { revisions: [{ id: "A", text: "{bad" }] }),
      "invalid-revision",
    );
    const missingRef = revisionRaw("A", {
      artwork: { body: `asset:sha256:${"0".repeat(64)}` },
    });
    await expectArchiveCode(
      packDrawingArchive(doc, { revisions: [{ id: "A", text: missingRef }] }),
      "invalid-asset",
    );
    const raw = revisionRaw("A");
    await expectArchiveCode(
      packDrawingArchive(doc, {
        revisions: [{ id: "A", text: raw + " ", bytes: encoder.encode(raw) }],
      }),
      "invalid-revision",
    );
  });
});

describe("drawing archive revisions", () => {
  async function archiveWithRevisions() {
    const doc = baseDocument();
    let bytes = await packDrawingArchive(doc);
    const a = releaseSnapshot("A", { artwork: { body: SVG_RECT } });
    const appendedA = await appendDrawingArchiveRevision(bytes, a.text);
    bytes = appendedA.bytes;
    const b = releaseSnapshot("B", { parentId: "A", artwork: { body: SVG_CIRCLE } });
    const appendedB = await appendDrawingArchiveRevision(bytes, b.doc);
    bytes = appendedB.bytes;
    const c = releaseSnapshot("C", { parentId: "B", title: "Third", artwork: { body: SVG_RECT } });
    const appendedC = await appendDrawingArchiveRevision(bytes, c.doc);
    return {
      doc,
      bytes: appendedC.bytes,
      snapshots: { a, b, c },
      appendResults: [appendedA, appendedB, appendedC],
    };
  }

  it("appends 0, 1 and N revisions preserving old revision bytes and the shared asset pool", async () => {
    const doc = baseDocument();
    const empty = await packDrawingArchive(doc);
    expect((await unpackDrawingArchive(empty)).revisions).toEqual([]);

    const a = releaseSnapshot("A", { artwork: { body: SVG_RECT } });
    const appendedA = await appendDrawingArchiveRevision(empty, a.text);
    expect(appendedA.revision).toMatchObject({
      id: "A",
      path: "revisions/Rev-A.json",
      checksum: a.checksum,
    });
    const afterA = await unpackDrawingArchive(appendedA.bytes);
    expect(afterA.revisions).toHaveLength(1);
    expect(afterA.document).toEqual(doc);
    expect(afterA.revisions[0]?.checksum).toBe(a.checksum);
    expect(afterA.revisions[0]?.sha256).toBe(hashText(afterA.revisions[0]?.text ?? ""));
    const rawA = JSON.parse(afterA.revisions[0]?.text ?? "{}") as {
      components: { artwork: Record<string, string> }[];
    };
    expect(rawA.components[0]?.artwork.body).toBe(`asset:sha256:${hashText(SVG_RECT)}`);
    const hydratedA = hydrateArchiveDocument(afterA.revisions[0]!.text, afterA.assets) as Record<
      string,
      unknown
    >;
    expect(hydratedA).toEqual(a.doc);
    expect(hashText(revisionChecksumPayload(hydratedA))).toBe(a.checksum);

    const oldRevision = afterA.revisions[0]!;
    const oldDocumentRaw = afterA.documentRaw;
    const b = releaseSnapshot("B", { parentId: "A", artwork: { body: SVG_CIRCLE } });
    const appendedB = await appendDrawingArchiveRevision(appendedA.bytes, b.text);
    const afterB = await unpackDrawingArchive(appendedB.bytes);
    expect(afterB.revisions).toHaveLength(2);
    expect(afterB.revisions.map((revision) => revision.id)).toEqual(["A", "B"]);
    const preserved = afterB.revisions.find((revision) => revision.id === "A");
    expect(preserved?.bytes).toEqual(oldRevision.bytes);
    expect(preserved?.text).toBe(oldRevision.text);
    expect(preserved?.sha256).toBe(oldRevision.sha256);
    expect(afterB.documentRaw).toBe(oldDocumentRaw);
    expect(afterB.document).toEqual(doc);
    expect(Object.keys(afterB.assets)).toEqual(
      [hashText(SVG_RECT), hashText(SVG_CIRCLE)].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    );
    expect(afterB.manifest.revisions.map((revision) => revision.id)).toEqual(["A", "B"]);

    const c = releaseSnapshot("C", {
      parentId: "B",
      title: "Third",
      artwork: { body: SVG_RECT },
    });
    const appendedC = await appendDrawingArchiveRevision(appendedB.bytes, c.doc);
    const afterC = await unpackDrawingArchive(appendedC.bytes);
    expect(afterC.revisions.map((revision) => revision.id)).toEqual(["A", "B", "C"]);
    const oldB = afterB.revisions.find((revision) => revision.id === "B");
    expect(afterC.revisions.find((revision) => revision.id === "B")?.bytes).toEqual(oldB?.bytes);
    expect(Object.keys(afterC.assets)).toHaveLength(2);
    const hydratedC = hydrateArchiveDocument(afterC.revisions[2]!.text, afterC.assets);
    expect(hydratedC).toEqual(c.doc);

    const roundTrip = await packDrawingArchive(afterC.document, {
      revisions: afterC.revisions,
      assets: afterC.assets,
    });
    const again = await unpackDrawingArchive(roundTrip);
    expect(again.document).toEqual(afterC.document);
    expect(again.revisions.map((revision) => revision.bytes)).toEqual(
      afterC.revisions.map((revision) => revision.bytes),
    );
    expect(again.assets).toEqual(afterC.assets);
    expect(Buffer.from(roundTrip).equals(Buffer.from(appendedC.bytes))).toBe(true);

    const repeated = await packDrawingArchive(afterC.document, {
      revisions: afterC.revisions,
      assets: afterC.assets,
    });
    expect(Buffer.from(repeated).equals(Buffer.from(roundTrip))).toBe(true);
  });

  it("rejects duplicate ids, missing parents, wrong projects, bad metadata and bad checksums", async () => {
    const { bytes } = await archiveWithRevisions();
    const duplicate = releaseSnapshot("A");
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, duplicate.text), "invalid-revision");
    const missingParent = releaseSnapshot("D", { parentId: "Z" });
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, missingParent.text), "invalid-revision");
    const wrongProject = releaseSnapshot("D", { projectId: "project-2", parentId: "A" });
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, wrongProject.text), "invalid-revision");
    const badAuthor = releaseSnapshot("D", { parentId: "A" });
    (badAuthor.doc.revisionInfo as { release: { author: string } }).release.author = "";
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, badAuthor.doc), "invalid-revision");
    const badChecksum = releaseSnapshot("D", { parentId: "A" });
    (badChecksum.doc.revisionInfo as { release: { checksum: string } }).release.checksum = "b".repeat(64);
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, badChecksum.doc), "invalid-revision");
    await expectArchiveCode(
      appendDrawingArchiveRevision(bytes, JSON.stringify({ ...badAuthor.doc, components: [] })),
      "invalid-revision",
    );
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, "{bad"), "invalid-revision");
    await expectArchiveCode(appendDrawingArchiveRevision(bytes, 42), "invalid-revision");
  });

  it("does not mutate a snapshot object passed to append", async () => {
    const bytes = await packDrawingArchive(baseDocument());
    const snapshot = releaseSnapshot("A");
    const before = JSON.stringify(snapshot.doc);
    const result = await appendDrawingArchiveRevision(bytes, snapshot.doc);
    expect(JSON.stringify(snapshot.doc)).toBe(before);
    const contents = await unpackDrawingArchive(result.bytes);
    expect(contents.document).toEqual(baseDocument());
  });

  it("lists revisions and rejects tampered revisions", async () => {
    const { bytes, snapshots } = await archiveWithRevisions();
    const list = await listDrawingArchiveRevisions(bytes);
    expect(list.map((entry) => entry.id)).toEqual(["A", "B", "C"]);
    expect(list[0]).toMatchObject({
      id: "A",
      name: "Rev-A",
      path: "revisions/Rev-A.json",
      checksum: snapshots.a.checksum,
    });
    const contents = await unpackDrawingArchive(bytes);
    expect(contents.revisions.map((revision) => revision.id)).toEqual(["A", "B", "C"]);

    const entries = unzipSync(bytes);
    const manifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"])) as {
      revisions: { id: string; path: string; sha256: string; checksum: string }[];
      [key: string]: unknown;
    };
    const badChecksumManifest = structuredClone(manifest);
    const firstRevision = badChecksumManifest.revisions[0]!;
    firstRevision.checksum = "b".repeat(64);
    await expectArchiveCode(
      unpackDrawingArchive(zipOf({ ...entries, "manifest.json": JSON.stringify(badChecksumManifest) })),
      "invalid-revision",
    );
    const badHashManifest = structuredClone(manifest);
    const firstHash = badHashManifest.revisions[0]!;
    firstHash.sha256 = "0".repeat(64);
    await expectArchiveCode(
      unpackDrawingArchive(zipOf({ ...entries, "manifest.json": JSON.stringify(badHashManifest) })),
      "invalid-revision",
    );

    const revisionPath = "revisions/Rev-A.json";
    const revisionEntry = entries[revisionPath]!;
    const originalRevision = new TextDecoder().decode(revisionEntry);
    const brokenRevision = JSON.parse(originalRevision) as {
      revisionInfo: { release: { author: string } };
    };
    brokenRevision.revisionInfo.release.author = "";
    const brokenText = JSON.stringify(brokenRevision);
    const manifestForBroken = structuredClone(manifest);
    manifestForBroken.revisions[0]!.sha256 = hashText(brokenText);
    await expectArchiveCode(
      unpackDrawingArchive(
        zipOf({
          ...entries,
          [revisionPath]: brokenText,
          "manifest.json": JSON.stringify(manifestForBroken),
        }),
      ),
      "invalid-revision",
    );

    const tamperedBytes = entries[revisionPath]!.slice();
    tamperedBytes[0] = tamperedBytes[0] === 0x7b ? 0x5b : 0x7b;
    await expectArchiveCode(
      unpackDrawingArchive(zipOf({ ...entries, [revisionPath]: tamperedBytes })),
      "invalid-revision",
    );
  });
});

describe("drawing archive inspection and helpers", () => {
  it("detects hdraw/json/unknown and reports legacy and released flags", async () => {
    const packed = await packDrawingArchive(baseDocument());
    expect(inspectDrawingArchive(packed)).toEqual({
      kind: "hdraw",
      formatVersion: 1,
      documentVersion: 2,
      legacy: false,
      released: false,
      revisionIds: [],
    });

    const legacyDoc = { ...baseDocument(), version: 1 };
    const legacyArchive = await packDrawingArchive(legacyDoc);
    expect(inspectDrawingArchive(legacyArchive)).toMatchObject({
      kind: "hdraw",
      formatVersion: 1,
      documentVersion: 1,
      legacy: true,
      released: false,
    });

    const release = releaseSnapshot("A");
    const releasedArchive = await packDrawingArchive(release.doc);
    expect(inspectDrawingArchive(releasedArchive)).toMatchObject({
      kind: "hdraw",
      documentVersion: 2,
      legacy: false,
      released: true,
      projectId: "project-1",
    });

    const jsonBytes = encoder.encode(JSON.stringify(baseDocument()));
    expect(isDrawingArchive(jsonBytes)).toBe(false);
    expect(inspectDrawingArchive(jsonBytes)).toEqual({
      kind: "json",
      documentVersion: 2,
      legacy: false,
      released: false,
    });
    expect(inspectDrawingArchive(encoder.encode(JSON.stringify(legacyDoc)))).toMatchObject({
      kind: "json",
      documentVersion: 1,
      legacy: true,
      released: false,
    });
    expect(inspectDrawingArchive(encoder.encode(JSON.stringify(release.doc)))).toMatchObject({
      kind: "json",
      documentVersion: 2,
      legacy: false,
      released: true,
      projectId: "project-1",
    });
    expect(inspectDrawingArchive(encoder.encode('  \n"hello"'))).toEqual({
      kind: "unknown",
      legacy: false,
      released: false,
    });
    expect(inspectDrawingArchive(encoder.encode("plain text"))).toEqual({
      kind: "unknown",
      legacy: false,
      released: false,
    });
    expect(inspectDrawingArchive(new Uint8Array([0, 1, 2, 255]))).toEqual({
      kind: "unknown",
      legacy: false,
      released: false,
    });
    expectSyncCode(() => inspectDrawingArchive(encoder.encode("{broken")), "invalid-archive");
    expectSyncCode(
      () =>
        inspectDrawingArchive(
          encoder.encode(JSON.stringify({ ...release.doc, revisionInfo: { projectId: "p", release: {} } })),
        ),
      "invalid-archive",
    );
    expect(isDrawingArchive(new Uint8Array())).toBe(false);
  });

  it("hydrates documents without mutating input and checks asset references", () => {
    const hash = hashText(SVG_RECT);
    const raw = {
      version: 2,
      components: [
        {
          type: "x",
          id: "c",
          artwork: {
            body: `asset:sha256:${hash}`,
            other: 7,
          },
        },
        { type: "y", id: "d" },
      ],
      orderCheck: "first",
    };
    const before = JSON.stringify(raw);
    const hydrated = hydrateArchiveDocument(raw, { [hash]: SVG_RECT }) as Record<string, unknown>;
    expect(JSON.stringify(raw)).toBe(before);
    expect(hydrated).toEqual({
      version: 2,
      components: [
        {
          type: "x",
          id: "c",
          artwork: {
            body: SVG_RECT,
            other: 7,
          },
        },
        { type: "y", id: "d" },
      ],
      orderCheck: "first",
    });
    const hydratedText = hydrateArchiveDocumentText(JSON.stringify(raw), { [hash]: SVG_RECT });
    expect(JSON.parse(hydratedText)).toEqual(hydrated);

    expectSyncCode(() => hydrateArchiveDocument(raw, {}), "invalid-asset");
    expectSyncCode(
      () =>
        hydrateArchiveDocument(
          { components: [{ type: "x", id: "c", artwork: { body: "inline-svg" } }] },
          { [hash]: SVG_RECT },
        ),
      "invalid-asset",
    );
    expectSyncCode(() => hydrateArchiveDocument("{broken", {}), "invalid-archive");
    expectSyncCode(() => hydrateArchiveDocument([], {}), "invalid-archive");
  });

  it("returns errors with the DrawingArchiveError class and code", async () => {
    const error = new DrawingArchiveError("too-large", "message", { cause: new Error("cause") });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("DrawingArchiveError");
    expect(error.code).toBe("too-large");
    expect(error.cause).toBeInstanceOf(Error);
    await expectArchiveCode(unpackDrawingArchive(new Uint8Array([1, 2, 3])), "invalid-archive");
    const contents: DrawingArchiveContents = await unpackDrawingArchive(
      await packDrawingArchive(baseDocument()),
    );
    const revision: DrawingArchiveRevision | undefined = contents.revisions[0];
    expect(revision).toBeUndefined();
  });
});
