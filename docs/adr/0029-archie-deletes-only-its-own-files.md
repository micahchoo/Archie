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
| On the list, with another size: a person changed it | Yes, and they get its name. An old page could show what they deleted in Archie since | No |
| Not on the list | No | No |

**GitHub is an exception.** A publish to GitHub replaces everything on the branch of the site but `CNAME`, also a
person's own files. They stay in the history of the repository, and Archie names them before the publish when it can
tell that they are not its own. When it cannot look at every file, or an older Archie made the site, it says that there
can be more.

`publishLibrary` writes and deletes through one Filesystem, `OwnFiles` (`publish/own-files.ts`), which asks for the
proof. A new call cannot forget it.

- **A write that stops.** While a write runs, a second list, `archie-files-new.json`, says what it is about to make: the
  path and the size of each file, before the file is made. So after a stop, each half-written file is known by its exact
  path, and no name has to be guessed. A file that was about to be replaced has both sizes. The next write puts the
  second list into the first one. A good write deletes it, after `archie.json`.
  The desktop app writes a list as `….json.tmp-7` and then gives it its name. One that a killed app left goes at the next
  write when it has the token of that save. Any other stays, also an empty one: another computer can be writing it at that
  moment, and its save would fail without it, while the file harms nobody.
- **Order.** The second list, the content, the deletions, the new list, `archie.json`. The files that wait at the same
  moment go into the second list together. After 300 names they go into the first list, so the second one stays small.
- **What an autosave leaves.** The list says who made a file, and not that its content is good. An autosave leaves a
  picture of the list when it has the size and the last 4 KB of ours, and its tiles with it when the last write ended well.
  When the manifest in the folder gives the path to another item, or to none, all of the picture is compared.
  It stays on the list. A Save writes all. The tiles stay only when the manifest gives them the size that the library has
  for the picture and the pieces that Archie cuts now, and when the last tile has content.
- **A person's file among the tiles.** The list knows tiles by the last column and row. So Archie looks before it writes
  the first tile. If somebody's file is at the path of one, it writes none and names the file, and the manifest gives the
  whole picture.
- **What a stop leaves opens.** The deletions come after `exhibits.json`, so it never names an exhibit that has no
  manifest. Before the first `exhibits.json` there is no library to open: the second list shows that a save stopped, and
  Archie says so.
- **Who completes it.** The browser that was saving. `.linked-copy.json`, in the library's own directory of the browser's
  store, says "behind" before a change of the library lands and before a save writes its first file
  (`apps/studio/src/link-record.ts`). It has the token that the next save will stamp, so the stamp of a save that was cut
  off is known as ours. A token stands for one content: the save after that gets a new one, because another computer can
  have opened the folder in between. The token alone is no proof: a tool that copies the folder can bring another
  computer's work before its token. So `archie.json` must be the one that we left too, or the one that the cut-off save was
  about to write. That one is stored just before it lands. A start that finds "behind", or no such file, writes the
  folder again. localStorage alone could not say this: a killed Chromium loses its last seconds.
- **A thing that has another place now** (ADR-0031). The old place goes only when the new one is completely written: when a
  file is missing there, or a person's folder has the address, the old one stays and the next save asks again. The
  history of a note goes only when another exhibit has every version in it. A note that no exhibit has could not be read in
  this browser, and the file can be its only good copy.
- **What a killed act took from its place.** A move, a turn, a join and each Undo have a record that the next start ends. That
  record goes only when the list of what went is stored in `.linked-copy.json` (`tellRemovals`). So a leftover needs no
  guess: Archie deletes by that list, and only with the proof above.
- **An exhibit that a website has at its old address.** A website gets no list of what moved. So the tree says it: the old
  folder is that of an exhibit whose id is made from the old address, and that still has one of its items; or of one that is
  new in the tree and has all of the old items. That folder goes when the new one is complete. An exhibit that was deleted
  keeps its folder, and the finished screen names it: only the author can say that it must go.
- **Who opens it before it is complete.** Another computer can open such a folder, or one of which a tool that syncs has
  brought only a part. It opens, as a mix. So an open looks first (`publish/whole-tree.ts`): the second list, the
  generation in both files, and the size of each text file of the library. Archie then asks before it replaces anything.
  A person who opens it all the same gets a library that is not linked to the folder, as after an open with missing media.
  No autosave from there can meet the rest of the save. The list has sizes only, so a file that changed and kept its size is not seen while a tool still copies.
