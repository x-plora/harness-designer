import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { TextDecoder } from "node:util";
import { crc32 } from "node:zlib";
import Ajv from "ajv";
import yauzl from "yauzl";
import yazl from "yazl";
import { assertSafeComponentSvg } from "./component-svg.mjs";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_ARCHIVE_SIZE = 128 * 1024 * 1024;
const MAX_TOTAL_SIZE = 128 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const manifestName = "library.json";
const schemaName = "component.schema.json";
// An archive may contain a copy of the schema for authors. Validation always uses the application's schema.
const schema = JSON.parse(
  await readFile(new URL(`../libs/x-components/${schemaName}`, import.meta.url), "utf8"),
);
const ajv = new Ajv({ strict: false, strictNumbers: true, allErrors: true });
const validateDescriptor = ajv.compile(schema);
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const reservedName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function safePathSegment(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 255 &&
    !/[<>:"/\\|?*\p{Cc}]/u.test(name) &&
    !/[. ]$/.test(name) &&
    !reservedName.test(name)
  );
}

function checkPath(name, directory = false) {
  const parts = name.split("/");
  if (parts.length > 2 || !parts.every(safePathSegment) || (directory && parts.length !== 1)) {
    throw new Error(`Invalid library path: ${name}`);
  }
  if (!directory && parts.length === 1 && name !== manifestName && name !== schemaName) {
    throw new Error(`Unexpected root library file: ${name}`);
  }
  if (!directory && parts.length === 2 && !/\.(?:json|svg)$/i.test(parts[1])) {
    throw new Error(`Unexpected library entry: ${name}`);
  }
  return parts;
}

function pathKey(name) {
  return name.normalize("NFC").toLowerCase();
}

function addUniquePath(paths, name) {
  const key = pathKey(name);
  if (paths.has(key)) throw new Error(`Duplicate library path: ${name}`);
  paths.add(key);
  if (paths.size > MAX_ENTRIES) throw new Error("Too many library entries");
}

async function readBoundedFile(file, limit) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error(`Invalid library file or size: ${file}`);
  const handle = await open(file, "r");
  try {
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error(`Library file changed during reading: ${file}`);
    return data.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

async function readSourceEntries(directory) {
  const files = new Map();
  const directories = new Set();
  const paths = new Set();
  let total = 0;
  async function addFile(name, file) {
    checkPath(name);
    addUniquePath(paths, name);
    const data = await readBoundedFile(file, Math.min(MAX_TOTAL_SIZE - total, MAX_FILE_SIZE));
    total += data.length;
    files.set(name, data);
  }
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const location = path.join(directory, entry.name);
    if (entry.isFile()) await addFile(entry.name, location);
    else if (entry.isDirectory()) {
      checkPath(entry.name, true);
      addUniquePath(paths, entry.name);
      directories.add(entry.name);
      for (const child of await readdir(location, { withFileTypes: true })) {
        if (!child.isFile()) throw new Error(`Unsupported library entry: ${entry.name}/${child.name}`);
        await addFile(`${entry.name}/${child.name}`, path.join(location, child.name));
      }
    } else throw new Error(`Unsupported library entry: ${entry.name}`);
  }
  return { files, directories };
}

function verifyDataDescriptor(data, offset, entry, zip64) {
  // The signature is optional. The declared size format is mandatory even for empty ZIP64 files.
  const signed = data.length >= offset + 4 && data.readUInt32LE(offset) === 0x08074b50;
  const descriptorSize = zip64 ? 20 : 12;
  for (const start of signed ? [offset + 4, offset] : [offset]) {
    if (data.length < start + descriptorSize || data.readUInt32LE(start) !== entry.crc32) continue;
    const sizesMatch = zip64
      ? data.readBigUInt64LE(start + 4) === BigInt(entry.compressedSize) &&
        data.readBigUInt64LE(start + 12) === BigInt(entry.uncompressedSize)
      : data.readUInt32LE(start + 4) === entry.compressedSize &&
        data.readUInt32LE(start + 8) === entry.uncompressedSize;
    if (sizesMatch) return;
  }
  throw new Error(`ZIP data descriptor mismatch: ${entry.fileName}`);
}

