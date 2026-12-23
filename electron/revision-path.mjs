import * as nodeFs from "node:fs";
import * as nodeFsPromises from "node:fs/promises";
import path from "node:path";
import { inspectDrawingArchive } from "../shared/drawing-archive.mjs";

/** Every artifact under a published revision's directory is reserved, even if its name or contents are damaged. */
export function isRevisionArtifactPath(target) {
  const parts = path.resolve(target).split(path.sep);
  return parts.some(
    (part, index) => part.toLowerCase() === "revisions" && /^rev-/i.test(parts[index + 1] ?? ""),
  );
}

export class RevisionPathError extends Error {
  constructor() {
    super("The selected path is protected from writing.");
    this.code = "EACCES";
  }
}

function ancestors(target) {
  if (typeof target !== "string" || !path.isAbsolute(target)) {
    throw Object.assign(new Error("An absolute file path is required."), { code: "EINVAL" });
  }
  const paths = [];
  for (let current = target; ; current = path.dirname(current)) {
    paths.push(current);
    if (path.dirname(current) === current) return paths;
  }
}

function checkPath(target) {
  if (isRevisionArtifactPath(target)) throw new RevisionPathError();
}

function missing(error) {
  return error?.code === "ENOENT";
}

function releasedDrawing(bytes) {
  try {
    const inspection = inspectDrawingArchive(bytes);
    return inspection.kind !== "unknown" && inspection.released;
  } catch {
    // A malformed approved marker is still a protected drawing. Inspecting the
    // container covers both legacy JSON and `.hdraw` without trusting a suffix.
    return true;
  }
}

/** Check the selected name and every resolved ancestor, including links leading through a revision directory. */
export async function assertWritableRevisionPath(
  target,
  { fs = nodeFsPromises, rejectHardLinks = false } = {},
) {
  for (const candidate of ancestors(target)) {
    checkPath(candidate);
    let resolved;
    try {
      resolved = await fs.realpath(candidate);
    } catch (error) {
      if (!missing(error)) throw error;
      // realpath cannot resolve a dangling symlink. It is unsafe to create a
      // file through such an alias without knowing its destination.
      try {
        if ((await fs.lstat(candidate)).isSymbolicLink()) throw new RevisionPathError();
      } catch (statError) {
        if (!missing(statError)) throw statError;
      }
      continue;
    }
    checkPath(resolved);
    if (rejectHardLinks && candidate === target) {
      const info = await fs.stat(resolved);
      if (info.isFile() && info.nlink > 1) throw new RevisionPathError();
    }
  }
}

/** Synchronous equivalent for native events that require an immediate accept/reject decision. */
export function assertWritableRevisionPathSync(target, { fs = nodeFs, rejectHardLinks = false } = {}) {
  for (const candidate of ancestors(target)) {
    checkPath(candidate);
    let resolved;
    try {
      resolved = fs.realpathSync(candidate);
    } catch (error) {
      if (!missing(error)) throw error;
      try {
        if (fs.lstatSync(candidate).isSymbolicLink()) throw new RevisionPathError();
      } catch (statError) {
        if (!missing(statError)) throw statError;
      }
      continue;
    }
    checkPath(resolved);
    if (candidate === target) {
      const info = fs.statSync(resolved);
      if (!info.isFile()) continue;
      if (rejectHardLinks && info.nlink > 1) throw new RevisionPathError();
      // An approved JSON drawing can also be opened from a copied location.
      // Chromium writes directly to the chosen file, so a link to such a copy
      // must be checked before providing the download destination.
      if (
        [target, resolved].some((file) => [".json", ".hdraw"].includes(path.extname(file).toLowerCase())) &&
        releasedDrawing(fs.readFileSync(resolved))
      ) {
        throw new RevisionPathError();
      }
    }
  }
}
