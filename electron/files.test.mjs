import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { MAX_DRAWING_BYTES } from "../shared/limits.mjs";
import { packDrawingArchive } from "../shared/drawing-archive.mjs";
import { createFileService, sameFileSource } from "./files.mjs";
import { assertWritableRevisionPath, assertWritableRevisionPathSync } from "./revision-path.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = (text) => encoder.encode(text);
const decode = (bytes) => decoder.decode(bytes);
const original = '{"version":2,"title":"A"}';
const external = '{"version":2,"title":"B"}';
const edited = '{"version":2,"title":"C"}';
const editedBytes = encode(edited);
const externalBytes = encode(external);

async function fixture(t, override = {}) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "harness-files-")));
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
  await fails(call("write", handle.token, editedBytes, "bad-revision"), "invalid");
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
  assert.deepEqual(initial, { bytes: new Uint8Array(0), size: 0, lastModified: 0, revision: "missing" });
  const saved = await value(call("write", handle.token, editedBytes, initial.revision));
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
  await fails(call("write", handle.token, editedBytes, latest.revision), "stale");
  await fails(call("write", handle.token, editedBytes, "missing"), "stale");
  assert.equal(await fs.readFile(chosen.save, "utf8"), external);
});

test("approved snapshots remain protected after restart, including Save As and forced write", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  chosen.open = chosen.save = path.join(directory, "approved.json");
  const approved = JSON.stringify({ version: 2, revisionInfo: { projectId: "a", release: { id: "A" } } });
  await fs.writeFile(chosen.open, approved);
  // A fresh broker has no in-memory protectedPaths or protectedIdentities.
  await fails(call("pickSave", "approved.json"), "permission");
  const opened = await value(call("pickOpen"));
  const before = await value(call("read", opened.token));
  await value(call("bind", opened.token, before.revision));
  assert.equal(service.boundState("a").protected, true);
  await fails(call("write", opened.token, editedBytes, before.revision), "permission");
  assert.equal(await fs.readFile(chosen.open, "utf8"), approved);
});

test("approved package path and externally replaced targets are protected even with stale capabilities", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  const packageDir = path.join(directory, "revisions", "Rev-B");
  await fs.mkdir(packageDir, { recursive: true });
  chosen.save = path.join(packageDir, "harness.json");
  await fs.writeFile(chosen.save, "corrupted revision JSON");
  await fails(call("pickSave", "harness.json"), "permission");
  chosen.open = chosen.save;
  await fails(call("pickOpen"), "invalid");
  await fs.writeFile(chosen.open, original);
  await fails(call("pickOpen"), "invalid");
  assert.equal(await fs.readFile(chosen.save, "utf8"), original);

  chosen.open = path.join(directory, "draft.json");
  await fs.writeFile(chosen.open, original);
  const opened = await value(call("pickOpen"));
  const before = await value(call("read", opened.token));
  const approved = JSON.stringify({ revisionInfo: { release: null } });
  await fs.writeFile(chosen.open, approved);
  await fails(call("write", opened.token, editedBytes, before.revision), "permission");
  const current = await value(call("read", opened.token));
  await fails(call("write", opened.token, editedBytes, current.revision), "permission");
  assert.equal(await fs.readFile(chosen.open, "utf8"), approved);
});

test("every revision artifact and future child path is protected from native file saves", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  const revisions = path.join(directory, "revisions");
  const release = path.join(revisions, "Rev-");
  const nested = path.join(release, "reports");
  await fs.mkdir(nested, { recursive: true });
  const artifact = path.join(nested, "BOM.csv");
  await fs.writeFile(artifact, "approved report");

  chosen.save = artifact;
  await fails(call("pickSave", "BOM.csv"), "permission");
  chosen.save = path.join(nested, "new.pdf");
  await fails(call("pickSave", "new.pdf"), "permission");
  await assert.rejects(fs.stat(chosen.save), { code: "ENOENT" });
  chosen.folder = nested;
  await fails(call("pickFolder"), "permission");
  chosen.folder = revisions;
  const folder = await value(call("pickFolder"));
  await fails(call("child", folder.token, "Rev-new", true), "permission");
  await assert.rejects(fs.stat(path.join(revisions, "Rev-new")), { code: "ENOENT" });
  assert.equal(await fs.readFile(artifact, "utf8"), "approved report");
});

