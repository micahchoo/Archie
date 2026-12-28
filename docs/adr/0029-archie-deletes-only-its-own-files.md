# ADR-0029 — Archie deletes or replaces only a file that it can prove it made

**Status:** accepted (2026-12-28). It replaces the rule of [ADR-0028](0028-public-copies-hold-no-history.md) that a
publish deletes each other file in the directories that Archie makes.

## Context

A website and a linked save are in a folder that the person chose. People put files of their own there, also in
`assets/`, and give a folder the name that an exhibit gets later. Archie took the place of a file as proof that it was
Archie's. So it deleted files that were not its own, and said nothing.

## Decision

Archie deletes or replaces a file only with a proof. In doubt the file stays, and the person gets its name.

**The proof is a list, `archie-files.json`, at the top of the tree.** It has the path and the size of each file that
Archie wrote, and the folders of its exhibits. The tiles of a picture are one line in it. Nobody downloads it to read
the site.

| The file | Write | Delete |
| --- | --- | --- |
| On the list, with the same size | Yes | Yes |
| On the list, with another size: a person replaced it | Yes. An old page could show what they deleted in Archie since | No |
| Not on the list | No, unless it holds the same bytes | No |

`publishLibrary` writes and deletes through one Filesystem, `OwnFiles` (`publish/own-files.ts`), which asks for the
proof. A new call cannot forget it.

- **Order.** Before the first write, the old list goes there with `writing: true`. The new list comes after the last
  deletion, and `archie.json` after that.
- **When the list is worth less.** It is not there (an older Archie), it says `writing` (a write that stopped), or its
  `generation` is not that of `archie.json` (an older Archie wrote since). Then these are a proof too: a name that
  begins with an id that Archie made, data that holds its own address, and a page with Archie's mark. A picture that
  the last manifest names can be replaced, but not deleted.
- **The folder of an exhibit.** It is Archie's when the list has it, when `exhibits.json` of a tree with Archie's marker
  has it, or when it has a manifest of Archie's with at least one item. A folder with other files is not taken: the
  exhibit is left out of that copy, and the rest is written. A linked save then stays "not saved", says which folder to
  rename, and does not try again by itself. A new exhibit gets another address when the linked folder has that name.
- **What stays is said.** The finished screen of a website names the files in Archie's directories that have no proof,
  because they go online too: the first three, and how many more.
- **The list is public in a website.** So it names only what is in that website, and not the files without a proof.

## Prior art

- `dpkg` keeps `/var/lib/dpkg/info/<package>.list` and removes only what is on it. It compares the checksum of a
  settings file before it replaces it.
- `npm` keeps `node_modules/.package-lock.json`, and ignores it when another program changed the tree.
- `rsync --delete-after` deletes when all is copied. What a person wants to keep needs a filter, so they must know it.
- Hugo's `--cleanDestinationDir` deletes everything that it did not write. It is off unless the person asks for it.

## Rejected

- **Another address for an exhibit whose folder is taken.** The notes and the links hold the address, so the copy
  would not be the library.
- **A checksum for each file.** It would read each film again at each publish. A person's file with Archie's name and
  the same number of bytes is not found. This is accepted.
- **Ask before each deletion.** A linked save writes when nobody looks.

## Consequences

- Leftovers of a site from an older Archie stay when their names do not begin with an id. The finished screen names them.
- A copy into which a person put a file of their own under a name that Archie needs is not complete. Archie says so.
