import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import {
  productionCsv,
  productionXlsx,
  productionLabelSvg,
  reportIssues,
  selectedReports,
  validateProductionData,
  zipFiles,
  RELEASE_REPORT_IDS,
} from "../shared/production-export.mjs";
import {
  appendDrawingArchiveRevision,
  hydrateArchiveDocumentText,
  inspectDrawingArchive,
  unpackDrawingArchive,
} from "../shared/drawing-archive.mjs";
import { revisionChecksumPayload, validReleaseMetadata } from "../shared/revision-checksum.mjs";
import { assertWritableRevisionPath } from "./revision-path.mjs";

const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const FORMATS = new Set(["csv", "xlsx", "pdf", "svg"]);
const CANCELLED = Symbol("publication cancelled");
const digest = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const key = (file) =>
  process.platform === "win32" ? path.normalize(file).toLowerCase() : path.normalize(file);
const alive = (window) => !window.isDestroyed();
const missing = (error) => error?.code === "ENOENT";

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function approvedSnapshot(text) {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_SNAPSHOT_BYTES) {
    throw codedError("invalid", "Invalid revision snapshot");
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw codedError("invalid", "Invalid revision snapshot JSON");
  }
  if (!validReleaseMetadata(doc)) throw codedError("invalid", "Invalid revision release metadata");
  // Match the serialized document boundary in core/production-revision.ts.
  if (
    doc.version !== 2 ||
    Object.hasOwn(doc, "connectorTypes") ||
    ![doc.nodes, doc.segments, doc.inlines, doc.tables, doc.contacts, doc.wires, doc.components].every(
      Array.isArray,
    ) ||
    typeof doc.meta.title !== "string" ||
    typeof doc.meta.partNumber !== "string"
  )
    throw codedError("invalid", "Invalid approved revision document");
  if (digest(revisionChecksumPayload(doc)) !== doc.revisionInfo.release.checksum) {
    throw codedError("invalid", "Revision checksum mismatch");
  }
  return doc;
}

function validDestination(file, extension) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return false;
  const name = path.basename(file);
  return (
    name.length <= 255 &&
    !DEVICE_NAME.test(name) &&
    !/[\\/:*?"<>|]/.test(name) &&
    !Array.from(name).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    path.extname(name).toLowerCase() === `.${extension}`
  );
}

async function writeExport(target, bytes) {
  await assertWritableRevisionPath(target);
  const temporary = path.join(path.dirname(target), `.harness-export-${randomUUID()}.tmp`);
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await assertWritableRevisionPath(target);
    await fs.rename(temporary, target);
  } finally {
    await fs.unlink(temporary).catch((error) => {
      if (!missing(error)) throw error;
    });
  }
}

