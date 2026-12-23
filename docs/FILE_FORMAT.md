# Drawing file format `.hdraw`

[Italiano](FILE_FORMAT.it.md) · [Русский](FILE_FORMAT.ru.md)

This document describes the drawing file format implemented in `shared/drawing-archive.mjs`, `src/io/file.ts`, `src/io/filesession.ts`, `electron/files.mjs` and `electron/production.mjs`. The main format is `.hdraw`; legacy `.json` drawings remain readable and linked `.json` files keep saving as JSON.

## Container

`.hdraw` is a ZIP archive with fixed paths and compact UTF-8 JSON:

```text
drawing.hdraw (ZIP)
  manifest.json
  document.json
  revisions/
    Rev-A.json
    Rev-B.json
  assets/
    <sha256>.svg
```

The MIME type is `application/vnd.harness.hdraw+zip`. Native dialogs use the `.hdraw` extension and open both `.hdraw` and `.json`; in browsers the file input and downloads use `application/zip` for `.hdraw` and `application/json` for `.json`.

The ZIP must be a single-disk archive without ZIP64, with entries stored (method 0) or deflated (method 8) and only the UTF-8 name flag allowed. The local header and central directory must agree, entries must be contiguous and the CRC-32 of every entry must match. Entry names may contain only printable ASCII characters in the range `0x21`–`0x7e` and must match the allowlist exactly: `manifest.json`, `document.json`, `revisions/Rev-<id>.json` and `assets/<64 lowercase hex>.svg`, where `<id>` is a valid revision identifier. Duplicate names, undeclared entries and entries listed in the manifest but missing from the ZIP are rejected.

## Manifest

`manifest.json` has exactly these fields:

```json
{
  "format": "hdraw",
  "formatVersion": 1,
  "document": "document.json",
  "documentSha256": "<sha256 of the document.json bytes>",
  "revisions": [
    {
      "id": "A",
      "path": "revisions/Rev-A.json",
      "sha256": "<sha256 of the revision file bytes>",
      "checksum": "<release.checksum of the revision>"
    }
  ],
  "assets": [{ "path": "assets/<sha256>.svg", "sha256": "<sha256>", "bytes": 12345 }]
}
```

- `format` must be `"hdraw"` and `formatVersion` must be the integer `1`.
- `document` must be `"document.json"`; `documentSha256` is the lowercase SHA-256 of the exact `document.json` bytes.
- `revisions` is sorted by `id` when written. Each entry has exactly `id`, `path`, `sha256` and `checksum`. `path` must be `revisions/Rev-<id>.json`, `id` must satisfy `validRevisionId` and all ids and paths must be unique.
- `assets` is sorted by `sha256` when written. Each entry has exactly `path`, `sha256` and `bytes`; `path` must be `assets/<sha256>.svg`, hashes and paths must be unique and `bytes` is the UTF-8 byte length of the SVG.

Unknown or missing manifest fields are rejected.

## Document and revisions

`document.json` and every `revisions/Rev-*.json` hold a `HarnessDoc` as a compact JSON object (`JSON.stringify` without indentation). Both use the confirmed document field order and remove the derived `connectorTypes` field:

- `.json` files and legacy output use `serializeDoc`, which produces pretty JSON with one-space indentation. For an ordinary working document `savedDocObject` rebuilds `components` from `savedDocumentComponents(doc)` and places `components` last; an approved snapshot (one with `revisionInfo.release`) is saved with its fields unchanged apart from `connectorTypes`.
- Inside `.hdraw`, the same saved object is written as compact JSON. Revision entries keep the field order of the approved snapshot, which is itself produced from `serializeDoc`.

Only artwork stored with the document or its revisions is packed. In archive JSON every string value in `components[].artwork[role]` is replaced by an asset reference of the form `asset:sha256:<hex>`; non-string artwork values are preserved unchanged. When a revision or the document is read, references are hydrated back to the original SVG strings before the model, renderer, validation, export or revision checks see the document. An invalid or missing reference, or a string that is not a reference in stored JSON, raises `invalid-asset`. The checksum calculation uses the hydrated document, so the logical `HarnessDoc` is unchanged by packing.

### Revision metadata and checksums

An approved revision carries `revisionInfo`:

```json
{
  "revisionInfo": {
    "projectId": "project identifier",
    "parentId": "previous revision id (optional)",
    "release": {
      "id": "A",
      "author": "author name",
      "approvedAt": "2026-01-02T03:04:05.000Z",
      "locale": "en",
      "checksum": "<64 lowercase hex>"
    }
  }
}
```

`validReleaseMetadata` requires a non-empty trimmed `projectId`, a valid `release.id` equal to `meta.revision`, an optional valid `parentId` different from `release.id`, a non-empty trimmed `author`, an ISO UTC timestamp whose `toISOString()` equals `approvedAt`, a locale matching `^[A-Za-z0-9-]{1,64}$`, and a 64-character lowercase hex `checksum`.

