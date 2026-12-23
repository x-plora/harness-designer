# `.hdraw` file format plan

[Italiano](HDRAW_FORMAT_PLAN.it.md) · [Русский](HDRAW_FORMAT_PLAN.ru.md)

Prepared on 23 December 2026. Status: implemented on 23 December 2026 (stages F1a–F1d complete).

## Decisions and scope

- The primary drawing format is `.hdraw`: a ZIP container with compact JSON and SVG assets.
- Approved revisions are stored **in the same `.hdraw`** as the working drawing.
- The archive stores revision snapshots only; XLSX/PDF/CSV/SVG reports are generated on demand.
- Existing `.json` files open as before; a linked `.json` keeps autosaving as JSON, without silent conversion.
- Legacy revision folders `revisions/Rev-*` are not supported or migrated.
- Recovery (`localStorage`/IndexedDB) and the revision checksum format stay unchanged; `.hdlib` is not changed.
- Assumption: existing drawings and approved snapshots must keep opening; format changes only with a version bump and migration.

## 1. Container format

Extension `.hdraw`, MIME `application/vnd.harness.hdraw+zip` (for system dialogs — `application/zip`). A ZIP with fixed paths:

```text
drawing.hdraw (zip)
  manifest.json
  document.json                  // current working drawing
  revisions/
    Rev-A.json                   // approved snapshot of revision A
    Rev-B.json
  assets/
    <sha256>.svg                 // SVG assets shared by the document and revisions
```

`manifest.json`:

```json
{
  "format": "hdraw",
  "formatVersion": 1,
  "document": "document.json",
  "documentSha256": "<sha256 of document.json bytes>",
  "revisions": [
    {
      "id": "A",
      "path": "revisions/Rev-A.json",
      "sha256": "<sha256 of Rev-A.json bytes>",
      "checksum": "<revision release.checksum>"
    }
  ],
  "assets": [{ "path": "assets/<sha256>.svg", "sha256": "<sha256>", "bytes": 12345 }]
}
```

**`document.json` and `revisions/Rev-*.json`:**

- the same `HarnessDoc` with `version`, `meta`, `revisionInfo` and the previous field order, but `components[].artwork[role]` contains `"asset:sha256:<hex>"` references instead of SVG strings;
- on load the references are replaced with real SVG strings, so the model, renderer, schematic, export and revision verification keep their API;
- only snapshots actually used by the document (`savedDocumentComponents`) or by saved revisions enter the archive; identical SVGs are stored once.

**Rules and protection:**

- `formatVersion` is checked; an unknown version produces a clear localised error.
- Strict name allowlist: only `manifest.json`, `document.json`, `revisions/Rev-<validRevisionId>.json`, `assets/<64 lowercase hex>.svg`; duplicates, extra entries, `..`, absolute and backslash paths, and `%`-encoded names are rejected.
- Integrity: the SHA-256 of every asset and revision file matches its name and the manifest, and `documentSha256` matches the contents of `document.json`.
- Revision checks: `validReleaseMetadata`, `verifyRevisionSnapshot` after SVG hydration, unique and valid `release.id`, file name matching the id, one `projectId`, and the `parentId` parent present in the archive.
- Default limits: container file ≤ 64 MB, total uncompressed ≤ 128 MB, one asset ≤ 8 MB (as in the library), entries ≤ 20,000; central-directory sizes are checked before inflation to prevent zip bombs.
- SVG assets pass the existing safe SVG artwork validation; broken and empty assets are rejected.
- Deterministic packing: sorted names, fixed timestamps and compression level — the same document produces the same bytes.
- `serializeDoc(doc)` remains the previous pretty JSON with inline SVG for legacy `.json`, revisions and checksums; the archive uses a separate pack/unpack pair that does not change those functions.

## 2. Revision immutability and assets

