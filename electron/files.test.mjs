import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileService, sameFileSource } from "./files.mjs";

const original = '{"version":2,"title":"A"}';
const external = '{"version":2,"title":"B"}';
const edited = '{"version":2,"title":"C"}';

async function fixture(t, override = {}) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), "harness-files-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const chosen = { open: null, save: null, folder: null };
  const service = createFileService(
    {
      pickOpen: async () => chosen.open,
      pickSave: async () => chosen.save,
      pickFolder: async () => chosen.folder,
    },
    { ...fs, ...override },
  );
  service.registerOwner("a");
  service.registerOwner("b");
  const call = (operation, ...args) => service.invoke("a", operation, ...args);
  return { directory, chosen, service, call };
}

async function value(operation) {
  const result = await operation;
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}

async function fails(operation, code) {
  const result = await operation;
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
  return result;
}

test("native pickers return null on cancellation and expose only opaque tokens", async (t) => {
  const { call, chosen, directory, service } = await fixture(t);
  assert.equal(await value(call("pickOpen")), null);
  assert.equal(await value(call("pickSave", "new.json")), null);
  assert.equal(await value(call("pickFolder")), null);
  await fails(call("pickSave", "../secret.json"), "invalid");

  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const handle = await value(call("pickOpen"));
  assert.equal(handle.name, "drawing.json");
  assert.deepEqual(Object.keys(handle).sort(), ["name", "token"]);
  assert.notEqual(handle.token, chosen.open);
  const other = await value(call("pickOpen"));
  assert.notEqual(other.token, handle.token);
  assert.equal(await value(call("sameEntry", handle.token, other.token)), true);
  await fails(service.invoke("b", "read", handle.token), "invalid");
  await fails(call("read", chosen.open), "invalid");
  await fails(call("write", handle.token, edited, "bad-revision"), "invalid");
  await value(call("release", handle.token));
  await fails(call("read", handle.token), "invalid");
  service.revokeOwner("a");
  await fails(call("read", other.token), "invalid");
});

test("Save As does not create a file until the first exclusive write", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  chosen.save = path.join(directory, "new.json");
  const handle = await value(call("pickSave", "new.json"));
  await assert.rejects(fs.stat(chosen.save), { code: "ENOENT" });
  const initial = await value(call("read", handle.token));
  assert.deepEqual(initial, { text: "", size: 0, lastModified: 0, revision: "missing" });
  const saved = await value(call("write", handle.token, edited, initial.revision));
  assert.equal(await fs.readFile(chosen.save, "utf8"), edited);
  assert.deepEqual(await value(call("read", handle.token)), saved);
  await value(call("bind", handle.token, saved.revision));
  assert.deepEqual(service.boundState("a"), {
    path: await fs.realpath(chosen.save),
    revision: saved.revision,
    protected: false,
  });
  assert.deepEqual(await fs.readdir(directory), ["new.json"]);
});

test("a first Save cannot overwrite a file that appeared after selection", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.save = path.join(directory, "new.json");
  const handle = await value(call("pickSave", "new.json"));
  await fs.writeFile(chosen.save, external);
  const latest = await value(call("read", handle.token));
  await fails(call("write", handle.token, edited, latest.revision), "stale");
  await fails(call("write", handle.token, edited, "missing"), "stale");
  assert.equal(await fs.readFile(chosen.save, "utf8"), external);
});

test("same-size and same-mtime changes invalidate revisions without accepting a watcher's read", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const stamp = new Date("2026-01-01T01:02:03.000Z");
  await fs.utimes(chosen.open, stamp, stamp);
  const handle = await value(call("pickOpen"));
  const before = await value(call("read", handle.token));
  await value(call("bind", handle.token, before.revision));

  await fs.writeFile(chosen.open, external);
  await fs.utimes(chosen.open, stamp, stamp);
  const latest = await value(call("read", handle.token));
  assert.equal(before.lastModified, latest.lastModified);
  assert.equal(before.size, latest.size);
  assert.notEqual(before.revision, latest.revision);
  assert.equal(service.boundState("a").revision, before.revision);
  await fails(call("write", handle.token, edited, before.revision), "stale");
  assert.equal(await fs.readFile(chosen.open, "utf8"), external);

  await value(call("bind", handle.token, latest.revision));
  assert.equal(service.boundState("a").revision, latest.revision);
  const saved = await value(call("write", handle.token, edited, latest.revision));
  assert.equal(service.boundState("a").revision, saved.revision);
});

