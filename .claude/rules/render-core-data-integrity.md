---
paths:
  - "packages/render-core/**"
tags: [data-integrity, persistence, serialization]
priority: high
source: hand-written
---

# render-core data-integrity contracts (tend 2026-07-17, Issues 19/21/23)

Three conventions now hold across render-core's storage and mapping layers. Each was installed to
close a real silent-data-loss bug; don't regress them.

## 1. Multi-file writes: content first, marker/index LAST

A multi-file store is a transaction whether you designed one or not. A published tree gets its
history pages BEFORE `history/index.json`, because HTTP cannot list a directory. Studio's working
store lists its pages and has no index (`HistoryStore` in `spine/page-store.ts`): every page there is
live, so whatever removes notes must remove the files. A 0-byte page there is a first write that never
ended, not damage. `publish/site.ts` writes `archie.json` (marker +
`generation`) as the LAST file. The index/marker is the commit point — a torn write must leave a
tree that reads as *stale or refused*, never as *complete*. Any new multi-file write path follows
the same ordering.

## 2. Corrupt ≠ empty; reads are per-item tolerant

`readAnnotations` skips-and-reports a bad page (`AnnotationsCorruptError`); it never rejects the
whole log for one file, and callers never map a corruption throw to "nothing authored" (`[]`).
Same policy for optional fetches: `getOptional` returns `null` ONLY for absent (404/not-found);
5xx / fetch-throw / torn JSON throw `FailedReadError`, and `readExhibitTree` degrades per-layer,
flipping `exhibit.incomplete`. New readers must preserve the absent-vs-failed distinction — a
handler that collapses them converts outages into permanent-looking data loss.

## 3. Model-field carries are compiler-guarded (model/carry.ts)

Every boundary that hand-maps model fields (serialize/deserialize, working mappers,
objectsFromManifest, resolveConflict, append*) carries a co-located
`satisfies Record<keyof Source, CarryDisposition>` sentinel. Writing a NEW mapper over a model
type means adding its sentinel; a DELIBERATE drop (tombstones, `seedVersion`) is a named exclusion
in the sentinel, never silence. This is what makes "added a field, forgot a copy site" a compile
error instead of the recurring bug class it was (cover/format/originalName, sections/readings,
note-copy emphasis/geo all fell to it).

## Archie deletes or replaces only its own files

A site or a save is in a folder that the person chose. Each write and removal there goes through `OwnFiles`
(`publish/own-files.ts`), which asks for a proof that Archie made the file. Never go around it with the sink
itself. Give many small files to `willWrite` first: else each of them writes the second list.
See [ADR-0029](../../docs/adr/0029-archie-deletes-only-its-own-files.md).
