// @render/core — pure-TS rendering core (ADR-0002 / Q-2).
// The annotation spine (ADR-0003 / Q-3) is the keystone source every projection depends on.
//
// EXPORTS MAP IS THE CONTRACT (ticket C2): the package.json `exports` map (`.` here, `./spine`
// -> spine/index.ts) is the whole public API. Anything not reachable through it — deep imports
// like `@render/core/src/fs/names.js` — is internal, unsupported, and free to move or vanish
// without notice. Need something a barrel doesn't export? Add it to a barrel (or a new subpath
// export), don't deep-import. `sideEffects: false` in package.json: a module is left out when nothing
// uses its exports. text/sanitize.ts does add a DOMPurify hook at import, but only its own exports need
// the hook. Keep this true when adding modules.

// WADM branded ids + structural types — the data-model vocabulary (ADR-0003 / Q-3).
export * from "./wadm/index.js";

// Citable reference projection — CSL-JSON + a rendered line (V102, quire prior art).
export * from "./cite/citation.js";

// Object identity — the ONE place object-id shapes are minted / composed / detected (Archie-9ea8).
export * from "./object-id.js";

// The annotation spine: append-only log (source) + projections (merge / heads / serialize).
export * from "./spine/index.js";

// The names of keys, as on the reader's own keyboard.
export * from "./key-names.js";

// The Studio editor session (authoring loop over the log + persistence).
export * from "./session/session.js";

// Undo and Redo: they append versions, so they are stored like any edit. What can still be undone is remembered for one
// visit only.
export * from "./session/undo.js";

// The pull-based signals layer (tldraw port) — `atom`/`computed`; `onEpochChange` is
// the single push edge a UI framework binds to (state/index.ts documents the three-line Svelte bridge).
export * from "./state/index.js";

// Publish primitive: assemble the full site data tree + the architectural zip (CONTEXT publish).
export * from "./publish/site.js";
export * from "./publish/asset-prefix.js";
export * from "./publish/thumb-name.js";
export * from "./publish/disk-names.js";
export * from "./publish/snapshot.js";
export * from "./publish/ghpages.js";
export * from "./publish/delta.js";
export * from "./publish/push-delta.js";
// Pre-push preflight + rights coverage (Archie-0cd6 / Archie-8772) — the severity model lives there.
export * from "./publish/preflight.js";
// The library as visitors get it: without the items that the author hides.
export * from "./publish/public-library.js";
export { presentLog } from "./publish/present-log.js";
export * from "./publish/part-of-library.js";
// Portable read seam (ADR-0010): read a published tree out of an opened `.archie.zip`, media → blob URLs.
export * from "./publish/portable.js";
// ADR-0020: L1 `.archie.zip` self-ID marker — write (publishLibrary stamps archie.json) + read (validateArchieMarker).
export * from "./publish/marker.js";
// The untrusted-archive open seam (ISSUES.md Issue 5): the ONE place ZipFilesystem.fromZip +
// validateArchieMarker compose — every app funnels an untrusted .archie.zip through here.
export * from "./publish/open.js";
// Working-store read seam (Q-3 archie-persistence): cold-read the Studio's working copy — the Viewer's live source.
export * from "./publish/working.js";
export * from "./publish/library-dir.js";
// Merge-preserving regen (Archie-9b93): regenerate owned exhibits, CARRY committed ones — index merge.
export * from "./publish/merge.js";
// The library landing page builder (ADR-0014) — the merge regen rebuilds it over the merged card set.
export { libraryPageHtml } from "./publish/static-pages.js";
export { NEW_LIST_FILE, saverIn } from "./publish/own-list-names.js";
export { hasOthersWork, isWholeTree } from "./publish/whole-tree.js";
export { TREE_VIEWER_PAGE } from "./publish/tree-viewer-page.js";
export { readerFonts, singleFileFonts, fontsForPage, READER_FONTS_CSS } from "./publish/reader-fonts.js";
// Fixity (Archie-039e): the BagIt RFC 8493 `manifest-sha256.txt` format publishLibrary writes when
// PublishOptions.fixity is set, and the incremental carry-forward merge that keeps it complete.
export * from "./publish/fixity.js";
// "Deposit a copy" (Archie-039e): the same published bytes arranged as a BagIt bag, payload under data/.
export * from "./publish/bag.js";

