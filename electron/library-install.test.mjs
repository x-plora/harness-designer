import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { installLibrary } from "../scripts/library-install.mjs";
import { buildLibrary, readLibraryFile } from "../shared/component-library.mjs";

const fuses = fileURLToPath(new URL("../libs/x-components/fuses/", import.meta.url));

async function fixture(t, ids = ["third-party", "third-party"]) {
  const root = await mkdtemp(path.join(tmpdir(), "harness-library-install-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const source = path.join(root, "source");
  await mkdir(source);
  await cp(fuses, path.join(source, "fuses"), { recursive: true });
  const archives = [];
  for (const version of [1, 2]) {
    const manifest = {
      schemaVersion: 1,
      version,
      id: ids[version - 1],
      name: "Third Party",
      categories: ["fuses"],
    };
    await writeFile(path.join(source, "library.json"), JSON.stringify(manifest));
    const file = path.join(root, `version-${version}.hdlib`);
    await buildLibrary(source, file);
    archives.push(file);
  }
  return { root, archives, destination: path.join(root, "Documents", "Harness Designer", "Libraries") };
}

test("the installer uses the manifest ID, installs and replaces a complete verified archive", async (t) => {
  const { archives, destination } = await fixture(t);
  let installed = await installLibrary(archives[0], destination);
  const target = path.join(await realpath(destination), "third-party.hdlib");
  assert.equal(installed.target, target);
  assert.equal(installed.library.manifest.version, 1);
  assert.deepEqual(await readFile(target), await readFile(archives[0]));

  installed = await installLibrary(archives[1], destination);
  assert.equal(installed.target, target);
  assert.equal(installed.library.manifest.version, 2);
  assert.equal((await readLibraryFile(target)).digest, installed.library.digest);
  assert.deepEqual(await readFile(target), await readFile(archives[1]));
  assert.deepEqual(await readdir(destination), ["third-party.hdlib"]);
});

test("an invalid archive or missing file leaves the installed library intact", async (t) => {
  const { root, archives, destination } = await fixture(t);
  const { target } = await installLibrary(archives[0], destination);
  const bytes = await readFile(target);
  const broken = path.join(root, "broken.hdlib");
  await writeFile(broken, "not a ZIP archive");
  await assert.rejects(installLibrary(broken, destination));
  await assert.rejects(installLibrary(path.join(root, "absent.hdlib"), destination));
  assert.deepEqual(await readFile(target), bytes);
  assert.deepEqual(await readdir(destination), ["third-party.hdlib"]);
});

test("the installer rejects a non-file destination and leaves its contents intact", async (t) => {
  const { archives, destination } = await fixture(t);
  const target = path.join(destination, "third-party.hdlib");
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, "existing"), "keep this");
  await assert.rejects(installLibrary(archives[0], destination), /non-file library destination/);
  assert.equal(await readFile(path.join(target, "existing"), "utf8"), "keep this");
  assert.deepEqual(await readdir(destination), ["third-party.hdlib"]);
});

test("library IDs differing only in filename case cannot overwrite each other", async (t) => {
  const { archives, destination } = await fixture(t, ["Vendor", "vendor"]);
  const { target } = await installLibrary(archives[0], destination);
  await assert.rejects(installLibrary(archives[1], destination), /Conflicting library file name/);
  assert.deepEqual(await readFile(target), await readFile(archives[0]));
  assert.deepEqual(await readdir(destination), ["Vendor.hdlib"]);
});

test("concurrent first installations cannot create or overwrite case-colliding libraries", async (t) => {
  const { archives, destination } = await fixture(t, ["Vendor", "vendor"]);
  const results = await Promise.allSettled(archives.map((source) => installLibrary(source, destination)));
  const winner = results.findIndex((result) => result.status === "fulfilled");
  assert.notEqual(winner, -1);
  const loser = results[1 - winner];
  assert.equal(loser.status, "rejected");
  assert.match(loser.reason.message, /installation may be in progress|Conflicting library file name/);
  const filename = `${winner === 0 ? "Vendor" : "vendor"}.hdlib`;
  assert.deepEqual(await readdir(destination), [filename]);
  assert.deepEqual(await readFile(path.join(destination, filename)), await readFile(archives[winner]));
  await assert.rejects(installLibrary(archives[1 - winner], destination), /Conflicting library file name/);
});

test("the installer refuses to overwrite an existing archive with another manifest ID", async (t) => {
  const { archives, destination } = await fixture(t, ["other-vendor", "third-party"]);
  await mkdir(destination, { recursive: true });
  const target = path.join(destination, "third-party.hdlib");
  await copyFile(archives[0], target);
  await assert.rejects(installLibrary(archives[1], destination), /overwrite a different library/);
  assert.deepEqual(await readFile(target), await readFile(archives[0]));
});

test("an explicit installation can repair a damaged archive with the exact target name", async (t) => {
  const { archives, destination } = await fixture(t);
  await mkdir(destination, { recursive: true });
  const target = path.join(destination, "third-party.hdlib");
  await writeFile(target, "damaged archive");
  await installLibrary(archives[0], destination);
  assert.deepEqual(await readFile(target), await readFile(archives[0]));
});

test("the installer reports read access failure instead of overwriting an unreadable archive", async (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0)
    return t.skip("Requires POSIX file permissions");
  const { archives, destination } = await fixture(t);
  const { target } = await installLibrary(archives[0], destination);
  await chmod(target, 0o000);
  try {
    await assert.rejects(installLibrary(archives[1], destination), (error) => error.code === "EACCES");
  } finally {
    await chmod(target, 0o600);
  }
  assert.deepEqual(await readFile(target), await readFile(archives[0]));
});

test("calling the installer CLI through a symlink installs the requested library", async (t) => {
  const { root, archives, destination } = await fixture(t);
  const script = fileURLToPath(new URL("../scripts/library-install.mjs", import.meta.url));
  const alias = path.join(root, "installer.mjs");
  try {
    await symlink(script, alias, "file");
  } catch (error) {
    if (process.platform === "win32" && (error.code === "EPERM" || error.code === "EACCES")) {
      return t.skip("Symlink privilege unavailable");
    }
    throw error;
  }
  const result = spawnSync(process.execPath, [alias, archives[0], destination], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Installed verified component library/);
  assert.deepEqual(await readFile(path.join(destination, "third-party.hdlib")), await readFile(archives[0]));
});
