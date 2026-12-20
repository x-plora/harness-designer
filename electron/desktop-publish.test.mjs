import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { publishDesktopArtifact } from "../scripts/package-desktop.mjs";

const basename = "Harness Designer-win32-x64";
const lock = (code = "EBUSY") => Object.assign(new Error(code), { code });
const marker = (directory) => path.join(directory, "Harness Designer.exe");
const contents = (directory) => readFile(marker(directory), "utf8");

async function fixture(t, { previous = true, updated = false } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "harness-desktop-publish-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = path.join(root, "dist-desktop");
  const work = path.join(output, ".package-test");
  const artifact = path.join(work, basename);
  const primary = path.join(output, basename);
  const fallback = path.join(output, "updated", basename);
  const backup = path.join(work, "previous-artifact");
  const make = async (directory, value) => {
    await mkdir(directory, { recursive: true });
    await writeFile(marker(directory), value);
  };
  await make(artifact, "new-package");
  if (previous) await make(primary, "previous-primary");
  if (updated) await make(fallback, "previous-updated");
  const waits = [];
  const calls = [];
  const publish = (beforeRename = () => {}, options = {}) =>
    publishDesktopArtifact({
      artifact,
      work,
      output,
      platform: "win32",
      hostPlatform: "win32",
      pause: async (ms) => waits.push(ms),
      renamePath: async (from, to) => {
        calls.push([from, to]);
        beforeRename(from, to);
        await rename(from, to);
      },
      ...options,
    });
  return { root, output, work, artifact, primary, fallback, backup, calls, waits, publish };
}

test("publishes to the primary path, retaining the old artifact until cleanup", async (t) => {
  const f = await fixture(t, { updated: true });
  assert.deepEqual(await f.publish(), { destination: f.primary });
  assert.equal(await contents(f.primary), "new-package");
  assert.equal(await contents(f.backup), "previous-primary");
  assert.equal(await contents(f.fallback), "previous-updated");
  assert.deepEqual(f.waits, []);
});

test("publishes to a missing primary path without a backup", async (t) => {
  const f = await fixture(t, { previous: false });
  assert.deepEqual(await f.publish(), { destination: f.primary });
  assert.equal(await contents(f.primary), "new-package");
  await assert.rejects(contents(f.backup), { code: "ENOENT" });
});

test("retries a transient lock and keeps the normal destination", async (t) => {
  const f = await fixture(t);
  let attempts = 0;
  const result = await f.publish((from) => {
    if (from === f.primary && ++attempts < 3) throw lock();
  });
  assert.deepEqual(result, { destination: f.primary });
  assert.deepEqual(f.waits, [100, 250]);
  assert.equal(await contents(f.primary), "new-package");
  await assert.rejects(contents(f.fallback), { code: "ENOENT" });
});

for (const code of ["EBUSY", "EPERM"]) {
  test(`rejects publication after exhausting ${code} retries without creating updated`, async (t) => {
    const f = await fixture(t);
    await assert.rejects(
      f.publish((from) => {
        if (from === f.primary) throw lock(code);
      }),
      (error) =>
        error.message.includes(code) &&
        error.message.includes(f.primary) &&
        error.message.includes("Windows could not rename this directory.") &&
        error.message.includes("Close Harness Designer and any File Explorer windows or terminals"),
    );
    assert.equal(f.calls.length, 4);
    assert.deepEqual(f.waits, [100, 250, 500]);
    assert.equal(await contents(f.primary), "previous-primary");
    assert.equal(await contents(f.artifact), "new-package");
    await assert.rejects(lstat(path.dirname(f.fallback)), { code: "ENOENT" });
    await assert.rejects(contents(f.backup), { code: "ENOENT" });
  });
}

