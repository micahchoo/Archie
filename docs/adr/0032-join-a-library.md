# ADR-0032 — Join a library: every version stays, and nothing that is here goes

**Status:** accepted (2026-12-28). It uses the version log of [ADR-0003](0003-annotation-spine-append-only-version-dag.md),
the item ids of [ADR-0026](0026-library-unique-object-ids.md), the one write of [ADR-0027](0027-open-a-library-in-one-write.md)
and the new addresses of [ADR-0031](0031-a-new-address-is-not-a-new-version.md).

## Context

Two people work on copies of one library. When one opens the file of the other, that file replaces the library. The parts
that join two logs exist (`mergeLogs`, `importChanges`, the Review window), and nothing calls them for a whole library.

Here, "here" is the library in this browser and "there" is the file of the colleague.

A log joins notes and sections. It does not join items, details, addresses or readings, because these have no versions.
So for each of them a rule must say what happens. A probe with two real copies also found four cases where
`mergeLogs` alone gives a wrong result. They are rules 3, 5, 6 and 7.

## Decision

`planJoin(here, there)` in `library-join.ts` is pure. It gives the joined library and the numbers for the question. It writes nothing. Both
libraries have item ids of ADR-0026 before it starts. "There" is a saved library, not a published website.

1. **Two exhibits are the same when they share an item id or a version (`rev`) of a note or a section.** The address, the title and the
   id of the exhibit prove nothing. An id that a migration made (`ex-letters.o1`) can be equal by chance, so it counts only
   when the picture is the same too. If it is not, that exhibit does not come, and the question names it.
   Each exhibit has at most one partner. The one at the same address comes first, then the one that shares most. So an
   exhibit that the colleague made from two moved items does not become one with the exhibit that they came from.
   An exhibit without a partner comes as a new one, at the end. If its address is taken, it gets a free one. An exhibit
   with nothing in it is known by its title only.
2. **An item stays in the exhibit where it is here. An item that is only there is added at the end.** One that the
   colleague moved stays, and its notes go to it. An exhibit whose items are all here in other exhibits, and that has no
   story, does not come. The question names it.
3. **Addresses first, then the logs.** One list of moves brings all of "there" to the addresses of "here": exhibits, items
   and links (`readdressLog`). Only then `mergeLogs` runs, because it keeps the local record of an equal `rev`.
4. **Every version of every note stays.** Where only one side changed a note, that change counts, also a deletion. Where
   both did, the note has two versions and waits for Review. **Two versions that say the same are no question:** the join
   makes the usual version with two parents. "The same" means that everything in the two versions is equal except who
   wrote it, when, and its place in the log: `rev`, `version`, `parent`, `mergeParents`, `logicalId`. So the words, the tags,
   the place, the reading, the section and the emphasis all count, letter for letter. The order of the keys in the file
   does not count, and `pixel:` before a box does not either: a public copy leaves it out. Two deletions are the same. A field that a later Archie adds counts too.
   Two people can also keep a copy of the same example, and "Keep a copy" gives each note a new id. So a note on an item of
   an example is the same note when a version there has the same words at the same place as a version here. It gets the id
   that it has here, and joins as a section without a shared version does (rule 7). On an item of one's own this does not
   count: there, two people can each write "?".
5. **An item keeps its notes.** To remove an item also deletes its notes. So when only one side has the item, a note that
   lived on it there and is deleted after the join comes back, as a new version with its old text, author and date
   (`restoreRecord`). Without this rule the item stays and its notes go, and nobody is asked. The text is the last one
   before the deletion, also when the other person wrote it.
6. **An equal `rev` can lack its `parent`**, because a public copy has no history (ADR-0028) and a person can open one and
   save it. Then the join takes the parents from the side that has them. Otherwise the old version counts as a second one.
7. **The story joins as the notes do, by the section history.** The key of a section holds the id of its exhibit, and that
   id differs in the two copies. So the sections of "there" get the exhibit id of "here" first.
   A section that shares no version, because a copy has no history, is compared by its content. If a version here has the
   same content, nothing comes. If not, both versions wait for Review, where "Keep both" makes two sections. A section
   that is only on one side stays.
   A section can also be newer in the library than in its history: a page that closes with the cursor in it stores the
   words in `library.json` only. And after a crash the history can be the newer one, because it is written first. No date
   tells which, and the words do not either: an author can go back to words that the history has. So each exhibit in
   `library.json` has a mark, `sectionsFrom`: the versions that were present when its sections were made from the history.
   - The history has no version after the mark, or lacks one that it names: the sections are as new or newer. All that they
     say becomes a version (`catchUp` in `structure-reconcile.ts`), also a sentence, a text or a section that was taken out.
   - The history has a version after the mark, or there is no mark (a library of an older Archie): only words, and a list
     of sections, that the history never had are known to be new. For all else the history stands.

   The mark is written in one change with the sections, and only from a history that says the same. It holds ids of
   versions and no addresses, so a move, a turn and a new address keep it true. The same rule runs when Studio opens an
   exhibit, and there the page then shows what the history has. A saved copy has no mark: when it is written, its history
   first gets what only `library.json` has. So a file from an older Archie can still bring back words that were taken out.