test("an existing Save target uses the picker revision until first successful write", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.save = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.save, original);
  const selected = await value(call("pickSave", "drawing.json"));
  await fs.writeFile(chosen.save, external);
  const changed = await value(call("read", selected.token));
  await fails(call("write", selected.token, edited, changed.revision), "stale");
  assert.equal(await fs.readFile(chosen.save, "utf8"), external);

  const confirmed = await value(call("pickSave", "drawing.json"));
  const before = await value(call("read", confirmed.token));
  await value(call("write", confirmed.token, edited, before.revision));
  assert.equal(await fs.readFile(chosen.save, "utf8"), edited);
});

test("legacy BOM documents are protected before renderer adoption, including hard link aliases", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  chosen.open = path.join(directory, "old.json");
  const legacy = '\uFEFF{"version":1,"title":"Legacy"}';
  await fs.writeFile(chosen.open, legacy);
  chosen.save = path.join(directory, "alias.json");
  await fs.link(chosen.open, chosen.save);
  const old = await value(call("pickOpen"));
  const opened = await value(call("read", old.token));
  assert.equal(opened.text, legacy.slice(1));
  await value(call("bind", old.token, opened.revision));
  assert.equal(service.boundState("a").protected, true);
  await fails(call("write", old.token, edited, opened.revision), "permission");
  const alias = await value(call("pickSave", "alias.json"));
  assert.equal(await value(call("sameEntry", old.token, alias.token)), true);
  await value(call("release", old.token));
  const aliasSnapshot = await value(call("read", alias.token));
  await fails(call("write", alias.token, edited, aliasSnapshot.revision), "permission");
  assert.equal(await fs.readFile(chosen.open, "utf8"), legacy);
});

test("folder children are exclusive single names with no escape through a junction", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.folder = path.join(directory, "folder");
  await fs.mkdir(chosen.folder);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "private.json"), original);
  await fs.symlink(
    outside,
    path.join(chosen.folder, "escape"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const folder = await value(call("pickFolder"));
  for (const name of [
    "../private.json",
    "sub/file.json",
    "sub\\file.json",
    "C:private.json",
    "NUL.json",
    "file. ",
  ]) {
    await fails(call("child", folder.token, name, true), "invalid");
  }
  await fails(call("child", folder.token, "escape", false), "invalid");
  const child = await value(call("child", folder.token, "first.json", true));
  await fails(call("child", folder.token, "first.json", true), "exists");
  const before = await value(call("read", child.token));
  assert.equal(before.size, 0);
  const saved = await value(call("write", child.token, edited, before.revision));
  assert.equal(saved.text, edited);
  assert.equal(await fs.readFile(path.join(outside, "private.json"), "utf8"), original);
});

test("a replacement of a granted folder is not an implicit new capability", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.folder = path.join(directory, "folder");
  await fs.mkdir(chosen.folder);
  const folder = await value(call("pickFolder"));
  await fs.rename(chosen.folder, path.join(directory, "renamed"));
  await fs.mkdir(chosen.folder);
  await fails(call("child", folder.token, "new.json", true), "stale");
  assert.deepEqual(await fs.readdir(chosen.folder), []);
});

test("failure to replace the original leaves it unchanged and removes the temporary file", async (t) => {
  const { directory, chosen, call } = await fixture(t, {
    rename: async () => {
      throw Object.assign(new Error("private filesystem path"), { code: "EACCES" });
    },
  });
  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const selected = await value(call("pickOpen"));
  const before = await value(call("read", selected.token));
  const result = await fails(call("write", selected.token, edited, before.revision), "permission");
  assert.ok(!result.message.includes("private filesystem path"));
  assert.equal(await fs.readFile(chosen.open, "utf8"), original);
  assert.deepEqual(await fs.readdir(directory), ["drawing.json"]);
});