test("revision path guards check lexical and resolved ancestors through junctions and links", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  const release = path.join(directory, "revisions", "Rev-B");
  const external = path.join(directory, "external");
  await fs.mkdir(release, { recursive: true });
  await fs.mkdir(external);
  const artifact = path.join(release, "BOM.xlsx");
  await fs.writeFile(artifact, "approved");
  const outsideFile = path.join(external, "draft.json");
  await fs.writeFile(outsideFile, original);

  const type = process.platform === "win32" ? "junction" : "dir";
  const alias = path.join(directory, "alias");
  await fs.symlink(release, alias, type);
  await fs.symlink(external, path.join(release, "out"), type);

  for (const target of [
    artifact,
    path.join(alias, "BOM.xlsx"),
    path.join(alias, "missing.svg"),
    path.join(release, "out", "draft.json"),
    path.join(alias, "out", "draft.json"),
  ]) {
    await assert.rejects(assertWritableRevisionPath(target), { code: "EACCES" });
    assert.throws(() => assertWritableRevisionPathSync(target), { code: "EACCES" });
    chosen.save = target;
    await fails(call("pickSave", "drawing.json"), "permission");
  }
  chosen.open = path.join(alias, "out", "draft.json");
  const handle = await value(call("pickOpen"));
  const snapshot = await value(call("read", handle.token));
  await fails(call("write", handle.token, editedBytes, snapshot.revision), "permission");
  assert.equal(await fs.readFile(outsideFile, "utf8"), original);
  assert.equal(await fs.readFile(artifact, "utf8"), "approved");
  await assertWritableRevisionPath(path.join(external, "new.json"));
  assert.doesNotThrow(() => assertWritableRevisionPathSync(path.join(external, "new.json")));
});

test("direct-write guards reject multiply linked files, while atomic replacement leaves the release inode intact", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  const release = path.join(directory, "revisions", "Rev-A");
  await fs.mkdir(release, { recursive: true });
  const artifact = path.join(release, "BOM.csv");
  await fs.writeFile(artifact, "approved");
  const alias = path.join(directory, "other.csv");
  await fs.link(artifact, alias);
  await assert.rejects(assertWritableRevisionPath(alias, { rejectHardLinks: true }), { code: "EACCES" });
  assert.throws(() => assertWritableRevisionPathSync(alias, { rejectHardLinks: true }), { code: "EACCES" });
  chosen.save = alias;
  const handle = await value(call("pickSave", "other.csv"));
  const before = await value(call("read", handle.token));
  await value(call("write", handle.token, editedBytes, before.revision));
  assert.equal(await fs.readFile(alias, "utf8"), edited);
  assert.equal(await fs.readFile(artifact, "utf8"), "approved");
});

test("Chromium download destinations cannot overwrite copies of approved JSON outside a release directory", async (t) => {
  const { directory } = await fixture(t);
  const approved = path.join(directory, "approved-copy.JSON");
  const draft = path.join(directory, "draft.json");
  const csv = path.join(directory, "report.csv");
  const released = JSON.stringify({ version: 2, revisionInfo: { release: { id: "A" } } });
  await fs.writeFile(approved, released);
  await fs.writeFile(draft, original);
  await fs.writeFile(csv, "report");
  assert.throws(() => assertWritableRevisionPathSync(approved, { rejectHardLinks: true }), {
    code: "EACCES",
  });
  assert.doesNotThrow(() => assertWritableRevisionPathSync(draft, { rejectHardLinks: true }));
  assert.doesNotThrow(() => assertWritableRevisionPathSync(csv, { rejectHardLinks: true }));
  assert.doesNotThrow(() =>
    assertWritableRevisionPathSync(path.join(directory, "new.svg"), { rejectHardLinks: true }),
  );
  assert.equal(await fs.readFile(approved, "utf8"), released);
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
  await fails(call("write", handle.token, editedBytes, before.revision), "stale");
  assert.equal(await fs.readFile(chosen.open, "utf8"), external);

  await value(call("bind", handle.token, latest.revision));
  assert.equal(service.boundState("a").revision, latest.revision);
  const saved = await value(call("write", handle.token, editedBytes, latest.revision));
  assert.equal(service.boundState("a").revision, saved.revision);
});

