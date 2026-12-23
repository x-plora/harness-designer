import { inflateSync, zipSync } from "fflate";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { assertSafeComponentSvg } from "./component-svg.mjs";
import { MAX_DRAWING_BYTES } from "./limits.mjs";
import {
  hasRevisionRelease,
  revisionChecksumPayload,
  validReleaseMetadata,
  validRevisionId,
} from "./revision-checksum.mjs";

const FORMAT = "hdraw";
const FORMAT_VERSION = 1;
const CURRENT_DOCUMENT_VERSION = 2;
const COMPRESSION_LEVEL = 6;
// A local-time 1980 date keeps the DOS timestamp independent of the host timezone.
const FIXED_MTIME = new Date(1980, 0, 1, 0, 0, 0);
const HEX64 = /^[a-f0-9]{64}$/;
const ASSET_REF = /^asset:sha256:([a-f0-9]{64})$/;
const ASSET_PATH = /^assets\/([a-f0-9]{64})\.svg$/;
const REVISION_PATH = /^revisions\/Rev-([A-Za-z0-9][A-Za-z0-9._-]{0,63})\.json$/;
const MANIFEST_KEYS = ["format", "formatVersion", "document", "documentSha256", "revisions", "assets"];
const REVISION_KEYS = ["id", "path", "sha256", "checksum"];
const ASSET_KEYS = ["path", "sha256", "bytes"];

