import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { APP_URL, resolveBundlePath, serveBundle } from "./protocol.mjs";

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "harness-protocol-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = path.join(directory, "dist");
  await mkdir(bundle);
  await mkdir(path.join(bundle, "assets"));
  await writeFile(path.join(bundle, "index.html"), "<!doctype html><title>Harness Designer</title>");
  await writeFile(path.join(bundle, "assets", "editor.js"), "export const test = true;");
  await writeFile(path.join(bundle, "assets", "part name.svg"), "<svg/>");
  return { directory, bundle };
}

test("the protocol accepts only the expected app authority and valid bundled paths", () => {
  const bundle = path.resolve("dist");
  assert.equal(resolveBundlePath(bundle, APP_URL), path.join(bundle, "index.html"));
  assert.equal(
    resolveBundlePath(bundle, "harness://app/assets/part%20name.svg?v=2#view"),
    path.join(bundle, "assets", "part name.svg"),
  );
  for (const href of [
    "https://app/index.html",
    "harness://app.evil/index.html",
    "harness://other/index.html",
    "harness://app:123/index.html",
    "harness://attacker@app/index.html",
    "harness://app/../package.json",
    "harness://app/assets/%2e%2e/index.html",
    "harness://app/%2f..%2fpackage.json",
    "harness://app/assets%5ceditor.js",
    "harness://app/assets\\editor.js",
    "harness://app/%252e%252e/package.json",
    "harness://app/C%3A/Windows/win.ini",
    "harness://app/editor.js%3Astream",
    "harness://app/CON.svg",
    "harness://app/foo.%20/index.html",
    "harness://app/file%00.js",
    "harness://app/%zz",
  ]) {
    assert.equal(resolveBundlePath(bundle, href), null, href);
  }
});

test("the protocol serves static modules with strict CSP and supports HEAD", async (t) => {
  const { bundle } = await fixture(t);
  const page = await serveBundle(bundle, { method: "GET", url: APP_URL });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  const policy = page.headers.get("content-security-policy");
  assert.ok(policy.includes("script-src 'self';"));
  assert.ok(policy.includes("style-src 'self' 'unsafe-inline';"));
  assert.ok(policy.includes("img-src 'self' data: blob:;"));
  assert.ok(policy.includes("connect-src 'self';"));
  assert.ok(!policy.includes("'unsafe-eval'"));
  assert.match(await page.text(), /Harness Designer/);
  const script = await serveBundle(bundle, { method: "GET", url: `${APP_URL}assets/editor.js` });
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(await script.text(), "export const test = true;");
  const head = await serveBundle(bundle, { method: "HEAD", url: `${APP_URL}assets/part%20name.svg` });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "image/svg+xml");
  assert.equal(head.headers.get("content-length"), "6");
  assert.equal(await head.text(), "");
});

test("the protocol rejects unsupported methods, directories and missing files", async (t) => {
  const { bundle } = await fixture(t);
  const post = await serveBundle(bundle, { method: "POST", url: APP_URL });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  assert.equal((await serveBundle(bundle, { method: "GET", url: `${APP_URL}../package.json` })).status, 403);
  assert.equal((await serveBundle(bundle, { method: "GET", url: `${APP_URL}assets` })).status, 404);
  assert.equal((await serveBundle(bundle, { method: "GET", url: `${APP_URL}private.json` })).status, 404);
});

test("a symlink or junction cannot escape the bundled directory", async (t) => {
  const { directory, bundle } = await fixture(t);
  const outside = path.join(directory, "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "private.txt"), "not part of the editor");
  await symlink(outside, path.join(bundle, "escape"), process.platform === "win32" ? "junction" : "dir");
  const response = await serveBundle(bundle, { method: "GET", url: `${APP_URL}escape/private.txt` });
  assert.equal(response.status, 403);
  assert.equal(await response.text(), "Forbidden");
});
