import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createRecoveryService } from "./recovery.mjs";

const TAB_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TAB_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function fixture(t, options = {}) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "harness-recovery-")));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return { directory, service: createRecoveryService({ directory, ...options }) };
}

test("writes, reads and removes an atomic recovery file with private permissions", async (t) => {
  const { directory, service } = await fixture(t);
  assert.equal(await service.read(TAB_A), null);
  assert.equal(await service.write(TAB_A, "first recovery"), "ok");
  assert.equal(await service.read(TAB_A), "first recovery");
  assert.equal(await service.write(TAB_A, "second recovery"), "ok");
  assert.equal(await service.read(TAB_A), "second recovery");
  assert.deepEqual(await fs.readdir(directory), [`${TAB_A}.json`]);
  if (process.platform !== "win32") {
    const info = await fs.stat(path.join(directory, `${TAB_A}.json`));
    assert.equal(info.mode & 0o777, 0o600);
  }
  await service.remove(TAB_A);
  assert.equal(await service.read(TAB_A), null);
  await service.remove(TAB_A);
  assert.deepEqual(await fs.readdir(directory), []);
});

test("rejects invalid tab identities without touching the file system", async (t) => {
  const { directory, service } = await fixture(t);
  for (const id of ["", "../evil", "main/../x", "not-a-tab"]) {
    assert.equal(await service.read(id), null);
    assert.equal(await service.write(id, "payload"), "unavailable");
    await service.remove(id);
  }
  assert.deepEqual(await fs.readdir(directory), []);
});

test("turns oversized writes and ENOSPC into quota without losing the previous file", async (t) => {
  let failWrites = false;
  const failure = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const failingFs = {
    ...fs,
    async open(...args) {
      const handle = await fs.open(...args);
      return {
        writeFile: async (...writeArgs) => {
          if (failWrites) throw failure;
          return handle.writeFile(...writeArgs);
        },
        sync: () => handle.sync(),
        close: () => handle.close(),
      };
    },
  };
  const { directory, service } = await fixture(t, { fs: failingFs, maxBytes: 16 });
  assert.equal(await service.write(TAB_A, "old"), "ok");
  assert.equal(await service.write(TAB_A, "x".repeat(17)), "quota");
  failWrites = true;
  assert.equal(await service.write(TAB_A, "new"), "quota");
  assert.equal(await service.read(TAB_A), "old");
  assert.deepEqual(await fs.readdir(directory), [`${TAB_A}.json`]);
});

test("serializes writes per tab and keeps the latest copy", async (t) => {
  let active = 0;
  let peak = 0;
  const slowFs = {
    ...fs,
    async open(...args) {
      const handle = await fs.open(...args);
      active++;
      peak = Math.max(peak, active);
      return {
        writeFile: async (...writeArgs) => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return handle.writeFile(...writeArgs);
        },
        sync: () => handle.sync(),
        close: async () => {
          try {
            return await handle.close();
          } finally {
            active--;
          }
        },
      };
    },
  };
  const { service } = await fixture(t, { fs: slowFs });
  const results = await Promise.all([
    service.write(TAB_A, "first"),
    service.write(TAB_A, "second"),
    service.write(TAB_A, "third"),
  ]);
  assert.deepEqual(results, ["ok", "ok", "ok"]);
  assert.equal(peak, 1);
  assert.equal(await service.read(TAB_A), "third");
});

test("removes only the closed tab recovery file", async (t) => {
  const { directory, service } = await fixture(t);
  assert.equal(await service.write(TAB_A, "a"), "ok");
  assert.equal(await service.write(TAB_B, "b"), "ok");
  await service.remove(TAB_A);
  assert.equal(await service.read(TAB_A), null);
  assert.equal(await service.read(TAB_B), "b");
  assert.deepEqual(await fs.readdir(directory), [`${TAB_B}.json`]);
});
