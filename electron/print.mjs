import { randomUUID } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { printDocument } from "../shared/print-document.mjs";
import { productionPdfDocument } from "../shared/production-export.mjs";
import { APP_SCHEME } from "./protocol.mjs";
import { assertWritableRevisionPath } from "./revision-path.mjs";

const MAX_SVG_BYTES = 32 * 1024 * 1024;
const MAX_TITLE_LENGTH = 4096;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const PRINT_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const INTERRUPTED = Symbol("print interrupted");

function safePdfName(value) {
  return (
    typeof value === "string" &&
    value.length > 4 &&
    value.length <= 255 &&
    !/[\\/:*?"<>|]/.test(value) &&
    !Array.from(value).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    !DEVICE_NAME.test(value) &&
    /\.pdf$/i.test(value)
  );
}

/** Guard the print-only IPC against paths, arbitrary pages and oversized documents. */
export function validatePrintRequest(value) {
  if (
    !value ||
    (value.mode !== "print" && value.mode !== "pdf") ||
    typeof value.svg !== "string" ||
    value.svg.length > MAX_SVG_BYTES ||
    Buffer.byteLength(value.svg, "utf8") > MAX_SVG_BYTES ||
    !/^<svg(?:\s|>)/.test(value.svg) ||
    !value.svg.trimEnd().endsWith("</svg>") ||
    typeof value.title !== "string" ||
    value.title.length > MAX_TITLE_LENGTH ||
    typeof value.locale !== "string" ||
    !/^[a-z0-9-]{1,64}$/i.test(value.locale) ||
    typeof value.landscape !== "boolean" ||
    typeof value.filename !== "string" ||
    value.filename.length > 255 ||
    (value.mode === "pdf" && !safePdfName(value.filename))
  ) {
    throw new Error("Invalid print request");
  }
  const { mode, svg, title, locale, landscape, filename } = value;
  return { mode, svg, title, locale, landscape, filename };
}

/** Commit the complete PDF in the selected directory; leave an existing file intact on failure. */
async function writePdfFile(target, bytes) {
  await assertWritableRevisionPath(target);
  const temporary = path.join(path.dirname(target), `.harness-pdf-${randomUUID()}.tmp`);
  const file = await open(temporary, "wx", 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await assertWritableRevisionPath(target);
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") console.error("[harness desktop] cannot remove PDF temporary file", error);
    });
  }
}

function nativePrint(contents, landscape) {
  return new Promise((resolve, reject) => {
    contents.print({ silent: false, printBackground: true, pageSize: "A4", landscape }, (success, reason) => {
      if (success) resolve("done");
      else if (reason === "Print job canceled") resolve("cancelled");
      else reject(new Error("Native print failed"));
    });
  });
}

function protectContents(contents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const eventName of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) {
    contents.on(eventName, (event) => event.preventDefault());
  }
}