- **Whose save it is.** `archie.json` and the stamp come last, so while a save runs they say nothing of it. So a save into a
  linked folder puts its token (`by`) into the second list, which the browser has stored before the list is there. A
  browser that finds its own token there completes the folder and does not ask. With another token, or none (an older
  Archie), it writes nothing: an open asks if the folder may be read before it is complete, and a start says that the
  folder was changed outside Archie. A mark only in the browser is weaker: with our save stopped and another one running
  now, it says "ours". An empty second list is read again after half a second, for a save that begins just now. If it
  stays empty, its save wrote no file, so nothing is lost. Neither the first list nor
  `archie.json` has the token, because a website publishes both.
- **Another computer's files beside our second list.** A tool that syncs can bring them before their `archie.json`. Each
  text file must have a size that one of the two lists has, or be cut short. Just before the first list the save also
  writes into the second one which `generation` the first one gets (`next`), so another computer's first list is seen.
  Without a second list no save stopped here, so a first list of another `generation` than `archie.json` is theirs too. A
  file of theirs with the size of ours is not.
- **A tree without a good list.** An older Archie made it, or wrote to it since: then `archie.json` does not name the
  list, or has another `generation`. The first write makes a list from the exact names in the tree's own data: the
  manifest of each exhibit, the index of each history, the page of the reader. All else stays. A name that only begins
  with an id of Archie's is no proof, because a file manager gives a copy such a name.
- **A second list that was cut short.** The first list is good, but the names of the stopped write are lost. A manifest can
  name a picture that Archie could not write, because a person's file was there. So a picture that only the manifest names
  is no proof. It counts as Archie's when it has what Archie would write there now, or the size of that and an end of
  zeros. When `archie.json` itself was cut short beside a second list, the first list is complete.
- **The folder of an exhibit.** It is Archie's when the list has it, when `exhibits.json` of a tree with Archie's marker
  has it, or when it has a manifest of Archie's with at least one item. A manifest without items is
  enough when the page beside it is Archie's. A folder is not Archie's any more when files have names of the list and
  not one of them is as Archie left it: the person deleted the folder and made one of their own. A folder with other
  files is not taken: the exhibit is left out of that copy, and the rest is written. A linked save then stays "not saved", says which folder to
  rename, and does not try again by itself. A new exhibit gets another address when the linked folder has that name.
- **What stays is said.** The finished screen of a website names the files in Archie's directories that have no proof,
  because they go online too. It also names the files that the person had changed and that Archie wrote again. For a
  linked save, the library page says that.
- **The list is public in a website.** So it names only what is in that website, and not the files without a proof.

## Prior art

- `dpkg` keeps `/var/lib/dpkg/info/<package>.list` and removes only what is on it. It compares the checksum of a
  settings file before it replaces it.
- SQLite writes a journal beside the database before it changes a page, and reads it after a stop.
- SQLite's write-ahead log starts again only after a checkpoint has put its content into the database and on the disk. The
  record of an act goes in the same order.
- `npm` keeps `node_modules/.package-lock.json`, and ignores it when another program changed the tree.
- `rsync --delete-after` deletes when all is copied. What a person wants to keep needs a filter, so they must know it.
- Hugo's `--cleanDestinationDir` deletes everything that it did not write. It is off unless the person asks for it.

## Rejected

- **Another address for an exhibit whose folder is taken.** The notes and the links hold the address, so the copy
  would not be the library.
- **A checksum for each file.** It would read each film again at each publish. A person's file with Archie's name and
  the same number of bytes is not found. This is accepted.
- **Ids in names as a proof.** This was the first form of this decision, for trees without a good list. It deleted
  `<id>-photo copy.jpg`, which a person had made.
- **Ask before each deletion.** A linked save writes when nobody looks.

## Consequences

- Leftovers of an older Archie that its last manifest does not name stay. The finished screen of a site names them.
- In a tree without a list, a file that a person changed under Archie's exact name counts as Archie's.
- A copy into which a person put a file of their own under a name that Archie needs is not complete. Archie says so.
