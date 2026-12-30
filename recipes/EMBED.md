# Embed reference

`<archie-viewer>` opens an Archie library in a read-only Web Component.
One module script registers the element for the page.
Each element owns its library and navigation state.

This reference describes the release `v1.14`, which the CDN examples name.
[From v1.13 to v1.14](#from-v113-to-v114) lists what differs.
[The recipe index](README.md) provides the current build procedure and runnable examples.

## Install

Add the module script once per page:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/gh/micahchoo/Archie@v1.14/dist/archie-viewer.js"
  crossorigin="anonymous"></script>

<archie-viewer
  src="https://micahchoo.github.io/Archie/viewer/published/"
  style="display:block;height:600px"></archie-viewer>
```

Replace the sample `src` with your published-tree base URL or hosted `.archie.zip` URL.

### What to upload

For visitors, upload the website that Studio makes: publish to GitHub, or export the website folder and upload that. Set `src` to its address.
Such a copy holds only what visitors can see.

To have it in one file, choose **Export…** in Studio, then the `.archie.zip` file for visitors. Its name ends in `-for-visitors`.
It holds the same as the website, but no reader: the code on your page brings one. Upload it, and set `src` to its address.

A working copy is also a `.archie.zip`, but do not upload it. It holds the items that you hide from visitors, the earlier wording of notes, and deleted notes.
A viewer from `v1.5` on does not show hidden items, but anyone who downloads the file has all of it.
Original photos, from before Archie turned them upright, are in neither copy for visitors.

The script URL pins the `v1.14` git tag, so your page keeps that version until you change the URL.
Subresource Integrity (SRI) is optional in these examples.
The script shown here has no `integrity` attribute.

For SRI, add this attribute to that script:

```html
integrity="sha384-iqiUk5ETnWamzgJebMnTcEA4Bzg7MIdgSahalDYIpFs9PZQZT34RNJJE4wQ9qePZ"
```

Keep `crossorigin="anonymous"` with cross-origin SRI.

This SHA-384 matches `dist/archie-viewer.js` from the `v1.14` git tag.
The hash applies to the entry file, not its imported chunks or library data.
Each build has its own hash, so a build of your own needs another one.

For a self-hosted build, deploy all files from `packages/archie-viewer/dist/` together.
The entry module imports the files beside it, the first of them at once and the rest when a visitor needs them.
The [local procedure](README.md#run-the-current-build-locally) copies those files into root `dist/` for the recipes.

## Attributes

[ADR-0021](../docs/adr/0021-archie-viewer-target-contract.md) established `src`, `target`, and `offline` as the original stable attributes.
It permits additive attributes.
The [element](../packages/reader/src/element/archie-viewer.svelte.ts) has eight attributes:

| Attribute | Current behavior |
|---|---|
| `src` | Opens a hosted `.archie.zip` or a published-tree base URL. An absent value shows the local file picker and drop screen. |
| `target` | Opens a native route within the loaded library. A nonempty value takes precedence over `iiif-content`. |
| `offline` | Restricts resources to embedded bytes. See [Offline](#offline) for library-load and media limits. |
| `show-unlisted` | Includes unlisted exhibits in the gallery. Without it, direct targets can still open those exhibits. |
| `iiif-content` | Accepts an encoded IIIF Content State as an alternative to `target`. |
| `whole-page` | For a page that holds only the viewer. The page's address, its title and the browser's Back follow the visitor. |
| `loading` | `lazy` opens the library when the visitor comes near the viewer. Without it, the library opens with the page. From `v1.5` on. |
| `gesture-handling` | Whose the wheel and one finger over a picture are. `cooperative`: they move your page. `greedy`: they move the picture. Without it, the viewer finds out if your page scrolls. From `v1.7` on. |

`offline`, `show-unlisted` and `whole-page` are boolean attributes.
Their presence enables them, including values such as `offline="false"`.
To disable them, remove the attribute.
Use `whole-page` for one viewer on a page, and set it before the library opens. Without it, the viewer never changes your page's address or title. So the browser's Back leaves your page, also from an item: if Back must first go through the exhibit, use an [iframe](#iframe-fallback) with a page that has `whole-page`.

Use `loading="lazy"` for viewers below each other on a long page. Without it, all of them load at once and share the visitor's connection.
Until the visitor comes near, the viewer shows only an **Open this library** button, which the Tab key and a screen reader can reach.
On paper, a viewer that nobody came near shows the address of the library and not its content.
`openFile()` and `openLibraryFs()` open at once. `currentContentState()` starts to open the library, and gives `null` until an item is open.
`loading` does nothing with `whole-page` or without a `src`.

In a page that scrolls, a visitor holds Ctrl or ⌘ with the wheel, or uses two fingers, to move the picture. A short line says so.
A mouse still drags the picture, and the keys and buttons work as before.

A local file opens without a library download.
After the library opens, external media can still require network requests unless `offline` blocks them.
The loader checks the Archie format marker and reports invalid archives or unsupported versions.
A published-tree base URL identifies the directory that contains `exhibits.json`.

## Targets

Set `target` to the native route hash from a Viewer link.
Use the hash beginning with `#/`, not the full page URL.

| Destination | Route form |
|---|---|
| Exhibit | `#/{slug}` |
| Object | `#/{slug}/o/<objectId>` |
| Note | `#/{slug}/a/<logicalId>` |
| Note with an explicit image region | `#/{slug}/a/<logicalId>?xywh=x,y,w,h` |
| Note with an audio or video time | `#/{slug}/a/<logicalId>?t=12.5` |
| One reading over the general notes | `?reading=<readingId>` after an object, note or section |
| Two readings side by side | `?compare=<readingId>,<readingId>` after an object, note or section |
| Narrative section | `#/{slug}/s/<sectionId>` |
| A page of an exhibit | `#/{slug}/items`, `#/{slug}/notes` or `#/{slug}/about` |

```html
<archie-viewer
  src="/apps/viewer/public/published/"
  target="#/voynich/o/ex-voynich.o1"
  style="display:block;height:600px"></archie-viewer>
```

This example uses the local generated sample tree.
For another library, replace both the source URL and the target identifiers.

The viewer matches a note by its annotation ID or published `archie:logicalId`.
It also searches Reading-specific notes and activates the Reading that owns a matching note.
A target can precede the library load, including a local file open.
New navigation cancels pending reader work in the current build.

Missing objects, notes, and sections open the exhibit, with a short message.
A missing exhibit opens the gallery, or the only exhibit of the library.
Without a target, a library with one exhibit opens that exhibit.
An unsupported image region can leave the object view unchanged.
These fallbacks concern unresolved addresses.
When a library, an exhibit, or media does not load, a visitor sees a short notice in its place. The reason is in the browser console.
The notes and the story do not wait for the image or the recording. A visitor can read them while it loads, and also when it does not load.
The viewer scrolls only its own list of notes. It never scrolls your page, also when a link or a search opens a note.

## Size

An open object fits the height that your page gives the element, for example `style="display:block;height:600px"`.
Without a height, an open object is 70% of the window height, and 320 px or more.
A list, such as the gallery, is then as tall as its content.
Where the element is less than 768 px wide, the text is below the image. An open object is then 80% of the window height, and 420 px or more.

## Look

The viewer has its own light ground, colours and text style on every page, also on a dark one.
To change the ground behind the gallery and the items, set `background` on the element. Its ink stays dark.
Its text follows the size that the visitor chose in the browser. The `font-size` of your page does not change it.
The viewer uses the fonts of the visitor's system, and asks no other site for one.
For Archie's own fonts, put the files of [apps/studio/public/fonts](../apps/studio/public/fonts) whose names begin with `source-`, `LARAZ-Regular`, `OFL` and `LICENSE` on your site, with `fonts.css` beside them, and link that file:

```html
<link rel="stylesheet" href="/fonts/fonts.css">
```

A browser then loads only the parts whose letters a page shows. Do not copy `FOPVHS.woff2`, the font of large titles: its licence forbids giving it on. Delete its line from `fonts.css`, and those titles are in LARAZ.

## Offline

In the current build, `offline` permits only `blob:` and `data:` resources.
It suppresses remote covers, thumbnails, primary media, and media inside notes.
It also blocks URL-based library loads, including same-origin HTTP URLs and relative paths.
A locally served tree does not become an offline library through this attribute.

Use the local file picker with a `.archie.zip` that includes its media:

```html
<script type="module" src="/dist/archie-viewer.js"></script>
<archie-viewer offline style="display:block;height:600px"></archie-viewer>
```

The visitor chooses or drops the archive into the element.
Bundled assets become local blob URLs.
Media that only references an external server remains unavailable.
Changing `offline` refreshes the resource view in the current build.

The attribute does not cache missing media or control requests from the surrounding page.
The runtime and its module chunks must also be available locally for disconnected use.
The [resource policy](../packages/reader/src/resource-policy.ts) defines the current restrictions.
The [capability matrix](../docs/CAPABILITIES.md) compares delivery modes and verification limits.

## IIIF Content State

`iiif-content` accepts a base64url-encoded IIIF Content State.
The element resolves its resource IRI against the loaded library.
A nonempty native `target` takes precedence.
Malformed or unmatched Content State values open the gallery.

For an open object with a Canvas IRI, `currentContentState()` returns its encoded Content State.
It returns `null` without an addressable object.
The returned state identifies the whole Canvas, not the live zoom region.

The JavaScript properties `src`, `target`, `offline`, `showUnlisted`, `iiifContent`, and `wholePage` reflect the attributes.
The element also exposes `openFile(blob)` and `openLibraryFs(filesystem)` for JavaScript callers.
The latter accepts an Archie filesystem and checks its format marker.
[The element source](../packages/reader/src/element/archie-viewer.svelte.ts) defines their signatures.
The module exports `ArchieViewerElement` and `defineArchieViewer(tag)`, which registers the element under another name.

## Iframe fallback

Some CMS configurations remove scripts or custom elements from page content.
If your host permits iframes, host an HTML page that contains the module script and viewer element.
Then embed that page:

```html
<iframe
  src="https://yourmuseum.org/embed-codex.html"
  style="width:100%;height:600px;border:0"
  loading="lazy"
  title="Codex — Archie viewer"></iframe>
```

Replace the iframe URL with your hosted page.
Use a fixed height for a host that cannot run a parent-page script.
Host permissions and framing policies determine whether the iframe can load.

### Auto-grow the iframe to its content

The element posts `archie-embed:height` messages to its parent frame.
For a parent page that permits scripts, add this listener:

```html
<script>
  addEventListener("message", (e) => {
    if (e.data?.type !== "archie-embed:height") return;
    const h = Number(e.data.height);
    if (!Number.isFinite(h) || h < 0 || h > 16000) return;
    for (const f of document.querySelectorAll("iframe")) {
      if (f.contentWindow === e.source) {
        f.style.height = h + "px";
        break;
      }
    }
  });
</script>
```

The listener matches each message to its iframe window and limits the accepted height.
Automatic height changes apply to gallery and exhibit grids.
The reader keeps the current iframe height to avoid a resize loop.
A direct reader link therefore needs a suitable initial height.
[09-autogrow.html](09-autogrow.html) demonstrates this behavior with the local build.

## Hosting requirements

For public deployment, use HTTPS for the page, runtime, library, and media.
An HTTPS page cannot load blocked HTTP resources as mixed content.
Cross-origin library reads require CORS headers from the archive or published-tree server.
Same-origin reads do not require CORS permission.

If the host page has a Content Security Policy, it needs these sources for a library in an `.archie.zip`:

```text
script-src https://cdn.jsdelivr.net; connect-src https://your-files.example; img-src blob:; media-src blob:
```

The files inside the zip reach the page as `blob:`. For a published tree, name its site in `img-src` and `media-src` too.
Also name each server that holds an item outside the library, such as an IIIF server: in `connect-src` and `img-src`.
When the policy keeps something out, the viewer says which source is missing.
An iframe also requires the parent and embedded page to permit that framing arrangement.

## From v1.13 to v1.14

A page that names `v1.13` stays as it is. When you change the URL to `v1.14`, the attributes, target routes, methods and height messages work as before.
One thing differs:

- "Share" gives no link for a library that the visitor opened from a file, because the link would open it for nobody else. A line there says to send the file itself.

## From v1.12 to v1.13

A page that names `v1.12` stays as it is. When you change the URL to `v1.13`, the attributes, target routes, methods and height messages work as before.
These things differ:

- Item cards, found notes and the steps between items are links, so a visitor can open them in another tab.
- "Share" also gives BibTeX, and the address of the IIIF manifest if the library has a web address.
- "About" gives the licence of the library if the exhibit names none, and the date of the last publication.
- The search offers a shorter word if that finds more.
- "Back" from a note leads to the sentence with the link.
- Some words changed: "All items" and "Search notes", for example. A script or a test that finds a button by its words needs the new ones.

## From v1.11 to v1.12

A page that names `v1.11` stays as it is. When you change the URL to `v1.12`, the attributes, target routes, methods and height messages work as before.
These things differ:

- A library that this version of Archie saved for its author ("Save to disk", "A backup", a working copy) does not open from a server, and the viewer says so: it can have hidden items. Use a file or a site from "Export…". Files from an earlier Archie open as before.
- An item whose notes are all of one reading shows them at once.
- The search finds Arabic, Persian and Urdu words however they were typed, and the digits of every script.
- The texts of an exhibit have its language for a screen reader, if its details name one.
- A numbered list with empty lines between its points counts on.

## From v1.10 to v1.11

A page that names `v1.10` stays as it is. When you change the URL to `v1.11`, the attributes, target routes, methods and height messages work as before.
These things differ:

- Your page prints with all the words of a story, of an item's notes and of a text page, also when the viewer has a fixed height. Where your page cuts the viewer off, the paper has the address of the exhibit.
- "Share" gives a link that opens, if this version of Archie made the site.
- Page Down and Page Up go through a story section by section, after the visitor has clicked in the viewer. A hand-held presenter sends these keys. Before that click they scroll your page.
- Without a network, "Try again" keeps your page and the place of the visitor. A map says it too, and loads when the network is back.
- A map says what is in view, such as "Zoom: city", and not a number.
- The card of an exhibit has the picture that the author chose as its cover.

## From v1.9 to v1.10

A page that names `v1.9` stays as it is. When you change the URL to `v1.10`, the attributes, target routes, methods and height messages work as before.
These things differ:

- The search of a library also finds an item or an exhibit by its credit, if this version of Archie made the file or the site.
- After a card, a link, a search result or Back, the keyboard and a screen reader continue at the name of the new place. A page that begins with the viewer keeps its own focus.
- With `whole-page`, Ctrl+P waits for the pictures of a story, says so, and offers "Print now".

## From v1.8 to v1.9

A page that names `v1.8` stays as it is. When you change the URL to `v1.9`, the attributes, target routes, methods and height messages work as before.
These things differ:

- When a phone turns, or your page gives the viewer another width, the open section and the open note stay.
- A section that was made from an outline shows its part of the picture, not the whole picture.
- A picture in a note stands where its author put it, not after the words.
- A description, a credit or a fact that came from a museum as HTML shows its words and links, not the HTML.

## From v1.7 to v1.8

A page that names `v1.7` stays as it is. When you change the URL to `v1.8`, the attributes, target routes, methods and height messages work as before.
These things differ:

- A section or a note about a moment of a recording pauses at the end of that moment, and shows both times. Play goes on from there. A line of the captions plays on.
- The buttons for next and previous stay in their place when the text scrolls.
- At the end of an exhibit's text, the wheel moves your page at once.
- Each row of notes below a recording is whole.
- With `whole-page`, the Notes page has the whole of each note on paper, and a story has a picture for each section.

## From v1.5 to v1.7

A page that names `v1.5` stays as it is. When you change the URL to `v1.7`, the attributes, target routes, methods and height messages work as before.
These things differ:

- In a page that scrolls, the wheel and one finger move the page, not the picture. If the picture must have them, set `gesture-handling="greedy"`. See [Attributes](#attributes).
- A library with one exhibit opens that exhibit, not a list with one card.
- A link keeps the reading, or the two readings, that the sender chose. See [Targets](#targets).
- When your page or the library's server keeps the files out, the viewer names the rule that does it. Without a network, it says so.
- On paper, the marks stand on the same part of the picture as on the screen.
- A search tells how much it found, also to a screen reader.
- The two zoom buttons are there on a phone too.
- A shape or a place in percent from another program stands where its file says. This is in `v1.6` too.

## From v1.4 to v1.5

A page that names `v1.4` stays as it is. When you change the URL to `v1.5`, the attributes, target routes, methods and height messages work as before.
These things differ:

- `loading="lazy"` is new: the viewer opens its library when the visitor comes near. See [Attributes](#attributes).
- An item that its author hides from visitors is not shown, also when the library file still has it.
- The search of a library also reads its stories, readings and the details of its exhibits. A search for "Lodz" finds "Łódź".
- A link to a moment in a recording opens at that moment.
- Buttons for closer and farther are beside the zoom.
- A part of a library that was lost on the way is asked for once more.
- A zip file that has entries for its folders opens without a false warning.

## From v1.3 to v1.4

A page that names `v1.3` stays as it is. When you change the URL to `v1.4`, the attributes, target routes, methods and height messages work as before.
These things differ:

- A map shows the credit of its maker, such as "© OpenStreetMap contributors", in its lower left corner.
- A link to a place in the same library opens in the viewer, also when the author wrote it with the address of another copy.
- A search finds the words in any order, and shows close matches when nothing has the words as they were typed.
- Titles, summaries and details keep the line ends that the author gave them.
- The page moves less while the library loads.

## From v1.2 to v1.3

A page that names `v1.2` stays as it is: a release on the CDN does not change.
When you change the URL to `v1.3`, the attributes, target routes, methods and height messages work as before.
These things differ:

- The viewer is the one that the Archie Viewer and published sites have, with pages for the story, items, notes and details of an exhibit.
- The gallery loads about 91 KB of code in place of 39 KB. With an open picture it is about the same as before.
- The `font-size` of your `html` element no longer changes the size of the viewer's text.
- A viewer in a narrow column has the layout for a phone, also in a wide window.
- The module no longer exports functions that this reference did not name, such as `openObject`. Use the methods of the element.
- The first visit is faster: the viewer asks for its code at once, not step by step.
- A script that reads the viewer's `shadowRoot` finds other elements there.
