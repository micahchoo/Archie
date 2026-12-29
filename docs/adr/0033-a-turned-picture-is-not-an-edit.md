# ADR-0033 — A turned picture is not an edit of its notes

**Status:** accepted (2026-12-28). It uses the rule of ADR-0031: where something is, is not what the author wrote.

## Context

A picture can be turned by a quarter. IIIF gives the place of a note in pixels of the picture, so each place has to turn
with it. The first form made a new version of each note. Two things were wrong with that:

- A colleague who had changed a note meanwhile got a conflict in it that nobody wrote.
- The older versions kept their places on the picture as it was. The history, an Undo, and the other version in Review
  then showed a box in a wrong place, or brought it back.

## Decision

1. **A turn changes the place in every version of every note on the item**, also in old versions and in deleted notes,
   and the part that every version of a section shows. It adds no version. `rev`, `parent`, author and date stay.
2. **A shape that cannot be turned stops the act before any change**, also when only an old or a deleted version has it.
   The message names the note. Archie draws boxes and outlines, and both can be turned. A `<path>` and a shape with a
   `transform` come with imported notes, and they are turned too. `<text>` and damaged numbers are not: the message says to
   add the picture again as a new item.
3. **The item keeps how many quarters it was turned** to the right (`turned`, 1 to 3; absent = 0). A join takes the
   difference between the two copies and turns the places that come (`pictureTurns` in `geometry/turn.ts`).
4. **`turning.json` in the library's directory says before the first change what every place will be**, by `rev`. After
   a stop, the next start does it again. Doing it twice gives the same result.
   The new picture is stored before that. Until then `storing.json` lists its files, as it does for an import, and the
   next start removes those that no item got (`storing.ts`). While another tab is open it removes nothing.

## What follows

"The same `rev`" is not "the same content" (the list in ADR-0031). For a turn:

| Place | What happens |
| --- | --- |
| `exhibit-session.svelte.ts`, what a save skips | It compares the version itself and not its `rev`, so turned versions are written |
| `head-index.ts`, `structure-session.svelte.ts` in memory | `relocate` and `change` replace the log, and the heads are made again |
| Undo of an act from before the turn | It remembers versions with places of then. `turned-places.ts` brings them to those of now |
| `parked-notes.ts` | A parked version whose `rev` is stored is dropped. That is right: `turning.json` has its place |
| `merge.ts` | It keeps the local record. So a join turns the incoming log first |
| A linked folder | It gets each exhibit that a turn changed, also one that the next start finished |

- **There and back is the same log**, byte for byte.
- **Links to a region** (`#xywh=` in an `archie:` link) keep their numbers. Studio does not make such links.
- **Notes that come as a file** (a list, or W3C annotations) do not say how the picture stood. They are taken as places on
  the picture as it is now. Only the person knows if the file is from before the turn, so Studio asks first when such
  notes go on a turned picture.

## A turn and a move (ADR-0031)

- **A move ends first, then a turn.** A start ends the move before it reads the library. The turn needs the library and
  all notes. `turning.json` goes along with an exhibit that gets another address.
- **Neither begins in the middle of the other.** An item whose turn has not ended does not move. No picture turns while a
  move has not ended, because the end of that move writes the item as it was.
- **What goes through all notes waits for both** (`migrateResidentStoreIds`, `isInTheMiddle`). The start after the end
  does it.

## Rejected

- **An angle on the item, with the places as they were.** Tropy does this (`src/commands/photo/rotate.js`). Another IIIF
  viewer does not read the angle, so it would show each note in a wrong place.
- **Leave an old version that cannot be turned as it is, and name it.** The history would show a wrong place, and a join
  would turn it as if it had followed.