export class DrawingArchiveError extends Error {
  constructor(code, message = "Invalid drawing archive", options) {
    super(message);
    this.name = "DrawingArchiveError";
    this.code = code;
    if (options && Object.hasOwn(options, "cause") && options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export const DRAWING_ARCHIVE_LIMITS = Object.freeze({
  maxArchiveBytes: MAX_DRAWING_BYTES,
  maxUnpackedBytes: 128 * 1024 * 1024,
  maxAssetBytes: 8 * 1024 * 1024,
  maxEntries: 20_000,
});

const encoder = new globalThis.TextEncoder();
const strictDecoder = new globalThis.TextDecoder("utf-8", { fatal: true });
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readU16(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes, offset) {
  return (
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
  );
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function encodeText(text) {
  return encoder.encode(text);
}

function sha256Hex(bytes) {
  return bytesToHex(sha256(bytes));
}

function resolveLimits(limits) {
  const result = { ...DRAWING_ARCHIVE_LIMITS };
  if (limits === undefined) return result;
  if (!isPlainObject(limits)) {
    throw new DrawingArchiveError("invalid-archive", "Invalid drawing archive limits");
  }
  for (const key of Object.keys(DRAWING_ARCHIVE_LIMITS)) {
    if (limits[key] === undefined) continue;
    const value = limits[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new DrawingArchiveError("invalid-archive", `Invalid drawing archive limit: ${key}`);
    }
    result[key] = value;
  }
  return result;
}

function decodeStrictUtf8(bytes, code, label) {
  let text;
  try {
    text = strictDecoder.decode(bytes);
  } catch (error) {
    throw new DrawingArchiveError(code, `${label} is not valid UTF-8`, { cause: error });
  }
  if (!bytesEqual(encodeText(text), bytes)) {
    throw new DrawingArchiveError(code, `${label} is not canonical UTF-8`);
  }
  return text;
}

function parseJsonObject(text, code, label) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new DrawingArchiveError(code, `${label} is not valid JSON`, { cause: error });
  }
  if (!isPlainObject(value)) {
    throw new DrawingArchiveError(code, `${label} must be a JSON object`);
  }
  return value;
}

function exactKeys(value, keys) {
  const actual = Object.keys(value);
  if (actual.length !== keys.length) return false;
  return keys.every((key) => Object.hasOwn(value, key));
}

function assetRef(hash) {
  return `asset:sha256:${hash}`;
}

function assetRefHash(value) {
  const match = ASSET_REF.exec(value);
  return match ? match[1] : null;
}

function validEntryName(name) {
  if (name === "manifest.json" || name === "document.json") return true;
  const revision = REVISION_PATH.exec(name);
  if (revision) return validRevisionId(revision[1]);
  return ASSET_PATH.test(name);
}

function addAsset(store, expectedHash, svg, limits) {
  if (typeof svg !== "string" || svg.length === 0) {
    throw new DrawingArchiveError("invalid-asset", "SVG asset must be a non-empty string");
  }
  if (expectedHash !== null && !HEX64.test(expectedHash)) {
    throw new DrawingArchiveError("invalid-asset", "Invalid SVG asset hash");
  }
  const bytes = encodeText(svg);
  if (bytes.length > limits.maxAssetBytes) {
    throw new DrawingArchiveError("too-large", "SVG asset exceeds the size limit");
  }
  const hash = sha256Hex(bytes);
  if (expectedHash !== null && hash !== expectedHash) {
    throw new DrawingArchiveError("invalid-asset", "SVG asset hash mismatch");
  }
  const existing = store.get(hash);
  if (existing) return existing;
  try {
    assertSafeComponentSvg(svg);
  } catch (error) {
    throw new DrawingArchiveError("invalid-asset", "Invalid or unsafe SVG asset", { cause: error });
  }
  const entry = { hash, text: svg, bytes };
  store.set(hash, entry);
  return entry;
}

function collectAssetMap(input, limits) {
  const store = new Map();
  if (input === undefined) return store;
  if (!isPlainObject(input)) {
    throw new DrawingArchiveError("invalid-asset", "Drawing archive assets must be an object");
  }
  for (const [hash, svg] of Object.entries(input)) {
    if (!HEX64.test(hash)) {
      throw new DrawingArchiveError("invalid-asset", "Invalid SVG asset hash");
    }
    addAsset(store, hash, svg, limits);
  }
  return store;
}

function rewriteArtworkRefs(container, store, limits) {
  if (!isPlainObject(container) || !Array.isArray(container.components)) return container;
  let documentChanged = false;
  const components = container.components.map((component) => {
    if (!isPlainObject(component) || !isPlainObject(component.artwork)) return component;
    let artworkChanged = false;
    const artwork = {};
    for (const [role, value] of Object.entries(component.artwork)) {
      if (typeof value !== "string") {
        artwork[role] = value;
        continue;
      }
      const hash = assetRefHash(value);
      if (hash !== null) {
        if (!store.has(hash)) {
          throw new DrawingArchiveError("invalid-asset", "Artwork references a missing asset");
        }
        artwork[role] = value;
      } else {
        const asset = addAsset(store, null, value, limits);
        artwork[role] = assetRef(asset.hash);
        artworkChanged = true;
      }
    }
    if (!artworkChanged) return component;
    documentChanged = true;
    return { ...component, artwork };
  });
  if (!documentChanged) return container;
  return { ...container, components };
}

function hydrateArtwork(container, store) {
  if (!isPlainObject(container)) return container;
  if (!Array.isArray(container.components)) return { ...container };
  const components = container.components.map((component) => {
    if (!isPlainObject(component)) return component;
    if (!isPlainObject(component.artwork)) return { ...component };
    const artwork = {};
    for (const [role, value] of Object.entries(component.artwork)) {
      if (typeof value !== "string") {
        artwork[role] = value;
        continue;
      }
      const hash = assetRefHash(value);
      if (hash === null) {
        throw new DrawingArchiveError("invalid-asset", "Invalid artwork asset reference");
      }
      const asset = store.get(hash);
      if (!asset) {
        throw new DrawingArchiveError("invalid-asset", "Artwork references a missing asset");
      }
      artwork[role] = asset.text;
    }
    return { ...component, artwork };
  });
  return { ...container, components };
}

function validateArtworkRefs(container, store) {
  if (!isPlainObject(container) || !Array.isArray(container.components)) return;
  for (const component of container.components) {
    if (!isPlainObject(component) || !isPlainObject(component.artwork)) continue;
    for (const value of Object.values(component.artwork)) {
      if (typeof value !== "string") continue;
      const hash = assetRefHash(value);
      if (hash === null) {
        throw new DrawingArchiveError("invalid-asset", "Stored artwork must reference an archive asset");
      }
      if (!store.has(hash)) {
        throw new DrawingArchiveError("invalid-asset", "Artwork references a missing asset");
      }
    }
  }
}

function readProjectId(document, code) {
  if (!isPlainObject(document.revisionInfo)) return undefined;
  if (!Object.hasOwn(document.revisionInfo, "projectId")) return undefined;
  const projectId = document.revisionInfo.projectId;
  if (typeof projectId !== "string" || projectId.length === 0 || projectId.trim() !== projectId) {
    throw new DrawingArchiveError(code, "Invalid document project identifier");
  }
  return projectId;
}

function validateRevisionGraph(revisions, documentProjectId) {
  const ids = new Set();
  for (const revision of revisions) {
    if (ids.has(revision.id)) {
      throw new DrawingArchiveError("invalid-revision", "Duplicate revision identifier");
    }
    ids.add(revision.id);
  }
  for (const revision of revisions) {
    if (revision.parentId !== undefined && !ids.has(revision.parentId)) {
      throw new DrawingArchiveError("invalid-revision", "Parent revision is missing from the archive");
    }
  }
  let projectId;
  for (const revision of revisions) {
    if (projectId === undefined) projectId = revision.projectId;
    else if (projectId !== revision.projectId) {
      throw new DrawingArchiveError("invalid-revision", "Revisions belong to different projects");
    }
  }
  if (projectId !== undefined && documentProjectId !== undefined && projectId !== documentProjectId) {
    throw new DrawingArchiveError("invalid-revision", "Document and revisions belong to different projects");
  }
  return projectId;
}

function validateManifest(raw, limits) {
  if (!exactKeys(raw, MANIFEST_KEYS)) {
    throw new DrawingArchiveError("invalid-manifest", "Manifest fields are invalid");
  }
  if (raw.format !== FORMAT) {
    throw new DrawingArchiveError("invalid-manifest", "Unsupported archive format");
  }
  if (!Number.isSafeInteger(raw.formatVersion)) {
    throw new DrawingArchiveError("invalid-manifest", "Invalid archive format version");
  }
  if (raw.formatVersion !== FORMAT_VERSION) {
    throw new DrawingArchiveError(
      "unsupported-version",
      `Unsupported drawing archive format version: ${raw.formatVersion}`,
    );
  }
  if (raw.document !== "document.json") {
    throw new DrawingArchiveError("invalid-manifest", "Invalid manifest document path");
  }
  if (typeof raw.documentSha256 !== "string" || !HEX64.test(raw.documentSha256)) {
    throw new DrawingArchiveError("invalid-manifest", "Invalid manifest document hash");
  }
  if (!Array.isArray(raw.revisions) || !Array.isArray(raw.assets)) {
    throw new DrawingArchiveError("invalid-manifest", "Manifest revision and asset lists are required");
  }
  if (raw.revisions.length + raw.assets.length + 2 > limits.maxEntries) {
    throw new DrawingArchiveError("too-large", "Drawing archive contains too many entries");
  }
  const revisionIds = new Set();
  const revisionPaths = new Set();
  for (const entry of raw.revisions) {
    if (!isPlainObject(entry) || !exactKeys(entry, REVISION_KEYS)) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest revision entry");
    }
    if (!validRevisionId(entry.id) || entry.path !== `revisions/Rev-${entry.id}.json`) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest revision path");
    }
    if (typeof entry.sha256 !== "string" || !HEX64.test(entry.sha256)) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest revision hash");
    }
    if (typeof entry.checksum !== "string" || !HEX64.test(entry.checksum)) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest revision checksum");
    }
    if (revisionIds.has(entry.id) || revisionPaths.has(entry.path)) {
      throw new DrawingArchiveError("invalid-revision", "Duplicate manifest revision");
    }
    revisionIds.add(entry.id);
    revisionPaths.add(entry.path);
  }
  const assetPaths = new Set();
  const assetHashes = new Set();
  for (const entry of raw.assets) {
    if (!isPlainObject(entry) || !exactKeys(entry, ASSET_KEYS)) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest asset entry");
    }
    if (typeof entry.sha256 !== "string" || !HEX64.test(entry.sha256)) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest asset hash");
    }
    if (entry.path !== `assets/${entry.sha256}.svg`) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest asset path");
    }
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
      throw new DrawingArchiveError("invalid-manifest", "Invalid manifest asset size");
    }
    if (entry.bytes > limits.maxAssetBytes) {
      throw new DrawingArchiveError("too-large", "SVG asset exceeds the size limit");
    }
    if (assetPaths.has(entry.path) || assetHashes.has(entry.sha256)) {
      throw new DrawingArchiveError("invalid-asset", "Duplicate manifest asset");
    }
    assetPaths.add(entry.path);
    assetHashes.add(entry.sha256);
  }
  return raw;
}

