import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createTabsManifestStore, validTabId } from "./tabs-state.mjs";

const secondId = "acad142e-8650-4005-96ba-6645bfa059ae";
const revision = "a".repeat(64);

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "harness-tabs-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "tabs.json");
  const source = { path: path.join(directory, "drawing.json"), revision, protected: true };
  return { directory, file, source, store: createTabsManifestStore(file) };
}

test("the manifest keeps order, active tab and trusted file baseline across instances", async (t) => {
  const { directory, file, source, store } = await fixture(t);
  assert.equal(await store.load(), null);
  const manifest = {
    version: 1,
    activeId: secondId,
    tabs: [
      { id: "main", kind: "sample" },
      { id: secondId, kind: "open", source },
    ],
  };
  await store.save(manifest);
  assert.deepEqual(await createTabsManifestStore(file).load(), manifest);
  assert.deepEqual(await readdir(directory), ["tabs.json"]);
});

test("queued writes use their own snapshots and preserve the most recent state", async (t) => {
  const { store } = await fixture(t);
  const first = { version: 1, activeId: "main", tabs: [{ id: "main", kind: "new" }] };
  const writing = store.save(first);
  first.tabs[0].kind = "sample";
  const second = { version: 1, activeId: secondId, tabs: [{ id: secondId, kind: "restore" }] };
  await Promise.all([writing, store.save(second)]);
  assert.deepEqual(await store.load(), second);
  await assert.rejects(store.save({ ...second, tabs: [{ id: "../main", kind: "new" }] }));
  assert.deepEqual(await store.load(), second);
});

test("a malformed entry or file binding does not discard other recoverable tabs", async (t) => {
  const { file, source, store } = await fixture(t);
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      activeId: "unknown",
      tabs: [
        { id: "main", kind: "restore", source: { ...source, path: "relative.json" } },
        { id: "main", kind: "new" },
        { id: "../bad", kind: "new" },
        { id: secondId, kind: "open", source },
      ],
    }),
  );
  assert.deepEqual(await store.load(), {
    version: 1,
    activeId: "main",
    tabs: [
      { id: "main", kind: "restore" },
      { id: secondId, kind: "open", source },
    ],
  });
  await writeFile(file, "incomplete JSON");
  assert.equal(await store.load(), null);
  assert.equal(validTabId(secondId), true);
  assert.equal(validTabId("../main"), false);
});

test("the manifest keeps a validated revision selector and rejects invalid identifiers", async (t) => {
  const { file, source, store } = await fixture(t);
  const manifest = {
    version: 1,
    activeId: secondId,
    tabs: [{ id: secondId, kind: "open", revision: "Rev.A-1", source }],
  };
  await store.save(manifest);
  assert.deepEqual(await createTabsManifestStore(file).load(), manifest);
  await assert.rejects(
    store.save({
      version: 1,
      activeId: secondId,
      tabs: [{ id: secondId, kind: "open", revision: "../A", source }],
    }),
  );
  assert.deepEqual(await store.load(), manifest);
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      activeId: secondId,
      tabs: [{ id: secondId, kind: "open", revision: "../A", source }],
    }),
  );
  assert.deepEqual(await store.load(), {
    version: 1,
    activeId: secondId,
    tabs: [{ id: secondId, kind: "open", source }],
  });
});
