import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createLibraryService, libraryLocations } from "./library-service.mjs";

// The archive reader is covered independently. Use a decoder stub to exercise
// real filesystem reconciliation, persistence and conflict ordering in isolation.
async function readLibrary(file) {
  const text = await readFile(file, "utf8");
  const library = JSON.parse(text);
  return { ...library, digest: createHash("sha256").update(text).digest("hex") };
}

function release(id, version, components) {
  return {
    manifest: { schemaVersion: 1, id, name: id, version, categories: ["test"] },
    components: Object.entries(components).map(([id, name]) => ({
      descriptor: { id, name },
      directory: "test",
      artwork: {},
    })),
  };
}

const components = ({ components }) =>
  Object.fromEntries(components.map(({ descriptor }) => [descriptor.id, descriptor.name]));

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "harness-library-service-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const system = path.join(root, "system");
  const profile = path.join(root, "profile");
  const decisionFile = path.join(root, "settings", "library-conflicts.json");
  await mkdir(system);
  const prompt = [];
  const changes = [];
  const create = (confirm = () => true) => {
    const service = createLibraryService({
      locations: [
        { directory: system, kind: "system" },
        { directory: profile, kind: "profile" },
      ],
      readLibrary,
      decisionFile,
      interval: 20,
      confirmConflict: async (request) => {
        prompt.push(request);
        return confirm(request);
      },
      onChanged: (snapshot) => changes.push(snapshot),
    });
    t.after(() => service.close());
    return service;
  };
  return { system, profile, create, prompt, changes, decisionFile };
}