// AV transcript adapter: WebVTT/SRT <-> supplementing time-range Notes (import + the Archie-bd0a export inverse).
export * from "./av/transcript.js";
export * from "./av/time.js";
export * from "./av/note-rows.js";
export * from "./av/moment-end.js";

// Tag reads over internal Note records (ADR-0007).
export * from "./query/filter.js";
export * from "./query/marker-style.js";
export * from "./query/zoom-cue.js";
export * from "./query/reading-look.js";
// The overlay contrast gate + the reading swatches it guards (Archie-eec7).
export * from "./query/marker-contrast.js";
// Published-shape (W3CAnnotation) accessors — the canonical home for the viewer's body/reading/overlay reads.
export * from "./query/published.js";
// The source-parameterized published-tree reader (the domino) — site/portable/viewer adapt over it.
export { shownSource } from "./publish/shown-source.js";
export { readExhibitTree, fsJsonSource, httpJsonSource, migratingJsonSource, migratedFsJsonSource, FailedReadError, assertArchieTreeMarker, mapObjectAssets, type JsonSource, type NoteTransform } from "./publish/read.js";
// Archie-69f9: tree-level schema migration — the registry a schema bump appends to, plus the planner
// whose refusal keeps ADR-0020s clean-refusal guarantee intact when the gate accepts an older tree.
export { TREE_MIGRATIONS, treeMigrationsSince, migrateTreeDoc, migrationGapMessage, type TreeMigration, type TreeMigrationScope, type TreeMigrationGap } from "./migrate/tree.js";

// Schema version constants, the write stamp, and the legacy layers-to-tags fold (tree migrations: migrate/tree.ts).
export * from "./migrate/migrate.js";

// Object-id migration engine (Archie-8c10): the five-class in-place legacy→composed id rewrite, behind
// the snapshot-then-marker safety protocol. The ENGINE only — trigger wiring is Archie-8439.
export * from "./migrate/object-ids.js";

// Linkability resolution (CONTEXT linkability v1): structured refs -> published URLs + validation.
export * from "./link/link.js";

// EXIF orientation -> transform mapping.
export * from "./exif/orientation.js";
export * from "./exif/read.js";

// Authoring domain model (Library / Exhibit / Object) — the IIIF projections derive from it.
export * from "./model/model.js";
export * from "./model/colour.js";
export * from "./model/layout.js";
// DCMI Metadata Terms vocabulary data (Dublin Core pipeline, Archie-c6bf): the 55 dcterms
// properties + import aliases + native-field exclusions + per-level default field sets.
export * from "./model/dcterms.js";
export * from "./model/dcterms-comments.js";
// Reader-facing display projection over those entries (Archie-b50f): flat authored list → one
// labelled row per field with its values stacked. The Viewer's metadata panel + exhibit run.
export * from "./model/metadata-display.js";

// CLEAN-LIFT pure modules (spike-0001): selector geometry, URL/deep-link, IIIF resolution.
export * from "./geometry/selector.js";
export { readyForShapes } from "./geometry/shapes-on-demand.js";
export { shownPart } from "./geometry/section-part.js";
export * from "./geometry/picture-of.js";
export * from "./geometry/geo.js";
export * from "./geometry/marginalia.js";
export * from "./geometry/panel-resize.js";
export * from "./geometry/mediafragment.js";
export * from "./geometry/coverage.js";
export * from "./geometry/downscale.js";
// Publish-time selector rescaling (Archie-4b0a) — master pixel space → served pixel space, for the
// quality tier that re-encodes an image smaller than it was authored against.
export * from "./geometry/rescale.js";
// A quarter turn of a picture, with the places of its notes and sections.
export { hasSameShape, onOtherPicture, type PictureSize } from "./geometry/other-picture.js";
export { pictureTurns, turnFragment, turnTarget, type Quarter, type TurnedPicture } from "./geometry/turn.js";
// DZI (Deep Zoom) descriptor + pyramid math (Phase B tiling; Q-9). Pure geometry/string assembly — the
// author-side slicer worker and the viewer's OSD tile-source both build on this; no pixel encode here.
export * from "./geometry/dzi.js";
// Bounded-concurrency scheduler. Was internal to the publish engine; exported because the author-side
// DZI slicer (apps/studio/src/dzi-slicer.ts) needs the same bail-fast pool to cap live tile canvases
// while overlapping encodes, and the barrel contract above forbids deep-importing it.
export * from "./concurrency.js";
export * from "./url/deeplink.js";
export * from "./url/route.js";
export * from "./url/breadcrumb.js";
export * from "./url/asset-url.js";
export * from "./url/http-url.js";
export * from "./note/media.js";
// The MIME type a file name implies — the one table folder import, the asset store and the portable
// reader share.
export * from "./mime-from-name.js";
export * from "./iiif/resolve.js";
// Grid-thumbnail candidate chain (thumbnail-mitigations gap 2) — the ONE fallback-order definition
// the viewer grid plates and the <archie-viewer> embed step through on <img onerror>.
export * from "./iiif/thumb-fallback.js";