test("an existing Save target uses the picker revision until first successful write", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.save = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.save, original);
  const selected = await value(call("pickSave", "drawing.json"));
  await fs.writeFile(chosen.save, external);
  const changed = await value(call("read", selected.token));
  await fails(call("write", selected.token, editedBytes, changed.revision), "stale");
  assert.equal(await fs.readFile(chosen.save, "utf8"), external);

  const confirmed = await value(call("pickSave", "drawing.json"));
  const before = await value(call("read", confirmed.token));
  await value(call("write", confirmed.token, editedBytes, before.revision));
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
  assert.deepEqual(opened.bytes, encode(legacy));
  await value(call("bind", old.token, opened.revision));
  assert.equal(service.boundState("a").protected, true);
  await fails(call("write", old.token, editedBytes, opened.revision), "permission");
  const alias = await value(call("pickSave", "alias.json"));
  assert.equal(await value(call("sameEntry", old.token, alias.token)), true);
  await value(call("release", old.token));
  const aliasSnapshot = await value(call("read", alias.token));
  await fails(call("write", alias.token, editedBytes, aliasSnapshot.revision), "permission");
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
  const saved = await value(call("write", child.token, editedBytes, before.revision));
  assert.equal(decode(saved.bytes), edited);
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
  const result = await fails(call("write", selected.token, editedBytes, before.revision), "permission");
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
  await fails(call("write", selected.token, editedBytes, before.revision), "stale");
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
  const saved = await value(call("write", selected.token, editedBytes, before.revision));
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
    call("write", one.token, editedBytes, before.revision),
    call("write", two.token, externalBytes, before.revision),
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
  await fails(service.invoke("b", "write", restored.token, editedBytes, initial.revision), "stale");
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
  await fails(service.invoke("b", "write", restored.token, editedBytes, source.revision), "not-found");
  await assert.rejects(fs.stat(missing), { code: "ENOENT" });
  await fs.mkdir(path.dirname(missing));
  await fs.writeFile(missing, original);
  const current = await value(service.invoke("b", "read", restored.token));
  assert.equal(decode(current.bytes), original);
  await fails(service.invoke("b", "write", restored.token, editedBytes, current.revision), "permission");
  assert.deepEqual(service.boundState("b"), source);
});