/** Local headers are checked against the directory before the decoded contents are accepted. */
async function verifyLocalHeader(zip, data, entry) {
  const local = await zip.readLocalFileHeaderPromise(entry);
  if (
    !local.fileName.equals(entry.fileNameRaw) ||
    local.generalPurposeBitFlag !== entry.generalPurposeBitFlag ||
    local.compressionMethod !== entry.compressionMethod
  ) {
    throw new Error(`ZIP local header mismatch: ${entry.fileName}`);
  }

  const extras = yauzl.parseExtraFields(local.extraField);
  // Unicode path fields may appear only in the central directory. The raw fallback
  // name still has to be safe and an effective local override must agree with the directory.
  const rawName = yauzl.getFileNameLowLevel(local.generalPurposeBitFlag, local.fileName, [], true);
  const localName = yauzl.getFileNameLowLevel(local.generalPurposeBitFlag, local.fileName, extras, true);
  for (const name of [rawName, localName]) {
    const directory = name.endsWith("/");
    checkPath(directory ? name.slice(0, -1) : name, directory);
  }
  if (localName !== rawName && localName !== entry.fileName)
    throw new Error(`ZIP local Unicode path mismatch: ${entry.fileName}`);

  const zip64Marker = 0xffffffff;
  if (entry.generalPurposeBitFlag & 8) {
    // Streaming writers place the CRC and sizes after the compressed entry instead of in its header.
    // Some writers declare ZIP64 in the local header (Python), others in the central directory (yazl).
    const zip64 =
      local.compressedSize === zip64Marker ||
      local.uncompressedSize === zip64Marker ||
      extras.some((extra) => extra.id === 0x0001 && extra.data.length >= 16) ||
      entry.extraFields.some((extra) => extra.id === 0x0001 && extra.data.length >= 8);
    verifyDataDescriptor(data, local.fileDataStart + entry.compressedSize, entry, zip64);
    return;
  }

  let { compressedSize, uncompressedSize } = local;
  if (compressedSize === zip64Marker || uncompressedSize === zip64Marker) {
    // A ZIP64 local extra field contains both sizes. Central entries may encode only
    // the fields that overflow; yauzl has already resolved those values for `entry`.
    const zip64 = extras.find((extra) => extra.id === 0x0001)?.data;
    if (!zip64 || zip64.length < 16) throw new Error(`Invalid ZIP64 local sizes: ${entry.fileName}`);
    if (uncompressedSize === zip64Marker) uncompressedSize = Number(zip64.readBigUInt64LE(0));
    if (compressedSize === zip64Marker) compressedSize = Number(zip64.readBigUInt64LE(8));
  }
  if (
    local.crc32 !== entry.crc32 ||
    compressedSize !== entry.compressedSize ||
    uncompressedSize !== entry.uncompressedSize
  ) {
    throw new Error(`ZIP local header CRC or size mismatch: ${entry.fileName}`);
  }
}

async function readZipEntries(file) {
  const data = await readBoundedFile(file, MAX_ARCHIVE_SIZE);
  const zip = await yauzl.fromBufferPromise(data, {
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  const files = new Map();
  const directories = new Set();
  const paths = new Set();
  let total = 0;
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error("Too many library entries");
    for await (const entry of zip.eachEntry()) {
      const directory = entry.fileName.endsWith("/");
      const name = directory ? entry.fileName.slice(0, -1) : entry.fileName;
      const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (fileType && fileType !== (directory ? 0o040000 : 0o100000))
        throw new Error(`Unsupported library entry type: ${name}`);
      const parts = checkPath(name, directory);
      addUniquePath(paths, name);
      if (entry.generalPurposeBitFlag & 1) throw new Error(`Encrypted library entry: ${name}`);
      if (entry.uncompressedSize > MAX_FILE_SIZE || total + entry.uncompressedSize > MAX_TOTAL_SIZE) {
        throw new Error(`Library entry exceeds size limit: ${name}`);
      }
      await verifyLocalHeader(zip, data, entry);
      if (directory) {
        if (entry.uncompressedSize !== 0 || entry.crc32 !== 0)
          throw new Error(`Invalid ZIP directory: ${name}`);
        directories.add(name);
      }
      if (parts.length === 2) directories.add(parts[0]);
      const stream = await zip.openReadStreamPromise(entry);
      let size = 0;
      const chunks = [];
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > entry.uncompressedSize || size > MAX_FILE_SIZE)
          throw new Error(`Library entry size mismatch: ${name}`);
        chunks.push(chunk);
      }
      const contents = Buffer.concat(chunks, size);
      if (size !== entry.uncompressedSize || crc32(contents) !== entry.crc32)
        throw new Error(`Library entry CRC mismatch: ${name}`);
      total += size;
      if (!directory) files.set(name, contents);
    }
  } finally {
    zip.close();
  }
  return { files, directories };
}

function parseJson(data, name) {
  if (!data) throw new Error(`Missing library file: ${name}`);
  try {
    return JSON.parse(textDecoder.decode(data));
  } catch (error) {
    throw new Error(`Invalid JSON: ${name}`, { cause: error });
  }
}

