/**
 * File exchange with the disk: saving the document, reading a file the user
 * picked, and a generic blob download (used by the exporters
 * esportatori SVG/PNG/CSV).
 *
 * Drafts are normalized by the model. Approved snapshots are checked before
 * any normalization can alter their signed payload.
 */
import { savedDocumentComponents } from "@/core/document-components";
import { verifyRevisionSnapshot } from "@/core/production-revision";
import type { HarnessDoc } from "@/core/types";
import {
  DrawingArchiveError,
  isDrawingArchive,
  packDrawingArchive,
  unpackDrawingArchive,
} from "../../shared/drawing-archive.mjs";
import type { DrawingArchiveContents, DrawingArchiveRevision } from "../../shared/drawing-archive.mjs";
import { hydrateArchiveDocument } from "../../shared/drawing-archive.mjs";
import { DrawingTooLargeError, MAX_DRAWING_BYTES } from "../../shared/limits.mjs";
import { hasRevisionRelease } from "../../shared/revision-checksum.mjs";

/** Characters forbidden in Windows file names; Unix systems forbid fewer. */
const FORBIDDEN = '\\/:*?"<>|';
/** Names reserved by MS-DOS: a file called this cannot be created on Windows. */
const RESERVED_NAMES = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
/** Fallback name. It is a file name, not interface text, so it skips i18n. */
const FALLBACK_NAME = "harness";
const MAX_BASE_LENGTH = 80;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const HDRAW_MIME = "application/vnd.harness.hdraw+zip";

export type DrawingFileFormat = "hdraw" | "json";

/** Archive entries that a save must carry over unchanged. */
export interface DrawingArchiveState {
  revisions: DrawingArchiveRevision[];
  assets: Record<string, string>;
}

export interface DrawingBytesOptions {
  format?: DrawingFileFormat;
  archive?: DrawingArchiveState;
}

export interface DrawingReadResult {
  format: DrawingFileFormat;
  doc: unknown;
  archive?: DrawingArchiveState;
}

/**
 * Replaces forbidden and control characters with a space. The comparison runs
 * by code point rather than through a regular expression, which keeps the
 * source free of invisible characters.
 */
function replaceForbidden(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f || FORBIDDEN.includes(ch) ? " " : ch;
  }
  return out;
}

/**
 * Boils free text down to a usable file name. Returns an empty string if
 * nothing valid is left, so the caller can move on to the
 * candidato successivo.
 */
function sanitizeBase(raw: string): string {
  const cleaned = replaceForbidden(raw.normalize("NFC"))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_BASE_LENGTH)
    // Windows rejects trailing dots and spaces, so they go after truncation.
    .replace(/[ .]+$/, "");
  if (!cleaned || RESERVED_NAMES.test(cleaned)) return "";
  return cleaned;
}

/**
 * The file name offered to the user: part number first, then the title block
 * title, then a neutral name. `extension` is accepted with or without a dot.
 */
export function documentFileName(doc: HarnessDoc, extension: string): string {
  const base =
    sanitizeBase(doc.meta?.partNumber ?? "") || sanitizeBase(doc.meta?.title ?? "") || FALLBACK_NAME;
  const ext = replaceForbidden(extension.replace(/^\.+/, "")).replace(/\s+/g, "").toLowerCase();
  return ext ? `${base}.${ext}` : base;
}

/**
 * Starts a blob download. The anchor has to be in the document because Firefox
 * ignores a click on a detached element; revoking the URL is
 * differita perché revocarlo subito interrompe i download più lenti.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The object a saved drawing holds, with the same section order in every format. */
export function savedDocObject(doc: HarnessDoc): Record<string, unknown> {
  const drawing = { ...doc };
  delete drawing.connectorTypes;
  if (hasRevisionRelease(doc)) return drawing;
  // Keep the new section last to make serialization stable after reopening.
  delete drawing.components;
  return { ...drawing, components: savedDocumentComponents(doc) };
}

/**
 * The text a saved `.json` holds. One-character indentation keeps the file
 * readable and diffable in version control without bloating it.
 */
export function serializeDoc(doc: HarnessDoc): string {
  return JSON.stringify(savedDocObject(doc), null, 1);
}

/** Compact form for recovery copies and internal comparisons; saved files stay pretty. */
export function serializeDocCompact(doc: HarnessDoc): string {
  return JSON.stringify(savedDocObject(doc));
}

/**
 * Encodes the current drawing in the requested file format. `.hdraw` keeps the
 * supplied revisions and assets untouched while `.json` remains the legacy
 * pretty JSON.
 */
