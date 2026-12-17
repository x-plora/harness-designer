import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

export const APP_SCHEME = "harness";
export const APP_URL = "harness://app/";

// The build imports ES modules and uses inline styles and SVG data URLs.
// Printing uses an about:srcdoc frame. External scripts and network requests
// are not needed by the bundled editor.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "frame-src about:",
  "frame-ancestors 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".map", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
  [".txt", "text/plain; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".pdf", "application/pdf"],
  [".wasm", "application/wasm"],
]);

const RESERVED_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const INVALID_PATH_CHARACTER = /[\\/:*?"<>|%]/;

function hasControlCharacter(value) {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Resolve only requests belonging to the bundled app, before consulting the filesystem. */
export function resolveBundlePath(root, href) {
  // Inspect the raw path too: a URL parser can remove dot segments before we
  // have a chance to reject them. Never decode a path separator or an ADS.
  const match = /^harness:\/\/app(\/[^?#]*)?(?:[?#].*)?$/.exec(href);
  if (!match) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== `${APP_SCHEME}:` || url.host !== "app" || url.username || url.password) return null;
    const rawPath = match[1] ?? "/";
    const pieces = rawPath === "/" ? ["index.html"] : rawPath.slice(1).split("/").map(decodeURIComponent);
    for (const piece of pieces) {
      if (
        !piece ||
        INVALID_PATH_CHARACTER.test(piece) ||
        hasControlCharacter(piece) ||
        /[. ]$/.test(piece) ||
        RESERVED_DEVICE.test(piece)
      ) {
        return null;
      }
    }
    const target = path.resolve(root, ...pieces);
    return isWithin(path.resolve(root), target) ? target : null;
  } catch {
    return null;
  }
}

function headers(contentType) {
  return {
    "Content-Type": contentType,
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  };
}

function errorResponse(request, status, message, extra = {}) {
  return new Response(request.method === "HEAD" ? null : message, {
    status,
    headers: { ...headers("text/plain; charset=utf-8"), ...extra },
  });
}

/** Serve packaged bytes, including files inside an Electron ASAR archive. */
export async function serveBundle(root, request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(request, 405, "Method not allowed", { Allow: "GET, HEAD" });
  }
  const file = resolveBundlePath(root, request.url);
  if (!file) return errorResponse(request, 403, "Forbidden");

  try {
    // The lexical check alone cannot contain symlinks or Windows junctions.
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(file)]);
    if (!isWithin(realRoot, realFile)) return errorResponse(request, 403, "Forbidden");
    const info = await stat(realFile);
    if (!info.isFile()) return errorResponse(request, 404, "Not found");
    const contentType = MIME_TYPES.get(path.extname(file).toLowerCase()) ?? "application/octet-stream";
    return new Response(request.method === "HEAD" ? null : await readFile(realFile), {
      headers: { ...headers(contentType), "Content-Length": String(info.size) },
    });
  } catch {
    return errorResponse(request, 404, "Not found");
  }
}