test("an external edit while preparing the temporary file fails the final compare", async (t) => {
  let target;
  const { directory, chosen, call } = await fixture(t, {
    async open(file, ...args) {
      const handle = await fs.open(file, ...args);
      if (path.basename(file).startsWith(".harness-")) await fs.writeFile(target, external);
      return handle;
    },
  });
  target = path.join(directory, "drawing.json");
  chosen.open = target;
  await fs.writeFile(target, original);
  const selected = await value(call("pickOpen"));
  const before = await value(call("read", selected.token));
  await fails(call("write", selected.token, edited, before.revision), "stale");
  assert.equal(await fs.readFile(target, "utf8"), external);
  assert.deepEqual(await fs.readdir(directory), ["drawing.json"]);
});

test("new-file fallback without hard links remains exclusive", async (t) => {
  const { directory, chosen, call } = await fixture(t, {
    link: async () => {
      throw Object.assign(new Error("unsupported"), { code: "ENOTSUP" });
    },
  });
  chosen.save = path.join(directory, "new.json");
  const selected = await value(call("pickSave", "new.json"));
  const before = await value(call("read", selected.token));
  const saved = await value(call("write", selected.token, edited, before.revision));
  assert.deepEqual(await value(call("read", selected.token)), saved);
  assert.deepEqual(await fs.readdir(directory), ["new.json"]);
});

test("same-file writes are queued across capabilities", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const one = await value(call("pickOpen"));
  const two = await value(call("pickOpen"));
  const before = await value(call("read", one.token));
  const [first, second] = await Promise.all([
    call("write", one.token, edited, before.revision),
    call("write", two.token, external, before.revision),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.code, "stale");
  assert.equal(await fs.readFile(chosen.open, "utf8"), edited);
});

test("restoring a source prebinds its accepted revision, not a newer disk observation", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const handle = await value(call("pickOpen"));
  const initial = await value(call("read", handle.token));
  await value(call("bind", handle.token, initial.revision));
  const persisted = service.boundState("a");
  await fs.writeFile(chosen.open, external);
  const restored = await service.restore("b", persisted);
  assert.deepEqual(service.boundState("b"), persisted);
  assert.deepEqual(service.boundToken("b"), restored);
  const current = await value(service.invoke("b", "read", restored.token));
  assert.notEqual(current.revision, initial.revision);
  assert.deepEqual(service.boundState("b"), persisted);
  await fails(service.invoke("b", "write", restored.token, edited, initial.revision), "stale");
  await fails(call("read", restored.token), "invalid");
  await value(service.invoke("b", "bind", restored.token, current.revision));
  assert.equal(service.boundState("b").revision, current.revision);
});

test("missing restored sources retain their capability and protection without being recreated", async (t) => {
  const { directory, service } = await fixture(t);
  const missing = path.join(directory, "missing-folder", "drawing.json");
  const source = { path: missing, revision: "a".repeat(64), protected: true };
  const restored = await service.restore("b", source);
  assert.deepEqual(service.boundState("b"), source);
  await fails(service.invoke("b", "read", restored.token), "not-found");
  await fails(service.invoke("b", "write", restored.token, edited, source.revision), "not-found");
  await assert.rejects(fs.stat(missing), { code: "ENOENT" });
  await fs.mkdir(path.dirname(missing));
  await fs.writeFile(missing, original);
  const current = await value(service.invoke("b", "read", restored.token));
  assert.equal(current.text, original);
  await fails(service.invoke("b", "write", restored.token, edited, current.revision), "permission");
  assert.deepEqual(service.boundState("b"), source);
});

test("open selections identify pending files and their aliases before accepting the binding", async (t) => {
  const { directory, service } = await fixture(t);
  const first = path.join(directory, "first.json");
  const alias = path.join(directory, "alias.json");
  await fs.writeFile(first, original);
  await fs.link(first, alias);
  const pending = await service.prepareOpen(first);
  const opened = service.grantOpen("a", pending);
  assert.equal(service.boundState("a"), null);
  const alternate = await service.prepareOpen(alias);
  const candidate = await service.describeEntry(alternate);
  const known = await service.knownSources("a");
  assert.equal(known.length, 1);
  assert.equal(sameFileSource(known[0], candidate), true);
  await value(service.invoke("a", "bind", opened.token.token, opened.source.revision));
  assert.equal(sameFileSource((await service.knownSources("a"))[0], candidate), true);
  await value(service.invoke("a", "bind", null));
  assert.deepEqual(await service.knownSources("a"), []);
});
