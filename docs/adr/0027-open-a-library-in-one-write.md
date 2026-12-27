# ADR-0027 — Another library opens in one write

**Status:** accepted (2026-12-27)

## Context

Studio holds one working library. To open another one replaces it. The replace removed the notes of
every exhibit of the old library and then wrote the new library over it, file by file. A closed tab, a
crash or a full disk in the middle left parts of both. Only the exhibit that was open could be taken
back, because its notes were still in memory.

## Decision

Studio writes the incoming library whole into a new directory of the store, `lib-<id>`. Then it writes
one small file that names the directory. Before that write the old library is the stored one. After it
the new one is. The old one is removed after the write.

The file is `id-scheme.json`, the marker of ADR-0026, in the root of the store:

| `id-scheme.json` | The library is in |
|---|---|
| absent, or `{ "idScheme": 2 }` | the root of the store, as before |
| `{ "idScheme": 3, "store": "lib-m3x…" }` | the directory `lib-m3x…` |

Inside `lib-<id>` the layout is the one that the root had, with its own `id-scheme.json`.

`packages/render-core/src/publish/library-dir.ts` is the only code that reads or writes the name.
`apps/studio/src/library-swap.ts` makes, commits and removes the directories.

Rules that follow:

- **A failure is not absence.** A named directory that is missing, or a marker that cannot be read, stops
  the start with a message. So does a marker that is lost: no `library.json` in the root while a
  `lib-<id>` holds one is never a first start. Studio does not open that `lib-<id>` by itself, because it
  can be a copy that was complete and never became the library. The look happens only when there is no
  `library.json`, so a normal start does not pay for it.
- **The clean-up removes nothing while the library that the marker names is not whole**, whatever the
  marker says.
- **A page keeps the library that it read first** (`open-library.ts`). When another tab opens a different
  library, this page's writes are refused, and a read-only tab loads again.
- **A write looks at the marker first. A read does not.** An export reads every image, and a look each time
  added 23% to 35% to its trips to the store. An export looks once more after its last read instead. The
  marker changes before the old library is removed, so if it has not changed, nothing was missing.
- **A bound folder belongs to one library.** The stored binding names it. A page that dies between the
  change of library and the new binding starts unbound, so autosave cannot write the new library over
  the old folder.
- **Only the tab with the writer role removes directories**, after a change and at the start.
- **A media file that the source cannot give is left out**, counted and told. The new library is then not
  bound to its source, so that a save cannot remove the file there. Any other failure stops the open.

## Why this marker and not a field in `library.json`

A `store` field in `library.json` also gives one write. But an older Studio ignores a field that it does
not know. It would show the old `library.json`, and its next save would remove the field. Every Studio
since the change that made it check already refuses an `idScheme` above 2, with "A newer version of
Archie saved this library". So one write is both the change of library and the refusal. Also,
`library.json` is written at every edit of a title, and each such write would have to carry the field.

## Consequences

- The disk must hold both libraries until the change. When it cannot, the open stops and says so. Studio
  does not ask `navigator.storage.estimate()` first: the quota that Chromium reports is not a real limit
  (`docs/research/browser-storage-quota.md`).
- Section histories are not merged any more when a library with an exhibit of the same address is
  opened. The rest of the exhibit was always replaced, so a merge put section text of the replaced
  library into the new one.
- On the desktop the store is the app's data folder. After an open, the library there is in `lib-<id>`.
  Files in the root that Archie does not know stay.
- `idScheme` 3 is taken. The next id scheme goes up inside the library's own marker, and its number must
  not be 3.