8. **Details: one's own stay, and an empty field takes the colleague's.** This is for title, description, credit, date and
   tags of items, exhibits and the library. A field that somebody emptied on purpose can hold something private. So the
   question counts what it fills, and a closed list names each field of each item. The line after the join counts them
   too, and one Undo takes all back.
   **Where both have something else, one's own is the default, and the person can take the colleague's** (2026-12-29).
   Details have no date, so Archie cannot know who changed what, but the person can: a spreadsheet of corrected titles is
   work that must be able to come. The question shows both values beside each other for each such detail, also for a reading that
   both have. One's own is chosen at first. The person takes the other value for one detail, for each of one kind, or for
   all, in one act. This is a part of the question before the join, so there is one act and one Undo. A taken detail counts
   as a change: when nothing else comes, the join is offered only when something is taken. `planJoin` gets the keys of the
   taken details and stays pure. A list of more than 25 is closed at first, and "Take all" is above it.
9. **A reading comes along by the rule of ADR-0031.** The same name is the same reading.
10. **A join makes nothing public.** An item that one side hides from visitors is hidden after the join, and an item that
    comes keeps its mark. An exhibit that one side took out of the gallery stays out. The question counts the items.
11. **Notes and sections follow a turned picture.** An item says how many quarters it was turned. What comes is turned by
    the difference before it joins. A place that cannot be turned is not guessed: that note stays in the file, and the
    question names it. The next join tries again. The turn itself does not come: an item says how it is turned and not who
    turned it, so the picture here stays as it is, and the question names each item that is turned another way there.
    An item that got another file on one side is the same item, and its places follow in the same way (ADR-0037).
12. **A version that the join makes gets its `rev` from its parents.** So two people who each join the other's copy make
    the same version. ADR-0026 made the ids of a migration in the same way, for the same reason. ADR-0003 refused an id
    from the content, because two edits with equal words are two acts. Here it is one act on the same parents.
13. **A deletion wins over the older words, and the question says it in every order of adding** (2026-12-29). A deletion is a
    version, so it counts also when it comes first and the note itself comes later, in another file. Before this rule that
    note never came, and the question said that nothing was missing. Now it says who deleted the note or the section, whose
    it was and what it said, in three cases: it goes from here; it is deleted there and this library never had it; it is
    in the file and is deleted here. In each case the person can keep it or bring it back. Nothing comes back by itself, because
    a person can have deleted it on purpose. What is kept is a new version after the deletion, with its old text, author and
    date (`restoreRecord`, as in rule 5), so the same deletion does not count a second time. No format changes.
    Two cases are not said: both sides have it deleted, or its only writer deleted it before the file was made. An item, an exhibit and
    a reading keep no sign of a deletion. They cannot be in this state: they come, and the question names them.

14. **What was deleted here and kept there comes back, and the question names it, with "Leave it out"** (2026-12-30). A person who
    keeps a note after a colleague deleted it makes a newer version, so the colleague's next join brings the note back. That is
    right, but it is the colleague's deletion that ends, so the question says it. What is left out gets a new deletion after the
    kept version, so the same file does not ask for it as new again. The file does not say who kept it: the version has the
    author of the words.
15. **"This changes:" is never without a line** (2026-12-30). A join can also bring only history: both wrote the same words, or
    a note was written and deleted there. The question then says that earlier versions come and that nothing on the screen
    changes. The plan counts each change that nothing else tells, so a new kind of change cannot be silent.

**To join the same file again changes nothing.** After A joins B, and B joins A, both have the same versions of every note.
Only the addresses can differ, because each keeps its own.

## What follows

- **The section history settles two libraries as well as Review settles two notes**, after rule 7. Checked with
  `mergeLogs`: a change on one side counts without a question; two changes give two versions; without rule 7 one section
  shows twice, or two equal texts ask for a choice.
- **The three gaps of ticket Archie-7e5b are closed.** Checked in a browser with a note that two copies had changed and
  `importChanges` had joined: a drag of its mark, the Delete key and a bulk removal of its item wrote nothing, and no error
  was thrown. The removal said why. `user-stories-conflict.spec.ts` has the removal of one item.
- **An item that was removed here comes back** when the file still has it. An item has no version, so the join cannot
  know. The question names such items by title when they are few. The same for an exhibit: the library keeps no sign of one
  that was removed. So the question names it when both are copies of one library, and nobody can leave it out there.