The release checksum is the SHA-256 of the UTF-8 canonical JSON produced by `revisionChecksumPayload(doc)`: the whole saved document with object keys sorted recursively and `revisionInfo.release.checksum` removed. `verifyRevisionSnapshot` additionally requires `version` to equal `DOC_VERSION` (currently `2`), the arrays `nodes`, `segments`, `inlines`, `tables`, `contacts`, `wires` and `components` to exist, no `connectorTypes` field, the checksum to match and the normalized document (without consulting the installed library) to equal the input in canonical JSON. In the desktop main process `approvedSnapshot` and `releaseData` repeat the metadata, checksum and report-data checks before publication.

The working document may also carry `revisionInfo.projectId` and `revisionInfo.parentId` without a `release`; when present, `projectId` must be a non-empty trimmed string. Within an archive, revision ids must be unique, every `parentId` must name a revision present in the same archive, all revisions must share one `projectId`, and a document `projectId` must match that project. Revision files must satisfy the same metadata and checksum rules, and their manifest `checksum` and `sha256` must match the file contents.

## Assets

- Asset names and references are SHA-256 hashes of the SVG encoded as UTF-8, written as 64 lowercase hex characters. Identical SVG content is stored once under `assets/<sha256>.svg`.
- The asset pool is shared by `document.json` and all revisions. Existing revisions are immutable: appending a revision copies old `revisions/Rev-*.json` entries and their assets byte-for-byte, keeps the current `document.json` bytes and adds only the new revision and any new assets. Assets needed by a revision are never dropped when the working document changes.
- Each asset must be a non-empty SVG string that passes `assertSafeComponentSvg`; empty, malformed, unsafe or hash-mismatched assets are rejected.
- Limits are defined by `DRAWING_ARCHIVE_LIMITS`: archive file at most 64 MiB (`MAX_DRAWING_BYTES`), total unpacked data at most 128 MiB, one asset at most 8 MiB and at most 20 000 entries, including `manifest.json` and `document.json`. Declared sizes from the ZIP central directory are checked before decompression, and inflated sizes must match the declared sizes.
- Packing is deterministic: entry names are sorted lexicographically, every entry gets the fixed local-time `1980-01-01T00:00:00` timestamp, entries are compressed with `fflate` deflate level 6 and the same document, revisions and assets always produce identical bytes. Assets are ordinary ZIP entries under this rule; the format defines no additional per-asset compression or encryption.

## Compatibility and file operations

- **Opening:** the format is detected from the content signature, not the extension. A ZIP starting with `PK\x03\x04` or `PK\x05\x06` is read as `.hdraw`; JSON text starting with `{` or `[` is read as a legacy `.json` drawing. Other bytes are reported as unknown; invalid JSON raises `invalid-archive`.
- **Legacy `.json`:** version 2 working documents open and keep saving as linked JSON in place, with `serializeDoc` formatting and no silent conversion. Documents older than `DOC_VERSION` (2) open, but their source is protected from overwriting; saving requires **Save as…** to create a new copy. Released `.json` and `.hdraw` drawings are read-only.
- **New saves:** new drawings and **Save as…** create `.hdraw` by default; the native save dialog suggests a `.hdraw` name and offers `.hdraw` and `.json` filters. A migrated legacy document uses a folder picker to create a new `.hdraw` copy under an unused name, and autosave then follows that copy. Browser fallback without the File System Access API downloads `.hdraw` and reads `.hdraw`/`.json` through the file input; archive state from an opened `.hdraw` is carried in the session so a later download keeps revisions and assets.
- **JSON export:** the **Save JSON** command (`exportJsonFile`) always writes pretty JSON of the current working document only, without revision history or archive entries, to a `.json` download.
- **Approved archives:** writing to a released `.hdraw` is forbidden; viewing and exports remain available. A damaged or malformed archive that looks like an approved file fails closed and is never made writable.
- **Old revision folders:** `revisions/Rev-*` directories are not read as revision lists and are not migrated. A legacy `revisions/Rev-<id>/harness.json` file still opens as an ordinary approved JSON document, but it is not listed among archive revisions. Writing to any path under a `revisions/Rev-*` directory is blocked.

Autosave keeps the linked format: a linked `.hdraw` is repacked with all existing revisions and assets, and a linked `.json` is rewritten as JSON. Recovery storage in `localStorage` is unchanged.

## Revisions and publication

