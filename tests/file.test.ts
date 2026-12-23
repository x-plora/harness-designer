import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { emptyDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { draftFromRevision, prepareReleaseSnapshot } from "@/core/production-revision";
import {
  documentFileName,
  drawingBytes,
  exportJsonFile,
  readDrawingBytes,
  saveDocToFile,
  serializeDoc,
} from "@/io/file";
import type { DrawingArchiveState } from "@/io/file";
import {
  DrawingArchiveError,
  isDrawingArchive,
  packDrawingArchive,
  unpackDrawingArchive,
} from "../shared/drawing-archive.mjs";

function normalizedDoc() {
  const store = new Store();
  store.load(emptyDoc());
  return store.doc;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function captureDownload() {
  let blob: Blob | undefined;
  let filename = "";
  const anchor = {
    href: "",
    download: "",
    rel: "",
    style: {} as Record<string, string>,
    click() {
      filename = this.download;
    },
    remove() {},
  };
  vi.stubGlobal("URL", {
    createObjectURL: (value: Blob) => {
      blob = value;
      return "blob:test";
    },
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal("document", {
    createElement: () => anchor,
    body: { appendChild: vi.fn() },
  });
  return {
    blob: () => blob,
    filename: () => filename,
  };
}

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

describe("document file names", () => {
  it("falls back from Windows device names even when they have an extension", () => {
    const doc = emptyDoc();
    doc.meta.title = "Harness A";
    for (const part of [
      "COM1.panel",
      "con",
      "PRN.rev",
      "AUX",
      "NUL",
      "CONIN$",
      "CONOUT$.panel",
      "COM¹",
      "LPT².p",
      "LPT³",
    ]) {
      doc.meta.partNumber = part;
      expect(documentFileName(doc, "pdf")).toBe("Harness A.pdf");
    }
    doc.meta.title = "LPT1.release";
    expect(documentFileName(doc, "pdf")).toBe("harness.pdf");
  });

  it("keeps valid dotted part numbers, including names with device-like prefixes", () => {
    const doc = emptyDoc();
    doc.meta.title = "Harness A";
    for (const part of ["PN.001", "COM10.panel", "COM1A.panel", "AUXILIARY.1", "45.7373.8526"]) {
      doc.meta.partNumber = part;
      expect(documentFileName(doc, "pdf")).toBe(`${part}.pdf`);
    }
  });
});

describe("drawing file codec", () => {
  it("detects .hdraw and legacy JSON by content and round-trips both formats", async () => {
    const doc = normalizedDoc();
    doc.meta.title = "Round trip";
    const archive = await drawingBytes(doc);
    expect(isDrawingArchive(archive)).toBe(true);
    const opened = await readDrawingBytes(archive, "wrong.json");
    expect(opened.format).toBe("hdraw");
    expect(opened.doc).toMatchObject({ meta: { title: "Round trip" } });
    expect(opened.archive).toBeDefined();

    const json = await drawingBytes(doc, { format: "json" });
    expect(new TextDecoder().decode(json)).toBe(serializeDoc(doc));
    const legacy = await readDrawingBytes(json, "wrong.hdraw");
    expect(legacy.format).toBe("json");
    expect(legacy.doc).toMatchObject({ meta: { title: "Round trip" } });
    expect(legacy.archive).toBeUndefined();
  });

  it("rejects a damaged archive with an archive error and verifies the archive document", async () => {
    const doc = normalizedDoc();
    const packed = await drawingBytes(doc);
    const damaged = packed.slice();
    damaged[damaged.length - 1] = (damaged[damaged.length - 1]! + 1) & 0xff;
    await expect(readDrawingBytes(damaged)).rejects.toBeInstanceOf(DrawingArchiveError);
  });

  it("keeps revisions and assets when saving .hdraw and export JSON stays pretty without them", async () => {
    const base = normalizedDoc();
    base.meta.partNumber = "PN-77";
    const release = await prepareReleaseSnapshot(base, "A", "Engineer", "en");
    const doc = draftFromRevision(release.doc, "B");
    doc.meta.title = "After revision";
    const assetHash = bytesToHex(sha256(new TextEncoder().encode(SVG)));
    const assets = { [assetHash]: SVG };
    const packed = await packDrawingArchive(JSON.parse(serializeDoc(doc)), {
      revisions: [{ id: "A", text: release.text }],
      assets,
    });
    const contents = await unpackDrawingArchive(packed);
    const state: DrawingArchiveState = { revisions: contents.revisions, assets: contents.assets };

    const download = captureDownload();
    await saveDocToFile(doc, state);
    expect(download.filename()).toBe("PN-77.hdraw");
    const saved = new Uint8Array(await download.blob()!.arrayBuffer());
    expect(isDrawingArchive(saved)).toBe(true);
    const reopened = await unpackDrawingArchive(saved);
    expect(reopened.revisions.map(({ id, bytes }) => ({ id, bytes }))).toEqual(
      contents.revisions.map(({ id, bytes }) => ({ id, bytes })),
    );
    expect(reopened.assets).toEqual(assets);
    expect(reopened.document).toMatchObject({ meta: { title: "After revision" } });

    const jsonDownload = captureDownload();
    exportJsonFile(doc);
    expect(jsonDownload.filename()).toBe("PN-77.json");
    const exported = await jsonDownload.blob()!.text();
    expect(exported).toBe(serializeDoc(doc));
    expect(exported).toContain("\n ");
    expect(JSON.parse(exported)).toMatchObject({ meta: { title: "After revision" } });
    expect(Object.keys(JSON.parse(exported) as object)).not.toContain("revisions");
  });

  it("keeps the approved read-only guard on .hdraw saves while allowing JSON export", async () => {
    const doc = normalizedDoc();
    const release = await prepareReleaseSnapshot(doc, "A", "Engineer", "en");
    expect(await drawingBytes(release.doc)).toBeInstanceOf(Uint8Array);
    await expect(saveDocToFile(release.doc)).rejects.toThrow("Approved revision is read-only");
    const download = captureDownload();
    exportJsonFile(release.doc);
    expect(download.filename()).toBe("harness.json");
    expect(await download.blob()!.text()).toBe(serializeDoc(release.doc));
  });
});
