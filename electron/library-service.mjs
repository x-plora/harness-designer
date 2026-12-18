import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import path from "node:path";

/** Resolve platform folders in the main process, including redirected Documents directories. */
export function libraryLocations({ packaged, platform, appPath, execPath, resourcesPath, documents }) {
  const system = packaged
    ? { directory: platform === "darwin" ? resourcesPath : path.dirname(execPath) }
    : { directory: path.join(appPath, "dist-library"), name: "x-components.hdlib" };
  return [
    { ...system, kind: "system" },
    { directory: path.join(documents, "Harness Designer", "Libraries"), kind: "profile" },
  ];
}

const identity = (source) => JSON.stringify([source.library.manifest.id, source.library.digest]);
const libraryId = (source) => source.library.manifest.id;
const componentId = (entry) => entry.descriptor.id;
const version = (source) => source.library.manifest.version;
const componentIds = (source) => source.library.components.map(componentId);

function fileSignature(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

function diagnostic(file, error) {
  const reason = error instanceof Error ? error.message : String(error);
  return `${path.basename(file)}: ${reason.replaceAll(file, path.basename(file))}`;
}

function groupBy(entries, keyOf) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

function compareSource(a, b) {
  return Number(a.kind === "profile") - Number(b.kind === "profile") || a.file.localeCompare(b.file, "en");
}

function describe(source) {
  const { id, name, version } = source.library.manifest;
  return { id, name, version, fileName: path.basename(source.file) };
}

/** Decisions are scoped to both validated archive contents and the affected identifiers. */
function identities(sources) {
  return [...new Set(sources.map(identity))].sort();
}

function conflictKey(kind, sources, ids) {
  return JSON.stringify([kind, identities(sources), ids]);
}

function distinctSources(sources) {
  return [...new Map(sources.map((source) => [identity(source), source])).values()].sort(compareSource);
}

async function readDecisions(file) {
  if (!file) return new Map();
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (data.version !== 1 || !Array.isArray(data.decisions)) return new Map();
    return new Map(
      data.decisions.filter(
        (entry) =>
          Array.isArray(entry) && entry.length === 2 && entry.every((part) => typeof part === "string"),
      ),
    );
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return new Map();
    throw error;
  }
}

