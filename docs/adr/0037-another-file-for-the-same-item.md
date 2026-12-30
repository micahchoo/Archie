# ADR-0037 — Another file can take the place of the one that an item has

**Status:** accepted (2026-12-29). It uses the way of a turn ([ADR-0033](0033-a-turned-picture-is-not-an-edit.md)).

## Context

A person has a bad scan with 30 notes on it, and gets a better one. Archie could only add the better scan as a new item. The
notes could not go to it, so they had to be drawn and written again.

## Decision

1. **The item stays, and only its file changes.** The id, address, title, date, credit, notes, sections, readings and place in the order
   stay. The size, length, small picture and original file name come from the new file. Its kind stays: a picture gets a
   picture, a sound a sound, a film a film.
2. **Each place keeps its share of the width and the height**, in every version of a note and a section, without a new
   version. For the same thing in another size that is the same place. A time, and a box in percent, stay as they are.
3. **When the shape differs by more than 1%, Archie asks first**, and says how many marks may need a correction. It also
   says how many begin after the end of a shorter recording. With no such mark it asks nothing.
4. **It is stored as a turn is**: `turning.json` says all that changes, so a page that stops leaves all or nothing. One
   Undo gives back each place exactly, and not as a calculation. The old file goes at the next start, when no Undo or Redo
   can need it.
5. **The turn of the old picture does not go on the new file.** The item still keeps the number in `turned`. That number says how
   the places stand to those of a copy with the first file. A join needs it, and it stays true.
6. **The item gets a new value in `replaced`**, eight characters that say nothing about either file. It is only in the author's own copies.
   - In a join, two items with one id are one item (ADR-0032, rule 1). When `replaced` differs, what comes is turned by the
     difference first, and then brought to the size of the picture here. The file here stays, as the turn here does, and
     the question names the item.
   - In a copy for others the name of the file is `<id>.<replaced>.<ending>`, for the reason that a turned picture has
     `.r1` (ADR-0034): a browser that kept the old picture would show it under the new places. So a visitor can see that
     a file was replaced. The old file and its name are not in the copy.
7. **A link cannot be replaced.** A picture from the address of a museum is that museum's: its address, credit and licence
   say so, and other IIIF viewers load it from there. With another file under them, they would name the wrong source. The
   item says that it is a link, and to add one's own file as a new item. The same for a map.

## What it costs

- A place on a picture of another shape can be wrong until the person corrects it. Archie cannot see what was cut off.
- A list of notes in pixels, made for the old file, does not fit the new one. The import asks, as after a turn.
- A website at GitHub that had the old file keeps it in the history of the repository (ADR-0034).
- After a join each person keeps their own file. Who wants the better scan of the other has to replace theirs too.

## Prior art

- WordPress, plugin Enable Media Replace: "Just replace the file" keeps the name and the links of the attachment. It keeps no
  places on a picture.
- Tropy, `src/commands/photo/consolidate.js`: when the file of a photo is gone, the person chooses another one. The photo
  and its selections keep their ids. It does not move the selections.
- Omeka S lets a person choose another thumbnail for an item. Its manual has no way to give a medium another file.

## Rejected

- **Move the notes to a new item.** The address, the sections and the links to the old one would break.
- **Find the old picture in the new one, and move the marks by that.** It needs a large library, and a wrong match is worse
  than a question.
- **Drop a file on the open picture to replace it.** That adds an item today, and one gesture must not do two things.
