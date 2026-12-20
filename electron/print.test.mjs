import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { printDocument } from "../shared/print-document.mjs";
import { createPrintService, validatePrintRequest } from "./print.mjs";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text>A &amp; B</text></svg>';
const request = {
  mode: "print",
  svg,
  title: "A < B",
  locale: "en",
  landscape: true,
  filename: "drawing.pdf",
};
const pdf = Buffer.from("%PDF-1.7\nDrawing contents");

function fixture() {
  const calls = [];
  const state = { print: [true, ""], pdf, destination: { canceled: true, filePath: "" } };
  const session = new EventEmitter();
  session.setPermissionCheckHandler = (handler) => {
    session.check = handler;
  };
  session.setPermissionRequestHandler = (handler) => {
    session.permission = handler;
  };
  session.setDevicePermissionHandler = (handler) => {
    session.device = handler;
  };
  session.protocol = {
    handle: (_scheme, handler) => {
      session.handle = handler;
    },
  };
  session.webRequest = {
    onBeforeRequest: (handler) => {
      session.request = handler;
    },
  };
  const owner = new EventEmitter();
  owner.closed = false;
  owner.isDestroyed = () => owner.closed;
  owner.close = () => {
    owner.closed = true;
    owner.emit("closed");
  };
  owner.contentView = {
    addChildView(view) {
      calls.push("mount");
      owner.view = view;
    },
    removeChildView() {
      calls.push("detach");
    },
  };
  const views = [];
  const service = createPrintService({
    printSession: session,
    createView(preferences) {
      const contents = new EventEmitter();
      contents.id = views.length + 100;
      contents.closed = false;
      contents.isDestroyed = () => contents.closed;
      contents.close = () => {
        calls.push("close");
        contents.closed = true;
        contents.emit("destroyed");
      };
      contents.setWindowOpenHandler = (handler) => {
        contents.windowOpen = handler;
      };
      contents.loadURL = async (url) => {
        calls.push("load");
        contents.url = url;
        contents.response = await session.handle({ url, method: "GET" });
        assert.equal(contents.response.status, 200);
        contents.html = await contents.response.text();
        assert.equal((await session.handle({ url, method: "POST" })).status, 405);
        assert.equal(blocked(session, { url, resourceType: "mainFrame", webContentsId: contents.id }), false);
        assert.equal(
          blocked(session, { url, resourceType: "mainFrame", webContentsId: contents.id + 1 }),
          true,
        );
        assert.equal(
          blocked(session, {
            url: "https://example.invalid/",
            resourceType: "image",
            webContentsId: contents.id,
          }),
          true,
        );
      };
      contents.print = (options, callback) => {
        calls.push("print");
        contents.options = options;
        if (state.print) callback(...state.print);
        else state.printStarted?.();
      };
      contents.printToPDF = async (options) => {
        calls.push("pdf");
        contents.options = options;
        if (state.pdf instanceof Error) throw state.pdf;
        return state.pdf;
      };
      const view = {
        webContents: contents,
        preferences,
        setVisible(visible) {
          this.visible = visible;
        },
        setBounds(bounds) {
          this.bounds = bounds;
        },
      };
      views.push(view);
      return view;
    },
    async showSaveDialog(parent, options) {
      assert.equal(parent, owner);
      assert.equal(views.at(-1).webContents.isDestroyed(), true);
      assert.equal(options.defaultPath, "drawing.pdf");
      calls.push("picker");
      return state.destination;
    },
  });
  return { calls, owner, session, state, service, views };
}

function blocked(session, details) {
  let response;
  session.request(details, (value) => {
    response = value;
  });
  return response.cancel;
}

test("the shared template escapes metadata and preserves the inline drawing and A4 page settings", () => {
  const landscape = printDocument(svg, 'A & B <"drawing">', 'en"<', true);
  assert.ok(landscape.includes('lang="en&quot;&lt;"'));
  assert.ok(landscape.includes("<title>A &amp; B &lt;&quot;drawing&quot;&gt;</title>"));
  assert.ok(landscape.includes("size: A4 landscape; margin: 12mm"));
  assert.ok(landscape.includes(`<body>${svg}</body>`));
  assert.ok(printDocument(svg, "Portrait", "en", false).includes("size: A4 portrait; margin: 12mm"));
});

test("print requests accept the drawing payload and reject arbitrary markup and filenames", () => {
  assert.deepEqual(validatePrintRequest(request), request);
  for (const patch of [
    { mode: "file" },
    { svg: "<html></html>" },
    { svg: svg.slice(0, -6) },
    { svg: `<svg>${"x".repeat(32 * 1024 * 1024)}</svg>` },
    { title: "x".repeat(4097) },
    { locale: 'en"' },
    { landscape: "true" },
    { filename: null },
    { filename: "x".repeat(256) },
  ])
    assert.throws(() => validatePrintRequest({ ...request, ...patch }), /Invalid print request/);
  for (const filename of [
    "../drawing.pdf",
    "C:\\drawing.pdf",
    "COM1.panel.pdf",
    "CON.pdf",
    "drawing.json",
    "drawing\u0000.pdf",
  ]) {
    assert.throws(() => validatePrintRequest({ ...request, mode: "pdf", filename }), /Invalid print request/);
  }
});

