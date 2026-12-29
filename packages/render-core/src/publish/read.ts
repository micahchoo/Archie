// One source-parameterized reader for the published exhibit tree (ADR-0010). Callers vary on two axes:
// the byte SOURCE (JsonSource: fs walk or HTTP) and an optional note TRANSFORM (portable's blob rewrite).

import { readyForShapes } from "../geometry/shapes-on-demand.js";
import { withParts } from "../geometry/section-part.js";
import { objectsFromManifest, canvasIdMap, sectionsFromManifest, annotationsFromManifest } from "../iiif/manifest.js";
import { rightsFromIIIF } from "../iiif/rights.js";
import type { IIIFManifest } from "../iiif/presentation.js";
import type { Filesystem } from "../fs/seam.js";
import type { AObject, Reading } from "../model/model.js";
import { readReadings } from "../model/colour.js";
import type { W3CAnnotation } from "../wadm/types.js";
import type { PortableExhibit } from "./portable.js";
import { NotAnArchieLibraryError, classifyArchieMarker, type ArchieMarker } from "./marker.js";
import { SCHEMA_VERSION } from "../migrate/migrate.js";
import { TREE_MIGRATIONS, treeMigrationsSince, migrateTreeDoc, migrationGapMessage } from "../migrate/tree.js";

/** The narrow read-only byte seam both real sources satisfy — fs-walk over an opened Filesystem, or
 *  HTTP `fetch` over `${BASE}/published`. Tree-relative paths (`"voynich/manifest.json"`). NOT a
 *  Filesystem backend: no write/listing/directory semantics HTTP can't honour. */
export interface JsonSource {
  /** Read + parse JSON; throws on a missing/unreadable file (manifest, base page). */
  get<T>(path: string): Promise<T>;
  /** Read + parse JSON; `null` on absence (readings.json / per-reading pages on a base-only exhibit). */
  getOptional<T>(path: string): Promise<T | null>;
}

/** An fs-coupled rewrite hook applied per object/note (e.g. portable's blob-URL minting, which reads
 *  asset bytes outside the JsonSource). Identity when omitted. NOT pure `(notes)→(notes)`. */
export interface NoteTransform {
  object(o: AObject): Promise<AObject>;
  note(n: W3CAnnotation): Promise<W3CAnnotation>;
}

/** Map every published-asset URL on an object: its source, its thumbnail and a baked DZI's tile
 *  directory (missed, that one 404s every tile, and only at deep zoom). An `xyz` template is a live
 *  basemap, never a published asset, so it stays. Returns the SAME object when no URL changed. */
export function mapObjectAssets(o: AObject, mapUrl: (url: string) => string): AObject {
  const source = mapUrl(o.source);
  const thumbnail = o.thumbnail !== undefined ? mapUrl(o.thumbnail) : undefined;
  let tileSource = o.tileSource;
  if (tileSource?.kind === "dzi") {
    const filesPath = mapUrl(tileSource.filesPath);
    if (filesPath !== tileSource.filesPath) tileSource = { ...tileSource, filesPath };
  }
  if (source === o.source && thumbnail === o.thumbnail && tileSource === o.tileSource) return o;
  return {
    ...o,
    source,
    ...(thumbnail !== undefined ? { thumbnail } : {}),
    ...(tileSource !== undefined ? { tileSource } : {}),
  };
}

// FailedReadError (absent-vs-failed, Issue 23): the ONE definition lives layer-zero in ../errors.ts
// (fs/http.ts throws it too; fs/ must not import from publish/) — re-exported here because this
// reader is its documented surface.
import { FailedReadError } from "../errors.js";
export { FailedReadError };
// Absent-vs-failed classification — ONE definition, in the seam layer.
import { isNotFound } from "../fs/seam.js";
// The ONE classified absent-vs-failed traversal.
import { tryResolveFile } from "../fs/resolve.js";
// The READ-ONLY HTTP backend — `httpJsonSource` below is this file's composition of it over
// `fsJsonSource` (the tree half of the open seam; the zip half lives in open.ts).
import { HttpFilesystem } from "../fs/http.js";

/** A JsonSource that walks an opened `Filesystem` (Memory/Zip/FSA). Folds the per-reader `readJson`
 *  copies (site/portable). `getOptional` distinguishes absent (missing file → null) from failed (a
 *  present-but-torn file, or a read fault → throws `FailedReadError`) — Issue 23's absent-vs-failed rule. */