// Body sanitization (XSS): HTML/markdown note bodies → safe HTML/plain text. Framework-agnostic.
export * from "./text/sanitize.js";
export * from "./text/strip-markdown.js";
export * from "./text/given-value.js";
export { isMarkup, valueWords } from "./text/markup.js";
export * from "./text/escape.js";
// Shared title-search primitive (case/diacritic-insensitive substring) — Gallery wall + overview toolbar.
export * from "./text/language.js";
export * from "./text/match.js";
export * from "./text/item-words.js";

// IIIF Presentation 3 projections (Q-1 exhibit-nested): Manifest / Collection / exhibits.json.
export * from "./iiif/presentation.js";
export * from "./iiif/canvasid.js";
export * from "./iiif/manifest.js";
export * from "./iiif/canvas-id.js";
export * from "./iiif/collection.js";
export * from "./iiif/exhibits.js";
export * from "./load-failure.js";
// Library-level image index baked at publish (ADR-0023) — the Viewer Gallery wall's one-fetch source.
export * from "./iiif/image-index.js";
export * from "./publish/search-file.js";
export * from "./iiif/rights.js";
// Descriptive-metadata projector (Archie-c6bf): MetadataEntry[] ↔ IIIF metadata[] + archieMetadata.
export * from "./iiif/metadata.js";

// The Filesystem seam (source interface) + its backend projections (Q-5):
// memory (tests/Playground), zip (the `.archie.zip` file), fsa (Chromium folder, browser).
export * from "./fs/seam.js";
export { canRead } from "./fs/can-read.js";
export { addressOf, bytesFrom, wholeFile } from "./fs/lazy-file.js";
// resolve (tryResolveFile — the ONE classified absent-vs-failed traversal).
// Callers keep their own null-vs-throw decision.
export * from "./fs/resolve.js";
export * from "./fs/memory.js";
export * from "./fs/zip.js";
// zip-stream (ZipStreamFilesystem — WRITE-THROUGH streaming .archie.zip sink; SCALE bounded-memory
// export). Publish INTO it, then finish(); media bytes stream to disk and release, never a tree Map.
export * from "./fs/zip-stream.js";
export * from "./fs/fsa.js";
// tauri (TauriFilesystem, desktop folder backend). Pure over a path-based TauriFsBridge; the real
// @tauri-apps/plugin-fs binding is the subpath `@render/core/desktop` (fs/desktop.ts), which only the desktop app loads.
export * from "./fs/tauri.js";
export { isLeftOver } from "./fs/atomic-writable.js";
// node (NodeFilesystem — the REAL node:fs directory backend; Node-only by construction, the script
// toolbelt's writable disk store). NOT exported from this barrel: it imports node:fs/promises, which
// breaks browser bundlers (esbuild can't resolve it). Reach it via the `@render/core/node` subpath
// export (package.json exports map, the `./worker` precedent) — Node runtimes only.
// copy-tree (backend-agnostic recursive Filesystem→Filesystem copy). Content-first, bounded-memory;
// the primitive under the OPFS→folder desktop migration (Archie-623e).
export * from "./fs/copy-tree.js";
// hashing (HashingFilesystem — a write-through SHA-256 recorder over the seam). The completeness
// mechanism behind PublishOptions.fixity: hashed at the seam, so a new write site is covered by default.
export * from "./fs/hashing.js";
// http (HttpFilesystem, READ-ONLY published-tree-over-HTTP backend — the fourth backend). Absent
// vs failed per data-integrity contract #2; capped by SRC_MAX_BYTES; name-contained URL joins.
export * from "./fs/http.js";
// Library-binding model (CONTEXT three-configs persistence, invention #3): pure shapes + recent-projects
// algebra + tolerant localStorage (de)serialize. Browser glue lives in apps/studio (kept headless-testable).
export * from "./fs/binding.js";