function parseZip(bytes, limits) {
  if (!(bytes instanceof Uint8Array)) {
    throw new DrawingArchiveError("invalid-archive", "Drawing archive must be a Uint8Array");
  }
  if (bytes.length > limits.maxArchiveBytes) {
    throw new DrawingArchiveError("too-large", "Drawing archive exceeds the size limit");
  }
  if (bytes.length < 22) {
    throw new DrawingArchiveError("invalid-archive", "Not a ZIP archive");
  }
  let eocd = -1;
  const minimum = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= minimum; offset--) {
    if (readU32(bytes, offset) === 0x06054b50) {
      if (offset + 22 + readU16(bytes, offset + 20) === bytes.length) {
        eocd = offset;
        break;
      }
    }
  }
  if (eocd < 0) {
    throw new DrawingArchiveError("invalid-archive", "ZIP end record is missing");
  }
  if (readU16(bytes, eocd + 4) !== 0 || readU16(bytes, eocd + 6) !== 0) {
    throw new DrawingArchiveError("invalid-archive", "Multi-disk archives are not supported");
  }
  if (readU16(bytes, eocd + 8) !== readU16(bytes, eocd + 10)) {
    throw new DrawingArchiveError("invalid-archive", "ZIP entry count mismatch");
  }
  const total = readU16(bytes, eocd + 10);
  if (total === 0xffff) {
    throw new DrawingArchiveError("invalid-archive", "ZIP64 archives are not supported");
  }
  const centralSize = readU32(bytes, eocd + 12);
  const centralOffset = readU32(bytes, eocd + 16);
  if (centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new DrawingArchiveError("invalid-archive", "ZIP64 archives are not supported");
  }
  if (centralOffset + centralSize !== eocd) {
    throw new DrawingArchiveError("invalid-archive", "Invalid ZIP central directory");
  }
  if (total > limits.maxEntries) {
    throw new DrawingArchiveError("too-large", "Drawing archive contains too many entries");
  }

  const entries = [];
  const names = new Set();
  let position = centralOffset;
  let declaredUnpacked = 0;
  for (let index = 0; index < total; index++) {
    if (position + 46 > eocd) {
      throw new DrawingArchiveError("invalid-archive", "Truncated ZIP central directory");
    }
    if (readU32(bytes, position) !== 0x02014b50) {
      throw new DrawingArchiveError("invalid-archive", "Invalid ZIP central directory entry");
    }
    const flags = readU16(bytes, position + 8);
    const method = readU16(bytes, position + 10);
    const crc = readU32(bytes, position + 16);
    const compressedSize = readU32(bytes, position + 20);
    const uncompressedSize = readU32(bytes, position + 24);
    const nameLength = readU16(bytes, position + 28);
    const extraLength = readU16(bytes, position + 30);
    const commentLength = readU16(bytes, position + 32);
    const disk = readU16(bytes, position + 34);
    const localOffset = readU32(bytes, position + 42);
    const end = position + 46 + nameLength + extraLength + commentLength;
    if (end > eocd) {
      throw new DrawingArchiveError("invalid-archive", "Truncated ZIP central directory entry");
    }
    if (disk !== 0) {
      throw new DrawingArchiveError("invalid-archive", "Multi-disk archives are not supported");
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new DrawingArchiveError("invalid-archive", "ZIP64 archives are not supported");
    }
    if (flags & ~0x0800) {
      throw new DrawingArchiveError("invalid-archive", "Unsupported ZIP entry flags");
    }
    if (method !== 0 && method !== 8) {
      throw new DrawingArchiveError("invalid-archive", "Unsupported ZIP compression method");
    }
    const nameBytes = bytes.subarray(position + 46, position + 46 + nameLength);
    let name = "";
    for (let i = 0; i < nameBytes.length; i++) {
      const byte = nameBytes[i];
      if (byte < 0x21 || byte > 0x7e) {
        throw new DrawingArchiveError("invalid-entry", "Archive entry name is not allowed");
      }
      name += String.fromCharCode(byte);
    }
    if (!validEntryName(name)) {
      throw new DrawingArchiveError("invalid-entry", "Archive entry name is not allowed");
    }
    if (names.has(name)) {
      throw new DrawingArchiveError("invalid-entry", "Duplicate archive entry name");
    }
    names.add(name);
    declaredUnpacked += uncompressedSize;
    if (declaredUnpacked > limits.maxUnpackedBytes) {
      throw new DrawingArchiveError("too-large", "Drawing archive expands beyond the size limit");
    }
    if (ASSET_PATH.test(name) && uncompressedSize > limits.maxAssetBytes) {
      throw new DrawingArchiveError("too-large", "SVG asset exceeds the size limit");
    }

    if (localOffset + 30 > centralOffset) {
      throw new DrawingArchiveError("invalid-archive", "Invalid ZIP local header offset");
    }
    if (readU32(bytes, localOffset) !== 0x04034b50) {
      throw new DrawingArchiveError("invalid-archive", "Invalid ZIP local header");
    }
    const localFlags = readU16(bytes, localOffset + 6);
    const localMethod = readU16(bytes, localOffset + 8);
    const localCrc = readU32(bytes, localOffset + 14);
    const localCompressed = readU32(bytes, localOffset + 18);
    const localUncompressed = readU32(bytes, localOffset + 22);
    const localNameLength = readU16(bytes, localOffset + 26);
    const localExtraLength = readU16(bytes, localOffset + 28);
    if (
      localFlags !== flags ||
      localMethod !== method ||
      localCrc !== crc ||
      localCompressed !== compressedSize ||
      localUncompressed !== uncompressedSize ||
      localNameLength !== nameLength
    ) {
      throw new DrawingArchiveError("invalid-archive", "ZIP local header does not match central directory");
    }
    const localNameStart = localOffset + 30;
    if (!bytesEqual(bytes.subarray(localNameStart, localNameStart + localNameLength), nameBytes)) {
      throw new DrawingArchiveError("invalid-archive", "ZIP local entry name mismatch");
    }
    const dataStart = localNameStart + localNameLength + localExtraLength;
    if (dataStart > centralOffset || dataStart + compressedSize > centralOffset) {
      throw new DrawingArchiveError("invalid-archive", "Invalid ZIP entry data range");
    }
    entries.push({
      name,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      dataStart,
      spanStart: localOffset,
      spanEnd: dataStart + compressedSize,
    });
    position = end;
  }
  if (position !== eocd) {
    throw new DrawingArchiveError("invalid-archive", "ZIP central directory size mismatch");
  }
  const ordered = [...entries].sort((a, b) => a.spanStart - b.spanStart);
  let cursor = 0;
  for (const entry of ordered) {
    if (entry.spanStart !== cursor) {
      throw new DrawingArchiveError("invalid-archive", "ZIP entry layout is invalid");
    }
    cursor = entry.spanEnd;
  }
  if (cursor !== centralOffset) {
    throw new DrawingArchiveError("invalid-archive", "ZIP entry layout is invalid");
  }

  const files = new Map();
  for (const entry of entries) {
    let data;
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.uncompressedSize) {
        throw new DrawingArchiveError("corrupt", "Invalid stored ZIP entry");
      }
      data = bytes.slice(entry.dataStart, entry.dataStart + entry.compressedSize);
    } else {
      const output = new Uint8Array(entry.uncompressedSize + 1);
      let result;
      try {
        result = inflateSync(bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize), {
          out: output,
        });
      } catch (error) {
        throw new DrawingArchiveError("corrupt", "Damaged compressed archive entry", { cause: error });
      }
      if (result.length !== entry.uncompressedSize) {
        throw new DrawingArchiveError("corrupt", "Archive entry size mismatch");
      }
      data = result;
    }
    if (crc32(data) !== entry.crc) {
      throw new DrawingArchiveError("corrupt", "Archive entry checksum mismatch");
    }
    files.set(entry.name, data);
  }
  return files;
}