export function fsJsonSource(fs: Filesystem): JsonSource {
  const readBytes = async (path: string): Promise<ArrayBuffer> => {
    const file = await tryResolveFile(fs, path.split("/"));
    if (file === null) throw new Error(`no such file: ${path}`); // absent → the seam's canonical absent error; getOptional maps it to null
    return file.readable();
  };
  const read = async <T>(path: string): Promise<T> =>
    JSON.parse(new TextDecoder().decode(await readBytes(path))) as T;
  return {
    get: read,
    getOptional: async <T>(path: string): Promise<T | null> => {
      let bytes: ArrayBuffer;
      try {
        bytes = await readBytes(path);
      } catch (e) {
        if (isNotFound(e)) return null; // absent → null
        if (e instanceof FailedReadError) throw e; // already classified by the backend (e.g. HTTP) — keep its path/status
        throw new FailedReadError(path, e); // a read fault that is NOT "missing" → failed
      }
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as T;
      } catch (e) {
        throw new FailedReadError(path, e); // present-but-torn JSON → failed, NOT silently absent
      }
    },
  };
}

/** An HTTP `JsonSource` over a published-tree base — the TREE half of the open seam (open.ts is the
 *  zip half): the ONE composition of `fsJsonSource` over the read-only `HttpFilesystem`. GETs
 *  tree-relative paths (`exhibits.json`, `${slug}/manifest.json`) under `base`. The backend supplies
 *  name containment on every path segment, the canonical `SRC_MAX_BYTES` response cap, and the
 *  absent-vs-failed classification (getOptional: 404 → null, network / non-OK / torn body / cap
 *  breach → `FailedReadError`). Any consumer that reads a published tree over HTTP composes THIS,
 *  not a hand-rolled fetch loop (the embed's and the viewer's once-identical copies now both do). */
export function httpJsonSource(base: string, opts?: { fetch?: typeof fetch; maxBytes?: number }): JsonSource {
  return fsJsonSource(new HttpFilesystem(base, opts));
}

/**
 * Decorate a `JsonSource` so every document it hands back is brought forward from `from` to the current
 * `SCHEMA_VERSION` (Archie-69f9). This is where tree migration actually happens: the tree on disk is
 * never rewritten — it may be a static host the reader cannot write to at all — so an older library
 * opens by being migrated in memory, per read.
 *
 * `from >= SCHEMA_VERSION` (the common case, and the only case today) returns `src` UNCHANGED, so the
 * normal path pays literally nothing: no wrapper, no per-read branch. A caller must have already
 * established that the gap is coverable — `assertArchieTreeMarker` / `validateArchieMarker` refuse
 * otherwise — hence the throw here rather than a silent identity: reaching this with an uncoverable gap
 * means a gate was bypassed, and that is a bug, not a library problem.
 */
export function migratingJsonSource(src: JsonSource, from: number, migrations = TREE_MIGRATIONS, target: number = SCHEMA_VERSION): JsonSource {
  if (from >= target) return src;
  const resolved = treeMigrationsSince(from, target, migrations);
  if (!resolved.ok) {
    throw new Error(
      `migratingJsonSource: no migration path from v${from} to v${target} (${resolved.gap.reason}) — ` +
        "the marker gate should have refused this tree before it got here",
    );
  }
  const chain = resolved.migrations;
  return {
    get: async <T>(path: string): Promise<T> => migrateTreeDoc(await src.get<T>(path), path, chain) as T,
    getOptional: async <T>(path: string): Promise<T | null> => {
      const doc = await src.getOptional<T>(path);
      // An ABSENT document stays absent — a migration must never invent one. Issue 23's
      // absent-vs-failed distinction is upstream of this and survives it untouched.
      return doc === null ? null : (migrateTreeDoc(doc, path, chain) as T);
    },
  };
}

