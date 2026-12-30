# ADR-0028 — A copy for the public holds no history

**Status:** accepted (2026-12-28). It replaces the part of [ADR-0003](0003-annotation-spine-append-only-version-dag.md) that puts the full version chain in each published tree.

## Context

Archie keeps every version of a note, and it keeps a deleted note as a record. ADR-0003 wrote all of that into
every tree, so that a citation of an old version could be opened. The author was not told. A person who corrects a
note, or deletes one, expects that readers cannot get the old text. In a published site they could: it was in
`annotations/history/` and `structure/history/`, with the name of each earlier editor.

Those files also had their coordinates on the full-size picture. When a site with smaller pictures was opened in
Studio, its marks were in the wrong place.

## Decision

There are two kinds of copy.

| Copy | History | Pictures |
| --- | --- | --- |
| For the public: website (GitHub, folder, object storage), single `.html` file, preview | What a visitor can see | The quality that the author chose |
| To work on or to keep: Save, working copy, deposit copy | All | Full quality, always |

"What a visitor can see" is one record for each living note, with no parent. A deleted note, a note in a deleted
section and a note on a removed item are not there. The deleted sections and `structure/` are not there. A link to
an exhibit that is not in the copy becomes plain text.

`publishLibrary` does this when it gets `presentOnly`. In Studio the type `CopyKind` allows the whole history only
at full quality.

- **The address of a version does not change.** Version 3 is still `{logicalId}/v3`, also when 1 and 2 are not there.
- **The coordinates in a public history are those of the pictures in that copy.**
- **A publish removes the history files of an earlier publish**, also those of exhibits that are gone.
- **A website that is written again has no file of the last one.** The publish makes a list of what it wrote. At the
  end it deletes what an earlier publish wrote and this one did not: pictures and tiles of another quality, files of
  removed items, histories, pages of removed readings. What proves that Archie wrote a file: see
  [ADR-0029](0029-archie-deletes-only-its-own-files.md). A publish that stops half-way deletes nothing. This is also
  what `rclone sync` does (`--delete-after`).
- **A file at the top that not every library has goes when the library has it no more**: `CITATION.cff`, `404.html`,
  `manifest-sha256.txt`. One that the author wrote stays, and Archie does not write over it.
- **The id of a new reading does not hold its name.** The id is in public file names and does not change with the
  name. Readings from before this keep their ids, because links use them.
- **A website and a saved library do not share a folder.** Studio does not write a website into the folder of a
  save, because that would remove the history from the save. It does not link a website that was opened, because the
  next save would put the history online.
  A save has a stamp (`.archie-mirror.json`), and a website has `history: "present"`. A folder with a reader and
  neither of the two is a website from an older Archie, which can lie over a save. Studio writes nothing there.

- **A save does not look like a website** (since 29 December 2026). A save and a working copy have no page of an exhibit,
  no sitemap, no `search.json` and no `CITATION.cff`. Their one page, `index.html`, says what the folder is, and nothing of
  the content. `archie.json` has `saved: true`, and a reader does not open such a copy from a server. From a disk it does.
  The next save takes the old pages off a folder that has them. A deposit keeps its pages: an archive reads them, and it
  has no hidden item. An older reader still opens such a copy, without its hidden items.

## Hidden items

An author can hide an item from visitors. "What a visitor can see" then leaves it out, by one rule before the publish
begins: `publicLibrary` in `publish/public-library.ts`. What comes after that rule never sees the item, so a new kind
of file cannot show it. `publish/hidden-item.test.ts` and Studio's `hidden-item-copies.test.ts` search every file of
every public copy for its words and its picture.

- Its notes go with it. A link to it becomes plain text. A section about it stays, without a picture. The next item
  gives the cover.
- A save and a working copy (`.archie.zip`) keep the item, with its mark. They are the author's, or a colleague's who
  works on the library.
- The `.archie.zip` for visitors is a public copy in one file. Its window gives the link and the embed code; the window
  of a working copy gives neither, and says that it is not for visitors.
- A deposit leaves it out, also from the history that a deposit has. Archives such as Zenodo show what they get. It is
  the rule that already holds for original photographs with place and camera data. `writeBag` applies it.
- No reader shows a hidden item, whatever it opens: a site, a zip, a file, or the library of the author's own browser
  (`publish/shown-source.ts`). This is a second lock, because people do put a working copy on the web. It does not
  replace the first. **The file still holds the item**, and a copy from before `saved` has text pages that show it when somebody unpacks and hosts them.
  A reader from before this lock (the embed up to v1.4) shows it.
- The rule works on the next publish. Copies from before keep the item until they are made again.
- Words that the author wrote about the item somewhere else stay: a title, a story, the text of a reading.
- It is not the same as an `unlisted` exhibit, which opens for anyone who has its address.

`publishLibrary` calls the rule itself when a copy is `presentOnly`, so no caller can forget it. In the same place it
drops the original files: no public copy has them, whatever the caller gives. The token form could add them to a
website until December 2026. The next publish takes them off.

## Rejected

- **Ask the author at each publish.** Nobody expects the old text to go out, so there is nothing to ask. WordPress,
  Google Docs ("Publish to the web") and Ghost all keep revisions with the author and publish the present text.
- **Hide the history in the reader, and keep the files.** Anyone can open the files.
- **Remove the history files completely.** Studio reads them when it opens a site. It can now do without them, but
  the record keeps the editor and the version number exactly.

## Consequences

- The address of an earlier version on a public site stops working. Before this, it opened.
- A public site that is opened in Studio has one version of each note, and the date of the first version is lost.
- A site on GitHub loses the old files, but its Git history still has the earlier commits. Archie does not change
  the Git history of a person's repository. Words on the screen must not promise more than "it is gone from the site". After an update that took
  such text off, the finished screen says that the repository still has it. The update knows this from the list of
  files on GitHub, and from `history: "present"` in the `archie.json` that each public copy has from now on.
