# ADR-0036 — The cover is an item that the author names

**Status:** accepted (2026-12-29).

## Context

The first picture of an exhibit was its cover, and nothing said so. An author whose items stand in the order of their dates
had to break that order to show a better picture. The format has `cover`, an address of a picture. It is for a library that
was made by a program: an address does not follow an item that is turned, hidden, moved or published under another name.

## Decision

`Exhibit.coverItem` has the id of an item. `coverItemOf` in `iiif/exhibits.ts` is the one rule for which picture shows:

1. The item that the author chose, when visitors see it and it has a picture.
2. Else the address in `cover`, when there is one.
3. Else the first image that visitors see. That is the cover of each exhibit where nobody chose.

Studio, the card in `exhibits.json`, the front page, the text page, the reader and the embed all follow it.

**The choice stays when its item is hidden, removed or moved away.** Another picture shows meanwhile. When the item comes
back, by Undo or by hand, it is the cover again.

## In the files

- `exhibits.json` has the address of the picture in `cover`, as before. So an older reader and an older embed show the chosen
  picture without a change.
- `manifest.json` has the IIIF property `thumbnail`, which other viewers read, and `archie:cover` with the id of the item,
  so that the choice comes back when the library is opened. `collection.json` has the `thumbnail` too, when its address is a whole one.
- A public copy has nothing of a cover that is hidden: `publicLibrary` takes the id out. The author's own copies keep it.
- An older Studio that opens such a library shows the first picture again, or keeps the address of a linked one. It loses no item.

## Joining (ADR-0032)

A cover that only the other library chose comes along. When both chose, the person's own stays, and the window names both
items, as it does for a title.

## Prior art

- **Tropy** has the id of a photo in `item.cover`, and takes the first photo without it: `cover || photos[0]`
  (`src/components/item/cover-image.js:16`, at `762c5d6f`).
- **Omeka S** has `primary_media` on an item, and takes the first one without it (`ItemRepresentation::primaryMedia`, at
  `db98e513`). When that one is not public, it shows none. Here the next one shows, because a card without a picture looks broken.
- **IIIF Presentation 3.0**, `thumbnail`: "A Manifest *should* have the `thumbnail` property with at least one item."

## Rejected

- **A mark on the item, as `hidden` is.** Two items could have it, after a move or a join.
- **The address of its picture in `cover`.** The picture gets another address when it is turned or published.