/**
 * The one call a reader makes instead of `fsJsonSource(fs)` when the tree may be OLDER than this
 * reader (Archie-69f9): read the marker's version, then decorate. Deliberately a helper rather than a
 * `from: number` threaded through `openArchieLibrary` → caller → source, because that parameter would
 * have to cross three packages and every call site would have to be right about it; here the tree
 * carries its own version and one function reads it.
 *
 * Cheap: one extra `archie.json` read, and only ever on the open path. Absent or malformed marker →
 * `SCHEMA_VERSION`, i.e. no migration — matching the gates' lenient-on-absent rule (a pre-marker tree
 * predates versioning, so there is no version to migrate FROM, and guessing v0 would run it through a
 * chain written for trees that actually declared v0).
 */
export async function migratedFsJsonSource(fs: Filesystem): Promise<JsonSource> {
  const src = fsJsonSource(fs);
  const marker = await src.getOptional<Partial<ArchieMarker>>("archie.json").catch(() => null);
  const from = typeof marker?.version === "number" && Number.isFinite(marker.version) ? marker.version : SCHEMA_VERSION;
  if (from > SCHEMA_VERSION) {
    throw new NotAnArchieLibraryError(
      "A newer version of Archie saved this library, so this version cannot open it. Update Archie, or reload the page, then open it again.",
    );
  }
  if (from === SCHEMA_VERSION) return src;
  // An UNCOVERABLE gap here is a real library the reader cannot open, NOT a bypassed gate — because
  // the readers on this seam legitimately run ungated: `loadPortableGallery` and `loadPortableExhibit`
  // are called on a tree whose marker was checked elsewhere (openArchieLibrary). So raise the SAME
  // friendly error the gate would have raised, not `migratingJsonSource`'s internal invariant throw.
  const resolved = treeMigrationsSince(from, SCHEMA_VERSION);
  if (!resolved.ok) throw new NotAnArchieLibraryError(migrationGapMessage(from, resolved.gap));
  return migratingJsonSource(src, from);
}

/**
 * ADR-0020 marker gate over an HTTP-shaped published TREE (a `JsonSource`) — the read-side twin of
 * `validateArchieMarker` (which takes an opened `Filesystem` for the zip path). ONE policy definition
 * (`classifyArchieMarker`) behind both. (The zip seam in `open.ts` stays separate by design — see
 * `.claude/rules/untrusted-archive-open-seam.md`; this is ADR-0020's deliberately-separate tree validator.)
 *
 * **LENIENT-ON-ABSENT by default, present-must-be-current** (ADR-0020):
 *   • `archie.json` PRESENT → classified by `classifyArchieMarker`; foreign / malformed / newer /
 *     older-gap are refusals, current / older-migratable are accepted.
 *   • `archie.json` ABSENT (404) → accept and return `null`; the caller reads `exhibits.json` next, whose
 *     parse IS the structural acceptance signal (some static hosts strip dotted files, so a tree need not
 *     ship a marker).
 *   • A FAILED read of the marker (5xx / torn) is a transient hiccup on a SANITY gate (ADR-0020: "the marker
 *     is a sanity gate, not the security boundary") — log and proceed lenient rather than hard-block a
 *     possibly-fine library on a marker fetch failure.
 *
 * **`opts.requirePresent: true` (STRICT — the verify-publish path)**: absence or a failed marker read is
 * a REFUSAL, not a tolerance. Rationale: the verifier certifies a tree this repo's own `publishLibrary`
 * just wrote, and render-core-data-integrity rule 1 makes `archie.json` the commit point written LAST —
 * a fresh publish must always carry it and it must be READABLE; a transport fault here is a real
 * verification failure, not a transient blip worth skipping (the lenient rule exists for OPENING a
 * possibly-fine library, which this path is not doing). Both refusals throw `NotAnArchieLibraryError`
 * with STABLE messages starting with the documented prefixes
 * "This published tree has no archie.json marker" (absent) and
 * "This published tree's archie.json marker could not be read" (failed read) — the verifier classifies
 * on those prefixes to keep its failure labels honest.
 *
 * Returns the parsed marker (or `null` when absent under the lenient default) so a caller can reuse it —
 * e.g. read its `generation` (STALENESS) — without a second fetch. **A caller that got a marker with
 * `version < SCHEMA_VERSION` MUST read through `migratingJsonSource(src, marker.version)`** (Archie-69f9);
 * this gate accepting an older tree is a promise that the migrations exist, not that the raw documents
 * are readable as-is.
 */
