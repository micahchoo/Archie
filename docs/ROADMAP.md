# Roadmap: scale, citation across exhibits, media, archives, classroom

Written 2026-09-27. Each track names what already exists, what is missing, its phases, and the
first failing test. Build a phase only after the phase before it passes.

Most of the hard parts exist already. This work connects parts that ship but do not meet.

| Track | Already in the code | The gap |
| --- | --- | --- |
| 1. Scale | DZI slicer in workers (`apps/studio/src/dzi-slicer.ts`), `images.json` (`iiif/image-index.ts`), per-exhibit MiniSearch (`packages/reader/src/lib/search-index.ts`) | No library-wide search; no measured limit for image size or library size |
| 3. Cross-exhibit citation | Content State codec (`url/deeplink.ts`), `iiif-content` on the embed, `#note-<id>@v<n>` anchors, `citation_*` tags | A note cannot point at a region in someone else's exhibit |
| 5. More media | Image, sound, video; a Manifest imports as an Exhibit, one canvas per Object | No paged Object, no synced comparison, no text or 3D |
| 6. Archives | BagIt export (`publish/bag.ts`), fixity, CITATION tags | No deposit to Zenodo or the Internet Archive; no DOI written back |
| 7. Classroom | Pull-merge probe (`scripts/probe/pull-merge.mjs`), `mergeLogs`, display-name identity, `collab-attribution.ts` | No dialog to pull a URL; no assignment shape |

## Track 1 — Scale

Target: a library of 10,000 Objects and 50,000 notes. Search from the landing page. No server.

**Phase 1.1 — Measure before building.** Extend `.github/workflows/scale-check.yml` from 70
Objects to 1,000 and 10,000 synthetic Objects. Record publish time, Studio heap
(`scripts/perf/heaprun.mjs`), and Viewer arrival bytes. The results decide the order of the
phases below. Without them, each phase is a guess.

**Phase 1.2 — Library-wide search.** Bake a search index at publish time, beside `images.json`.
Shard it by the first two letters of each term, so that the reader fetches only the shards
a query needs. Prior art: Pagefind shards its index the same way. `docs/research/prior-art/11-search-discovery.md`
covers the options.
- First test: publish two exhibits, then search for a word that only the second contains.
  The Viewer landing must find it after one shard fetch, and must not fetch any manifest.

**Phase 1.3 — Very large images.** A browser canvas has a maximum size (about 16.7 million
pixels in Safari, about 268 million in Chromium). Measure the real limit in Phase 1.1. Tile the image in strips, so that a full frame is never
decoded. On the desktop, send the job to a native Rust sidecar that uses libvips.
ADR-0004 rejected vips in the browser only.
- First test: a 30,000 x 20,000 px JPEG must publish without an error and must deep-zoom to level 0.

**Phase 1.4 — Studio memory.** Keep the Object list virtual, and load heads only for the
exhibit that is open. Use the numbers from Phase 1.1 to find the first limit.

## Track 3 — Exhibits that cite each other

Target: a note in exhibit A links to a region, moment or note version in exhibit B,
published by someone else. The link survives edits and republishes of B.

**Phase 3.1 — An outgoing link type.** Extend `link/link.ts` with an external reference: the
URL of B plus a Content State. Show it in the note as a card: B's thumbnail crop, title and
version. At publish time, fetch B once and store a snapshot of the crop and title. The link
must still show something useful when B goes offline.
- First test: publish B, cite a region of B from A, delete B. A's static page still shows
  the stored crop and title, and marks the link as unreachable.

**Phase 3.2 — Pin to a version.** An external link stores `@v<n>` by default. The reader sees
"B changed since this citation" when B's head version is higher. The anchors already exist.

**Phase 3.3 — Backlinks without a server.** B cannot know who cites it. A publishes a
`cites.json`. B's author pastes A's URL into Studio ("Show who cites me"), and B's next
publish lists the backlink. Prior art: Webmention does this with a server. This version
uses a pull instead.

**Phase 3.4 — Interop.** Paste a Content State from Mirador or Universal Viewer, and it
becomes an external link. The codec already decodes it.

## Track 5 — More media

Build in this order. Each medium is useful on its own.