/** The isolated session has no editor bridge and serves only current print jobs. */
export function createPrintService({
  printSession,
  createView,
  showSaveDialog,
  withNativeDialog = (_owner, run) => run(),
}) {
  const jobs = new Map();
  printSession.setPermissionCheckHandler(() => false);
  printSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  printSession.setDevicePermissionHandler(() => false);
  printSession.on("will-download", (event) => event.preventDefault());

  printSession.protocol.handle(APP_SCHEME, (request) => {
    const job = jobs.get(request.url);
    if (!job) return new Response(null, { status: 404 });
    if (request.method !== "GET") return new Response(null, { status: 405 });
    return new Response(job.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": PRINT_CSP,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });

  printSession.webRequest.onBeforeRequest((details, callback) => {
    const job = jobs.get(details.url);
    const mainDocument =
      job &&
      details.resourceType === "mainFrame" &&
      (details.webContentsId === undefined || details.webContentsId === job.contentsId);
    const embeddedImage =
      details.resourceType === "image" &&
      details.url.startsWith("data:image/") &&
      [...jobs.values()].some(({ contentsId }) => details.webContentsId === contentsId);
    callback({ cancel: !mainDocument && !embeddedImage });
  });

  async function render(owner, request, html) {
    if (owner.isDestroyed()) return "cancelled";
    const view = createView({
      session: printSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      javascript: false,
      backgroundThrottling: false,
      devTools: false,
    });
    const contents = view.webContents;
    const url = `${APP_SCHEME}://print/${randomUUID()}/`;
    let mounted = false;
    let ownerClosed = false;
    let interrupt;
    const interrupted = new Promise((resolve) => {
      interrupt = resolve;
    });
    const onOwnerClosed = () => {
      ownerClosed = true;
      interrupt(INTERRUPTED);
    };
    const onContentsLost = () => {
      interrupt(ownerClosed || owner.isDestroyed() ? INTERRUPTED : new Error("Print view closed"));
    };
    const waitFor = async (operation) => {
      const result = await Promise.race([operation, interrupted]);
      if (result instanceof Error) throw result;
      return result;
    };
    owner.once("closed", onOwnerClosed);
    contents.once("destroyed", onContentsLost);
    contents.once("render-process-gone", onContentsLost);

    try {
      if (owner.isDestroyed()) return "cancelled";
      protectContents(contents);
      jobs.set(url, {
        contentsId: contents.id,
        html,
      });
      view.setVisible(false);
      view.setBounds({ x: 0, y: 0, width: 1024, height: 768 });
      owner.contentView.addChildView(view);
      mounted = true;

      const loaded = await waitFor(contents.loadURL(url));
      if (loaded === INTERRUPTED || owner.isDestroyed()) return "cancelled";
      const operation =
        request.mode === "print"
          ? withNativeDialog(owner, () => nativePrint(contents, request.landscape))
          : contents.printToPDF({
              printBackground: true,
              preferCSSPageSize: true,
              pageSize: "A4",
              displayHeaderFooter: false,
            });
      const result = await waitFor(operation);
      return result === INTERRUPTED || owner.isDestroyed() ? "cancelled" : result;
    } catch (error) {
      if (ownerClosed || owner.isDestroyed()) return "cancelled";
      throw error;
    } finally {
      jobs.delete(url);
      owner.removeListener("closed", onOwnerClosed);
      contents.removeListener("destroyed", onContentsLost);
      contents.removeListener("render-process-gone", onContentsLost);
      try {
        if (mounted && !owner.isDestroyed()) owner.contentView.removeChildView(view);
      } finally {
        if (!contents.isDestroyed()) contents.close();
      }
    }
  }

  return {
    async renderProductionPdf(owner, { data, reportId }) {
      const html = productionPdfDocument(data, reportId);
      const result = await render(owner, { mode: "pdf" }, html);
      if (result === "cancelled") return result;
      if (!Buffer.isBuffer(result) || !result.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
        throw new Error("Invalid generated PDF");
      }
      return result;
    },
    async run(owner, rawRequest) {
      const request = validatePrintRequest(rawRequest);
      const result = await render(
        owner,
        request,
        printDocument(request.svg, request.title, request.locale, request.landscape),
      );
      if (result === "cancelled" || owner.isDestroyed()) return "cancelled";
      if (request.mode === "print") return result;
      if (!Buffer.isBuffer(result) || !result.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
        throw new Error("Invalid generated PDF");
      }

      let destination;
      try {
        destination = await showSaveDialog(owner, {
          defaultPath: request.filename,
          filters: [{ name: "PDF", extensions: ["pdf"] }],
          properties: ["showOverwriteConfirmation"],
        });
      } catch (error) {
        if (owner.isDestroyed()) return "cancelled";
        throw error;
      }
      if (destination.canceled || owner.isDestroyed()) return "cancelled";
      if (
        typeof destination.filePath !== "string" ||
        !path.isAbsolute(destination.filePath) ||
        !safePdfName(path.basename(destination.filePath))
      ) {
        throw new Error("Invalid PDF destination");
      }
      await writePdfFile(destination.filePath, result);
      return "done";
    },
  };
}
