/** Renderer adapters for the capability-based desktop file bridge. */
import type {
  DesktopFileBridge,
  DesktopFileResult,
  DesktopFileSnapshot,
  DesktopFileToken,
} from "@/app/desktop";
import { DiskFileError } from "./diskfile";
import type { FileHandleLike, FilePlatform, FileSnapshot, FolderHandleLike } from "./diskfile";

function unwrap<T>(result: DesktopFileResult<T>): T {
  if (!result.ok) throw new DiskFileError(result.code, result.message);
  return result.value;
}

function snapshot({ text, size, lastModified, revision }: DesktopFileSnapshot): FileSnapshot {
  // Match File.text() for JSON saved with a UTF-8 byte order mark.
  return { size, lastModified, revision, text: () => Promise.resolve(text.replace(/^\uFEFF/, "")) };
}

function dismissed(): never {
  throw new DOMException("picker dismissed", "AbortError");
}

/** Reconstitutes a renderer handle from a token issued by the main process. */
export function desktopFileHandle(
  files: DesktopFileBridge,
  { token, name }: DesktopFileToken,
): FileHandleLike {
  return {
    name,
    capability: token,
    getFile: async () => snapshot(unwrap(await files.read(token))),
    createWritable: (options) => {
      if (!options) return Promise.reject(new DiskFileError("invalid", "A native write requires a revision"));
      let text = "";
      return Promise.resolve({
        write: (data) => {
          text += data;
          return Promise.resolve();
        },
        close: async () => snapshot(unwrap(await files.write(token, text, options.expectedRevision))),
      });
    },
    isSameEntry: async (other) =>
      other.capability !== undefined && unwrap(await files.sameEntry(token, other.capability)),
    queryPermission: () => Promise.resolve("granted"),
    bind: async (revision) => {
      unwrap(await files.bind(token, revision));
    },
    protect: async () => {
      unwrap(await files.protect(token));
    },
    release: async () => {
      unwrap(await files.release(token));
    },
  };
}

function desktopFolderHandle(files: DesktopFileBridge, { token }: DesktopFileToken): FolderHandleLike {
  return {
    getFileHandle: async (name, { create } = { create: false }) => {
      const result = await files.child(token, name, create);
      if (!result.ok && result.code === "not-found") throw new DOMException(result.message, "NotFoundError");
      return desktopFileHandle(files, unwrap(result));
    },
    release: async () => {
      unwrap(await files.release(token));
    },
  };
}

export function createDesktopFilePlatform(files: DesktopFileBridge): FilePlatform {
  return {
    showOpenFilePicker: async () => {
      const token = unwrap(await files.pickOpen());
      return token ? [desktopFileHandle(files, token)] : [];
    },
    showSaveFilePicker: async (options) => {
      const name = options && "suggestedName" in options && options.suggestedName;
      if (typeof name !== "string") throw new DiskFileError("invalid");
      const token = unwrap(await files.pickSave(name));
      if (!token) dismissed();
      return desktopFileHandle(files, token);
    },
    showDirectoryPicker: async () => {
      const token = unwrap(await files.pickFolder());
      if (!token) dismissed();
      return desktopFolderHandle(files, token);
    },
    unbind: async () => {
      unwrap(await files.bind(null));
    },
  };
}
