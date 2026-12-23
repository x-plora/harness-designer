import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import * as nodeFs from "node:fs/promises";
import path from "node:path";
import { DrawingArchiveError, inspectDrawingArchive } from "../shared/drawing-archive.mjs";
import { MAX_DRAWING_BYTES } from "../shared/limits.mjs";
import { validRevisionId } from "../shared/revision-checksum.mjs";
import { assertWritableRevisionPath, isRevisionArtifactPath, RevisionPathError } from "./revision-path.mjs";

const ARG_COUNTS = {
  pickOpen: [0],
  pickSave: [1],
  pickFolder: [0],
  child: [3],
  read: [1],
  write: [3],
  sameEntry: [2],
  release: [1],
  protect: [1],
  bind: [1, 2],
};
export const FILE_OPERATIONS = Object.freeze(Object.keys(ARG_COUNTS));
export const FILE_CHANNEL_PREFIX = "harness:files:";

const MISSING_REVISION = "missing";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REVISION = /^(?:missing|[0-9a-f]{64})$/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const ERROR_MESSAGES = {
  stale: "The selected file changed.",
  "not-found": "The selected file or folder is missing.",
  exists: "A file with that name already exists.",
  permission: "The selected file or folder cannot be written or accessed.",
  invalid: "The file operation was not authorized or its arguments were invalid.",
  io: "The file operation failed.",
  "too-large": "The file is too large to open.",
};

class FileFailure extends Error {
  constructor(code) {
    super(ERROR_MESSAGES[code]);
    this.code = code;
  }
}

function failure(error) {
  let code = error instanceof FileFailure ? error.code : "io";
  if (!(error instanceof FileFailure)) {
    switch (error?.code) {
      case "ENOENT":
      case "ENOTDIR":
        code = "not-found";
        break;
      case "EEXIST":
        code = "exists";
        break;
      case "EACCES":
      case "EPERM":
      case "EROFS":
        code = "permission";
        break;
      case "ELOOP":
      case "EISDIR":
      case "ENAMETOOLONG":
      case "EINVAL":
        code = "invalid";
        break;
      case "ESTALE":
        code = "stale";
        break;
    }
  }
  return { ok: false, code, message: ERROR_MESSAGES[code] };
}

