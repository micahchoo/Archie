# Test the embed locally

The local recipes exercise the current build against a generated sample library.
The runtime and library use the same origin.
External covers, thumbnails, and media can still require network access.
[EMBED.md](EMBED.md) owns the attribute, target, offline, and iframe reference.

## Prepare the files

Run the generation, build, and sync commands in [the recipe index](README.md#run-the-current-build-locally).
These steps require the installed workspace dependencies.
The local pages load root `dist/`, so a package build alone is insufficient.

## Open the page

From the repository root, start the local server:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open <http://localhost:8000/recipes/try.html>.

1. Check that the gallery shows exhibit cards.
2. Open an exhibit card.
3. Check that its object grid appears.
4. Open an image object.
5. Check that its reader opens.
6. Open a note marker.
7. Check that its note appears.

The available exhibits depend on the generated fixture.
Remote media failures can prevent a sample image from loading.
A visible gallery alone does not prove that object or note navigation works.

## Exercise the variants

The commented examples in [try.html](try.html) provide object, note, offline, and local-drop variants.
Replace the active element with one variant at a time.

| Variant | Current expected behavior |
|---|---|
| `target="#/voynich/o/ex-voynich.o1"` | Opens sample object `ex-voynich.o1`. |
| `target="#/voynich/a/0000000001SEBWXFTSHHP00TVY"` | Opens the matching note in the generated Voynich fixture. |
| Unknown note identifier | Opens the exhibit, with a short message. This fallback is not a successful note arrival. |
| `offline` with the local tree URL | Blocks the URL-based library load and shows an error. Same-origin URLs are also subject to the offline policy. |
| No `src` | Shows the file picker and drop screen. |
| No `src`, with `offline` | Opens a chosen archive and permits its bundled media. External media remains unavailable. |

The generated Voynich manifest carries `archie:logicalId` for the note in this example.
A different archive or fixture can use different identifiers.

For the offline variant, choose a `.archie.zip` that includes its media.
Do not treat a tree served from localhost as an offline archive.
The runtime and imported chunks also need local availability for disconnected use.

For automatic iframe height changes, open <http://localhost:8000/recipes/09-autogrow.html>.
Navigate between the gallery and an exhibit grid.
Check that the iframe height follows the content.
The reader retains the current iframe height.

## Run the automated browser checks

After the generation, build, and sync steps, run:

```bash
node recipes/smoke.mjs
```

[The recipe index](README.md#run-the-browser-checks) says what the script does.
For the behaviour of the element, run the specs `apps/viewer/e2e/element*.spec.ts`.
They use the package bundle, which must match the current source.
A passing local run does not establish cross-browser behavior or CDN release behavior.

## Check a pinned release separately

The CDN examples use `v1.13`, while the local pages use the current build.
For a CDN comparison, use the release script from [EMBED.md](EMBED.md#install).
That section owns the optional SRI hash and its verification scope.
Each build has its own hash.
