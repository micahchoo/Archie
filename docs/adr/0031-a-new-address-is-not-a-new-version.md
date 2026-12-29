# ADR-0031 — A new address is not a new version

**Status:** accepted (2026-12-28). It uses the library-unique item ids of [ADR-0026](0026-library-unique-object-ids.md)
and the proof of [ADR-0029](0029-archie-deletes-only-its-own-files.md).

## Context

The address of an exhibit (its `slug`) is in the place of each of its notes, `{base}{slug}/canvas/{item}`. It is in the
`archie:` links of other exhibits and in the names of its folders. So an exhibit could not get another address, and an
item could not go to another exhibit.

A note is a log of versions. Two copies of a library are joined by the id of each version, `rev`. If a new address made
a new version of each note, a rename would show as an edit of every note by the person who renamed. If a colleague had
edited one of those notes meanwhile, that note would have a conflict that nobody wrote.

## Decision

1. **An address says where something is. It is not what the author wrote.** A new address changes the place, and the
   address in `archie:` links, in **every** version of a note, also in old versions and in deleted notes. It adds no version.
2. **All else in a version stays:** `rev`, `parent`, `mergeParents`, `version`, `logicalId`, author, date, words and shape.
3. **One pure function decides what changes**, `readdressLog` and `readdressText` in `spine/readdress.ts`. An address
   matches whole: a move of `letters` does not touch `letters-2`. The moves of one call are made at once, not one
   after the other.
4. **An exhibit keeps its `id` in the library of this browser, and an item keeps its `id` everywhere.** So a new exhibit must not get an address `x` while an
   exhibit has the id `ex-x`. An exhibit that moves may have such an address, because it brings its own id.
5. **It is stored with one save that counts.** The new place is written completely, then `library.json` is saved once,
   then the links of other exhibits change and the old place goes. A file in the library's own directory says before the
   first write what will move (`moving.json`: each path that will be made and each that will go). After a stop, the next
   start reads `library.json`: with the new address there, it finishes the move; without it, it removes the new place.
   While that file is there, no new exhibit gets the old address or the new one. A file that another tab still has open
   cannot go at the start. A move that is taken back then tries again while the page is open; one that is finished waits for
   the next start, because its links are in what the page has read.
6. **An address has 80 characters at most.** It is the name of a folder too, and a disk takes 255 bytes for a name. A new
   exhibit with a long title gets the first words of it. An address from before the limit stays.

## What follows

- **Joining.** `mergeLogs` keeps the local record when both sides have the same `rev`. That was right only because equal
  `rev`s had equal content. Now they can differ in address. So a caller first brings the incoming log to the addresses of
  the local library with `readdressLog`, and then joins. A log that is joined without this puts notes at an address that
  does not exist here.
- **A file does not keep the id of an exhibit.** `loadLibrary` gives an opened exhibit its address as its id. So two copies
  of an exhibit are known by an item that both have, and not by the id of the exhibit. Nothing that is stored has the old
  id after that: notes, links and the import freshness go by address, and `chosenCover` makes the cover again.
- **A note keeps its reading when its item goes to another exhibit.** A reading with the same name is the same reading. One
  that is not there comes along. On the way back it goes again, unless another note has it by then.
- **An edit that a closing page could not store** (`parked-library.ts`) has the old address and no other copy. It goes along.
- **A full device shows only when a write fails.** `navigator.storage.estimate` gives a fixed number in Chromium. So a move
  does not ask it. The failed write takes the move back, and the person hears that nothing was changed.
- **"The same `rev`" is not "the same content" any more.** Each place that compares by `rev`:

  | Place | What it would do | What happens now |
  | --- | --- | --- |
  | `exhibit-session.svelte.ts`, `storedRevs`; `session.ts`, `dirty` | Skip a note whose `rev` is stored, so the changed links of another exhibit are never written | `move-content.ts` writes those pages itself. The open exhibit is stored and forgotten before, because its later save would write the old links again |
  | `structure-session.svelte.ts`, the log in memory | Write the old links again | Forgotten before the move |
  | `page-store.ts`, `readHistoryRecords`; `log.ts`, `dedupeByRev` | Keep the first of two records | The page of a note is in one exhibit at the start and at the end. Between them, nothing reads |
  | `head-index.ts`; the memo of sections; Undo in `session/undo.ts` | Keep old records in memory | They belong to the open exhibit, which is opened again |
  | `merge.ts`, `mergeLogs` | Keep the local record | See "Joining" |
  | `parked-notes.ts` | Drop a parked note whose `rev` is stored | Right. What is parked is stored before the move. A note that another tab parks later goes to where its item is now |
  | `replace-question.ts` | Say that a renamed exhibit is "only here" | It compares addresses and items |
  | `import-freshness.ts` | It counts notes, and has the address in its key | The key moves |

  These do not compare by `rev`: the push to GitHub (`push-delta.ts` compares the SHA of the bytes), and the copy in a
  linked folder (it writes each exhibit that is said to have changed, so a move says which ones did).
- **Who still has the old address.** Another tab only reads, and loads the page again before it may write. A linked folder
  has a token (`mirror-stamp.ts`): when another computer has written there, a save stops and asks.
- **The public id of a version does not change.** It is `{base}{logicalId}/v{n}`, without the address of the exhibit.
- **The way back is the same act with the two addresses changed over.** The log is then the same, byte for byte. A
  link that already named the new address, and was broken, works after the move. The Undo leaves it as it was, because the
  move gives back the texts that had such a link. When the Undo is not offered any more, that list is gone, and a later
  move back takes such a link along.
- **Links on other websites break.** The old address gives no page there. The person hears this before the change.
- **A place at another `base` stays as it is.** Studio stores and shows only its own `base`.

## Prior art

- Archie's `migrate/object-ids.ts` changed each item id in place, in every version and every deleted note, and kept
  `rev`, `parent`, `version` and `logicalId`. ADR-0026 accepted that for ids. This is the same rule for addresses.
- Archie's `rebaseCanvasId` gives each place the address of the website at each publish. No version is made.
- Tropy, `src/commands/photo/move.js`: a photo that moves to another item keeps its id. The database changes in one
  transaction, and Undo is the same command in the other direction.
- `apps/studio/src/typing-draft.svelte.ts` measured that a killed Chromium lost the last 16 to 31 seconds of
  `localStorage`. So the record of a move is a file.

## Rejected

- **A new version for each note.** See Context. It also doubles each history.
- **Only the newest version changes.** Undo of an edit, the history and a conflict show old versions. They would point to
  a place that is gone.
- **Places without an address, joined to it when read.** It is the cleaner form, because item ids are library-unique. But
  it changes the stored form of every library, and what each reader of a published history expects. The function here
  would still be needed for links.
- **A list of old addresses that forward to the new one.** Each reader of a link would need it for ever, and an old
  address could never be used again.
