# Archie — Ubiquitous Language

## Core nouns

- **Library** — everything a user has: all exhibits, bound to browser storage or a folder.
- **Exhibit** — a curated set of media objects with a reading order and an optional narrative. Identified by a stable **slug**.
- **Object** — one media item (image, map, AV) inside an exhibit. Identified by a stable object id. Objects are exhibit-nested (ADR-0001).
  A visitor reads **item**.
- **Page** — a part of an exhibit that a visitor can go to by a link in the bar: **Items** (what is in the exhibit),
  **Notes** (all its notes in one list), **Narrative** (its sections, in order) and **About** (its description, credit,
  rights and facts). A page with nothing on it is not shown. An open item is not a page: it opens from one, and leads
  back to it.
- **Panel** — the one column beside a picture or a recording, with its notes and then its facts, or with the sections
  of the narrative. An open note is read there.
- **Section** — one step of the narrative: a title, a text and what it shows. In a search, **Sections** and **Readings** are
  two groups, because a reading has a text of its own. Not "texts".
- **Tag** — a word that notes, items and exhibits share. On an item or an exhibit it is the Dublin Core field
  `dcterms:subject`, and people read **Tags** everywhere in Archie. The IIIF manifest says "Subject", because other programs
  know that word.
- **All items** — the items of all exhibits on one page, pictures or not. Not "all images".
- **Search** — a search says what it looks in. The one of the library looks in everything. In an exhibit, **Search notes**
  and **Search items** look only there.

## Persistence

- **Safety state** — the single user-facing answer to "will my work survive?":
  Saved · Saving… · Action needed · Failed (precedence: Failed > Action needed >
  Saving > Saved). It reports the *whole* pipeline (edits into the working store
  AND the mirror to the bound disk location); "Saved" is claimed only when both
  are clean. Shown identically at every place, with the place where the work is
  ("Only in this browser, not in a file"). It is text, never a control. When the person owes an act, a button
  beside it names that act.
  While a library that has a file has changes that the file has not, the browser also asks before the page goes: only for a
  change of this visit that no saved copy of the whole library has, and never for a linked folder or for a library without a file.
- **Save problem** — why a save failed and what to do, in one band above every
  place while it lasts. It is the only message about that failure, and its
  **Try again** writes the same thing again. A file that an import could not store
  is not one: nothing is at risk, and the import's own message tells it.
- **Words in a field** — text that is typed and is no edit yet: a field becomes one edit
  when the person leaves it. Until then the words are in `typing.json`, in this browser's
  library only, and the status says *Not saved yet* when they are not. The next start gives
  them back as one edit, or shows them when their place is gone. They are never in a copy.
- **Binding** — where the library lives on disk: `unbound` (browser storage
  only), `folder` (auto-mirrored as you work), or `file` (mirrored on explicit
  flush). Binding kind determines whether the mirror stage can auto-complete.
  A folder's mirror stops, and is then *Action needed*, while the browser gives
  no access to the folder or the folder may hold someone else's changes.
- The word **"Save"** names exactly one act: completing whatever pipeline stage
  cannot auto-complete (flushing a stale file binding, first-binding an
  unbound library, or writing a folder whose mirror stopped). Routine
  persistence is autosave and is never called "Save."
  An unbound library with real user work is *Action needed*, never an error.
  A flush request (⌘S) while everything is clean performs no write and briefly
  affirms *Saved* — the reflex is honored, never punished.

## Surfaces

- **Scrimmed surface** — a dialog or drawer that dims and locks the screen
  behind it. **The single-scrim invariant:** at most one may exist at a time;
  opening one from inside another *replaces* it (in-surface back affordance if
  the flow is nested). Drawers are scrimmed surfaces — the distinction from
  dialogs is presentational, never semantic.
- **Floater** — an unscrimmed element over a still-usable page (note popover,
  readings control, toasts, the safety indicator). Floaters never lock anything.
- **Dismissal contract** — Esc closes the topmost floater, else the one scrimmed
  surface; scrim-click = Esc; a scrimmed surface traps focus and returns it to
  its opener on close. There are no close-confirmation guards — autosave makes
  dismissal lossless. (A destructive *act* offers Undo. Deleting exhibits asks first as well, in a dialog.)
  Toasts expire on their own; banners are page content — neither is a dismissal
  target.

## Navigation

- **Place** — a user's addressable position in Studio: the library, an exhibit's
  overview, its notes, its narrative (or one section of it), its facts (the About
  page), or one object's editor. A place is
  named by at most (exhibit slug, object id or section id). The hierarchy is strict:
  every exhibit has a reachable Overview regardless of object count — no level is ever skipped. Places are *personal* — a place URL carries no library content and
  is only meaningful on the machine/profile that holds the library. Sharing is
  the published viewer's concern, never a Studio URL's.
- **Transient screen state** — what a user was *just doing* on a screen: search
  text, scroll, canvas pan/zoom, selection mode. Never part of a place;
  remembered best-effort within a session so returning to a place restores the
  screen, but reset by a fresh load.
- **View preference** — how a user *likes to look at things*: the
  Grid/List mode and grid density (one choice for the library and the overview), the library's Exhibits/All-images lens and sort. Persists across
  sessions (last choice = new default); still never part of a place. (Amends the
  original transient definition, which lumped view toggles in with transients.) Deeper UI state (selected
  note, open panel) is likewise not part of a place.
- A place that no longer resolves (removed object, removed exhibit, different
  library bound) degrades to its **nearest surviving ancestor** — object →
  overview → library — with a notice naming what wasn't found; never an error
  dead-end.
- **Modals and drawers are not places** — none has an address, and Forward or a
  reload opens none. But **Back closes what lies on top** before it leaves the
  page: a scrimmed surface, a part that covers the page on a small screen, and on
  a touch screen a floater that Esc closes. It does what Esc does, except where
  that would stop an act or lose what a person chose: then the surface stays, or
  asks. (`back-step.ts`)

## Ingest

- **Collection unpacking** — a pasted IIIF Collection is *unpacked* into
  Exhibits (one per member Manifest, in collection order, nested collections
  flattened); a Collection is never a thing inside Archie. The Library remains
  the only grouping, and it stays flat. Sub-collection names survive only as
  searchable provenance on each unpacked exhibit, never as structure.
- **Import batch** — the set of exhibits one unpacking created, remembered just
  long enough to be undone as one act. Undo of a batch is removal, not rollback:
  a cancelled or partial import keeps what was committed.