export async function assertArchieTreeMarker(
  src: JsonSource,
  opts?: { requirePresent?: boolean },
): Promise<Partial<ArchieMarker> | null> {
  let marker: Partial<ArchieMarker> | null;
  try {
    marker = await src.getOptional<Partial<ArchieMarker>>("archie.json");
  } catch (e) {
    if (e instanceof FailedReadError) {
      if (opts?.requirePresent) {
        // STRICT: fail loud (see the doc comment above for why). Message prefix is a documented
        // contract — the verifier matches on it to label the failure class.
        throw new NotAnArchieLibraryError(
          "This published tree's archie.json marker could not be read — it cannot be verified as a current Archie publish (archie.json is written LAST as the commit point, so a fresh publish must carry it).",
        );
      }
      console.warn("assertArchieTreeMarker: archie.json couldn't be read (transient) — skipping the version gate", e);
      return null;
    }
    throw e;
  }
  if (marker === null && opts?.requirePresent) {
    // STRICT: absence violates the commit-point rule — publishLibrary writes archie.json LAST, so a
    // tree it just wrote always carries it. Refuse; the lenient default keeps opening pre-marker trees
    // (some static hosts strip dotted files) and every existing caller unchanged.
    throw new NotAnArchieLibraryError(
      "This published tree has no archie.json marker — it was not written by a current Archie publish (archie.json is written LAST as the commit point, so a fresh publish must carry it).",
    );
  }
  if (marker) {
    // Present → the SAME one policy (`classifyArchieMarker`); this switch supplies only the TREE-surface
    // message copy — every verdict except current/older-migratable is a refusal.
    const verdict = classifyArchieMarker(marker);
    switch (verdict.kind) {
      case "foreign":
        throw new NotAnArchieLibraryError(
          "This file isn't an Archie library. Choose a published Archie tree or .archie.zip.",
        );
      case "malformed":
        throw new NotAnArchieLibraryError(
          "This library's version marker is malformed. Re-publish it from a current Archie.",
        );
      case "newer":
        // NEWER tree, older reader — the only direction ADR-0020:53 sanctions as a refusal, and nothing
        // the author can do to the FILE helps. Advice must be about the READER.
        throw new NotAnArchieLibraryError(
          `This library was made with a newer version of Archie (schema v${verdict.version}, this viewer reads v${SCHEMA_VERSION}). Update Archie to open it.`,
        );
      case "older-gap":
        // OLDER tree — accepted iff the registry can actually carry it forward (Archie-69f9); a GAP is
        // refused (tldraw's rule, `StoreSchema.mjs:108`, "Incompatible schema?") — coverage is total or
        // it is a refusal, which is what makes accepting an old version safe at all. The caller wraps
        // its source with `migratingJsonSource(src, marker.version)`.
        throw new NotAnArchieLibraryError(migrationGapMessage(verdict.version, verdict.gap));
      case "older-migratable":
      case "current":
        break; // accepted — return the marker below
    }
  }
  return marker; // null = absent (lenient default); a present marker is now validated
}

/**
 * Read ONE published exhibit tree from `src`. The shared traversal: manifest → objects → canvas IRIs →
 * sections → readings registry → per-object base page + per-reading pages → exhibit rights. An optional
 * `transform` rewrites objects/notes (portable's blob URLs); identity otherwise.
 */