function readArchive(bytes, options) {
  const limits = resolveLimits(options && options.limits);
  const files = parseZip(bytes, limits);
  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) {
    throw new DrawingArchiveError("invalid-entry", "Archive manifest is missing");
  }
  const documentBytes = files.get("document.json");
  if (!documentBytes) {
    throw new DrawingArchiveError("invalid-entry", "Archive document is missing");
  }
  const manifestText = decodeStrictUtf8(manifestBytes, "invalid-manifest", "Manifest");
  const manifestRaw = parseJsonObject(manifestText, "invalid-manifest", "Manifest");
  const manifest = validateManifest(manifestRaw, limits);

  const expectedNames = new Set(["manifest.json", "document.json"]);
  for (const revision of manifest.revisions) expectedNames.add(revision.path);
  for (const asset of manifest.assets) expectedNames.add(asset.path);
  for (const name of files.keys()) {
    if (!expectedNames.has(name)) {
      throw new DrawingArchiveError("invalid-entry", "Archive contains an undeclared entry");
    }
  }
  for (const name of expectedNames) {
    if (!files.has(name)) {
      throw new DrawingArchiveError("invalid-entry", "Archive entry listed in manifest is missing");
    }
  }

  const assets = new Map();
  for (const entry of manifest.assets) {
    const data = files.get(entry.path);
    if (data.length !== entry.bytes) {
      throw new DrawingArchiveError("invalid-asset", "SVG asset size mismatch");
    }
    if (data.length > limits.maxAssetBytes) {
      throw new DrawingArchiveError("too-large", "SVG asset exceeds the size limit");
    }
    if (sha256Hex(data) !== entry.sha256) {
      throw new DrawingArchiveError("invalid-asset", "SVG asset checksum mismatch");
    }
    const text = decodeStrictUtf8(data, "invalid-asset", "SVG asset");
    try {
      assertSafeComponentSvg(text);
    } catch (error) {
      throw new DrawingArchiveError("invalid-asset", "Invalid or unsafe SVG asset", { cause: error });
    }
    assets.set(entry.sha256, { hash: entry.sha256, text, bytes: data });
  }

  if (sha256Hex(documentBytes) !== manifest.documentSha256) {
    throw new DrawingArchiveError("invalid-archive", "Document checksum mismatch");
  }
  const documentText = decodeStrictUtf8(documentBytes, "invalid-archive", "Document");
  const documentValue = parseJsonObject(documentText, "invalid-archive", "Document");
  validateArtworkRefs(documentValue, assets);
  if (hasRevisionRelease(documentValue) && !validReleaseMetadata(documentValue)) {
    throw new DrawingArchiveError("invalid-revision", "Invalid document release metadata");
  }
  const documentProjectId = readProjectId(documentValue, "invalid-revision");

  const revisions = [];
  for (const entry of manifest.revisions) {
    const data = files.get(entry.path);
    if (sha256Hex(data) !== entry.sha256) {
      throw new DrawingArchiveError("invalid-revision", "Revision checksum mismatch");
    }
    const text = decodeStrictUtf8(data, "invalid-revision", "Revision");
    const value = parseJsonObject(text, "invalid-revision", "Revision");
    if (!validReleaseMetadata(value)) {
      throw new DrawingArchiveError("invalid-revision", "Invalid revision release metadata");
    }
    const release = value.revisionInfo.release;
    if (release.id !== entry.id) {
      throw new DrawingArchiveError("invalid-revision", "Revision identifier mismatch");
    }
    if (release.checksum !== entry.checksum) {
      throw new DrawingArchiveError("invalid-revision", "Revision release checksum mismatch");
    }
    validateArtworkRefs(value, assets);
    revisions.push({
      id: entry.id,
      path: entry.path,
      sha256: entry.sha256,
      checksum: entry.checksum,
      text,
      bytes: data,
      projectId: value.revisionInfo.projectId,
      parentId: value.revisionInfo.parentId,
    });
  }
  const revisionProjectId = validateRevisionGraph(revisions, documentProjectId);

  return {
    manifest,
    documentBytes,
    documentText,
    documentValue,
    documentProjectId,
    revisions,
    assets,
    projectId: documentProjectId ?? revisionProjectId,
  };
}