test("reports the locked primary without touching an existing updated package", async (t) => {
  const f = await fixture(t, { updated: true });
  await assert.rejects(
    f.publish((from) => {
      if (from === f.primary || from === f.fallback) throw lock();
    }),
    (error) => error.message.includes(f.primary) && !error.message.includes(f.fallback),
  );
  assert.deepEqual(f.waits, [100, 250, 500]);
  assert.equal(f.calls.length, 4);
  assert.equal(await contents(f.primary), "previous-primary");
  assert.equal(await contents(f.fallback), "previous-updated");
  assert.equal(await contents(f.artifact), "new-package");
  await assert.rejects(contents(f.backup), { code: "ENOENT" });
});

for (const code of ["EACCES", "EBUSY"]) {
  test(`restores the previous artifact on a failed final install (${code}) without fallback`, async (t) => {
    const f = await fixture(t);
    await assert.rejects(
      f.publish((from) => {
        if (from === f.artifact) throw lock(code);
      }),
      (error) =>
        error.code === code &&
        (code !== "EBUSY" ||
          (error.message.includes(f.artifact) &&
            error.message.includes(f.primary) &&
            error.message.includes("Close Harness Designer"))),
    );
    assert.deepEqual(f.waits, code === "EBUSY" ? [100, 250, 500] : []);
    assert.equal(await contents(f.primary), "previous-primary");
    assert.equal(await contents(f.artifact), "new-package");
    await assert.rejects(contents(f.fallback), { code: "ENOENT" });
    await assert.rejects(contents(f.backup), { code: "ENOENT" });
  });
}

test("preserves the backup and identifies its location if rollback itself fails", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.publish((from) => {
      if (from === f.artifact || from === f.backup) throw lock("EACCES");
    }),
    (error) => error.message.includes(f.backup),
  );
  await assert.rejects(contents(f.primary), { code: "ENOENT" });
  assert.equal(await contents(f.backup), "previous-primary");
  assert.equal(await contents(f.artifact), "new-package");
});

test("retries rollback locks and reports both rename failures if restoration remains blocked", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.publish((from) => {
      if (from === f.artifact) throw lock("EACCES");
      if (from === f.backup) throw lock("EPERM");
    }),
    (error) =>
      error.message.includes("EACCES") &&
      error.message.includes("EPERM") &&
      error.message.includes(f.primary) &&
      error.message.includes(f.backup) &&
      error.message.includes("Close Harness Designer"),
  );
  assert.deepEqual(f.waits, [100, 250, 500]);
  await assert.rejects(contents(f.primary), { code: "ENOENT" });
  assert.equal(await contents(f.backup), "previous-primary");
});

test("does not fall back for unexpected errors moving the previous package", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.publish(() => {
      throw lock("EACCES");
    }),
    { code: "EACCES" },
  );
  assert.deepEqual(f.waits, []);
  assert.equal(await contents(f.primary), "previous-primary");
  await assert.rejects(contents(f.fallback), { code: "ENOENT" });
});

test("refuses a file occupying the Windows primary package path before renaming", async (t) => {
  const f = await fixture(t, { previous: false });
  await writeFile(f.primary, "unrelated file");
  await assert.rejects(f.publish(), /Refusing to replace an unexpected artifact type/);
  assert.equal(await readFile(f.primary, "utf8"), "unrelated file");
  assert.equal(await contents(f.artifact), "new-package");
  assert.deepEqual(f.calls, []);
});

test("preserves a file occupying the updated package path when primary is locked", async (t) => {
  const f = await fixture(t);
  await mkdir(path.dirname(f.fallback));
  await writeFile(f.fallback, "unrelated file");
  await assert.rejects(
    f.publish((from) => {
      if (from === f.primary) throw lock();
    }),
    /Previous desktop package is locked/,
  );
  assert.equal(await readFile(f.fallback, "utf8"), "unrelated file");
  assert.equal(await contents(f.primary), "previous-primary");
  assert.equal(await contents(f.artifact), "new-package");
  assert.equal(f.calls.length, 4);
});