test("drawing files above the size limit are rejected from metadata before reading", async (t) => {
  let reads = 0;
  const { directory, chosen, call, service } = await fixture(t, {
    async open(file, ...args) {
      const handle = await fs.open(file, ...args);
      const readFile = handle.readFile.bind(handle);
      handle.readFile = async (...readArgs) => {
        reads++;
        return readFile(...readArgs);
      };
      return handle;
    },
  });
  chosen.open = path.join(directory, "drawing.json");
  await fs.writeFile(chosen.open, original);
  const selected = await value(call("pickOpen"));
  await fs.truncate(chosen.open, MAX_DRAWING_BYTES + 1);
  const before = reads;
  const oversized = await fails(call("read", selected.token), "too-large");
  assert.match(oversized.message, /too large/i);
  assert.equal(reads, before);

  const huge = path.join(directory, "huge.json");
  await fs.writeFile(huge, "");
  await fs.truncate(huge, MAX_DRAWING_BYTES + 1);
  chosen.open = huge;
  await fails(call("pickOpen"), "too-large");
  await assert.rejects(service.prepareOpen(huge), { code: "too-large" });
  assert.equal(reads, before);

  chosen.open = path.join(directory, "normal.json");
  await fs.writeFile(chosen.open, edited);
  const normal = await value(call("pickOpen"));
  assert.equal(decode((await value(call("read", normal.token))).bytes), edited);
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

test("binary snapshots and writes preserve arbitrary bytes without text conversion", async (t) => {
  const { directory, chosen, call } = await fixture(t);
  chosen.save = path.join(directory, "new.hdraw");
  const handle = await value(call("pickSave", "new.hdraw"));
  const initial = await value(call("read", handle.token));
  assert.deepEqual(initial.bytes, new Uint8Array(0));
  const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const saved = await value(call("write", handle.token, bytes, initial.revision));
  assert.deepEqual(saved.bytes, bytes);
  assert.deepEqual(await fs.readFile(chosen.save), Buffer.from(bytes));
  assert.deepEqual((await value(call("read", handle.token))).bytes, bytes);
});

test("legacy and approved .hdraw files are protected from writes", async (t) => {
  const { directory, chosen, call, service } = await fixture(t);
  const legacy = await packDrawingArchive({ version: 1, meta: { title: "Old" } });
  const legacyPath = path.join(directory, "legacy.hdraw");
  await fs.writeFile(legacyPath, legacy);
  chosen.open = legacyPath;
  const legacyHandle = await value(call("pickOpen"));
  const legacySnapshot = await value(call("read", legacyHandle.token));
  await value(call("bind", legacyHandle.token, legacySnapshot.revision));
  assert.equal(service.boundState("a").protected, true);
  await fails(call("write", legacyHandle.token, editedBytes, legacySnapshot.revision), "permission");
  assert.deepEqual(await fs.readFile(legacyPath), Buffer.from(legacy));

  const approvedDoc = {
    version: 2,
    meta: { title: "Approved", revision: "A", partNumber: "PN" },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    revisionInfo: {
      projectId: "project-1",
      release: {
        id: "A",
        author: "QA",
        approvedAt: "2026-01-02T03:04:05.000Z",
        locale: "en",
        checksum: "a".repeat(64),
      },
    },
  };
  const approved = await packDrawingArchive(approvedDoc);
  const approvedPath = path.join(directory, "approved.hdraw");
  await fs.writeFile(approvedPath, approved);
  chosen.open = chosen.save = approvedPath;
  await fails(call("pickSave", "approved.hdraw"), "permission");
  const opened = await value(call("pickOpen"));
  const before = await value(call("read", opened.token));
  await value(call("bind", opened.token, before.revision));
  assert.equal(service.boundState("a").protected, true);
  await fails(call("write", opened.token, editedBytes, before.revision), "permission");
  assert.deepEqual(await fs.readFile(approvedPath), Buffer.from(approved));
  const copy = path.join(directory, "approved-copy.hdraw");
  await fs.writeFile(copy, approved);
  assert.throws(() => assertWritableRevisionPathSync(copy, { rejectHardLinks: true }), {
    code: "EACCES",
  });
});

async function bindArchive(service, owner, file, bytes) {
  await fs.writeFile(file, bytes);
  const entry = await service.prepareOpen(file);
  const opened = service.grantOpen(owner, entry);
  const read = await value(service.invoke(owner, "read", opened.token.token));
  await value(service.invoke(owner, "bind", opened.token.token, read.revision));
  return { token: opened.token, read };
}

test("bound archive mutation is exclusive, checks the expected revision and updates the bound baseline", async (t) => {
  const { directory, service } = await fixture(t);
  const file = path.join(directory, "drawing.hdraw");
  const initial = await packDrawingArchive({ version: 2, meta: { title: "A" } });
  await bindArchive(service, "a", file, initial);
  const bound = await service.readBound("a");
  assert.equal(bound.inspection.kind, "hdraw");
  assert.deepEqual(bound.bytes, new Uint8Array(initial));
  assert.match(bound.digest, /^[a-f0-9]{64}$/);

  const replacement = await packDrawingArchive({ version: 2, meta: { title: "B" } });
  await assert.rejects(
    service.mutateBoundArchive("a", {
      expectedRevision: "f".repeat(64),
      transform: () => ({ bytes: replacement }),
    }),
    { code: "stale" },
  );
  await assert.rejects(
    service.mutateBoundArchive("a", {
      expectedRevision: bound.revision,
      transform: () => ({ bytes: "not bytes" }),
    }),
    { code: "invalid" },
  );
  assert.deepEqual(await fs.readFile(file), Buffer.from(initial));

  let received;
  const outcome = await service.mutateBoundArchive("a", {
    expectedRevision: bound.revision,
    transform: (current) => {
      received = current;
      return { bytes: replacement, result: { revisionId: "B" } };
    },
  });
  assert.deepEqual(received.bytes, new Uint8Array(initial));
  assert.equal(received.revision, bound.revision);
  assert.equal(outcome.result.revisionId, "B");
  assert.deepEqual(await fs.readFile(file), Buffer.from(replacement));
  assert.equal(service.boundState("a").revision, outcome.snapshot.revision);
  assert.notEqual(outcome.snapshot.revision, bound.revision);
  await assert.rejects(
    service.mutateBoundArchive("a", {
      expectedRevision: bound.revision,
      transform: () => ({ bytes: initial }),
    }),
    { code: "stale" },
  );
});

test("concurrent archive mutations serialize and the loser fails stale without overwriting", async (t) => {
  const { directory, service } = await fixture(t);
  const file = path.join(directory, "drawing.hdraw");
  const initial = await packDrawingArchive({ version: 2, meta: { title: "A" } });
  const { read } = await bindArchive(service, "a", file, initial);
  const one = await packDrawingArchive({ version: 2, meta: { title: "B" } });
  const two = await packDrawingArchive({ version: 2, meta: { title: "C" } });
  const [first, second] = await Promise.all(
    [
      service.mutateBoundArchive("a", {
        expectedRevision: read.revision,
        transform: async () => {
          await Promise.resolve();
          return { bytes: one };
        },
      }),
      service.mutateBoundArchive("a", {
        expectedRevision: read.revision,
        transform: async () => ({ bytes: two }),
      }),
    ].map((promise) =>
      promise.then(
        (result) => ({ ok: true, result }),
        (error) => ({ ok: false, code: error.code }),
      ),
    ),
  );
  assert.equal([first, second].filter((entry) => entry.ok).length, 1);
  const failed = [first, second].find((entry) => !entry.ok);
  assert.equal(failed.code, "stale");
  const winner = first.ok ? one : two;
  assert.deepEqual(await fs.readFile(file), Buffer.from(winner));
});

test("protected archives refuse bound mutation and grantRevision gives read-only archive capabilities", async (t) => {
  const { directory, call, service } = await fixture(t);
  const approvedDoc = {
    version: 2,
    meta: { title: "Approved", revision: "A", partNumber: "PN" },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    revisionInfo: {
      projectId: "project-1",
      release: {
        id: "A",
        author: "QA",
        approvedAt: "2026-01-02T03:04:05.000Z",
        locale: "en",
        checksum: "a".repeat(64),
      },
    },
  };
  const approved = await packDrawingArchive(approvedDoc);
  const approvedPath = path.join(directory, "approved.hdraw");
  const approvedBound = await bindArchive(service, "a", approvedPath, approved);
  await assert.rejects(
    service.mutateBoundArchive("a", {
      expectedRevision: approvedBound.read.revision,
      transform: () => ({ bytes: approved }),
    }),
    { code: "permission" },
  );
  assert.deepEqual(await fs.readFile(approvedPath), Buffer.from(approved));

  const revisionDoc = {
    ...approvedDoc,
    meta: { title: "Revision", revision: "A", partNumber: "PN" },
  };
  const working = {
    version: 2,
    meta: { title: "Working", revision: "B", partNumber: "PN" },
    nodes: [],
    segments: [],
    inlines: [],
    tables: [],
    contacts: [],
    wires: [],
    components: [],
    revisionInfo: { projectId: "project-1" },
  };
  const archive = await packDrawingArchive(working, {
    revisions: [{ id: "A", text: JSON.stringify(revisionDoc) }],
  });
  const archivePath = path.join(directory, "drawing.hdraw");
  await bindArchive(service, "a", archivePath, archive);
  const bound = await service.readBound("a");
  const granted = await service.grantRevision("b", {
    path: await fs.realpath(archivePath),
    revision: "A",
    digest: bound.digest,
  });
  assert.equal(granted.token.name, "drawing.hdraw");
  assert.deepEqual(granted.source, {
    path: await fs.realpath(archivePath),
    revision: granted.source.revision,
    protected: true,
  });
  assert.equal(service.boundState("b").protected, true);
  assert.equal(service.boundState("b").revision, granted.source.revision);
  const read = await value(service.invoke("b", "read", granted.token.token));
  assert.equal(read.size, archive.length);
  await fails(service.invoke("b", "write", granted.token.token, editedBytes, read.revision), "permission");
  assert.deepEqual(await fs.readFile(archivePath), Buffer.from(archive));
  await assert.rejects(
    service.grantRevision("b", {
      path: await fs.realpath(archivePath),
      revision: "Z",
      digest: bound.digest,
    }),
    { code: "invalid" },
  );
  await assert.rejects(
    service.grantRevision("b", {
      path: await fs.realpath(archivePath),
      revision: "A",
      digest: "f".repeat(64),
    }),
    { code: "stale" },
  );
  await fails(call("write", granted.token.token, editedBytes, read.revision), "invalid");
});