function checkEntryBudget(files, limits) {
  if (files.size > limits.maxEntries) {
    throw new DrawingArchiveError("too-large", "Drawing archive contains too many entries");
  }
  let total = 0;
  for (const data of files.values()) {
    total += data.length;
    if (total > limits.maxUnpackedBytes) {
      throw new DrawingArchiveError("too-large", "Drawing archive expands beyond the size limit");
    }
  }
}

function buildZip(files, limits) {
  checkEntryBudget(files, limits);
  const names = [...files.keys()].sort(compareStrings);
  const entries = {};
  for (const name of names) {
    entries[name] = [files.get(name), { level: COMPRESSION_LEVEL, mtime: FIXED_MTIME }];
  }
  let packed;
  try {
    packed = zipSync(entries, { level: COMPRESSION_LEVEL });
  } catch (error) {
    throw new DrawingArchiveError("invalid-archive", "Failed to pack drawing archive", { cause: error });
  }
  if (packed.length > limits.maxArchiveBytes) {
    throw new DrawingArchiveError("too-large", "Drawing archive exceeds the size limit");
  }
  return packed;
}

function buildManifest(documentBytes, revisions, assets) {
  return {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    document: "document.json",
    documentSha256: sha256Hex(documentBytes),
    revisions: [...revisions]
      .sort((a, b) => compareStrings(a.id, b.id))
      .map((revision) => ({
        id: revision.id,
        path: revision.path,
        sha256: revision.sha256,
        checksum: revision.checksum,
      })),
    assets: [...assets.values()]
      .sort((a, b) => compareStrings(a.hash, b.hash))
      .map((asset) => ({
        path: `assets/${asset.hash}.svg`,
        sha256: asset.hash,
        bytes: asset.bytes.length,
      })),
  };
}