**Phase 5.1 — Paged Objects (books, letters, scrapbooks).** An Object gets an ordered list of
canvases and a page turner. IIIF already models this as a Manifest with `behavior: paged`.
Today, import splits it into many Objects. Notes attach to one canvas, so ADR-0006
selectors need a canvas id. Write an ADR first: this changes the data model, and it is
hard to reverse.
- First test: import a paged Manifest. It becomes one Object with N canvases. A note on
  page 3 round-trips through publish and opens on page 3.

**Phase 5.2 — Synced comparison.** Show two Objects side by side, with pan and zoom locked
together: two editions, before and after a restoration, a map and a photograph.
This is a reading mode, not a new medium, so it belongs in the Viewer shell (ADR-0008).

**Phase 5.3 — Text.** Plain text and TEI as an Object. A note targets a character range with
a W3C `TextQuoteSelector`. The WADM types already allow it.

**Phase 5.4 — 3D.** Last, because it costs the most and has the fewest users. Use
`<model-viewer>` for glTF, and target a point and camera pose. IIIF 3D is still a draft.
Wait for it or follow it closely.

## Track 6 — Archives that last

Target: one action puts a published exhibit in a repository that gives it a DOI, and the
next publish shows that DOI.

**Phase 6.1 — Zenodo deposit.** On the desktop, the user authorizes once with a personal
token, stored in the OS keyring like the GitHub token (`src-tauri/src/github/keyring.rs`).
Upload the BagIt zip from `bag.ts`, with `zenodo.json` made from the Dublin Core metadata.
Store the returned concept DOI and version DOI. The browser Studio exports the bag and the
metadata file for a manual upload.
- First test: against the Zenodo sandbox, a deposit returns a DOI, and the metadata that
  Zenodo shows matches the exhibit's Dublin Core fields.

**Phase 6.2 — Write the DOI back.** The next publish writes the DOI into `citation_doi`,
CITATION.cff and the JSON-LD. Each republish becomes a new Zenodo version under the same
concept DOI. This is the concept and version split that the note anchors already use.

**Phase 6.3 — The Internet Archive.** Use the S3-like IA API with the same bag. It gives no
DOI, but it gives a second copy at a second institution.

**Phase 6.4 — Self-check.** Add "Verify this copy" to the Viewer: it reads the fixity
manifest and hashes the files. A reader in 2050 can then prove that the copy is intact.

Hard line: Archie formats and stores identifiers. It never mints or resolves them.

## Track 7 — Classroom mode

Target: a teacher shares an exhibit. Each student adds a Reading and publishes it.
The teacher pastes the URLs and sees every Reading together, with each author named.

**Phase 7.1 — Run the pull-merge probe to a verdict.**
`apps/viewer/node_modules/.bin/vite-node scripts/probe/pull-merge.mjs`. Pass 2 must show at
least one note that is not identical. If it fails, stop and fix the read path first.

**Phase 7.2 — "Pull from a URL" in Studio.** Open a published URL through `HttpFilesystem`,
read its annotation log, and send it to the existing `MergeReview`. CORS is the one
external risk: GitHub Pages allows it, most other static hosts do not. The desktop app
avoids CORS through the native HTTP bridge. Tell the browser user which hosts work.
- First test: in the e2e suite, pull a second published tree into Studio. The merge review
  lists the remote's new note, and accepting it adds the note with the remote author's name.

**Phase 7.3 — Assignments.** An assignment is an exhibit plus a prompt and a Reading
template. "Start this assignment" makes a copy with the student's name as the identity.
A student with no GitHub account submits a `.archie.zip`. The parked batch-zip import
(Archie-f1e2) becomes the fallback path, not the main one.

**Phase 7.4 — The teacher's view.** Show all the Readings over one Object, filtered by
author, with a count per student. Comments from the teacher go back as a Reading of their
own. The student pulls it the same way (Phase 7.2), so the loop needs no server.

Attribution is only as strong as the display name. That is acceptable in a classroom. It is
not acceptable for a published citation, so Track 3 must never claim a verified author.

## Order

1. **7.1, 7.2.** One working day to a verdict, then a dialog over code that exists.
2. **1.1.** The measurements pick the rest of Track 1.
3. **6.1, 6.2.** The bag exists. The deposit is the only new part.
4. **3.1, 3.2.** These depend on 7.2's cross-origin read path.
5. **5.1.** Write the ADR first.
6. Then the rest, in the order that the Track 1 numbers and your users suggest.
