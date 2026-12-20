import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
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
  revisionChecksumPayload,
  validReleaseMetadata,
  validRevisionId,
} from "../shared/revision-checksum.mjs";
import { assertWritableRevisionPath } from "./revision-path.mjs";

const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const FORMATS = new Set(["csv", "xlsx", "pdf", "svg"]);
const LOCK = ".harness-publication.lock";
const CANCELLED = Symbol("publication cancelled");
const identity = (stat) => `${stat.dev}:${stat.ino}`;
const stamp = (stat) => `${identity(stat)}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
const digest = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const key = (file) =>
  process.platform === "win32" ? path.normalize(file).toLowerCase() : path.normalize(file);
const alive = (window) => !window.isDestroyed();
const missing = (error) => error?.code === "ENOENT";

async function lstat(file) {
  try {
    return await fs.lstat(file, { bigint: true });
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

async function folder(file) {
  const info = await lstat(file);
  if (!info?.isDirectory() || info.isSymbolicLink() || key(await fs.realpath(file)) !== key(file)) {
    throw new Error(`Missing or unsafe project directory: ${path.basename(file)}`);
  }
  return { path: file, identity: identity(info) };
}

async function checkFolder(entry) {
  if ((await folder(entry.path)).identity !== entry.identity) throw new Error("Project directory changed");
}

async function revisionsFolder(project, expected) {
  await checkFolder(project);
  const file = path.join(project.path, "revisions");
  const info = await lstat(file);
  if (!info && !expected) return null;
  const entry = await folder(file);
  if (expected && entry.identity !== expected.identity) throw new Error("Revisions directory changed");
  return entry;
}

function approvedSnapshot(text) {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_SNAPSHOT_BYTES) {
    throw new Error("Invalid revision snapshot");
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("Invalid revision snapshot JSON");
  }
  if (!validReleaseMetadata(doc)) throw new Error("Invalid revision release metadata");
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
    throw new Error("Invalid approved revision document");
  if (digest(revisionChecksumPayload(doc)) !== doc.revisionInfo.release.checksum) {
    throw new Error("Revision checksum mismatch");
  }
  return doc;
}

async function readReleasedFile(directory, expected) {
  await checkFolder(directory);
  const file = path.join(directory.path, "harness.json");
  const info = await lstat(file);
  if (
    !info?.isFile() ||
    info.isSymbolicLink() ||
    info.size > BigInt(MAX_SNAPSHOT_BYTES) ||
    (expected && stamp(info) !== expected.stamp)
  )
    throw new Error("Missing, unsafe or changed revision snapshot");
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await handle.stat({ bigint: true })) !== stamp(info))
      throw new Error("Revision snapshot changed");
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    await checkFolder(directory);
    const named = await lstat(file);
    if (!named || stamp(after) !== stamp(info) || stamp(named) !== stamp(info) || !named.isFile()) {
      throw new Error("Revision snapshot changed");
    }
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("Invalid UTF-8 revision snapshot");
    const doc = approvedSnapshot(text);
    const release = doc.revisionInfo.release;
    if (path.basename(directory.path) !== `Rev-${release.id}`)
      throw new Error("Revision name does not match snapshot");
    if (expected && expected.checksum !== release.checksum) throw new Error("Revision snapshot changed");
    return { file, stamp: stamp(info), checksum: release.checksum, text, doc, directory };
  } finally {
    await handle.close();
  }
}

async function scan(project, revisions, projectId) {
  if (!revisions) return [];
  await checkFolder(project);
  await checkFolder(revisions);
  const items = [];
  for (const name of (await fs.readdir(revisions.path)).sort()) {
    if (!/^Rev-/i.test(name)) continue;
    try {
      if (!name.startsWith("Rev-") || !validRevisionId(name.slice(4)))
        throw new Error("Invalid revision directory name");
      const directory = await folder(path.join(revisions.path, name));
      const item = await readReleasedFile(directory);
      const id = item.doc.revisionInfo.projectId;
      if (projectId !== undefined && id !== projectId) throw new Error("Different project identifier");
      projectId = id;
      items.push(item);
    } catch (error) {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    }
  }
  await checkFolder(revisions);
  return items;
}

async function writeDurable(file, bytes) {
  const handle = await fs.open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(directory) {
  // Windows does not expose a directory handle through Node's file API.
  if (process.platform === "win32") return;
  const handle = await fs.open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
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
    throw new Error("Report data does not match the approved revision or contains blocking issues");
  if (
    !data.reports.find(({ id }) => id === "marking").labelPages?.length ||
    data.reports
      .find(({ id }) => id === "assembly")
      .tables.some((table) => table.connectorNodeId && !table.graphicSvg)
  ) {
    throw new Error("Approved revision is missing label sheets or connector graphics");
  }
  return data;
}

/** Native project-folder capabilities and structured production output. */
export function createProductionService(
  { pickFolder, showSaveDialog, renderPdf, buildTrustedReleaseReports },
  { sync = syncDirectory, move = fs.rename, removeLock = fs.unlink } = {},
) {
  const owners = new Map();
  const stateFor = (owner) => {
    if (!owners.has(owner)) owners.set(owner, { revisions: new Map(), projects: new Map() });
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
        throw new Error("Invalid project identifier");
      }
      if (!alive(window)) return null;
      const state = stateFor(owner);
      const selected = await pickFolder(window);
      if (selected === null || !current(owner, state, window)) return null;
      if (typeof selected !== "string" || !path.isAbsolute(selected))
        throw new Error("Invalid project folder selection");
      const selectedInfo = await lstat(selected);
      if (!selectedInfo?.isDirectory() || selectedInfo.isSymbolicLink()) {
        throw new Error("Invalid project folder selection");
      }
      // The native picker authorizes this folder; canonicalize its ancestors
      // (e.g. /var on macOS) before issuing any descendant capabilities.
      const project = await folder(await fs.realpath(selected));
      const revisions = await revisionsFolder(project);
      const entries = await scan(project, revisions, projectId);
      if (!current(owner, state, window)) return null;
      const projectToken = randomUUID();
      state.projects.set(projectToken, {
        project,
        revisions,
        projectId: projectId ?? entries[0]?.doc.revisionInfo.projectId,
        parents: new Map(
          entries.map((entry) => [
            entry.doc.revisionInfo.release.id,
            {
              directory: entry.directory,
              stamp: entry.stamp,
              checksum: entry.checksum,
            },
          ]),
        ),
      });
      return {
        projectToken,
        entries: entries.map((entry) => {
          const token = randomUUID();
          state.revisions.set(token, {
            directory: entry.directory,
            stamp: entry.stamp,
            checksum: entry.checksum,
            project,
            revisions,
          });
          return { token, name: path.basename(entry.directory.path), text: entry.text };
        }),
      };
    },

    async revisionPath(owner, token) {
      const state = owners.get(owner);
      const entry = state?.revisions.get(token);
      if (!entry) throw new Error("Unauthorized revision token");
      await revisionsFolder(entry.project, entry.revisions);
      const verified = await readReleasedFile(entry.directory, entry);
      if (owners.get(owner) !== state) throw new Error("Unauthorized revision token");
      return verified.file;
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
      const state = owners.get(owner);
      const granted = state?.projects.get(request?.projectToken);
      if (!granted) throw new Error("Unauthorized project token");
      if (!current(owner, state, window)) return null;
      const doc = approvedSnapshot(request.snapshotText);
      releaseData(doc, request.data);
      const { projectId, parentId, release } = doc.revisionInfo;
      const { project } = granted;
      if (granted.projectId !== undefined && granted.projectId !== projectId)
        throw new Error("Different project identifier");
      await checkFolder(project);
      await assertWritableRevisionPath(project.path);
      // A project-wide exclusive lock prevents concurrent application instances
      // from publishing against the same parent or an initially empty folder.
      const lockPath = path.join(project.path, LOCK);
      const lock = await fs.open(lockPath, "wx", 0o600);
      let revisions;
      let createdRevisions = false;
      let stage;
      let committed = false;
      let destination;
      let failure;
      const warnings = [];
      try {
        await lock.sync();
        revisions = await revisionsFolder(project, granted.revisions);
        const existing = await scan(project, revisions, projectId);
        if (existing.some((entry) => key(entry.doc.revisionInfo.release.id) === key(release.id))) {
          throw new Error("Revision already exists");
        }
        const parentGrant = parentId === undefined ? undefined : granted.parents.get(parentId);
        if (parentId !== undefined && !parentGrant) {
          throw new Error("The approved parent revision is missing from the selected project folder");
        }
        if (existing.length && parentId === undefined)
          throw new Error("The project already contains approved revisions");
        const parent = parentGrant && (await readReleasedFile(parentGrant.directory, parentGrant));
        // Only independent model output participates in the approved package.
        // The renderer's proposal cannot supply rows, label artwork, or diagnostics.
        const data = releaseData(
          doc,
          buildTrustedReleaseReports(request.snapshotText, parent?.text, release.locale),
        );
        await assertWritableRevisionPath(project.path);
        if (!revisions) {
          await fs.mkdir(path.join(project.path, "revisions"));
          revisions = await revisionsFolder(project);
          createdRevisions = true;
        }
        destination = path.join(revisions.path, `Rev-${release.id}`);
        if (await lstat(destination)) throw new Error("Revision already exists");
        stage = await folder(await fs.mkdtemp(path.join(revisions.path, ".stage-")));
        await writeDurable(path.join(stage.path, "harness.json"), request.snapshotText);
        for (const report of data.reports) {
          if (!current(owner, state, window)) throw CANCELLED;
          await checkFolder(stage);
          const reports = [report];
          await writeDurable(path.join(stage.path, `${report.id}.xlsx`), await productionXlsx(data, reports));
          if (report.tables.length <= 1) {
            await writeDurable(path.join(stage.path, `${report.id}.csv`), productionCsv(data, reports));
          } else {
            for (const [i, table] of report.tables.entries()) {
              await writeDurable(
                path.join(stage.path, `${report.id}-${String(i + 1).padStart(3, "0")}.csv`),
                productionCsv(data, reports, table),
              );
            }
          }
          const pdf = checkPdf(await renderPdf(window, { data, reportId: report.id }));
          if (pdf === "cancelled" || !current(owner, state, window)) throw CANCELLED;
          await checkFolder(stage);
          await writeDurable(path.join(stage.path, `${report.id}.pdf`), pdf);
          if (report.labelPages?.length) {
            for (const [name, svg] of svgEntries(data, reports))
              await writeDurable(path.join(stage.path, name), svg);
          }
        }
        await sync(stage.path);
        await checkFolder(project);
        await assertWritableRevisionPath(project.path);
        await checkFolder(revisions);
        await checkFolder(stage);
        if (parentGrant) await readReleasedFile(parentGrant.directory, parentGrant);
        if (!current(owner, state, window)) throw CANCELLED;
        if (await lstat(destination)) throw new Error("Revision already exists");
        await move(stage.path, destination);
        committed = true;
        try {
          await sync(revisions.path);
        } catch (syncError) {
          // The rename made a complete release visible. Move only that exact
          // directory back to our staging path before reporting a failed release.
          try {
            await checkFolder(project);
            await checkFolder(revisions);
            await checkFolder({ ...stage, path: destination });
            if (await lstat(stage.path)) throw new Error("Staging path is occupied", { cause: syncError });
            await move(destination, stage.path);
            committed = false;
          } catch (rollbackError) {
            warnings.push(
              `Revision published, directory synchronization failed: ${syncError.message}. Rollback failed: ${rollbackError.message}`,
            );
          }
          if (!committed) throw syncError;
        }
      } catch (error) {
        failure = error ?? new Error("Publication failed");
      }
      const cleanupErrors = [];
      if (!committed) {
        try {
          if (stage) {
            // Clean only our own original directory. A replaced path is never
            // eligible for recursive deletion.
            await checkFolder(stage);
            await fs.rm(stage.path, { recursive: true });
          }
          if (createdRevisions) {
            await checkFolder(revisions);
            await fs.rmdir(revisions.path);
          }
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      try {
        let original;
        try {
          original = await lock.stat({ bigint: true });
        } finally {
          await lock.close();
        }
        await checkFolder(project);
        const named = await lstat(lockPath);
        if (named) {
          if (identity(named) !== identity(original)) throw new Error("Publication lock changed");
          await removeLock(lockPath);
        }
      } catch (error) {
        cleanupErrors.push(error);
      }
      if (committed) {
        for (const error of cleanupErrors)
          warnings.push(`Revision published, publication lock cleanup failed: ${error.message}`);
        return { directory: destination, ...(warnings.length ? { warning: warnings.join("\n") } : {}) };
      }
      if (cleanupErrors.length) {
        const errors = [...(failure && failure !== CANCELLED ? [failure] : []), ...cleanupErrors];
        throw new AggregateError(errors, errors.map((error) => error.message).join("; "));
      }
      if (failure === CANCELLED) return null;
      throw failure;
    },
  };
}
