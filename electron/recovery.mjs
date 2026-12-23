import { randomUUID } from "node:crypto";
import * as nodeFs from "node:fs/promises";
import path from "node:path";
import { validTabId } from "./tabs-state.mjs";

export const RECOVERY_MAX_BYTES = 256 * 1024 * 1024;

function isQuotaError(error) {
  return error?.code === "ENOSPC" || error?.code === "EDQUOT";
}

/**
 * Per-tab recovery files in `<directory>/<tabId>.json`.
 * Writes are atomic and serialized per tab, so a slow autosave can never
 * replace a newer copy. The file system is injectable for failure-path tests.
 */
export function createRecoveryService({ directory, fs = nodeFs, maxBytes = RECOVERY_MAX_BYTES } = {}) {
  if (typeof directory !== "string" || !directory) throw new Error("Recovery directory is required");
  const root = path.resolve(directory);
  const queues = new Map();

  const target = (tabId) => path.join(root, `${tabId}.json`);

  function enqueue(tabId, job) {
    const previous = queues.get(tabId) ?? Promise.resolve();
    const next = previous.then(job, job);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    queues.set(tabId, settled);
    void settled.then(() => {
      if (queues.get(tabId) === settled) queues.delete(tabId);
    });
    return next;
  }

  async function writeNow(tabId, text) {
    if (!validTabId(tabId) || typeof text !== "string") return "unavailable";
    if (Buffer.byteLength(text, "utf8") > maxBytes) return "quota";
    const destination = target(tabId);
    let temporary;
    try {
      await fs.mkdir(root, { recursive: true });
      temporary = path.join(root, `.recovery-${randomUUID()}.tmp`);
      const handle = await fs.open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(text, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temporary, destination);
      temporary = undefined;
      return "ok";
    } catch (error) {
      return isQuotaError(error) ? "quota" : "unavailable";
    } finally {
      if (temporary) await fs.unlink(temporary).catch(() => undefined);
    }
  }

  async function removeNow(tabId) {
    if (!validTabId(tabId)) return;
    try {
      await fs.unlink(target(tabId));
    } catch (error) {
      if (error?.code !== "ENOENT") {
        console.warn("[harness desktop] recovery cleanup failed", error);
      }
    }
  }

  return {
    async read(tabId) {
      if (!validTabId(tabId)) return null;
      try {
        return await fs.readFile(target(tabId), "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") {
          console.warn("[harness desktop] recovery read failed", error);
        }
        return null;
      }
    },
    write(tabId, text) {
      if (!validTabId(tabId)) return Promise.resolve("unavailable");
      return enqueue(tabId, () => writeNow(tabId, text));
    },
    remove(tabId) {
      if (!validTabId(tabId)) return Promise.resolve();
      return enqueue(tabId, () => removeNow(tabId));
    },
  };
}