test("native printing uses an isolated view and removes the one-time print document", async () => {
  const { calls, owner, session, service, views } = fixture();
  // Paper printing does not use a suggested PDF file name.
  assert.equal(await service.run(owner, { ...request, filename: "COM1.panel.pdf" }), "done");
  assert.deepEqual(calls, ["mount", "load", "print", "detach", "close"]);
  const { webContents: contents, visible, preferences } = views[0];
  assert.equal(visible, false);
  assert.equal(preferences.javascript, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.preload, undefined);
  assert.deepEqual(contents.options, {
    silent: false,
    printBackground: true,
    pageSize: "A4",
    landscape: true,
  });
  assert.ok(contents.html.includes(svg));
  for (const directive of [
    "script-src 'none'",
    "frame-src 'none'",
    "connect-src 'none'",
    "form-action 'none'",
  ]) {
    assert.ok(contents.response.headers.get("Content-Security-Policy").includes(directive));
  }
  assert.deepEqual(contents.windowOpen(), { action: "deny" });
  assert.equal(session.check(), false);
  assert.equal(session.device(), false);
  assert.equal(
    blocked(session, { url: contents.url, resourceType: "mainFrame", webContentsId: contents.id }),
    true,
  );
  assert.equal((await session.handle({ url: contents.url, method: "GET" })).status, 404);
});

test("native print cancellation and failure release the view", async () => {
  const cancelled = fixture();
  cancelled.state.print = [false, "Print job canceled"];
  assert.equal(await cancelled.service.run(cancelled.owner, request), "cancelled");
  assert.equal(cancelled.views[0].webContents.isDestroyed(), true);

  const failed = fixture();
  failed.state.print = [false, "Print job failed"];
  await assert.rejects(failed.service.run(failed.owner, request), /Native print failed/);
  assert.equal(failed.views[0].webContents.isDestroyed(), true);
});

test("a closed owner interrupts a waiting native print operation", async () => {
  const { owner, service, state, views } = fixture();
  state.print = undefined;
  const started = new Promise((resolve) => {
    state.printStarted = resolve;
  });
  const pending = service.run(owner, request);
  await started;
  owner.close();
  assert.equal(await pending, "cancelled");
  assert.equal(views[0].webContents.isDestroyed(), true);
});

test("PDF generation precedes the native picker and atomically replaces only the chosen file", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "harness-print-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "chosen.pdf");
  await writeFile(file, "original");
  const { calls, state, owner, service, views } = fixture();

  assert.equal(await service.run(owner, { ...request, mode: "pdf" }), "cancelled");
  assert.equal(await readFile(file, "utf8"), "original");
  assert.deepEqual(calls, ["mount", "load", "pdf", "detach", "close", "picker"]);
  assert.deepEqual(views[0].webContents.options, {
    printBackground: true,
    preferCSSPageSize: true,
    pageSize: "A4",
    displayHeaderFooter: false,
  });

  state.destination = { canceled: false, filePath: file };
  assert.equal(await service.run(owner, { ...request, mode: "pdf" }), "done");
  assert.deepEqual(await readFile(file), pdf);
  assert.deepEqual(await readdir(directory), ["chosen.pdf"]);

  const drawing = path.join(directory, "drawing.json");
  await writeFile(drawing, "original JSON");
  state.destination = { canceled: false, filePath: drawing };
  await assert.rejects(service.run(owner, { ...request, mode: "pdf" }), /Invalid PDF destination/);
  assert.equal(await readFile(drawing, "utf8"), "original JSON");
});

test("a failed or invalid PDF does not open a picker", async () => {
  const failed = fixture();
  failed.state.pdf = new Error("generation failed");
  await assert.rejects(failed.service.run(failed.owner, { ...request, mode: "pdf" }), /generation failed/);
  assert.ok(!failed.calls.includes("picker"));
  assert.equal(failed.views[0].webContents.isDestroyed(), true);

  const invalid = fixture();
  invalid.state.pdf = Buffer.from("not a PDF");
  await assert.rejects(
    invalid.service.run(invalid.owner, { ...request, mode: "pdf" }),
    /Invalid generated PDF/,
  );
  assert.ok(!invalid.calls.includes("picker"));
});

test("structured production PDF uses the isolated print session without a save picker", async () => {
  const { calls, owner, service, views } = fixture();
  const data = {
    title: "Harness <A>",
    partNumber: "PN1",
    revision: "A",
    locale: "en",
    status: "draft",
    issues: [],
    reports: [
      {
        id: "bom",
        title: "Bill of materials",
        issues: [],
        tables: [
          {
            id: "materials",
            title: "Materials",
            columns: [{ id: "name", label: "Name" }],
            rows: [["<script>alert(1)</script>"]],
          },
        ],
      },
    ],
  };
  assert.deepEqual(await service.renderProductionPdf(owner, { data, reportId: "bom" }), pdf);
  assert.deepEqual(calls, ["mount", "load", "pdf", "detach", "close"]);
  const { preferences, webContents: contents } = views[0];
  assert.equal(preferences.javascript, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(contents.options.preferCSSPageSize, true);
  assert.ok(contents.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!contents.html.includes("<script>"));
  assert.ok(contents.response.headers.get("Content-Security-Policy").includes("script-src 'none'"));
});

test("native drawing PDF export refuses to write inside an approved revision or its alias", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "harness-print-protected-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const revision = path.join(directory, "revisions", "Rev-A");
  await mkdir(revision, { recursive: true });
  const original = path.join(revision, "drawing.pdf");
  await writeFile(original, "approved");
  const alias = path.join(directory, "alias");
  await symlink(revision, alias, "junction");
  const { state, owner, service } = fixture();
  for (const filePath of [original, path.join(revision, "new.pdf"), path.join(alias, "drawing.pdf")]) {
    state.destination = { canceled: false, filePath };
    await assert.rejects(service.run(owner, { ...request, mode: "pdf" }), { code: "EACCES" });
  }
  assert.equal(await readFile(original, "utf8"), "approved");
  assert.deepEqual(await readdir(revision), ["drawing.pdf"]);
});