function validateManifest(manifest) {
  if (
    !manifest ||
    manifest.schemaVersion !== 1 ||
    !Number.isSafeInteger(manifest.version) ||
    manifest.version < 1 ||
    !safePathSegment(manifest.id) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(manifest.id) ||
    typeof manifest.name !== "string" ||
    !manifest.name.trim() ||
    !Array.isArray(manifest.categories) ||
    !manifest.categories.length ||
    !manifest.categories.every(safePathSegment) ||
    new Set(manifest.categories.map(pathKey)).size !== manifest.categories.length ||
    manifest.categories.some((category) => [manifestName, schemaName].includes(pathKey(category)))
  ) {
    throw new Error("Invalid library manifest");
  }
}

export function verifyGeometry(descriptor) {
  const { type, id, order, properties: props } = descriptor;
  if (id !== id.trim() || (order !== undefined && !Number.isSafeInteger(order)))
    throw new Error(`Invalid component identifier or order: ${id}`);
  if (type === "conduit" && props.innerDiameterMm >= props.outerDiameterMm)
    throw new Error(`Invalid conduit diameters: ${id}`);
  if (type === "terminal" && props.wireSectionMinMm2 > props.wireSectionMaxMm2)
    throw new Error(`Invalid terminal wire section range: ${id}`);
  if (type === "equipment") {
    if (props.connection === "direct") {
      const nonempty = (value) => typeof value === "string" && value.trim() !== "";
      const coordinate = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
      if (
        (props.designationPrefix !== undefined && !nonempty(props.designationPrefix)) ||
        (props.fuseStyle !== undefined && !nonempty(props.fuseStyle))
      )
        throw new Error(`Invalid equipment designation or fuse style: ${id}`);
      if (!Array.isArray(props.nodes) || !props.nodes.length)
        throw new Error(`Invalid equipment nodes: ${id}`);
      const nodes = new Set();
      for (const node of props.nodes) {
        if (!nonempty(node) || nodes.has(node)) throw new Error(`Invalid equipment node: ${id}`);
        nodes.add(node);
      }
      if (!Array.isArray(props.pins) || !props.pins.length) throw new Error(`Invalid equipment pins: ${id}`);
      const pinIds = new Set();
      for (const pin of props.pins) {
        if (
          !pin ||
          typeof pin !== "object" ||
          Array.isArray(pin) ||
          Object.keys(pin).some((key) => key !== "id" && key !== "x" && key !== "y" && key !== "node") ||
          !nonempty(pin.id) ||
          pinIds.has(pin.id) ||
          !coordinate(pin.x) ||
          !coordinate(pin.y) ||
          !nonempty(pin.node) ||
          !nodes.has(pin.node)
        )
          throw new Error(`Invalid equipment pin: ${id}`);
        pinIds.add(pin.id);
      }
      if (
        Object.hasOwn(props, "nominalLengthMm") ||
        Object.hasOwn(props, "outerDiameterMm") ||
        Object.hasOwn(props, "conductors") ||
        Object.hasOwn(props, "connector")
      )
        throw new Error(`Mixed equipment properties: ${id}`);
      if (!Array.isArray(props.fuseSlots)) throw new Error(`Invalid equipment fuse slots: ${id}`);
      const slotIds = new Set();
      for (const slot of props.fuseSlots) {
        if (
          !slot ||
          typeof slot !== "object" ||
          Array.isArray(slot) ||
          Object.keys(slot).some(
            (key) => key !== "id" && key !== "x" && key !== "y" && key !== "from" && key !== "to",
          ) ||
          !nonempty(slot.id) ||
          slotIds.has(slot.id) ||
          !coordinate(slot.x) ||
          !coordinate(slot.y) ||
          !nonempty(slot.from) ||
          !nonempty(slot.to) ||
          !nodes.has(slot.from) ||
          !nodes.has(slot.to) ||
          slot.from === slot.to
        )
          throw new Error(`Invalid equipment fuse slot: ${id}`);
        slotIds.add(slot.id);
      }
    } else {
      if (Object.hasOwn(props, "connection") || Object.hasOwn(props, "fuseSlots"))
        throw new Error(`Mixed equipment properties: ${id}`);
      const conductorIds = new Set(props.conductors.map(({ id: conductorId }) => conductorId));
      if (conductorIds.size !== props.conductors.length)
        throw new Error(`Duplicate equipment conductor ID: ${id}`);
      if (props.connector) {
        const entries = Object.entries(props.connector.pins);
        if (
          entries.length !== conductorIds.size ||
          entries.some(([conductor, pin]) => !conductorIds.has(conductor) || pin !== pin.trim()) ||
          new Set(entries.map(([, pin]) => pin)).size !== entries.length
        )
          throw new Error(`Invalid equipment connector mapping: ${id}`);
      }
    }
  }
  if (type !== "connector") return;
  const pins = new Set(props.pins);
  if (props.pins.some((pin) => pin !== pin.trim())) throw new Error(`Invalid connector pin labels: ${id}`);
  const byPin = Object.entries(props.compatibleTerminalIdsByPin ?? {});
  if (byPin.some(([pin]) => !pins.has(pin))) throw new Error(`Invalid terminal compatibility pin: ${id}`);
  const terminalIds = [props.compatibleTerminalIds ?? [], ...byPin.map(([, ids]) => ids)];
  if (terminalIds.some((ids) => ids.some((terminalId) => terminalId !== terminalId.trim())))
    throw new Error(`Invalid terminal compatibility identifier: ${id}`);
  for (const side of ["wireSide", "latchSide", "topSide"]) {
    if (side === "topSide" && !props.topSide) continue;
    const labels = props[side].contacts.map(({ label }) => label);
    const contacts = new Set(labels);
    if (
      labels.some((label) => !pins.has(label)) ||
      contacts.size !== labels.length ||
      (side !== "topSide" && contacts.size !== pins.size)
    ) {
      throw new Error(`Invalid connector contacts: ${id} (${side})`);
    }
  }
}

