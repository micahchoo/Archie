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
  end it deletes each other file in the directories that Archie makes in an exhibit: pictures and tiles of another
  quality, files of removed items, histories, pages of removed readings. It compares with its own list and not with
  the old manifest, because that knows only the last names. A file with a name that Archie does not make stays. A
  publish that stops half-way deletes nothing. This is also what `rclone sync` does (`--delete-after`).
- **A file at the top that not every library has goes when the library has it no more**: `CITATION.cff`, `404.html`,
  `manifest-sha256.txt`. One that the author wrote stays, and Archie does not write over it.
- **The id of a new reading does not hold its name.** The id is in public file names and does not change with the
  name. Readings from before this keep their ids, because links use them.
- **A website and a saved library do not share a folder.** Studio does not write a website into the folder of a
  save, because that would remove the history from the save. It does not link a website that was opened, because the
  next save would put the history online.
  A save has a stamp (`.archie-mirror.json`), and a website has `history: "present"`. A folder with a reader and
  neither of the two is a website from an older Archie, which can lie over a save. Studio writes nothing there.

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