async function install(directory, name, library) {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${name}.hdlib`);
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(library));
  await rename(temporary, file);
  return file;
}

async function eventually(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("Timed out waiting for library watcher");
}

test("platform and development library directories include the resolved Documents path", () => {
  const base = {
    packaged: true,
    appPath: path.resolve("/work/app"),
    execPath: path.resolve("/programs/harness.exe"),
    resourcesPath: path.resolve("/app/Contents/Resources"),
    documents: path.resolve("/redirected/Documents"),
  };
  assert.deepEqual(libraryLocations({ ...base, platform: "win32" }), [
    { directory: path.dirname(base.execPath), kind: "system" },
    { directory: path.join(base.documents, "Harness Designer", "Libraries"), kind: "profile" },
  ]);
  assert.equal(libraryLocations({ ...base, platform: "darwin" })[0].directory, base.resourcesPath);
  assert.deepEqual(libraryLocations({ ...base, packaged: false })[0], {
    directory: path.join(base.appPath, "dist-library"),
    name: "x-components.hdlib",
    kind: "system",
  });
});

test("watcher opens without libraries and detects new directories, atomic updates, invalid archives and removal", async (t) => {
  const { profile, create, changes, prompt } = await fixture(t);
  const service = create();
  await service.start();
  assert.deepEqual(service.getSnapshot(), { revision: 1, components: [], warnings: [] });
  const file = await install(profile, "vendor", release("x-components", 1, { part: "one" }));
  await eventually(() => components(service.getSnapshot()).part === "one");
  await install(profile, "vendor", release("x-components", 2, { part: "two" }));
  await eventually(() => components(service.getSnapshot()).part === "two");
  await writeFile(file, "invalid JSON");
  await eventually(() => service.getSnapshot().warnings.length === 1);
  assert.equal(components(service.getSnapshot()).part, "two");
  const before = service.getSnapshot().revision;
  await service.refresh();
  assert.equal(service.getSnapshot().revision, before);
  await install(profile, "vendor", release("x-components", 3, { part: "three" }));
  await eventually(() => components(service.getSnapshot()).part === "three");
  assert.deepEqual(service.getSnapshot().warnings, []);
  await rm(file);
  await eventually(() => service.getSnapshot().components.length === 0);
  assert.equal(prompt.length, 0);
  assert.deepEqual(
    changes.map(({ revision }) => revision),
    changes.map((_, index) => index + 1),
  );
});

test("the newest valid version of a library wins and removal restores the installed version", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "x-components", release("standard", 2, { part: "two", old: "old" }));
  const profileFile = await install(profile, "x-components", release("standard", 1, { part: "one" }));
  const service = create();
  assert.deepEqual(components(await service.refresh()), { old: "old", part: "two" });
  await install(profile, "x-components", release("standard", 3, { part: "three" }));
  assert.deepEqual(components(await service.refresh()), { part: "three" });
  await rm(profileFile);
  assert.deepEqual(components(await service.refresh()), { old: "old", part: "two" });
  assert.deepEqual(prompt, []);
});

test("equal-version profile replacement needs approval and decisions survive restart", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "x-components", release("standard", 1, { part: "system", original: "one" }));
  const file = await install(
    profile,
    "x-components",
    release("standard", 1, { part: "profile", custom: "two" }),
  );
  const first = create(() => false);
  assert.deepEqual(components(await first.refresh()), { original: "one", part: "system" });
  assert.equal(prompt.length, 1);
  assert.equal(prompt[0].kind, "library");
  assert.deepEqual(prompt[0].componentIds, ["custom", "original", "part"]);
  first.close();
  const restarted = create(() => true);
  assert.deepEqual(components(await restarted.refresh()), { original: "one", part: "system" });
  assert.equal(prompt.length, 1);
  await install(profile, "x-components", release("standard", 1, { part: "different", custom: "two" }));
  assert.deepEqual(components(await restarted.refresh()), { custom: "two", part: "different" });
  assert.equal(prompt.length, 2);
  await rm(file);
  assert.deepEqual(components(await restarted.refresh()), { original: "one", part: "system" });
});

test("component conflicts are grouped by archive pair; unaffected entries survive refusal and approval", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "x-components", release("standard", 1, { first: "a", second: "b", onlyA: "a" }));
  await install(profile, "vendor", release("vendor", 1, { first: "x", second: "y", onlyB: "b" }));
  let allow = false;
  const service = create(() => allow);
  assert.deepEqual(components(await service.refresh()), { first: "a", second: "b", onlyA: "a", onlyB: "b" });
  assert.equal(prompt.length, 1);
  assert.equal(prompt[0].kind, "components");
  assert.deepEqual(prompt[0].componentIds, ["first", "second"]);
  await service.refresh();
  assert.equal(prompt.length, 1);
  allow = true;
  await install(profile, "vendor", release("vendor", 2, { first: "xx", second: "yy", onlyB: "b" }));
  assert.deepEqual(components(await service.refresh()), {
    first: "xx",
    second: "yy",
    onlyA: "a",
    onlyB: "b",
  });
  assert.equal(prompt.length, 2);
});

test("a changed system file challenges the current approved profile component and a refusal persists in reverse startup order", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "standard", release("standard", 1, { part: "old system" }));
  await install(profile, "vendor", release("vendor", 1, { part: "profile" }));
  let allow = true;
  const initial = create(() => allow);
  assert.equal(components(await initial.refresh()).part, "profile");
  allow = false;
  await install(system, "standard", release("standard", 2, { part: "new system" }));
  assert.equal(components(await initial.refresh()).part, "profile");
  assert.equal(prompt.length, 2);
  assert.equal(prompt[1].incumbent.id, "vendor");
  assert.equal(prompt[1].candidate.id, "standard");
  initial.close();
  const restarted = create(() => {
    assert.fail("Conflict decision should be reused");
  });
  assert.equal(components(await restarted.refresh()).part, "profile");
});

test("denied replacement of a previously approved profile component retains its active version in memory", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "standard", release("standard", 1, { part: "standard" }));
  const file = await install(profile, "vendor", release("vendor", 1, { part: "profile", other: "one" }));
  let allow = true;
  const service = create(() => allow);
  assert.equal(components(await service.refresh()).part, "profile");
  allow = false;
  await install(profile, "vendor", release("vendor", 2, { part: "updated", other: "two" }));
  assert.deepEqual(components(await service.refresh()), { part: "profile", other: "two" });
  assert.equal(prompt.length, 2);
  await rm(file);
  assert.deepEqual(components(await service.refresh()), { part: "standard" });
});

test("corrupt archives are isolated and symbolic links are not loaded as component libraries", async (t) => {
  const { system, create } = await fixture(t);
  const good = await install(system, "valid", release("x-components", 1, { part: "valid" }));
  await writeFile(path.join(system, "broken.hdlib"), "bad library");
  if (process.platform !== "win32") await symlink(good, path.join(system, "link.hdlib"));
  const service = create();
  const current = await service.refresh();
  assert.deepEqual(components(current), { part: "valid" });
  assert.equal(current.warnings.length, process.platform === "win32" ? 1 : 2);
  assert.ok(current.warnings.every((warning) => !warning.includes(system)));
});

test("a missing standard library is reported even while another library is available", async (t) => {
  const { profile, create } = await fixture(t);
  await install(profile, "vendor", release("vendor", 1, { custom: "custom" }));
  const service = create();
  const initial = await service.refresh();
  assert.deepEqual(components(initial), { custom: "custom" });
  assert.deepEqual(initial.warnings, ["x-components.hdlib: missing"]);
  const standardFile = await install(
    profile,
    "my-standard",
    release("x-components", 1, { part: "standard" }),
  );
  assert.deepEqual((await service.refresh()).warnings, []);
  await rm(standardFile);
  assert.deepEqual((await service.refresh()).warnings, ["x-components.hdlib: missing"]);
});

test("refusing two simultaneous file updates retains the actually active component and updates unrelated entries", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "a", release("x-components", 1, { part: "A1", onlyA: "a1" }));
  await install(profile, "b", release("b", 1, { part: "B1", onlyB: "b1" }));
  let allow = true;
  const service = create(() => allow);
  assert.equal(components(await service.refresh()).part, "B1");
  allow = false;
  await install(system, "a", release("x-components", 2, { part: "A2", onlyA: "a2" }));
  await install(profile, "b", release("b", 2, { part: "B2", onlyB: "b2" }));
  assert.deepEqual(components(await service.refresh()), { part: "B1", onlyA: "a2", onlyB: "b2" });
  assert.deepEqual(
    prompt
      .slice(1)
      .map(({ incumbent, candidate }) => [incumbent.id, incumbent.version, candidate.id, candidate.version]),
    [
      ["b", 1, "x-components", 2],
      ["b", 1, "b", 2],
    ],
  );
  await install(system, "a", release("x-components", 3, { part: "A3", onlyA: "a3" }));
  assert.deepEqual(components(await service.refresh()), { part: "B1", onlyA: "a3", onlyB: "b2" });
  assert.equal(prompt.length, 4);
  assert.equal(prompt[3].incumbent.version, 1);
  assert.equal(prompt[3].candidate.version, 3);
});

test("removing the winning archive invalidates its active data even when another version has the same library identifier", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "a", release("x-components", 1, { part: "A1" }));
  await install(system, "b", release("b", 1, { part: "B1" }));
  const newer = await install(profile, "b", release("b", 2, { part: "B2" }));
  let allow = true;
  const service = create(() => allow);
  assert.equal(components(await service.refresh()).part, "B2");
  allow = false;
  await rm(newer);
  assert.equal(components(await service.refresh()).part, "A1");
  assert.equal(prompt.length, 2);
  assert.equal(prompt[1].incumbent.id, "x-components");
  assert.equal(prompt[1].candidate.version, 1);
});

test("three conflicting libraries retain their chosen winner across unrelated changes and restart", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "a", release("x-components", 1, { part: "A", other: "a" }));
  await install(profile, "b", release("b", 1, { part: "B", other: "b" }));
  await install(profile, "c", release("c", 1, { part: "C" }));
  const service = create();
  assert.deepEqual(components(await service.refresh()), { part: "C", other: "b" });
  assert.equal(prompt.length, 2);
  for (const id of ["d", "e", "f"]) {
    await install(profile, id, release(id, 1, { [id]: id }));
    const current = components(await service.refresh());
    assert.equal(current.part, "C");
    assert.equal(current.other, "b");
  }
  assert.equal(prompt.length, 2);
  service.close();
  const restarted = create(() => {
    assert.fail("Fully resolved contender set should not be prompted again");
  });
  assert.equal(components(await restarted.refresh()).part, "C");
});

test("three equal-version releases of one library retain the chosen archive without repeated prompts", async (t) => {
  const { system, profile, create, prompt } = await fixture(t);
  await install(system, "a", release("x-components", 1, { part: "A" }));
  await install(profile, "b", release("x-components", 1, { part: "B" }));
  await install(profile, "c", release("x-components", 1, { part: "C" }));
  const service = create();
  assert.equal(components(await service.refresh()).part, "C");
  assert.equal(prompt.length, 2);
  await install(profile, "d", release("d", 1, { other: "D" }));
  assert.deepEqual(components(await service.refresh()), { part: "C", other: "D" });
  assert.equal(prompt.length, 2);
  service.close();
  const restarted = create(() => {
    assert.fail("Equal-version decision must be stable on restart");
  });
  assert.deepEqual(components(await restarted.refresh()), { part: "C", other: "D" });
});