function digestEntries(files) {
  const hash = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    const data = files.get(name);
    hash.update(JSON.stringify([name, data.length]));
    hash.update(data);
  }
  return hash.digest("hex");
}

function verifyEntries({ files, directories }) {
  const manifest = parseJson(files.get(manifestName), manifestName);
  validateManifest(manifest);
  const categories = new Set(manifest.categories);
  for (const directory of directories) {
    if (!categories.has(directory)) throw new Error(`Unknown library category: ${directory}`);
  }
  const components = [];
  const ids = new Map();
  const svg = new Map();
  for (const [name, data] of files) {
    if (!/\.svg$/i.test(name)) continue;
    try {
      const contents = textDecoder.decode(data);
      assertSafeComponentSvg(contents);
      svg.set(name, contents);
    } catch (error) {
      throw new Error(`Invalid SVG: ${name}: ${error.message}`, { cause: error });
    }
  }
  for (const name of [...files.keys()].sort()) {
    if (name === schemaName || name === manifestName || !/\.json$/i.test(name)) continue;
    const descriptor = parseJson(files.get(name), name);
    if (!validateDescriptor(descriptor))
      throw new Error(`Invalid component descriptor: ${name}: ${ajv.errorsText(validateDescriptor.errors)}`);
    verifyGeometry(descriptor);
    if (ids.has(descriptor.id)) throw new Error(`Duplicate library component: ${descriptor.id}`);
    ids.set(descriptor.id, descriptor);
    const directory = name.split("/")[0];
    const artwork = {};
    for (const [role, view] of Object.entries(descriptor.views)) {
      if (!safePathSegment(view) || !svg.has(`${directory}/${view}`))
        throw new Error(`Missing or invalid SVG view: ${name}: ${view}`);
      Object.defineProperty(artwork, role, { value: svg.get(`${directory}/${view}`), enumerable: true });
    }
    components.push({ descriptor, directory, artwork });
  }
  if (!components.length) throw new Error("Library contains no components");
  for (const { descriptor } of components) {
    if (descriptor.type === "equipment" && descriptor.properties.connector) {
      const { componentId, pins } = descriptor.properties.connector;
      const connector = ids.get(componentId);
      if (
        connector?.type !== "connector" ||
        Object.values(pins).some((pin) => !connector.properties.pins.includes(pin))
      )
        throw new Error(`Invalid equipment connector reference: ${descriptor.id}`);
    }
    if (descriptor.type === "insulator" && ids.get(descriptor.properties.terminalId)?.type !== "terminal") {
      throw new Error(`Missing terminal for insulator: ${descriptor.id}`);
    }
  }
  return { manifest, digest: digestEntries(files), components };
}

/** Load source or archive using the same verifier. */
export async function readLibrarySource(directory) {
  return verifyEntries(await readSourceEntries(directory));
}

export async function readLibraryFile(file) {
  return verifyEntries(await readZipEntries(file));
}

/** Build a verified library into a temporary archive, then atomically replace the output. */
export async function buildLibrary(sourceDirectory, outputFile) {
  const entries = await readSourceEntries(sourceDirectory);
  const verified = verifyEntries(entries);
  const output = path.resolve(outputFile);
  await mkdir(path.dirname(output), { recursive: true });
  const temporary = `${output}.${randomUUID()}.tmp`;
  const zip = new yazl.ZipFile();
  try {
    const timestamp = new Date("2000-01-01T00:00:00Z");
    for (const directory of [...entries.directories].sort())
      zip.addEmptyDirectory(directory, { mtime: timestamp });
    for (const name of [...entries.files.keys()].sort())
      zip.addBuffer(entries.files.get(name), name, { mtime: timestamp });
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(temporary, { flags: "wx" }));
    const packed = await readLibraryFile(temporary);
    if (packed.digest !== verified.digest)
      throw new Error("Built library contents do not match verified source");
    await rename(temporary, output);
    return packed;
  } finally {
    await rm(temporary, { force: true });
  }
}