function checkPdf(pdf) {
  if (pdf === "cancelled") return pdf;
  if (!Buffer.isBuffer(pdf) || !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")))
    throw new Error("Invalid generated PDF");
  return pdf;
}

function svgEntries(data, reports) {
  const marking = reports.find(({ id }) => id === "marking");
  if (!marking?.labelPages?.length) throw new Error("No printable label sheets");
  return marking.labelPages.map((page, i) => [
    `marking-${data.status}-${String(i + 1).padStart(3, "0")}.svg`,
    productionLabelSvg(data, marking, page),
  ]);
}

function releaseData(doc, rawData) {
  const data = validateProductionData(rawData);
  const { release, parentId } = doc.revisionInfo;
  const ids = data.reports.map(({ id }) => id);
  if (
    data.status !== "approved" ||
    ids.length !== RELEASE_REPORT_IDS.length + (parentId === undefined ? 0 : 1) ||
    !RELEASE_REPORT_IDS.every((id) => ids.includes(id)) ||
    (parentId !== undefined && !ids.includes("comparison")) ||
    reportIssues(data, data.reports).some(({ blocking }) => blocking) ||
    doc.meta.title !== data.title ||
    doc.meta.partNumber !== data.partNumber ||
    doc.meta.revision !== data.revision ||
    release.locale !== data.locale
  )
    throw codedError(
      "invalid",
      "Report data does not match the approved revision or contains blocking issues",
    );
  if (
    !data.reports.find(({ id }) => id === "marking").labelPages?.length ||
    data.reports
      .find(({ id }) => id === "assembly")
      .tables.some((table) => table.connectorNodeId && !table.graphicSvg)
  ) {
    throw codedError("invalid", "Approved revision is missing label sheets or connector graphics");
  }
  return data;
}

function verifiedRevision(contents, revision) {
  const text = hydrateArchiveDocumentText(revision.text, contents.assets);
  const doc = approvedSnapshot(text);
  return { text, doc };
}

async function readArchive(bytes, inspection) {
  if (inspection && !inspection.damaged) {
    if (inspection.kind !== "hdraw") {
      throw codedError("invalid", "The linked file is not a .hdraw drawing archive");
    }
  } else if (!inspection) {
    let found;
    try {
      found = inspectDrawingArchive(bytes);
    } catch (error) {
      if (error?.code === "too-large") throw error;
      throw codedError("invalid", error instanceof Error ? error.message : String(error));
    }
    if (found.kind !== "hdraw") {
      throw codedError("invalid", "The linked file is not a .hdraw drawing archive");
    }
  }
  try {
    return await unpackDrawingArchive(bytes);
  } catch (error) {
    if (error?.code === "too-large") throw error;
    throw codedError("invalid", error instanceof Error ? error.message : String(error));
  }
}

function verifyRevisions(contents) {
  const verified = new Map();
  for (const revision of contents.revisions) {
    try {
      verified.set(revision.id, {
        ...verifiedRevision(contents, revision),
        checksum: revision.checksum,
        sha256: revision.sha256,
      });
    } catch (error) {
      const name = `Rev-${revision.id}`;
      throw codedError(
        error?.code === "invalid" ? "invalid" : "io",
        `${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return verified;
}

/** Native production capabilities backed by the linked `.hdraw` archive. */
export function createProductionService({
  fileService,
  showSaveDialog,
  renderPdf,
  buildTrustedReleaseReports,
}) {
  const owners = new Map();
  const stateFor = (owner) => {
    if (!owners.has(owner)) owners.set(owner, { revisions: new Map() });
    return owners.get(owner);
  };
  const current = (owner, state, window) => owners.get(owner) === state && alive(window);

  return {
    revokeOwner(owner) {
      owners.delete(owner);
    },

    async browse(owner, window, projectId) {
      if (
        projectId !== undefined &&
        (typeof projectId !== "string" || !projectId.trim() || projectId.trim() !== projectId)
      ) {
        throw codedError("invalid", "Invalid project identifier");
      }
      if (!alive(window)) return null;
      const state = stateFor(owner);
      const source = fileService.boundState(owner);
      if (!source) throw codedError("invalid", "No linked drawing file");
      const reading = await fileService.readBound(owner);
      if (!current(owner, state, window)) return null;
      const contents = await readArchive(reading.bytes, reading.inspection);
      const verified = verifyRevisions(contents);
      if (projectId !== undefined) {
        for (const revision of contents.revisions) {
          if (verified.get(revision.id).doc.revisionInfo.projectId !== projectId) {
            throw codedError("invalid", `Rev-${revision.id}: Different project identifier`);
          }
        }
      }
      const entries = contents.revisions.map((revision) => {
        const item = verified.get(revision.id);
        const token = randomUUID();
        state.revisions.set(token, {
          path: reading.path,
          revisionId: revision.id,
          checksum: revision.checksum,
          sha256: revision.sha256,
          projectId: item.doc.revisionInfo.projectId,
        });
        return { token, name: `Rev-${revision.id}`, text: item.text };
      });
      return { entries };
    },

    async openRevision(owner, token) {
      const state = owners.get(owner);
      const granted = state?.revisions.get(token);
      if (!granted) throw codedError("invalid", "Unauthorized revision token");
      const source = fileService.boundState(owner);
      if (!source) throw codedError("invalid", "No linked drawing file");
      if (key(source.path) !== key(granted.path)) {
        throw codedError("stale", "The revision grant no longer refers to the linked file");
      }
      const reading = await fileService.readBound(owner);
      const contents = await readArchive(reading.bytes, reading.inspection);
      const revision = contents.revisions.find((entry) => entry.id === granted.revisionId);
      if (!revision) throw codedError("invalid", "The revision is missing from the drawing archive");
      if (revision.checksum !== granted.checksum || revision.sha256 !== granted.sha256) {
        throw codedError("invalid", "The revision changed in the drawing archive");
      }
      const item = verifiedRevision(contents, revision);
      if (item.doc.revisionInfo.projectId !== granted.projectId) {
        throw codedError("invalid", "Revision belongs to a different project");
      }
      return {
        path: source.path,
        revision: granted.revisionId,
        digest: reading.digest,
        name: path.basename(source.path),
      };
    },

    async exportReport(owner, window, request) {
      if (!FORMATS.has(request?.format)) throw new Error("Invalid production export format");
      const data = validateProductionData(request.data);
      const reports = selectedReports(data, request.reportId);
      if (!alive(window)) return "cancelled";
      const state = stateFor(owner);
      let extension = request.format;
      let bytes;
      switch (request.format) {
        case "csv":
          bytes = productionCsv(data, reports);
          break;
        case "xlsx":
          bytes = await productionXlsx(data, reports);
          break;
        case "pdf":
          bytes = checkPdf(await renderPdf(window, { data, reportId: request.reportId }));
          break;
        case "svg": {
          const entries = svgEntries(data, reports);
          if (entries.length === 1) bytes = Buffer.from(entries[0][1]);
          else {
            extension = "zip";
            bytes = await zipFiles(entries);
          }
          break;
        }
      }
      if (bytes === "cancelled" || !current(owner, state, window)) return "cancelled";
      const name = `${request.reportId ?? "production"}-${data.status}.${extension}`;
      const destination = await showSaveDialog(window, {
        defaultPath: name,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
        properties: ["showOverwriteConfirmation"],
      });
      if (destination.canceled || !current(owner, state, window)) return "cancelled";
      if (!validDestination(destination.filePath, extension))
        throw new Error("Invalid production export destination");
      await writeExport(destination.filePath, bytes);
      return "done";
    },

    async publish(owner, window, request) {
      const state = stateFor(owner);
      if (!current(owner, state, window)) return null;
      const doc = approvedSnapshot(request?.snapshotText);
      releaseData(doc, request.data);
      const { projectId, parentId, release } = doc.revisionInfo;
      const source = fileService.boundState(owner);
      if (!source) throw codedError("invalid", "No linked drawing file");
      const fileName = path.basename(source.path);
      try {
        const outcome = await fileService.mutateBoundArchive(owner, {
          expectedRevision: request.expectedRevision,
          transform: async (currentFile) => {
            if (!current(owner, state, window)) throw CANCELLED;
            const contents = await readArchive(currentFile.bytes, currentFile.inspection);
            const existing = verifyRevisions(contents);
            if (existing.has(release.id)) throw codedError("exists", "Revision already exists");
            const documentProjectId =
              contents.document?.revisionInfo && typeof contents.document.revisionInfo.projectId === "string"
                ? contents.document.revisionInfo.projectId
                : undefined;
            const archiveProjectId =
              documentProjectId ??
              (contents.revisions.length
                ? existing.get(contents.revisions[0].id).doc.revisionInfo.projectId
                : undefined);
            if (archiveProjectId !== undefined && archiveProjectId !== projectId) {
              throw codedError("invalid", "Different project identifier");
            }
            let parent;
            if (parentId !== undefined) {
              parent = existing.get(parentId);
              if (!parent) {
                throw codedError(
                  "invalid",
                  "The approved parent revision is missing from the selected project archive",
                );
              }
            } else if (contents.revisions.length) {
              throw codedError("invalid", "The project already contains approved revisions");
            }
            // Only independent model output participates in the approved release.
            // The renderer's proposal cannot supply rows, label artwork, or diagnostics.
            releaseData(doc, buildTrustedReleaseReports(request.snapshotText, parent?.text, release.locale));
            if (!current(owner, state, window)) throw CANCELLED;
            const appended = await appendDrawingArchiveRevision(currentFile.bytes, request.snapshotText);
            return {
              bytes: appended.bytes,
              result: {
                revisionId: release.id,
                checksum: appended.revision.checksum,
              },
            };
          },
        });
        return { ...outcome.result, fileRevision: outcome.snapshot.revision, fileName };
      } catch (error) {
        if (error === CANCELLED) return null;
        throw error;
      }
    },
  };
}