function prepareRevisionInput(input, store, limits) {
  if (!isPlainObject(input)) {
    throw new DrawingArchiveError("invalid-revision", "Revision must be an object with raw JSON");
  }
  if (!validRevisionId(input.id)) {
    throw new DrawingArchiveError("invalid-revision", "Invalid revision identifier");
  }
  let raw;
  if (input.bytes !== undefined && input.text !== undefined) {
    if (!(input.bytes instanceof Uint8Array) || typeof input.text !== "string") {
      throw new DrawingArchiveError("invalid-revision", "Invalid revision text or bytes");
    }
    if (!bytesEqual(input.bytes, encodeText(input.text))) {
      throw new DrawingArchiveError("invalid-revision", "Revision text and bytes do not match");
    }
    raw = input.bytes;
  } else if (input.bytes !== undefined) {
    if (!(input.bytes instanceof Uint8Array)) {
      throw new DrawingArchiveError("invalid-revision", "Revision bytes must be a Uint8Array");
    }
    raw = input.bytes;
  } else if (input.text !== undefined) {
    if (typeof input.text !== "string") {
      throw new DrawingArchiveError("invalid-revision", "Revision text must be a string");
    }
    raw = encodeText(input.text);
  } else {
    throw new DrawingArchiveError("invalid-revision", "Revision text or bytes are required");
  }
  if (raw.length > limits.maxUnpackedBytes) {
    throw new DrawingArchiveError("too-large", "Revision exceeds the size limit");
  }
  const text = decodeStrictUtf8(raw, "invalid-revision", "Revision");
  const value = parseJsonObject(text, "invalid-revision", "Revision");
  if (!validReleaseMetadata(value)) {
    throw new DrawingArchiveError("invalid-revision", "Invalid revision release metadata");
  }
  const release = value.revisionInfo.release;
  if (release.id !== input.id) {
    throw new DrawingArchiveError("invalid-revision", "Revision identifier mismatch");
  }
  if (input.checksum !== undefined && input.checksum !== release.checksum) {
    throw new DrawingArchiveError("invalid-revision", "Revision checksum mismatch");
  }
  const digest = sha256Hex(raw);
  if (input.sha256 !== undefined) {
    if (typeof input.sha256 !== "string" || !HEX64.test(input.sha256) || input.sha256 !== digest) {
      throw new DrawingArchiveError("invalid-revision", "Revision SHA-256 mismatch");
    }
  }
  validateArtworkRefs(value, store);
  return {
    id: input.id,
    path: `revisions/Rev-${input.id}.json`,
    sha256: digest,
    checksum: release.checksum,
    text,
    bytes: raw,
    projectId: value.revisionInfo.projectId,
    parentId: value.revisionInfo.parentId,
  };
}

export function isDrawingArchive(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return false;
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  return (bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06);
}