test("replaces a macOS ZIP file with another ZIP and preserves the old bytes until cleanup", async (t) => {
  const f = await fixture(t, { previous: false });
  const artifact = path.join(f.work, "Harness Designer-darwin-arm64.zip");
  const destination = path.join(f.output, path.basename(artifact));
  await writeFile(artifact, "new archive");
  await writeFile(destination, "previous archive");
  assert.deepEqual(await f.publish(undefined, { artifact, platform: "darwin" }), {
    destination,
  });
  assert.equal(await readFile(destination, "utf8"), "new archive");
  assert.equal(await readFile(f.backup, "utf8"), "previous archive");
});

test("reports a persistent lock on a macOS ZIP without replacing the archive", async (t) => {
  const f = await fixture(t, { previous: false });
  const artifact = path.join(f.work, "Harness Designer-darwin-arm64.zip");
  const destination = path.join(f.output, path.basename(artifact));
  await writeFile(artifact, "new archive");
  await writeFile(destination, "previous archive");
  await assert.rejects(
    f.publish(
      () => {
        throw lock();
      },
      { artifact, platform: "darwin" },
    ),
    (error) =>
      error.message.includes("EBUSY") &&
      error.message.includes(destination) &&
      error.message.includes("Windows could not rename this file."),
  );
  assert.deepEqual(f.waits, [100, 250, 500]);
  assert.equal(await readFile(destination, "utf8"), "previous archive");
  assert.equal(await readFile(artifact, "utf8"), "new archive");
});

test("interprets EPERM as a rename lock only on Windows hosts", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.publish(
      () => {
        throw lock("EPERM");
      },
      { hostPlatform: "linux" },
    ),
    { code: "EPERM" },
  );
  assert.deepEqual(f.waits, []);
  assert.equal(await contents(f.primary), "previous-primary");
});

test("does not use the Windows updated destination for a macOS package", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.publish(
      () => {
        throw lock();
      },
      { platform: "darwin", hostPlatform: "darwin" },
    ),
    (error) =>
      error.message.includes(f.primary) &&
      error.message.includes("The operating system could not rename this directory.") &&
      error.message.includes("Close the running app and any file managers or terminals"),
  );
  assert.equal(await contents(f.primary), "previous-primary");
  await assert.rejects(contents(f.fallback), { code: "ENOENT" });
});

test("rejects an artifact outside the checked packaging directory", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.publish(undefined, { artifact: f.primary }), /Unexpected packaging path/);
  assert.equal(await contents(f.primary), "previous-primary");
  assert.deepEqual(f.calls, []);
});

test("does not follow a preexisting updated directory redirect when primary is locked", async (t) => {
  const f = await fixture(t);
  const outside = path.join(f.root, "outside");
  await mkdir(outside);
  await symlink(outside, path.join(f.output, "updated"), "junction");
  await assert.rejects(
    f.publish((from) => {
      if (from === f.primary) throw lock();
    }),
    /Previous desktop package is locked/,
  );
  assert.equal(await contents(f.primary), "previous-primary");
  assert.equal(await contents(f.artifact), "new-package");
  await assert.rejects(contents(path.join(outside, basename)), { code: "ENOENT" });
});

test("reports invalid CLI invocation as one error matched by the VS Code package task", async () => {
  const script = fileURLToPath(new URL("../scripts/package-desktop.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "invalid", "x64"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  const expected =
    "scripts/package-desktop.mjs:1:1: error: Usage: node scripts/package-desktop.mjs win32 x64 | darwin arm64";
  assert.equal(result.stderr.trim(), expected);
  const tasks = JSON.parse(await readFile(new URL("../.vscode/tasks.json", import.meta.url), "utf8"));
  const matcher = tasks.tasks
    .find((task) => task.args?.includes("package:win"))
    .problemMatcher.find((entry) => entry.owner === "electron-packaging");
  const match = new RegExp(matcher.pattern.regexp).exec(expected);
  assert.equal(match[matcher.pattern.file], "scripts/package-desktop.mjs");
  assert.equal(match[matcher.pattern.message], expected.split("error: ")[1]);
});