export async function readExhibitTree(src: JsonSource, slug: string, transform?: NoteTransform): Promise<PortableExhibit> {
  // PERF: the readings URL needs only the slug, so both requests start together: one round trip less on every
  // open. The outcome is settled into a value in the SAME statement: if the manifest fails first, nobody awaits
  // this promise, and a bare rejection would surface as unhandled. A readings failure is acted on only after the
  // manifest has succeeded, so a manifest error always wins.
  const readingsPath = `${slug}/readings.json`;
  const readingsRead = src.getOptional<Reading[]>(readingsPath).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const manifest = await src.get<IIIFManifest>(`${slug}/manifest.json`);
  const objects0 = objectsFromManifest(manifest);
  const canvasIdByObject = canvasIdMap(manifest);
  const sections = await withParts(sectionsFromManifest(manifest));

  // Issue 23: an OPTIONAL authored layer that FAILED to load (5xx / torn JSON — a `FailedReadError`, not a
  // genuine 404-absent) must NOT be silently rendered as "no data". Each optional read catches
  // its own failure; a `FailedReadError` flips `incomplete` and degrades THAT one layer to empty (the
  // exhibit still renders, flagged partial), replacing the two prior wrong behaviors
  // — silent-swallow (readings/per-reading) or abort-the-whole-exhibit (the base sidecar's `src.get`). A
  // genuine absence stays `null` → empty, no flag. `onOptionalFail` is intentionally SYNCHRONOUS (no extra
  // await/microtask) so the read's timing is unchanged; a non-read error (a real bug) still propagates.
  let incomplete = false;
  const onOptionalFail = (path: string, e: unknown): void => {
    if (!(e instanceof FailedReadError)) throw e;
    incomplete = true;
    console.warn(`readExhibitTree(${slug}): an authored layer failed to load — rendering partial (${path})`, e);
  };
  const readPageItems = async (path: string): Promise<W3CAnnotation[]> => {
    try {
      return (await src.getOptional<{ items?: W3CAnnotation[] }>(path))?.items ?? [];
    } catch (e) {
      onOptionalFail(path, e);
      return [];
    }
  };

  const readingsResult = await readingsRead;
  if (!readingsResult.ok) onOptionalFail(readingsPath, readingsResult.error);
  const readings = readReadings(readingsResult.ok ? readingsResult.value : []);

  // PERF: prefer the annotation items publishLibrary already embedded INLINE in this (just-downloaded)
  // manifest over re-fetching the standalone `annotations.json` sidecars — those fetches are pure
  // redundancy for the same bytes (presentation.ts IIIFCanvas inline note). On the hosted HTTP path
  // this collapses the whole per-object wave into the single manifest fetch; the sidecar fetch survives
  // only as a per-object fallback for a manifest that left a bare reference (external/legacy). Objects
  // and the remaining (fallback) reads are still fanned out — independent, keyed by object id — instead
  // of a per-object (and nested per-reading) waterfall. Safe under the portable transform: its only
  // shared mutable state is the `blobUrls` sink, consumed solely by revoke() — order-independent — so
  // concurrent mints need no ordering guarantee (was "mint order preserved"; it never had to be).
  const inline = annotationsFromManifest(manifest);
  const annotationsByObject: Record<string, W3CAnnotation[]> = {};
  const readingAnnotationsByObject: Record<string, Record<string, W3CAnnotation[]>> = {};
  const [objects] = await Promise.all([
    transform ? Promise.all(objects0.map((o) => transform.object(o))) : Promise.resolve(objects0),
    Promise.all(
      objects0.map(async (obj) => {
        // Base sidecar fallback: was `src.get` (a 404 aborted the WHOLE exhibit — Issue 23). Now optional:
        // an absent sidecar → this object simply has no base notes; a FAILED read → partial flag, not abort.
        const baseItems = inline.byObject[obj.id] ?? (await readPageItems(`${slug}/canvas/${obj.id}/annotations.json`));
        annotationsByObject[obj.id] = transform ? await Promise.all(baseItems.map((n) => transform.note(n))) : baseItems;
        if (readings.length > 0) {
          const inlinePer = inline.readingByObject[obj.id] ?? {};
          const perReading: Record<string, W3CAnnotation[]> = {};
          await Promise.all(
            readings.map(async (r) => {
              const items = inlinePer[r.id] ?? (await readPageItems(`${slug}/canvas/${obj.id}/annotations-${r.id}.json`));
              perReading[r.id] = transform ? await Promise.all(items.map((n) => transform.note(n))) : items;
            }),
          );
          readingAnnotationsByObject[obj.id] = perReading;
        }
      }),
    ),
  ]);

  await readyForShapes([...Object.values(annotationsByObject), ...Object.values(readingAnnotationsByObject).flatMap((of) => Object.values(of))].flat());

  const title = manifest.label?.none?.[0] ?? slug;
  const summary = manifest.summary?.none?.[0];
  const base = manifest.id.endsWith(`${slug}/manifest.json`) ? manifest.id.slice(0, -`${slug}/manifest.json`.length) : "";
  return { slug, title, base, objects, annotationsByObject, readings, readingAnnotationsByObject, sections, canvasIdByObject, ...rightsFromIIIF(manifest), ...(summary !== undefined ? { summary } : {}), ...(incomplete ? { incomplete: true } : {}) };
}