export function inspectDrawingArchive(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array)) {
    throw new DrawingArchiveError("invalid-archive", "Drawing file must be a Uint8Array");
  }
  if (isDrawingArchive(bytes)) {
    const archive = readArchive(bytes, options);
    const version =
      typeof archive.documentValue.version === "number" && Number.isFinite(archive.documentValue.version)
        ? archive.documentValue.version
        : undefined;
    return {
      kind: "hdraw",
      formatVersion: archive.manifest.formatVersion,
      ...(version !== undefined ? { documentVersion: version } : {}),
      legacy: version === undefined || version < CURRENT_DOCUMENT_VERSION,
      released: hasRevisionRelease(archive.documentValue),
      ...(archive.projectId !== undefined ? { projectId: archive.projectId } : {}),
      revisionIds: archive.revisions.map((revision) => revision.id).sort(compareStrings),
    };
  }
  const limits = resolveLimits(options && options.limits);
  if (bytes.length > limits.maxArchiveBytes) {
    throw new DrawingArchiveError("too-large", "Drawing file exceeds the size limit");
  }
  let text;
  try {
    text = strictDecoder.decode(bytes);
  } catch {
    return { kind: "unknown", legacy: false, released: false };
  }
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { kind: "unknown", legacy: false, released: false };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new DrawingArchiveError("invalid-archive", "Invalid drawing JSON", { cause: error });
  }
  if (!isPlainObject(value)) {
    return { kind: "unknown", legacy: false, released: false };
  }
  const version =
    typeof value.version === "number" && Number.isFinite(value.version) ? value.version : undefined;
  const released = hasRevisionRelease(value);
  if (released && !validReleaseMetadata(value)) {
    throw new DrawingArchiveError("invalid-archive", "Invalid document release metadata");
  }
  const projectId =
    isPlainObject(value.revisionInfo) && typeof value.revisionInfo.projectId === "string"
      ? value.revisionInfo.projectId
      : undefined;
  return {
    kind: "json",
    ...(version !== undefined ? { documentVersion: version } : {}),
    legacy: version === undefined || version < CURRENT_DOCUMENT_VERSION,
    released,
    ...(projectId !== undefined ? { projectId } : {}),
  };
}

export async function packDrawingArchive(document, options = {}) {
  if (!isPlainObject(options)) {
    throw new DrawingArchiveError("invalid-archive", "Invalid drawing archive options");
  }
  const limits = resolveLimits(options.limits);
  if (!isPlainObject(document)) {
    throw new DrawingArchiveError("invalid-archive", "Document must be a JSON object");
  }
  const assets = collectAssetMap(options.assets, limits);
  const transformed = rewriteArtworkRefs(document, assets, limits);
  if (hasRevisionRelease(transformed) && !validReleaseMetadata(transformed)) {
    throw new DrawingArchiveError("invalid-revision", "Invalid document release metadata");
  }
  let documentJson;
  try {
    documentJson = JSON.stringify(transformed);
  } catch (error) {
    throw new DrawingArchiveError("invalid-archive", "Document is not JSON-serializable", { cause: error });
  }
  const documentBytes = encodeText(documentJson);
  if (documentBytes.length > limits.maxUnpackedBytes) {
    throw new DrawingArchiveError("too-large", "Document exceeds the size limit");
  }
  const revisionInputs = options.revisions === undefined ? [] : options.revisions;
  if (!Array.isArray(revisionInputs)) {
    throw new DrawingArchiveError("invalid-revision", "Revisions must be an array");
  }
  const revisions = [];
  for (const input of revisionInputs) {
    const revision = prepareRevisionInput(input, assets, limits);
    revisions.push(revision);
  }
  const documentProjectId = readProjectId(transformed, "invalid-revision");
  validateRevisionGraph(revisions, documentProjectId);

  const manifest = buildManifest(documentBytes, revisions, assets);
  const manifestBytes = encodeText(JSON.stringify(manifest));
  const files = new Map();
  files.set("manifest.json", manifestBytes);
  files.set("document.json", documentBytes);
  for (const revision of revisions) files.set(revision.path, revision.bytes);
  for (const asset of assets.values()) files.set(`assets/${asset.hash}.svg`, asset.bytes);
  return buildZip(files, limits);
}

export async function unpackDrawingArchive(bytes, options = {}) {
  const archive = readArchive(bytes, options);
  const assets = {};
  for (const hash of [...archive.assets.keys()].sort(compareStrings)) {
    assets[hash] = archive.assets.get(hash).text;
  }
  const document = hydrateArtwork(archive.documentValue, archive.assets);
  const revisions = archive.revisions.map((revision) => ({
    id: revision.id,
    path: revision.path,
    sha256: revision.sha256,
    checksum: revision.checksum,
    text: revision.text,
    bytes: revision.bytes,
  }));
  return {
    formatVersion: archive.manifest.formatVersion,
    document,
    documentRaw: archive.documentText,
    revisions,
    assets,
    manifest: archive.manifest,
  };
}

