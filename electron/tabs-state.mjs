import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { validRevisionId } from "../shared/revision-checksum.mjs";

const VERSION = 1;
const KINDS = new Set(["new", "sample", "open", "restore"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{64}$/;

export function validTabId(id) {
  return typeof id === "string" && (id === "main" || UUID.test(id));
}

/** Only this main-process manifest contains the selected filesystem paths. */
function parseSource(source) {
  if (
    !source ||
    typeof source.path !== "string" ||
    !path.isAbsolute(source.path) ||
    source.path.includes("\0") ||
    typeof source.revision !== "string" ||
    !REVISION.test(source.revision) ||
    typeof source.protected !== "boolean"
  ) {
    return null;
  }
  return { path: source.path, revision: source.revision, protected: source.protected };
}

function parseManifest(input, strict = false) {
  if (!input || input.version !== VERSION || !Array.isArray(input.tabs)) return null;
  const tabs = [];
  const seen = new Set();
  for (const entry of input.tabs) {
    if (!entry || !validTabId(entry.id) || !KINDS.has(entry.kind) || seen.has(entry.id)) {
      if (strict) return null;
      continue;
    }
    const source = parseSource(entry.source);
    if (strict && entry.source !== undefined && !source) return null;
    const revision = entry.revision;
    if (revision !== undefined && !validRevisionId(revision)) {
      if (strict) return null;
    }
    tabs.push({
      id: entry.id,
      kind: entry.kind,
      ...(validRevisionId(revision) ? { revision } : {}),
      ...(source ? { source } : {}),
    });
    seen.add(entry.id);
  }
  const activeId = seen.has(input.activeId) ? input.activeId : (tabs[0]?.id ?? "");
  return { version: VERSION, activeId, tabs };
}

/** Serialize manifest updates so a slower disk write cannot restore an older tab order. */
export function createTabsManifestStore(file) {
  const destination = path.resolve(file);
  const directory = path.dirname(destination);
  let pending = Promise.resolve();

  async function write(text) {
    await mkdir(directory, { recursive: true });
    const temporary = path.join(directory, `.tabs-${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try {
      try {
        await handle.writeFile(text, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, destination);
    } finally {
      await unlink(temporary).catch((error) => {
        if (error.code !== "ENOENT")
          console.warn("[harness desktop] temporary manifest cleanup failed", error);
      });
    }
  }

  return {
    async load() {
      await pending;
      let text;
      try {
        text = await readFile(destination, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      try {
        return parseManifest(JSON.parse(text));
      } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
      }
    },
    async save(manifest) {
      const normalized = parseManifest(manifest, true);
      if (!normalized) throw new Error("Invalid tabs manifest");
      const text = JSON.stringify(normalized, null, 2);
      const next = pending.then(() => write(text));
      pending = next.catch(() => undefined);
      await next;
    },
  };
}