async function writeDecisions(file, decisions) {
  if (!file) return;
  const directory = path.dirname(file);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.library-conflicts-${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify({ version: 1, decisions: [...decisions] }), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

/** Polling reconciles whole directories, including atomic replacements and folders created after startup. */
export function createLibraryService({
  locations,
  readLibrary,
  decisionFile,
  confirmConflict,
  onChanged = () => undefined,
  interval = 1000,
}) {
  const files = new Map();
  const rootWarnings = new Map();
  let decisions;
  let decisionWarning;
  let selected = new Map();
  let activeComponents = new Map();
  let previousSources = [];
  let previousScan;
  let snapshot = { revision: 0, components: [], warnings: [] };
  let previousSnapshot;
  let pending;
  let timer;
  let closed = false;

  async function loadDecisions() {
    if (decisions) return;
    try {
      decisions = await readDecisions(decisionFile);
    } catch (error) {
      decisions = new Map();
      decisionWarning = diagnostic(decisionFile, error);
    }
  }

  async function scanFile(file, directory, kind) {
    const previous = files.get(file);
    let signature;
    try {
      const info = await lstat(file, { bigint: true });
      if (!info.isFile()) throw new Error("Not a regular library file");
      signature = fileSignature(info);
      if (previous?.signature === signature) return;
      const library = await readLibrary(file);
      if (signature !== fileSignature(await lstat(file, { bigint: true }))) {
        throw new Error("Library changed while being read");
      }
      files.set(file, { directory, signature, source: { library, file, kind } });
    } catch (error) {
      if (error.code === "ENOENT") {
        files.delete(file);
        return;
      }
      // Retry an unstable or temporarily inaccessible file. Cache invalid static archives until they change.
      const retry = !signature || ["EACCES", "EPERM", "EBUSY"].includes(error.code);
      files.set(file, {
        directory,
        signature: retry ? undefined : signature,
        source: previous?.source,
        warning: diagnostic(file, error),
      });
    }
  }

  async function scanLocation(location) {
    const directory = path.resolve(location.directory);
    let names;
    try {
      names = (await readdir(directory)).filter((name) =>
        location.name ? name === location.name : name.toLowerCase().endsWith(".hdlib"),
      );
      rootWarnings.delete(directory);
    } catch (error) {
      if (error.code === "ENOENT") {
        rootWarnings.delete(directory);
        names = [];
      } else {
        rootWarnings.set(directory, diagnostic(directory, error));
        return;
      }
    }
    const present = new Set(names.map((name) => path.join(directory, name)));
    for (const [file, record] of files) {
      if (record.directory === directory && !present.has(file)) files.delete(file);
    }
    for (const file of present) await scanFile(file, directory, location.kind);
  }

  async function remember(entries) {
    let changed = false;
    for (const [key, winner] of entries) {
      if (decisions.get(key) === winner) continue;
      decisions.set(key, winner);
      changed = true;
    }
    if (!changed) return;
    try {
      await writeDecisions(decisionFile, decisions);
      decisionWarning = undefined;
    } catch (error) {
      decisionWarning = diagnostic(decisionFile, error);
    }
  }

  async function choose(kind, incumbent, candidate, affectedIds, contenders) {
    const incumbentIds = new Set(componentIds(incumbent));
    const candidateIds = componentIds(candidate);
    const ids = (
      kind === "library"
        ? [...new Set([...incumbentIds, ...candidateIds])]
        : libraryId(incumbent) === libraryId(candidate)
          ? affectedIds
          : candidateIds.filter((id) => incumbentIds.has(id))
    ).sort();
    const key = conflictKey(kind, [incumbent, candidate], ids);
    const first = identity(incumbent);
    const second = identity(candidate);
    const decided = decisions.get(key);
    if (decided === first) return incumbent;
    if (decided === second) return candidate;
    const replace = await confirmConflict({
      kind,
      incumbent: describe(incumbent),
      candidate: describe(candidate),
      componentIds: ids,
      related: contenders
        .filter((source) => identity(source) !== first && identity(source) !== second)
        .map(describe),
    });
    const winner = replace ? candidate : incumbent;
    await remember([[key, identity(winner)]]);
    return winner;
  }

  function currentSource(previous, candidates) {
    if (!previous) return undefined;
    const exact = candidates.find((candidate) => identity(candidate) === identity(previous));
    if (exact) return exact;
    // The old release can remain in memory after a refused replacement only while its
    // own file still exists. A different copy of the same library is not that file.
    const present = files.get(previous.file)?.source;
    return present &&
      libraryId(present) === libraryId(previous) &&
      candidates.some((candidate) => libraryId(candidate) === libraryId(previous))
      ? previous
      : undefined;
  }

  function contendersFor(candidates, incumbent) {
    return distinctSources(incumbent ? [...candidates, incumbent] : candidates);
  }

  function setKey(kind, contenders, id) {
    return conflictKey(`${kind}-set`, contenders, [id]);
  }

  function rememberedWinner(kind, contenders, id) {
    const winner = decisions.get(setKey(kind, contenders, id));
    return contenders.find((source) => identity(source) === winner);
  }

  /** Resolve changes against the actually active source. Pair decisions govern the prompts;
   * the resulting winner of the complete set is recorded per identifier to prevent cycles
   * between three or more contenders on a later refresh or restart. */
  async function resolveSources(kind, candidates, ids, incumbent, previousCandidates) {
    const available = distinctSources(candidates);
    const contenders = contendersFor(available, incumbent);
    let winner = incumbent ?? available[0];
    const oldIdentities = new Set(previousCandidates.map(identity));
    for (const candidate of available) {
      if (identity(candidate) === identity(winner)) continue;
      if (incumbent && oldIdentities.has(identity(candidate))) continue;
      winner = await choose(kind, winner, candidate, ids, contenders);
    }
    const records = ids.map((id) => [setKey(kind, contenders, id), identity(winner)]);
    if (available.some((source) => identity(source) === identity(winner))) {
      for (const id of ids) records.push([setKey(kind, available, id), identity(winner)]);
    }
    await remember(records);
    return winner;
  }

  async function selectLibraries(sources) {
    const result = new Map();
    for (const [id, copies] of groupBy(sources, libraryId)) {
      const latest = Math.max(...copies.map(version));
      const candidates = distinctSources(copies.filter((copy) => version(copy) === latest));
      const previous = selected.get(id);
      // Keep the accepted same-version archive during replacement until explicitly confirmed.
      const incumbent =
        previous && version(previous) === latest ? currentSource(previous, candidates) : undefined;
      const contenders = contendersFor(candidates, incumbent);
      const winner =
        contenders.length === 1
          ? contenders[0]
          : (rememberedWinner("library", contenders, id) ??
            (await resolveSources(
              "library",
              candidates,
              [id],
              incumbent,
              previousSources.filter((source) => libraryId(source) === id),
            )));
      result.set(id, winner);
    }
    return result;
  }

  async function mergeComponents(libraries) {
    const entries = [...libraries.values()]
      .sort(compareSource)
      .flatMap((source) => source.library.components.map((entry) => ({ source, entry })));
    const previousEntries = [...selected.values()].flatMap((source) =>
      source.library.components.map((entry) => ({ source, entry })),
    );
    const previousById = groupBy(previousEntries, ({ entry }) => componentId(entry));
    const result = new Map();
    const unresolved = new Map();
    for (const [id, candidates] of groupBy(entries, ({ entry }) => componentId(entry))) {
      if (candidates.length === 1) {
        result.set(id, candidates[0]);
        continue;
      }
      const sources = candidates.map(({ source }) => source);
      const incumbent = currentSource(activeComponents.get(id)?.source, sources);
      const contenders = contendersFor(sources, incumbent);
      const winner = rememberedWinner("components", contenders, id);
      if (winner) {
        result.set(id, {
          source: winner,
          entry: winner.library.components.find((entry) => componentId(entry) === id),
        });
        continue;
      }
      const previousCandidates = (previousById.get(id) ?? []).map(({ source }) => source);
      const key = JSON.stringify([
        identities(contenders),
        incumbent && identity(incumbent),
        identities(previousCandidates),
      ]);
      if (!unresolved.has(key)) unresolved.set(key, { ids: [], sources, incumbent, previousCandidates });
      unresolved.get(key).ids.push(id);
    }
    for (const { ids, sources, incumbent, previousCandidates } of unresolved.values()) {
      const winner = await resolveSources("components", sources, ids, incumbent, previousCandidates);
      for (const id of ids) {
        result.set(id, {
          source: winner,
          entry: winner.library.components.find((entry) => componentId(entry) === id),
        });
      }
    }
    return result;
  }

  async function reconcile() {
    await loadDecisions();
    for (const location of locations) await scanLocation(location);
    const sources = [...files.values()].flatMap(({ source }) => (source ? [source] : [])).sort(compareSource);
    const warnings = [
      ...rootWarnings.values(),
      ...[...files.values()].flatMap(({ warning }) => (warning ? [warning] : [])),
    ].sort();
    const diskState = JSON.stringify([sources.map((source) => [source.file, identity(source)]), warnings]);
    if (diskState === previousScan || closed) return snapshot;
    const nextSelected = await selectLibraries(sources);
    const nextComponents = await mergeComponents(nextSelected);
    if (closed) return snapshot;
    selected = nextSelected;
    activeComponents = nextComponents;
    previousSources = sources;
    previousScan = diskState;
    if (decisionWarning) warnings.push(decisionWarning);
    if (activeComponents.size > 0 && !selected.has("x-components")) {
      warnings.push("x-components.hdlib: missing");
    }
    const active = [...activeComponents.entries()].sort(([a], [b]) => a.localeCompare(b, "en"));
    const state = JSON.stringify([active.map(([id, { source }]) => [id, identity(source)]), warnings]);
    if (state !== previousSnapshot) {
      snapshot = {
        revision: snapshot.revision + 1,
        components: active.map(([, { entry }]) => entry),
        warnings,
      };
      previousSnapshot = state;
      onChanged(snapshot);
    }
    return snapshot;
  }

  function refresh() {
    if (closed) return Promise.resolve(snapshot);
    if (!pending)
      pending = reconcile().finally(() => {
        pending = undefined;
      });
    return pending;
  }

  return {
    getSnapshot: () => snapshot,
    refresh,
    async start() {
      await refresh();
      if (!closed && timer === undefined) {
        timer = setInterval(() => {
          void refresh().catch((error) => console.warn("[harness desktop] library refresh failed", error));
        }, interval);
        timer.unref();
      }
    },
    close() {
      closed = true;
      clearInterval(timer);
    },
  };
}