export async function drawingBytes(doc: HarnessDoc, options: DrawingBytesOptions = {}): Promise<Uint8Array> {
  const format = options.format ?? "hdraw";
  if (format === "json") return encoder.encode(serializeDoc(doc));
  if (format !== "hdraw") throw new DrawingArchiveError("invalid-archive", "Unsupported drawing format");
  const archive = options.archive;
  return packDrawingArchive(savedDocObject(doc), {
    ...(archive?.revisions ? { revisions: archive.revisions } : {}),
    ...(archive?.assets ? { assets: archive.assets } : {}),
  });
}

function decodeUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes).replace(/^\uFEFF/, "");
}

function verifyArchiveRevisions(contents: DrawingArchiveContents): void {
  for (const revision of contents.revisions) {
    verifyRevisionSnapshot(hydrateArchiveDocument(revision.text, contents.assets));
  }
}

/**
 * Decodes a drawing from its raw bytes. The format comes from the contents:
 * ZIP for `.hdraw`, JSON for legacy drawings. The optional name is reserved
 * for diagnostics.
 */
export async function readDrawingBytes(bytes: Uint8Array, name?: string): Promise<DrawingReadResult> {
  void name;
  if (bytes.byteLength > MAX_DRAWING_BYTES) throw new DrawingTooLargeError();
  if (isDrawingArchive(bytes)) {
    const contents = await unpackDrawingArchive(bytes);
    verifyRevisionSnapshot(contents.document);
    verifyArchiveRevisions(contents);
    return {
      format: "hdraw",
      doc: contents.document,
      archive: {
        revisions: contents.revisions,
        assets: { ...contents.assets },
      },
    };
  }
  const parsed: unknown = JSON.parse(decodeUtf8(bytes));
  verifyRevisionSnapshot(parsed);
  return { format: "json", doc: parsed };
}

/**
 * Decodes one approved revision from a `.hdraw` archive as a read-only drawing.
 * The returned archive state preserves every revision and asset for a later draft.
 */
export async function readDrawingRevisionBytes(
  bytes: Uint8Array,
  revisionId: string,
): Promise<DrawingReadResult> {
  if (bytes.byteLength > MAX_DRAWING_BYTES) throw new DrawingTooLargeError();
  if (!isDrawingArchive(bytes)) {
    throw new DrawingArchiveError("invalid-revision", "A revision requires a .hdraw drawing archive");
  }
  const contents = await unpackDrawingArchive(bytes);
  verifyRevisionSnapshot(contents.document);
  verifyArchiveRevisions(contents);
  const revision = contents.revisions.find((entry) => entry.id === revisionId);
  if (!revision) {
    throw new DrawingArchiveError(
      "invalid-revision",
      `Revision ${revisionId} is missing from the drawing archive`,
    );
  }
  const doc = hydrateArchiveDocument(revision.text, contents.assets);
  verifyRevisionSnapshot(doc);
  return {
    format: "hdraw",
    doc,
    archive: {
      revisions: contents.revisions,
      assets: { ...contents.assets },
    },
  };
}

/** Saves the current working drawing as a `.hdraw` download. */
export async function saveDocToFile(doc: HarnessDoc, archive?: DrawingArchiveState): Promise<void> {
  if (hasRevisionRelease(doc)) throw new Error("Approved revision is read-only");
  const bytes = await drawingBytes(doc, { format: "hdraw", ...(archive ? { archive } : {}) });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: HDRAW_MIME });
  downloadBlob(blob, documentFileName(doc, "hdraw"));
}

/** Exports the current working drawing as readable legacy JSON without revisions. */
export function exportJsonFile(doc: HarnessDoc): void {
  const blob = new Blob([serializeDoc(doc)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, documentFileName(doc, "json"));
}

function readBlobBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(`read failed: ${file.name}`));
    reader.onabort = () => reject(new Error(`read aborted: ${file.name}`));
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
      else reject(new Error(`read failed: ${file.name}`));
    };
    reader.readAsArrayBuffer(file);
  });
}

/** Reads a picked `.hdraw` or legacy `.json` file together with its archive history. */
export async function readDrawingFile(file: File): Promise<DrawingReadResult> {
  if (file.size > MAX_DRAWING_BYTES) throw new DrawingTooLargeError();
  const bytes = await readBlobBytes(file);
  return readDrawingBytes(bytes, file.name);
}

/**
 * Reads a file the user picked and returns its drawing as a raw object. Errors
 * carry technical detail: the message actually shown is chosen by the caller
 * through i18n.
 */
export async function readDocFile(file: File): Promise<unknown> {
  return (await readDrawingFile(file)).doc;
}
