# ADR-0021 — `<archie-viewer>` target contract: full cite-ladder address + degrade-upward

**Status:** accepted (2026-06-21, grill — user-gated)

## Context

`<archie-viewer>` (ADR-0019) loads a Library (a `.archie.zip` or a hosted tree) and may open to a
specific location. The cite-target ladder (CONTEXT §244) has five rungs — Exhibit / Object / Note /
sub-region (`xywh`) / Section. The embedder needs a way to say "open here," and the moment a curator
pastes the attribute into real pages it is frozen (annomea shipped an inconsistent element name +
attribute set — its `EMBED-AUDIT.md`). A deep-link verification (2026-06-21, `deeplink-verify`)
mapped what the current viewer already does vs what is new.

## Decision

`<archie-viewer>` accepts three attributes:

- **`src`** — a hosted `.archie.zip` URL *or* a published-tree base URL; absent → the local drop
  screen. (Cross-origin requires CORS + HTTPS; remote-zip reuses `openLibraryFromSrc`, remote-tree
  generalizes the hosted-mode fetch to an arbitrary base.)
- **`target`** — a **native-route address** carrying the **full cite ladder**: Exhibit `#/{slug}`,
  Object `#/{slug}/o/<id>`, Note `#/{slug}/a/<id>`, region `?xywh=`, **Section `#/{slug}/s/<id>`
  (NEW route grammar)**. It is the same string the viewer shows in its address bar, so a curator
  copies it verbatim. (IIIF Content State `iiif-content` MAY be accepted later for cross-viewer
  interop — the codec already exists in `@render/core` `deeplink.ts` — but the native route is the
  primary contract.)
- **`offline`** — block remote tile/media fetch (network-egress mitigation, ADR-0020 hardening).

A **target that cannot be resolved DEGRADES UPWARD**, never errors: missing note → its exhibit;
missing region → the whole object; out-of-range section → nearest valid section; missing exhibit →
the library Gallery (or the lone exhibit if the library has one). No blank/error screen.

**Amendment (2026-12-28): the pages of an exhibit have addresses.** `#/{slug}/items`, `#/{slug}/notes`,
`#/{slug}/narrative` and `#/{slug}/about`. The page
that leads (ADR-0016) keeps the short address `#/{slug}`, so `/items` is written only where a narrative leads, and
`/narrative` is read and never written. Every address above stays valid. A page is a word without a `/` after it, and the
rungs `o`, `a` and `s` always have an id after them, so the two cannot be confused. A page that the exhibit does not have
degrades to the one that leads.

**Amendment (2026-12-28): `whole-page`.** A page that holds only the viewer sets it, and then the page's address, title and
Back follow the visitor. `viewer.html` of a published site has it, and so does the one-file export. See ADR-0019, "One reader".

**Amendment (2026-12-29): a comparison has an address.** `?compare=<readingId>,<readingId>` after an object, a note or a
section opens the two readings side by side (ADR-0007). It is a parameter beside `xywh` and `t`, as Media Fragments URI 1.0
(6.2.1) tells a reader to ignore a name that it does not know: an older reader opens the same place without the
comparison. When one of the two readings is not in the exhibit, this one does the same. `?reading=<readingId>` does the
same for the one reading that is chosen. It is not written beside a comparison, or for a note of that reading.

**Amendment (2026-12-28): `loading="lazy"`.** The library opens when the visitor comes near. The word and the default are
those of `<img>` and `<iframe>`: without it nothing changes. `<model-viewer>` waits by default, but a gallery has words to
read, print and reach with the keyboard, so a page must ask for the wait.

**Amendment (2026-12-29): the only exhibit opens at once.** Without a target, a library with one listed exhibit opens that
exhibit, in an embed, on a site and in the one-file export. Until now this held only for a library without a name, and
Archie gives each one a name. The exhibit's address takes the place of the library's, so Back leaves the page and does not
stop at a list with one card. The library's own page stays one step up when it has something to read there: a name that
somebody gave it, a summary, a credit or details. An exhibit that is not listed does not count, and does not open by itself.

**Amendment (2026-12-29): `gesture-handling`.** In a page that scrolls, the wheel and one finger over a picture move the
page. With Ctrl or ⌘ the wheel moves the picture, and so do two fingers. This is Google Maps' `gestureHandling:
"cooperative"`, and the name and the words are Google's. `cooperative` and `greedy` say it outright. Without the
attribute the reader finds it out, as `"auto"` does: in an `<iframe>`, and where the page around it has more to scroll to
than its margins, the page has the gestures. In full screen, in a layer over the page and in the reader's own window the
picture has them. An `<iframe>` cannot see the page around it, so there it is always the page.

## Consequences

- The attribute names + route grammar are a frozen public API once embedders use them (the
  hard-to-reverse part). `src` / `target` / `offline` are the whole surface; adding is allowed,
  renaming/removing is not.
- **Reused free** (deeplink-verify): a note deep-link auto-activates the note's Reading so its marker
  shows (`ExhibitView.arriveAtNote` → `locate`); a deep-link into a narrative exhibit
  lands at the target, not a forced section-1 intro; "target set before the zip loads" works for the
  `src=` path; 4 of 5 route rungs already parse.
- **New work the contract implies** (full list in `docs/plans/EMBED-VIEWER-IMPLEMENTATION-STRATEGY.md`):
  the Section route grammar; widen the route→reader seam (it drops `xywh`/`t=`/section today);
  slug-level degrade-upward (a missing exhibit currently throws a full-screen error — only the note
  rung degrades today); region out-of-bounds clamp; AV `t=` seek-paused-at-offset (must NOT reuse the
  play-coupled `seekTo`, §142); and fix the §258 duplicate-logicalId seed bug (mis-routes note
  deep-links across exhibits).
- The `target`-before-`src` (drop-screen) case needs an explicit pending-target state for the
  attribute-driven element (today it works only incidentally via module-level route state).

## Alternatives rejected

- **Typed attributes** (`exhibit=` `object=` `note=` `section=`): more readable but a larger frozen
  surface for no new capability — the native route already addresses every rung.
- **IIIF Content State as the *primary* target:** deferred to an additive interop layer; the native
  route is free (already in the address bar) and covers the full ladder.
- **Error on not-found:** rejected — a hand-editable format guarantees target drift; degrade-upward is
  the only humane behavior.