- **One's own order stays**, of items and of exhibits. The question says where the other one is different, and the person can
  take it. Then what both have is in the order of the colleague, and what only one's own library has keeps its place.
- **One's own address stays**, and the question says where the other one is different. It cannot be taken there: a new address
  can break links to a website that is published, and Archie says that where a person changes it (ADR-0031).
- **Archie cannot say who changed a detail.** Details and names of readings have no date and no author. The question gives the
  date of the last work on the other copy, which helps with an old one.
- **A turn must not make versions.** It changes the place in every version of a note and keeps each `rev`, as ADR-0031 does
  for an address. Then a note that only the colleague changed meanwhile asks nothing.
- **An emptied field can fill again** (rule 8), for the same reason.
- **The media need no new names.** The file name of an imported picture begins with its item id.
- **The join is written into the present library, and not whole beside it** (ADR-0027 does that for an open). A second
  library is a second copy of every picture, and a join can bring one item to a library of 40 GB. So the media of new items
  are copied first, to places where nothing is. Then one file, `joining.json`, says all else that changes. When it is
  whole, the join counts, and the stores follow, as after a turn (ADR-0033). A page that stops leaves all of the join or
  none of it, and the next start ends it (`stopped-join.ts`). If that start cannot end it, it opens nothing and says why:
  a session on half of a join would write over the other half. That screen tries again, or saves the joined library as one
  file (`stopped-join-copy.ts`), so nobody is locked out.
- **The reader waits for the end of a join**, or of its Undo, as it does for a move and a turn (`whole-library.ts` in the
  viewer): as long as `joining.json` is there and whole, the stores can have a part of it only.
- **Undo writes what was there, by the same way.** It is exact. So it is not offered any more when something in the library,
  or a note, changed since. The question says so before the act and can save a copy of the library first. When the Undo
  ends, the page says that, and names the copy. **A reload ends it too**, and the question says that. What it needs is every
  changed page as it was, and the proof that nothing changed since. To store both, and to drop them at the first change
  in any tab, is a second record with its own stops. The copy of the library does the same for longer.
- **A linked folder gets by name what an Undo takes out of the history.** A save keeps the history of a note that the
  library has not, because that file can be the only good copy (ADR-0029). Here Archie knows that it is not. The rest of
  the proof stays: only a file on the list of own files goes, and only when nobody changed it.
- **The question names what goes and what changes**: each note and section that goes, each section with another text, each
  exhibit that leaves the gallery, and each item that comes without its file. What both changed counts once, for Review.
- **The places of notes come to the address that Studio uses first** (`readThere` in `join-store.ts`), then the ids, then the plan.

## Prior art

- `git merge` stops at "CONFLICT (modify/delete)" and names who deleted the file. Without a change after it, git takes the
  deletion and says nothing, and so did Archie. Rule 13 says it, because here a person did not see the other one's work.
- ARIES (Mohan et al., 1992): each database page has the number of the last log record in it (page LSN), and after a crash
  that number tells if the page or the log is newer. This is the mark of rule 7.
- `git help merge` calls a part "cleanly resolved because both sides changed the same way". That is the last part of rule 4.
- `spine/MERGE-CONTRACT.md` C7 to C12: the union by `rev`, and one person who chooses between two versions.
- `section-versions.ts` and `review-cases.ts`: the choice for a section, with its Undo, and "Keep both".
- `session/session.ts` uses `restoreRecord` (`spine/log.ts`) to bring back a deleted note as a new version.
- `git checkout --ours` and `--theirs` take one side for the paths that a person names, one or all. OpenRefine
  ("Reconciling" in its manual) puts a choice in each cell, and one act matches all cells that a filter shows. The Review window
  (`MergeReview.svelte`) puts two versions beside each other. This is the choice in rule 8.
- Tropy, `src/models/item.js:311-315`, joins items in one database: a field that the first item lacks comes from the others,
  and one that it has stays. This is rule 8. Lines 318-324 keep the photos of all of them. Tropy joins items that a person
  selects. It does not match two libraries, so rules 1 to 3 have no precedent there.

## Rejected

- **Match exhibits by address.** A renamed exhibit would come twice, and two strangers called `letters` would become one.
- **The newest details win.** Details have no date of their own, and clocks differ (ADR-0003).
- **Ask for each item with other details.** A list of 400 questions is not read. So rule 8 asks nothing: without an answer
  one's own stays. A history for details can come later.
- **A choice after the join, as in Review.** It needs a place for the other values until then, and a second Undo.
- **A removed item is removed on both sides.** The file does not say that it was removed. It is only not there.
- **Join two different exhibits into one, or join while both work.** These are other acts.
