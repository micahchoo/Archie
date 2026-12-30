# ADR-0034 — A file in a copy for others has the id of its item for a name

**Status:** accepted (2026-12-28). It adds to [ADR-0028](0028-public-copies-hold-no-history.md).

## Context

A person adds "Visit to the clinic.tif" and gives it the title "Plate 4". Archie stores it as
`<id>-Visit_to_the_clinic.webp`, and wrote it to a website under that name. So the name was in the address of the picture,
the thumbnail and the tiles, and in six files that visitors can read. The person had changed the title, and saw this
nowhere. Archie already takes such names out of the data inside a picture, and `fileName` out of a public library.

## Decision

In each copy for others, a file is called `<id>.<ending>`. That is a website, a zip for visitors, the single HTML page, the
preview and a deposit. The author's own copies keep the stored names: a save, a linked folder and a working copy. Only a
name that could not be written to a disk, of more than 248 bytes (244 for a film), is shorter there (`publish/disk-names.ts`).

`publish/public-names.ts` makes the name, and `publishLibrary` writes under it. The store is still asked by the stored
name, and messages to the author use it.

- **The ending is one that Archie knows.** Else it is the one of the item's type, or none. In "scan.my clinic", what follows
  the dot is not an ending.
- **A turned picture has `<id>.r1.<ending>`**, or `r2` or `r3`. A turn makes another picture under the same id. A browser
  that kept the old one would show it under the turned notes. A file that was replaced has `<id>.<8 characters>.<ending>` (ADR-0036).
- **Two items with one file have one name**, that of the first item.
- **Texts lose a link to a hidden item under this name too**, as they do under the stored one.
- **A list says why it finds nothing.** A library that was opened from such a copy has no file names, so a list cannot find its
  items by them. The reason for each row says that.

## What it costs

- **An address of a picture that somebody wrote down stops**, once, at the next publish. A static host cannot
  lead from the old address to the new one. Links to exhibits, items, notes and IIIF canvases have no file name in them, and stay.
- **The first publish uploads every picture again**, and visitors load each one again.
- **GitHub keeps the old names in the history of the repository.** Archie says so after an update, and does not change that
  history.
- **A file with an old name stays in a folder** when the person changed it, and Archie names it (ADR-0029). It also stays
  while its item cannot be read in this browser: it can be the only copy.
- **An author who opens a public copy, turns a picture again and publishes** can get an address that had another picture,
  because such a copy does not say how far a picture was turned. A browser can show the old one until it asks again.

## The argument against it

The name is often the best thing about a file. `Ms_408_f67r.webp` tells a scholar who saved forty pictures which page each
one is. An id tells them nothing. This takes a useful name from everybody, for the few who changed a title.

It is still right. Who has the id can find the item in the addresses of the site. Who sees their file name online cannot
take it back. A download button could give the file the item's title for a name, which is better than both.

## Prior art

- Omeka S stores a file, and its thumbnails, under 20 random bytes and the ending (`application/src/File/TempFile.php`).
  The first name is in its database. The module Archive Repertory brings names back for those who want them.
- Tropy names a file in a project by its checksum (`src/asset/store.js`).
- Eleventy Image makes names from a hash. The file's own name is something that the author asks for.
- Hugo, Quire and Wax keep the name of the file. There the author chooses it in a folder and sees it. In Archie nobody
  sees the stored name.

## Rejected

- **A hash of the bytes.** Two browsers make different WebP bytes from one photo, so an address could change at each
  publish. The name must also be known before a film is converted.
- **A hash of the file name.** Who guesses the name can check the guess.
- **The id and the title.** Each new title would break the address.
- **To remove the names in `publicLibrary`.** Every caller would then need a table back to the stored names.