- **Storage:** the archive stores only revision snapshots. Reports (PDF, XLSX, CSV and SVG) are not written into the archive; `exportReport` builds selected reports on demand from the snapshot and the requested data, packaging multiple label pages into a ZIP.
- **Browsing:** **Browse revisions** reads the verified `revisions/Rev-*.json` entries from the current linked `.hdraw`. If the drawing is not linked to `.hdraw`, the application first offers **Save as…** to create one. The browser allows comparison of a revision with another revision of the same project or with the current document, and opening a revision.
- **Read-only revision tab:** opening a revision creates a new tab linked to the same `.hdraw` with a revision selector. The file service grants a protected read-only capability for that archive and revision id; saving and autosave are disabled (the read-only message is shown). The tab manifest stores the file path, file revision and revision id so the selected revision is restored with the tab. Verification requires the revision checksum and file hash to match the granted revision.
- **New draft from a revision:** **New draft** creates an independent editable document with the same `projectId`, `parentId` set to the approved revision id and a new `meta.revision`. The archive state (existing revisions and assets) is carried to the next **Save as…** so the new `.hdraw` keeps the project history; the next publication appends to that new file.
- **Publishing:** **Publish revision** works only with a linked `.hdraw`. If the drawing is unlinked or linked to `.json`, the application asks to save it as `.hdraw` and stops if that is cancelled. The renderer checks blocking report issues, asks for the revision id and author, verifies the project archive and parent revision, prepares the signed snapshot and checks blocking issues again on the approved snapshot with the main-process trusted reports. It then flushes pending edits and sends `snapshotText`, report data and the expected file revision to the main process.
- **Atomic append:** the main process re-reads and validates the entire archive, checks for a duplicate revision id, verifies the project id and parent, rebuilds trusted report data, validates the snapshot checksum and appends the revision. The bound archive is mutated under the per-file exclusive queue with an optimistic revision check: `appendDrawingArchiveRevision` keeps the document bytes and existing revisions unchanged, adds the new revision and its assets, rebuilds the manifest and writes a new ZIP deterministically through a temporary file, `fsync` and rename. Before committing, the file must still be unchanged. On success the renderer accepts the new file revision as its baseline, keeps editing the same working drawing and, if the document did not change during publication, records the published revision in its history independently of undo and redo. A stale file, existing revision, missing parent, different project or blocking report leaves the file unchanged and does not record a release.

## Errors

`DrawingArchiveError` carries one of the following `code` values:

| Code                  | Meaning                                                                                       | What to do                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `unsupported-version` | `manifest.formatVersion` is not `1`                                                           | Open with an application version that supports this archive version; do not edit by hand |
| `invalid-manifest`    | Manifest fields, paths, hashes or revision/asset entries are invalid                          | The archive is damaged or tampered with; restore a backup                                |
| `invalid-entry`       | ZIP entry names, layout, duplicates, undeclared entries or missing declared entries are wrong | The archive is damaged or tampered with; restore a backup                                |
| `invalid-asset`       | An SVG asset is missing, empty, unsafe, oversized or has a mismatched hash/size or reference  | The archive is damaged; restore a backup                                                 |
| `invalid-revision`    | Revision metadata, id/path, checksum, file hash, parent, project or uniqueness checks failed  | Restore a backup; when publishing, check the revision number, parent and project         |
| `corrupt`             | Compressed ZIP data, size or CRC is damaged                                                   | The archive is damaged; restore a backup                                                 |
| `invalid-archive`     | Container is not a valid ZIP/JSON archive, a checksum failed, or packing/options are invalid  | The file cannot be opened; restore a backup                                              |
| `too-large`           | The archive, unpacked data, an asset or entry count exceeds a limit                           | The file is too large to open                                                            |

`src/io/filesession.ts` maps these codes to localized messages: `unsupported-version` to an unsupported archive-version message, `invalid-asset` to an invalid component-image message, `invalid-revision` to an invalid-revision message, `too-large` to the file-too-large message, and the remaining archive codes to the damaged-archive message. `RevisionIntegrityError` from `verifyRevisionSnapshot` is shown as a revision integrity failure. Native file operations additionally report `stale`, `not-found`, `exists`, `permission`, `invalid`, `io` and `too-large`; publication uses the same codes, for example `exists` for an already present revision id and `stale` when the file changed externally. A failed open or publication leaves the current drawing on screen; a failed save keeps the file unchanged and shows the failure.

## Versioning and limits

- The container version is `formatVersion: 1`. Unknown versions are rejected with `unsupported-version`; any future change to the container layout or manifest must introduce a new `formatVersion` and an explicit migration path, without silently reinterpreting existing archives.
- The document/revision schema is versioned by `HarnessDoc.version` (`DOC_VERSION = 2`). Approved snapshots require version 2 and are verified before normalization; older documents stay readable through the existing migration rules.
- The format does not store reports, does not read or migrate legacy `revisions/Rev-*` folders, does not support ZIP64, multi-disk or encrypted ZIP entries, and rejects entries outside the allowlist. The component library `.hdlib` format is independent and unchanged.