- An approved snapshot is immutable: once published, `revisions/Rev-<id>.json` is never overwritten. A new revision is only appended; existing entries are copied into the new archive byte for byte.
- Assets are shared by the working drawing and all revisions: identical SVGs are stored once, and an asset referenced by at least one revision is not removed when the working drawing is cleaned up.
- Publishing does not store reports: XLSX/PDF/CSV/SVG are generated on demand from the snapshot. `buildTrustedReleaseReports` and `releaseData` in the main process still check blocking issues before adding a revision.

## 3. Behaviour and scenarios

### Opening, saving and compatibility

- **Opening:** both `.hdraw` and `.json` are accepted; the format is detected by content signature (ZIP or JSON), with the extension as a hint. Existing `.json` files open and migrate as before.
- **Saving:** new saves and Save As create `.hdraw` by default.
- **Linked legacy `.json`:** autosave keeps writing JSON to the same file. An explicit Save As creates `.hdraw`.
- **JSON export:** a separate "Save JSON" / "Export JSON" command saves the current working drawing as pretty JSON, unlinked and without revisions.
- **Without File System Access API:** downloads and `<input type="file">` create/accept `.hdraw` (`accept=".hdraw,.json,application/json,application/zip"`); legacy JSON is still readable.
- **Autosave of a linked `.hdraw`:** works as before (pause after edits, outside changes, Reload, pause after undo, protection of approved revisions). Writing to `.hdraw` always preserves existing `revisions/` and the assets they need.
- **Browser fallback:** opening `.hdraw` without File System Access remembers the revision entries and assets in the session state so a subsequent `.hdraw` download does not lose history.
- **Recovery and revisions:** recovery/`localStorage` stay as they are; the revision checksum format is unchanged. Inside `.hdraw`, revision metadata is verified after SVG asset hydration; an old `version < DOC_VERSION` inside `.hdraw` is protected from overwriting just like an old JSON file.
- **Approved file:** writing to an approved `.hdraw` is forbidden; viewing and export remain available.

### Publishing a revision

- The "Publish revision" command works with the current linked `.hdraw` file; choosing a project folder via `pickFolder` is removed.
- If the drawing is new/detached or linked to a legacy `.json`, Save As `.hdraw` is offered first, and publishing then continues.
- Pending edits are flushed before publishing, and the operation goes through the `FileSession`/file service write queue.
- The main process reads and fully verifies the current archive, checks the expected file revision and the immutability of the incoming snapshot, adds `revisions/Rev-<id>.json` and new assets, updates `manifest.json`, and writes the new archive atomically (temp + fsync + rename), re-checking that the file has not changed. It returns the new revision and file state.
- On success the renderer accepts the write as its own (updates the `DiskFile` stamp/revision/baseline so no false "file changed outside" is raised), calls `recordPublishedRevision`, and stays in the same working drawing — editing can continue and the next revision can be published into the same file.
- If the file changed outside, the revision already exists or the parent is missing, an error is returned without changing the file and without a false `recordPublishedRevision`. Path protection, owner tokens and the write ban on approved `.hdraw` files are preserved.

### Browsing revisions and a new revision

- `browse` no longer opens a folder: the revision list is read from the current linked `.hdraw` (verified `revisions/Rev-*.json`). Revision comparison works as before.
- "Open revision" opens a new read-only tab with the same `.hdraw` but a revision selector: the file service serves the snapshot from `revisions/Rev-X.json`, and writing in that tab is forbidden. The file and revision id are stored in the tabs manifest for restoration.
- "New revision" from an approved revision view creates an editable drawing; when saved as a new `.hdraw`, it carries the existing revisions of the source archive so the project history is not lost when branching.
- Legacy `revisions/Rev-*` folders are not read or migrated. Existing `.json` drawings and standalone `harness.json` files open as ordinary documents and do not appear in the revision list.

## 4. File changes