export async function appendDrawingArchiveRevision(bytes, snapshotTextOrDoc, options = {}) {
  if (!isPlainObject(options)) {
    throw new DrawingArchiveError("invalid-archive", "Invalid drawing archive options");
  }
  const limits = resolveLimits(options.limits);
  const archive = readArchive(bytes, options);
  let snapshot;
  if (typeof snapshotTextOrDoc === "string") {
    if (encodeText(snapshotTextOrDoc).length > limits.maxUnpackedBytes) {
      throw new DrawingArchiveError("too-large", "Revision snapshot exceeds the size limit");
    }
    snapshot = parseJsonObject(snapshotTextOrDoc, "invalid-revision", "Revision snapshot");
  } else if (isPlainObject(snapshotTextOrDoc)) {
    snapshot = snapshotTextOrDoc;
  } else {
    throw new DrawingArchiveError("invalid-revision", "Revision snapshot must be JSON text or an object");
  }
  if (!validReleaseMetadata(snapshot)) {
    throw new DrawingArchiveError("invalid-revision", "Invalid revision release metadata");
  }
  const release = snapshot.revisionInfo.release;
  let payload;
  try {
    payload = revisionChecksumPayload(snapshot);
  } catch (error) {
    throw new DrawingArchiveError("invalid-revision", "Invalid revision snapshot", { cause: error });
  }
  if (sha256Hex(encodeText(payload)) !== release.checksum) {
    throw new DrawingArchiveError("invalid-revision", "Revision checksum mismatch");
  }
  const id = release.id;
  const existingIds = new Set(archive.revisions.map((revision) => revision.id));
  if (existingIds.has(id)) {
    throw new DrawingArchiveError("invalid-revision", "Revision already exists");
  }
  const parentId = snapshot.revisionInfo.parentId;
  if (parentId !== undefined && !existingIds.has(parentId)) {
    throw new DrawingArchiveError("invalid-revision", "Parent revision is missing from the archive");
  }
  if (archive.projectId !== undefined && snapshot.revisionInfo.projectId !== archive.projectId) {
    throw new DrawingArchiveError("invalid-revision", "Revision belongs to a different project");
  }

  const assets = new Map(archive.assets);
  const transformed = rewriteArtworkRefs(snapshot, assets, limits);
  let revisionJson;
  try {
    revisionJson = JSON.stringify(transformed);
  } catch (error) {
    throw new DrawingArchiveError("invalid-revision", "Revision is not JSON-serializable", { cause: error });
  }
  const revisionBytes = encodeText(revisionJson);
  if (revisionBytes.length > limits.maxUnpackedBytes) {
    throw new DrawingArchiveError("too-large", "Revision exceeds the size limit");
  }
  const revision = {
    id,
    path: `revisions/Rev-${id}.json`,
    sha256: sha256Hex(revisionBytes),
    checksum: release.checksum,
    bytes: revisionBytes,
    projectId: snapshot.revisionInfo.projectId,
    parentId,
  };
  const revisions = [...archive.revisions, revision];
  validateRevisionGraph(revisions, archive.documentProjectId);

  const manifest = buildManifest(archive.documentBytes, revisions, assets);
  const manifestBytes = encodeText(JSON.stringify(manifest));
  const files = new Map();
  files.set("manifest.json", manifestBytes);
  files.set("document.json", archive.documentBytes);
  for (const entry of revisions) files.set(entry.path, entry.bytes);
  for (const asset of assets.values()) files.set(`assets/${asset.hash}.svg`, asset.bytes);
  const packed = buildZip(files, limits);
  return {
    bytes: packed,
    revision: {
      id: revision.id,
      path: revision.path,
      sha256: revision.sha256,
      checksum: revision.checksum,
    },
  };
}

export async function listDrawingArchiveRevisions(bytes, options = {}) {
  const archive = readArchive(bytes, options);
  return archive.revisions
    .map((revision) => ({
      id: revision.id,
      name: `Rev-${revision.id}`,
      path: revision.path,
      sha256: revision.sha256,
      checksum: revision.checksum,
    }))
    .sort((a, b) => compareStrings(a.id, b.id));
}

function storeFromAssets(assets) {
  if (!isPlainObject(assets)) {
    throw new DrawingArchiveError("invalid-asset", "Drawing archive assets must be an object");
  }
  const store = new Map();
  for (const [hash, svg] of Object.entries(assets)) {
    if (!HEX64.test(hash) || typeof svg !== "string") {
      throw new DrawingArchiveError("invalid-asset", "Invalid drawing archive asset");
    }
    store.set(hash, { hash, text: svg });
  }
  return store;
}

export function hydrateArchiveDocument(rawOrDocument, assets) {
  const store = storeFromAssets(assets);
  let document;
  if (typeof rawOrDocument === "string") {
    document = parseJsonObject(rawOrDocument, "invalid-archive", "Document");
  } else if (isPlainObject(rawOrDocument)) {
    document = rawOrDocument;
  } else {
    throw new DrawingArchiveError("invalid-archive", "Document must be JSON text or an object");
  }
  return hydrateArtwork(document, store);
}

export function hydrateArchiveDocumentText(rawOrDocument, assets) {
  return JSON.stringify(hydrateArchiveDocument(rawOrDocument, assets));
}