function validFilename(name) {
  if (
    typeof name !== "string" ||
    !name ||
    /[\\/:*?"<>|]/.test(name) ||
    /[. ]$/.test(name) ||
    DEVICE_NAME.test(name)
  ) {
    return false;
  }
  for (const character of name) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function pathKey(file) {
  return process.platform === "win32" ? path.normalize(file).toLowerCase() : path.normalize(file);
}

/** Main-process source comparison, including separate hard-link paths. */
export function sameFileSource(a, b) {
  return pathKey(a.path) === pathKey(b.path) || (!!a.identity && a.identity === b.identity);
}

function identity(info) {
  return info.ino === 0n ? undefined : `${info.dev}:${info.ino}`;
}

function fileStamp(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

function contentHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function isReleasePackagePath(entry) {
  // The committed package remains immutable if its JSON was corrupted or its
  // approval marker was removed. Copied snapshots are recognized by metadata.
  const directory = path.dirname(entry.path);
  return (
    path.basename(entry.path).toLowerCase() === "harness.json" &&
    /^rev-/i.test(path.basename(directory)) &&
    path.basename(path.dirname(directory)).toLowerCase() === "revisions"
  );
}

function inspectBytes(bytes) {
  try {
    return { ...inspectDrawingArchive(bytes), damaged: false };
  } catch (error) {
    if (!(error instanceof DrawingArchiveError)) throw error;
    if (error.code === "too-large") throw new FileFailure("too-large");
    // A damaged or malformed archive fails closed: it is never writable, while
    // its bytes still reach the renderer so it can report the exact problem.
    return { kind: "unknown", legacy: false, released: true, damaged: true, code: error.code };
  }
}

function isReleasedDrawing(entry, inspection) {
  return isRevisionArtifactPath(entry.path) || inspection.released;
}

function checkReadableRevision(entry, inspection) {
  if (isReleasePackagePath(entry) && (!inspection.released || inspection.damaged)) {
    throw new FileFailure("invalid");
  }
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new FileFailure("invalid");
}

/**
 * Main-process capability broker. The picker supplies paths only after native
 * user interaction; all renderer arguments use owner-scoped opaque tokens.
 * The file system argument is injectable for failure-path tests.
 */
export function createFileService(pickers, fs = nodeFs) {
  const owners = new Map();
  const protectedPaths = new Set();
  const protectedIdentities = new Set();
  const writes = new Map();

  async function lstatOrMissing(file) {
    try {
      return await fs.lstat(file, { bigint: true });
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function canonicalFolder(selected) {
    if (typeof selected !== "string" || !path.isAbsolute(selected)) throw new FileFailure("invalid");
    const file = await fs.realpath(selected);
    const info = await fs.lstat(file, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink()) throw new FileFailure("invalid");
    return { kind: "folder", path: file, identity: identity(info) };
  }

  async function checkFolder(folder) {
    const current = await canonicalFolder(folder.path);
    if (
      pathKey(current.path) !== pathKey(folder.path) ||
      (folder.identity && current.identity !== folder.identity)
    ) {
      throw new FileFailure("stale");
    }
    if (!folder.identity) folder.identity = current.identity;
  }

  async function currentFile(entry) {
    await checkFolder(entry.parent);
    const info = await lstatOrMissing(entry.path);
    if (info && (!info.isFile() || info.isSymbolicLink())) throw new FileFailure("invalid");
    return info;
  }

  async function snapshotAt(entry) {
    const before = await currentFile(entry);
    if (!before) {
      if (!entry.newTarget) throw new FileFailure("not-found");
      return {
        snapshot: { bytes: new Uint8Array(0), size: 0, lastModified: 0, revision: MISSING_REVISION },
        inspection: { kind: "unknown", legacy: false, released: false, damaged: false },
      };
    }
    if (Number(before.size) > MAX_DRAWING_BYTES) throw new FileFailure("too-large");

    // Verify the identity of the open file as well as the current directory
    // entry. This rejects replacements or symlink changes during a read.
    const handle = await fs.open(entry.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stamp = fileStamp(before);
      if (fileStamp(await handle.stat({ bigint: true })) !== stamp) throw new FileFailure("stale");
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      const named = await currentFile(entry);
      if (!named || !after.isFile() || fileStamp(after) !== stamp || fileStamp(named) !== stamp) {
        throw new FileFailure("stale");
      }
      const digest = contentHash(bytes);
      const revision = createHash("sha256").update(stamp).update("\0").update(digest).digest("hex");
      const inspection = inspectBytes(bytes);
      return {
        snapshot: {
          bytes: new Uint8Array(bytes),
          size: bytes.length,
          lastModified: Number(after.mtimeMs),
          revision,
        },
        identity: identity(after),
        mode: Number(after.mode & 0o777n),
        digest,
        inspection,
      };
    } finally {
      await handle.close();
    }
  }

  function fileEntry(file, parent, newTarget = false) {
    return { kind: "file", path: file, parent, newTarget, observed: new Set() };
  }

  async function describeEntry(entry) {
    try {
      const current = await currentFile(entry);
      return { path: entry.path, identity: current ? identity(current) : entry.identity };
    } catch {
      // An unavailable source is still identified by its recorded path.
      return { path: entry.path, identity: entry.identity };
    }
  }

  function protectEntry(entry) {
    protectedPaths.add(pathKey(entry.path));
    if (entry.identity) protectedIdentities.add(entry.identity);
  }

  function isProtected(entry, currentIdentity = entry.identity) {
    return (
      protectedPaths.has(pathKey(entry.path)) ||
      (!!currentIdentity && protectedIdentities.has(currentIdentity))
    );
  }

  function observe(entry, result) {
    const revision = result.snapshot.revision;
    entry.identity = result.identity;
    if (result.snapshot.revision !== MISSING_REVISION && isReleasedDrawing(entry, result.inspection)) {
      protectEntry(entry);
    }
    entry.lastObserved = revision;
    entry.observed.add(revision);
    // Recent observed snapshots may be accepted explicitly even if a watcher
    // has read a newer revision in the meantime.
    if (entry.observed.size > 16) entry.observed.delete(entry.observed.values().next().value);
    if (protectedPaths.has(pathKey(entry.path)) && result.identity) protectedIdentities.add(result.identity);
    return result.snapshot;
  }

  async function pickedFile(selected, save) {
    if (typeof selected !== "string" || !path.isAbsolute(selected)) throw new FileFailure("invalid");
    let protectedSelection = false;
    try {
      await assertWritableRevisionPath(selected, { fs });
    } catch (error) {
      if (save || !(error instanceof RevisionPathError)) throw error;
      protectedSelection = true;
    }
    let file;
    try {
      file = await fs.realpath(selected);
    } catch (error) {
      if (!save || error?.code !== "ENOENT") throw error;
      const name = path.basename(selected);
      if (!validFilename(name)) throw new FileFailure("invalid");
      const parent = await canonicalFolder(path.dirname(selected));
      const candidate = path.join(parent.path, name);
      // Do not turn a dangling symlink into a writable new-file capability.
      if (await lstatOrMissing(candidate)) throw new FileFailure("invalid");
      const entry = fileEntry(candidate, parent, true);
      const selectedSnapshot = await snapshotAt(entry);
      if (selectedSnapshot.snapshot.revision !== MISSING_REVISION) throw new FileFailure("stale");
      entry.firstRevision = observe(entry, selectedSnapshot).revision;
      return entry;
    }
    const entry = fileEntry(file, await canonicalFolder(path.dirname(file)));
    const observed = await snapshotAt(entry);
    const snapshot = observe(entry, observed);
    if (protectedSelection) protectEntry(entry);
    if (save) {
      if (isProtected(entry) && isReleasedDrawing(entry, observed.inspection)) {
        throw new FileFailure("permission");
      }
      entry.firstRevision = snapshot.revision;
    } else {
      checkReadableRevision(entry, observed.inspection);
      if (observed.inspection.legacy) protectEntry(entry);
    }
    return entry;
  }

  function grant(owner, state, entry) {
    if (owners.get(owner) !== state) throw new FileFailure("invalid");
    const token = randomUUID();
    state.tokens.set(token, entry);
    return { token, name: path.basename(entry.path) };
  }

  function requireToken(state, token, kind) {
    if (typeof token !== "string" || !UUID.test(token)) throw new FileFailure("invalid");
    const entry = state.tokens.get(token);
    if (!entry || (kind && entry.kind !== kind)) throw new FileFailure("invalid");
    return entry;
  }

  function boundEntry(owner) {
    const state = owners.get(owner);
    const bound = state?.bound;
    if (!bound) throw new FileFailure("invalid");
    const entry = state.tokens.get(bound.token);
    if (!entry || entry.kind !== "file") throw new FileFailure("invalid");
    return { state, bound, entry };
  }

  function exclusive(entry, job) {
    const key = pathKey(entry.path);
    const task = (writes.get(key) ?? Promise.resolve()).then(job);
    const settled = task.then(
      () => undefined,
      () => undefined,
    );
    writes.set(key, settled);
    void settled.then(() => {
      if (writes.get(key) === settled) writes.delete(key);
    });
    return task;
  }

  function checkWrite(entry, current, expectedRevision) {
    if (current.snapshot.revision !== MISSING_REVISION && isReleasedDrawing(entry, current.inspection)) {
      protectEntry({ ...entry, identity: current.identity });
    }
    if (isProtected(entry, current.identity)) throw new FileFailure("permission");
    if (
      current.snapshot.revision !== expectedRevision ||
      (entry.firstRevision && entry.firstRevision !== expectedRevision)
    ) {
      throw new FileFailure("stale");
    }
  }

  async function writeFile(entry, bytes, expectedRevision) {
    await assertWritableRevisionPath(entry.path, { fs });
    const previous = await snapshotAt(entry);
    checkWrite(entry, previous, expectedRevision);
    if (expectedRevision !== MISSING_REVISION) await fs.access(entry.path, constants.W_OK);
    const temp = path.join(entry.parent.path, `.harness-${randomUUID()}.tmp`);
    const handle = await fs.open(temp, "wx", 0o600);
    let closed = false;
    try {
      await handle.writeFile(bytes);
      if (previous.mode !== undefined) await handle.chmod(previous.mode);
      await handle.sync();
      let writtenIdentity = identity(await handle.stat({ bigint: true }));
      await handle.close();
      closed = true;

      // A file can change during the write to the temporary copy. Check
      // immediately before committing it to the selected directory entry.
      await assertWritableRevisionPath(entry.path, { fs });
      const current = await snapshotAt(entry);
      checkWrite(entry, current, expectedRevision);
      if (expectedRevision === MISSING_REVISION) {
        try {
          // A hard link publishes the complete file exclusively. A competing
          // creation cannot be overwritten by this first Save.
          await fs.link(temp, entry.path);
        } catch (error) {
          if (error?.code === "EEXIST") throw new FileFailure("stale");
          if (!["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV"].includes(error?.code)) throw error;
          // Some removable filesystems do not support hard links. Exclusive
          // creation is still required; an existing file must stay untouched.
          await assertWritableRevisionPath(entry.path, { fs });
          checkWrite(entry, await snapshotAt(entry), expectedRevision);
          try {
            await fs.copyFile(temp, entry.path, constants.COPYFILE_EXCL);
          } catch (copyError) {
            if (copyError?.code === "EEXIST") throw new FileFailure("stale");
            throw copyError;
          }
          const created = await currentFile(entry);
          if (!created) throw new FileFailure("stale");
          writtenIdentity = identity(created);
        }
        // Removing the temporary hard link can update the target's ctime.
        // Record its revision only after the remaining single link is final.
        await fs.unlink(temp);
      } else {
        await fs.rename(temp, entry.path);
      }
      entry.newTarget = false;
      delete entry.firstRevision;
      const committed = await snapshotAt(entry);
      if (
        committed.digest !== contentHash(bytes) ||
        (writtenIdentity && writtenIdentity !== committed.identity)
      ) {
        throw new FileFailure("stale");
      }
      return observe(entry, committed);
    } finally {
      if (!closed) await handle.close().catch(() => undefined);
      await fs.unlink(temp).catch((error) => {
        if (error?.code !== "ENOENT") throw error;
      });
    }
  }

  const operations = {
    async pickOpen(owner, state) {
      const selected = await pickers.pickOpen(owner);
      return selected === null ? null : grant(owner, state, await pickedFile(selected, false));
    },
    async pickSave(owner, state, name) {
      if (!validFilename(name)) throw new FileFailure("invalid");
      const selected = await pickers.pickSave(owner, name);
      if (selected === null) return null;
      const entry = await pickedFile(selected, true);
      if (pickers.approveSave && !(await pickers.approveSave(owner, await describeEntry(entry)))) return null;
      return grant(owner, state, entry);
    },
    async pickFolder(owner, state) {
      const selected = await pickers.pickFolder(owner);
      if (selected === null) return null;
      await assertWritableRevisionPath(selected, { fs });
      return grant(owner, state, await canonicalFolder(selected));
    },
    async child(owner, state, token, name, create) {
      const folder = requireToken(state, token, "folder");
      if (!validFilename(name) || typeof create !== "boolean") throw new FileFailure("invalid");
      await checkFolder(folder);
      const file = path.join(folder.path, name);
      const entry = fileEntry(file, folder);
      let createdIdentity;
      if (create) {
        await assertWritableRevisionPath(file, { fs });
        const handle = await fs.open(file, "wx", 0o600);
        try {
          createdIdentity = identity(await handle.stat({ bigint: true }));
        } finally {
          await handle.close();
        }
      }
      const selectedSnapshot = await snapshotAt(entry);
      if (
        create &&
        (selectedSnapshot.snapshot.size !== 0 ||
          (createdIdentity && createdIdentity !== selectedSnapshot.identity))
      ) {
        throw new FileFailure("stale");
      }
      const snapshot = observe(entry, selectedSnapshot);
      if (create) entry.firstRevision = snapshot.revision;
      return grant(owner, state, entry);
    },
    async read(_owner, state, token) {
      const entry = requireToken(state, token, "file");
      const result = await snapshotAt(entry);
      const snapshot = observe(entry, result);
      if (snapshot.revision !== MISSING_REVISION) checkReadableRevision(entry, result.inspection);
      return snapshot;
    },
    async write(_owner, state, token, data, expectedRevision) {
      const entry = requireToken(state, token, "file");
      if (typeof expectedRevision !== "string" || !REVISION.test(expectedRevision)) {
        throw new FileFailure("invalid");
      }
      const bytes = toBytes(data);
      if (bytes.length > MAX_DRAWING_BYTES) throw new FileFailure("too-large");
      const written = await exclusive(entry, () => writeFile(entry, bytes, expectedRevision));
      entry.accepted = written.revision;
      if (state.bound?.token === token) state.bound.revision = written.revision;
      return written;
    },
    async sameEntry(_owner, state, first, second) {
      const a = requireToken(state, first);
      const b = requireToken(state, second);
      if (a.kind !== b.kind) return false;
      if (pathKey(a.path) === pathKey(b.path)) return true;
      if (a.kind === "folder") {
        await Promise.all([checkFolder(a), checkFolder(b)]);
        return !!a.identity && a.identity === b.identity;
      }
      const [aInfo, bInfo] = await Promise.all([currentFile(a), currentFile(b)]);
      return !!aInfo && !!bInfo && !!identity(aInfo) && identity(aInfo) === identity(bInfo);
    },
    release(_owner, state, token) {
      requireToken(state, token);
      state.tokens.delete(token);
      if (state.bound?.token === token) state.bound = null;
      return null;
    },
    protect(_owner, state, token) {
      protectEntry(requireToken(state, token, "file"));
      return null;
    },
    bind(_owner, state, token, revision) {
      if (revision !== undefined && (typeof revision !== "string" || !REVISION.test(revision))) {
        throw new FileFailure("invalid");
      }
      if (token === null) {
        if (revision !== undefined) throw new FileFailure("invalid");
        state.bound = null;
        return null;
      }
      const entry = requireToken(state, token, "file");
      const accepted = revision ?? entry.lastObserved;
      if (
        !accepted ||
        accepted === MISSING_REVISION ||
        (!entry.observed.has(accepted) && accepted !== entry.accepted)
      ) {
        throw new FileFailure("invalid");
      }
      entry.accepted = accepted;
      entry.everBound = true;
      state.bound = { token, revision: accepted };
      return null;
    },
  };

  return {
    registerOwner(owner) {
      if (!owners.has(owner)) owners.set(owner, { tokens: new Map(), bound: null });
    },
    revokeOwner(owner) {
      owners.delete(owner);
    },
    prepareOpen(selected) {
      return pickedFile(selected, false);
    },
    describeEntry,
    grantOpen(owner, entry) {
      const state = owners.get(owner);
      if (!state || entry.kind !== "file") throw new FileFailure("invalid");
      return {
        token: grant(owner, state, entry),
        source: { path: entry.path, revision: entry.lastObserved, protected: isProtected(entry) },
      };
    },
    async restore(owner, source) {
      const state = owners.get(owner);
      if (
        !state ||
        typeof source?.path !== "string" ||
        !path.isAbsolute(source.path) ||
        typeof source.revision !== "string" ||
        !REVISION.test(source.revision) ||
        source.revision === MISSING_REVISION
      ) {
        throw new FileFailure("invalid");
      }
      const parent = { kind: "folder", path: path.dirname(source.path) };
      const entry = fileEntry(source.path, parent);
      try {
        // Never follow a changed symlink when restoring a saved canonical path.
        const directory = await canonicalFolder(parent.path);
        if (pathKey(directory.path) === pathKey(parent.path)) parent.identity = directory.identity;
        const current = await currentFile(entry);
        if (current) entry.identity = identity(current);
      } catch {
        // A missing file or directory can return later. Preserve its exact
        // path and baseline, without granting permission to recreate it.
      }
      if (source.protected) protectEntry(entry);
      entry.accepted = source.revision;
      entry.everBound = true;
      const token = grant(owner, state, entry);
      state.bound = { token: token.token, revision: source.revision };
      return token;
    },
    async knownSources(owner) {
      const state = owners.get(owner);
      if (!state) return [];
      const entries = [...state.tokens].filter(
        ([token, entry]) => entry.kind === "file" && (state.bound?.token === token || !entry.everBound),
      );
      return Promise.all(entries.map(([, entry]) => describeEntry(entry)));
    },
    async invoke(owner, method, ...args) {
      const state = owners.get(owner);
      if (!state || !FILE_OPERATIONS.includes(method) || !ARG_COUNTS[method].includes(args.length)) {
        return failure(new FileFailure("invalid"));
      }
      try {
        const value = await operations[method](owner, state, ...args);
        return { ok: true, value };
      } catch (error) {
        return failure(error);
      }
    },
    boundState(owner) {
      const state = owners.get(owner);
      const bound = state?.bound;
      if (!bound) return null;
      const entry = state.tokens.get(bound.token);
      return entry ? { path: entry.path, revision: bound.revision, protected: isProtected(entry) } : null;
    },
    boundToken(owner) {
      const state = owners.get(owner);
      const token = state?.bound?.token;
      const entry = token && state.tokens.get(token);
      return entry ? { token, name: path.basename(entry.path) } : null;
    },
    /** Read the current bytes of the tab's bound drawing file behind pending writes. */
    async readBound(owner, expectedRevision) {
      if (
        expectedRevision !== undefined &&
        (typeof expectedRevision !== "string" || !REVISION.test(expectedRevision))
      ) {
        throw new FileFailure("invalid");
      }
      const { state, bound, entry } = boundEntry(owner);
      return exclusive(entry, async () => {
        if (owners.get(owner) !== state || state.bound?.token !== bound.token) {
          throw new FileFailure("invalid");
        }
        const result = await snapshotAt(entry);
        if (result.snapshot.revision === MISSING_REVISION) throw new FileFailure("not-found");
        if (expectedRevision !== undefined && result.snapshot.revision !== expectedRevision) {
          throw new FileFailure("stale");
        }
        const snapshot = observe(entry, result);
        return {
          path: entry.path,
          bytes: snapshot.bytes,
          revision: snapshot.revision,
          size: snapshot.size,
          lastModified: snapshot.lastModified,
          digest: result.digest,
          inspection: result.inspection,
        };
      });
    },

    /** Atomically replace the bound archive under the exclusive queue after validating its revision. */
    async mutateBoundArchive(owner, request) {
      const expectedRevision = request?.expectedRevision;
      const transform = request?.transform;
      if (
        typeof expectedRevision !== "string" ||
        !REVISION.test(expectedRevision) ||
        expectedRevision === MISSING_REVISION ||
        typeof transform !== "function"
      ) {
        throw new FileFailure("invalid");
      }
      const { state, bound, entry } = boundEntry(owner);
      if (bound.revision !== expectedRevision) throw new FileFailure("stale");
      return exclusive(entry, async () => {
        if (owners.get(owner) !== state || state.bound?.token !== bound.token) {
          throw new FileFailure("invalid");
        }
        if (state.bound.revision !== expectedRevision) throw new FileFailure("stale");
        const current = await snapshotAt(entry);
        checkWrite(entry, current, expectedRevision);
        if (current.snapshot.revision === MISSING_REVISION) throw new FileFailure("not-found");
        const outcome = await transform({
          path: entry.path,
          bytes: new Uint8Array(current.snapshot.bytes),
          revision: current.snapshot.revision,
          digest: current.digest,
          inspection: current.inspection,
        });
        if (!outcome || !(outcome.bytes instanceof Uint8Array)) throw new FileFailure("invalid");
        if (outcome.bytes.length > MAX_DRAWING_BYTES) throw new FileFailure("too-large");
        if (owners.get(owner) !== state || state.bound?.token !== bound.token) {
          throw new FileFailure("invalid");
        }
        if (state.bound.revision !== expectedRevision) throw new FileFailure("stale");
        const written = await writeFile(entry, outcome.bytes, expectedRevision);
        entry.accepted = written.revision;
        if (state.bound?.token === bound.token) state.bound.revision = written.revision;
        return { snapshot: written, result: outcome.result };
      });
    },

    /** Grant a second read-only capability for the same archive to a revision tab. */
    async grantRevision(owner, request) {
      const state = owners.get(owner);
      if (!state) throw new FileFailure("invalid");
      const filePath = request?.path;
      const revision = request?.revision;
      const digest = request?.digest;
      if (
        typeof filePath !== "string" ||
        !path.isAbsolute(filePath) ||
        filePath.includes("\0") ||
        !validRevisionId(revision) ||
        (digest !== undefined && (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)))
      ) {
        throw new FileFailure("invalid");
      }
      const parent = await canonicalFolder(path.dirname(filePath));
      const entry = fileEntry(path.join(parent.path, path.basename(filePath)), parent);
      if (pathKey(entry.path) !== pathKey(filePath)) throw new FileFailure("invalid");
      const result = await snapshotAt(entry);
      if (result.snapshot.revision === MISSING_REVISION) throw new FileFailure("not-found");
      if (
        result.inspection.kind !== "hdraw" ||
        result.inspection.damaged ||
        !result.inspection.revisionIds?.includes(revision)
      ) {
        throw new FileFailure("invalid");
      }
      if (digest !== undefined && result.digest !== digest) throw new FileFailure("stale");
      protectEntry(entry);
      const snapshot = observe(entry, result);
      entry.accepted = snapshot.revision;
      entry.everBound = true;
      const token = grant(owner, state, entry);
      state.bound = { token: token.token, revision: snapshot.revision };
      return { token, source: { path: entry.path, revision: snapshot.revision, protected: true } };
    },
    get hasPendingWrites() {
      return writes.size > 0;
    },
    async drain() {
      while (writes.size) await Promise.all(writes.values());
    },
  };
}