- `shared/drawing-archive.mjs` (+ `.d.mts`): manifest with `revisions`, strict archive validation, reading/appending revisions, asset merging, `packDrawingArchive(doc, { revisions, assets })`, `appendArchiveRevision(...)`, and an inspector for the main process; limits and error codes. Dependency: `fflate` (MIT, browser and Node).
- `src/io/file.ts`, `src/io/filesession.ts`, `src/io/diskfile.ts`: keep revision entries/assets in the file state, pack with preserved history, binary transport, accept the publish result, read-only revision mode, carry history into a new revision, browser fallback.
- `src/app/desktop.ts`, `electron/preload.cjs`, `electron/files.mjs`: binary operations, atomic revision append to the linked file, archive inspection for approved/legacy protection, revision selector in the token/tab; remove `projectToken` and folder revision operations.
- `electron/production.mjs`, `electron/main.mjs`: rewrite `browse`/`publish`/`revisionPath` for the file archive; remove folder scanning, `revisions/Rev-*`, folder locking and report generation on publish; keep `buildTrustedReleaseReports` as the check; open a revision as a read-only tab with a selector; keep `exportReport`.
- `src/ui/revisions.ts`, `src/ui/commands.ts`, `src/ui/topbar.ts`, `ru/en/it` i18n: remove folder selection, update publish texts ("saved to file"), read-only revision tab label, new errors.
- `src/main.ts`, `index.html`: accept `.hdraw`/`.json` and export JSON.
- `electron/tabs-state.mjs`, `src/app/desktop-session.ts`: persist the revision selector for tab restoration.
- Documentation: `FILE_FORMAT` in three languages with `document.json`/`revisions`/assets sections; update `ARCHITECTURE` and `DEPLOY`; remove the folder-revision description.
- Packaging: `fflate` in `dependencies` and `runtimeDependencies`, `drawing-archive.mjs` in copied `shared/`, update third-party notices.

## 5. Verification and acceptance criteria

**Tests:**

- `tests/drawing-archive.test.ts`: archive with 0/1/N revisions; shared asset pool and deduplication between the document and revisions; old `revisions/Rev-*.json` remain immutable when a new revision is added; manifest, parent chains, projectId, hashes and release checksum validation; rejection of broken/tampered revisions, a missing asset, extra/dangerous paths, duplicates and exceeded limits.
- `tests/filesession.test.ts`, `tests/diskfile.test.ts`, `tests/filewrites.test.ts`: autosave/Reload/stale/undo for `.hdraw` preserves revisions; `saveAs` of a new drawing has no history; opening `.hdraw` in fallback mode and downloading again keeps history; read-only revisions.
- `electron/files.test.mjs`, `electron/production.test.mjs`, `tests/production-revision.test.ts`, `tests/revisions-ui.test.ts`, `tests/desktop-publish.test.mjs`: publish into the linked archive (success, stale/concurrent write, duplicate revision, missing parent, other projectId, blocking reports), write ban on an approved file, opening a revision in a new tab, new revision with history carried over; remove/rewrite folder-revision tests.
- Update menu, tabs and i18n tests.

**Commands:** `npm run typecheck`, `npm run lint`, `npx prettier --check` for the changed files, `npm test`, `npm run test:desktop`, `npm run build:renderer`, `npm run library:build`, `npm run library:verify`.

**Manual Electron scenario:** new `.hdraw` → publish a revision → the revision appears in the same file → keep editing and publish a second one → open the first read-only → new revision/export; verify an old `.json` opens and folder revisions are not used. Windows — the same smoke run.

**Acceptance criteria:**

- a new drawing saves and opens as `.hdraw` with identical normalised content and restored SVGs;
- revisions are appended to the same file, old entries and their assets remain unchanged, and a corrupted or tampered archive is rejected without changing the open document;
- autosave, outside changes, Reload and undo pause for `.hdraw` are covered by tests;
- existing `.json` and linked `.json` files work as before; JSON export is available;
- all checks are green and the format documentation is updated in three languages.

## 6. Out of scope

- XLSX/PDF/CSV/SVG reports inside the archive.
- Support and migration of legacy `revisions/Rev-*` folders.
- Moving recovery/`localStorage` to IndexedDB.
- Changing the `.hdlib` library format.
- Incremental archive repacking without changing revision entries (caching compressed assets in memory is allowed as an internal optimisation).
