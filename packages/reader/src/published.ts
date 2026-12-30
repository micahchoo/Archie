// Read a Library/exhibit for the Viewer. TWO data sources behind ONE API (ADR-0008 / ADR-0010):
//  - HOSTED: fetch the published static tree over HTTP — the real deployed-consumer path
//    (`scripts/gen-published.mts` writes the tree to public/published/; a third party hitting the
//    GH-Pages site does exactly this).
//  - PORTABLE: read an opened `.archie.zip` (a `ZipFilesystem`) in-browser, embedded media → blob
//    URLs — entered via `openLibraryFromFile` or a `?src=` that names one. The read itself is core's `loadPortableExhibit`
//    (ADR-0010 seam). Both sources return the SAME shapes, so ViewerShell/ExhibitView are source-agnostic.
import {
  mapLimit,
  loadPortableExhibit, loadPortableGallery, readExhibitTree,
  // Untrusted-archive open seam: caps and marker validation live in core; compose them, never
  // redefine here (ISSUES.md Issue 5).
  openArchieLibrary, openArchieLibraryFromUrl, SRC_MAX_BYTES, openedSource, shownSource, assertArchieTreeMarker,
  migratingJsonSource, refuseSaved, validateArchieMarker,
  // Tree half of the same seam: absent-vs-failed, name containment and the byte cap live in core.
  httpJsonSource, fetchZipBytesIfAny,
  // V7/V11: ONE rule for resolving a tree-relative asset ref against its library base.
  assetUrlAgainst, mapObjectAssets, mimeFromName, canvasIdFor, placeInLibrary,
  asSearchFile, SEARCH_FILE, type SearchFile, whyNotLoaded,
  type ArchieMarker, type ExhibitsJson, type Filesystem, type MemoryFilesystem, type JsonSource, type PortableExhibit, type PortableLoad, type ImageIndex, type NoteTransform,
} from "@render/core";
import { mergeImageIndex } from "./gallery-view.js";
import { lesser, wordsIn, type LibraryWords } from "./library-search.js";

/** Copies that Archie made before 2026-12-29 lead to this address from every link in their texts, wherever the copy is.
 *  Not from archie.config.json: that says where Archie is now, and those copies keep the old address when it moves. */
const OLD_COPIES_VIEWER = "https://micahchoo.github.io/Archie/viewer/";

/** This browser's own Studio library, as an in-memory published tree. */
export type LiveTree = { fs: MemoryFilesystem; slugs: ReadonlySet<string>; store: string | null };

export type KeptIn = "browser" | "computer";

/** What a site gives the reader that is its own page. A reader in someone else's page gets none of it: without a
 *  `?src=` it has no library, and it looks for none. */
export interface HomeLibrary {
  /** Where the site serves its own published tree. */
  tree: string;
  /** The address that this tree was published for. */
  base: string;
  /** Where Studio keeps its library: in the browser, or in the desktop app's folder. */
  readonly keptIn?: KeptIn;
  /** The Studio library of this browser. Null when there is none; throws when it cannot be read, and a
   *  StudioHasToFinishError when Studio must end a change first. */
  readLiveTree(): Promise<LiveTree | null>;
}

/** Studio runs a change of this browser's library, or was closed in the middle of one. Only Studio can end it. */
export class StudioHasToFinishError extends Error {
  override name = "StudioHasToFinishError";
  constructor(/** The address of Studio. */ readonly studio: string) { super("A change in Studio has not finished. Open Studio, and it finishes the change."); }
}

/** The exhibit data components consume — UNIFIED with core's portable shape (ADR-0010) so the two
 *  read paths can never drift. (Was a duplicate interface; now one source of truth.) */
export type PublishedExhibit = PortableExhibit;

// Archie-f34b: a gallery cover and a wall picture are TREE-RELATIVE refs (`{slug}/assets-thumb/{name}`).
// The tree of an opened zip and the live tree are in memory, and no server hosts them, so each ref becomes
// a blob URL before the gallery sees it. `publishedAssetUrl` would look for the file on this site.
//
// To make a URL reads nothing; an <img> reads its picture when it loads it. That is why this is a plain
// cache rather than the observer-bounded pattern Studio's GalleryThumb needs.
type PictureUrls = Map<string, string>;

function revokePictures(urls: PictureUrls): void {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}
/**
 * A usable `src` for a tree-relative ref into an in-memory tree: mint (and cache) a blob URL for the
 * file. An ABSOLUTE ref of any kind — scheme, protocol-relative, or root-absolute — is returned
 * untouched, because a remote IIIF cover needs no help and a root-absolute path is already servable.
 * `undefined` when the bytes aren't in the tree, so the caller's own fallback still fires.
 *
 * Exported with the tree as an argument so the rule is testable against a MemoryFilesystem
 * (live-thumbnails.test.ts); live-source.test.ts covers the end-to-end path.
 */
export async function treeAssetBlobUrl(
  fs: Filesystem | null,
  ref: string | undefined,
  cache: Map<string, string>,
): Promise<string | undefined> {
  if (!ref || !fs || /^([a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(ref)) return ref; // absolute → as-is
  const hit = cache.get(ref);
  if (hit) return hit;
  try {
    const parts = ref.split("/");
    let dir = await fs.root();
    for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectory(parts[i]!);
    const name = parts[parts.length - 1]!;
    const file = await (await dir.getFile(name)).getFile();
    const url = URL.createObjectURL(file.slice(0, file.size, mimeFromName(name))); // an <img> needs the type of an SVG
    cache.set(ref, url);
    return url;
  } catch {
    return undefined; // absent in the live tree — let the caller's own fallback fire
  }
}
/** The gallery of an in-memory tree, with covers that load. A cover that is not in the tree is left out. */
async function loadTreeGallery(fs: Filesystem, urls: PictureUrls): Promise<ExhibitsJson> {
  const gallery = await loadPortableGallery(fs);
  const exhibits = await Promise.all(gallery.exhibits.map(async ({ cover: ref, ...card }) => {
    const cover = await treeAssetBlobUrl(fs, ref, urls);
    return cover === undefined ? card : { ...card, cover };
  }));
  return { ...gallery, exhibits };
}
/** The image index of an in-memory tree, with pictures that load. Null when the tree has none. */
async function loadTreeImageIndex(fs: Filesystem, urls: PictureUrls): Promise<ImageIndex | null> {
  const index = await (await openedSource(fs)).getOptional<ImageIndex>("images.json");
  // A few at a time: a visitor who came for one exhibit is waiting for that, and a library can have thousands of pictures.
  return index && { images: await mapLimit(index.images, 4, async (image) => {
    const thumbnail = await treeAssetBlobUrl(fs, image.thumbnail, urls);
    return thumbnail === undefined ? image : { ...image, thumbnail };
  }) };
}

// --- mode detection (ADR-0008: auto-detect hosted vs portable by baked-tree presence) ---------
// The two failure modes were ONE ("error") until Archie-a2b9: collapsing them made ViewerShell blame
// the reader's connection for a corrupt deployment. Coarse offline-vs-deploy-problem split:
//  - "offline": the fetch itself threw — the deployment may be fine; the READER can't reach it.
//  - "broken": the deployment answered but isn't serving a readable tree (5xx / non-OK / a 200 whose
//    body isn't JSON, i.e. a host's HTML error page or a torn deploy) — reloading won't fix the wifi.
export type ViewerMode = "hosted" | "portable" | "offline" | "broken";

/** The outcome of probing for a baked published tree (`exhibits.json`). */
export type ModeProbe =
  | { kind: "ok" } //                    fetched + parsed → a baked tree exists
  | { kind: "absent" } //                HTTP 404 → no baked tree (a data-less portable shell)
  | { kind: "http"; status: number } //  other HTTP status (e.g. 5xx)
  | { kind: "network" } //               fetch threw (offline / DNS / CORS)
  | { kind: "malformed" }; //            200 but the body wasn't valid JSON

/**
 * Pure classifier (the deceptively-simple item): which mode does a probe imply? A **404 is the ONLY**
 * "this is a data-less portable shell" signal; every other failure is an error — a transient (5xx /
 * offline) or corrupt (malformed) hosted tree must NOT be silently misread as "portable" — split
 * offline (network throw) vs broken (reachable but unreadable) so the shell can say which it was.
 */
export function modeFromProbe(p: ModeProbe): ViewerMode {
  switch (p.kind) {
    case "ok": return "hosted";
    case "absent": return "portable";
    case "network": return "offline";
    case "http":
    case "malformed": return "broken";
  }
}

/**
 * User-facing copy for a boot that found no readable library (Archie-a2b9). Lives beside the classifier
 * (not in ViewerShell) so vitest can pin "offline and corrupt-deploy read differently". Two messages:
 *  - "offline" → the connection message (the reader's side; reloading once back online fixes it).
 *  - everything else → a deploy/data problem the reader's connection can't explain: "broken" (5xx /
 *    corrupt JSON), and "hosted" — the probe read exhibits.json fine yet the gallery load still failed
 *    (e.g. a wrong-version `archie.json` marker → NotAnArchieLibraryError), which is the same
 *    republish-to-fix situation, not a connectivity one.
 */
export function bootErrorMessage(mode: Exclude<ViewerMode, "portable">): string {
  // Default-less switch (review suggestion): a future ViewerMode member that isn't handled here falls
  // through with no return, which TS2366 flags at compile time (strictNullChecks, no noImplicitReturns
  // needed — proven by hand: adding a member without a case here fails `tsc --noEmit`). The old ternary
  // silently routed any non-"offline" mode to the republish copy — including a mode nobody had reasoned
  // about yet.
  switch (mode) {
    case "offline":
      return "Couldn’t reach the library. Check your connection and reload.";
    case "hosted":
    case "broken":
      return "This library’s data couldn’t be read — the site looks broken, not your connection. Reload to try again; if it keeps failing, whoever published this site needs to publish it again.";
  }
}

/** A fetch that got no answer throws a TypeError, or a DOMException when it waited too long. The error of opening a
 *  library can have it as its cause. */
export function gotNoAnswer(e: unknown): boolean {
  const cause = e instanceof Error && e.cause !== undefined ? e.cause : e;
  return cause instanceof TypeError || cause instanceof DOMException;
}

/**
 * Why nothing came from `src`, where that can be found out. Null: it cannot, or nobody answers there.
 *
 * `fetch` says the same for a host that is gone and for one that lets no other page read its files. A request that does
 * not ask to read the answer (`no-cors`) tells them apart: it fails only when nobody answers (Fetch, "opaque filtered
 * response").
 */
export async function whyNoAnswer(src: string, ask: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<string | null> {
  await new Promise((later) => setTimeout(later)); // the browser tells of its policy just after the request has failed
  const rules = whyNotLoaded("library", src, "connect-src");
  if (rules) return rules;
  let file: URL;
  try { file = new URL(/\.zip(\?|#|$)/i.test(src) ? src : `${src.replace(/\/+$/, "")}/exhibits.json`, location.href); } catch { return null; }
  if (!/^https?:$/.test(file.protocol) || file.origin === location.origin) return null;
  const answers = (mode: RequestMode) => ask(file, { method: "HEAD", mode, signal: AbortSignal.timeout(5000) }).then(() => true, () => false);
  const [answered, readable] = await Promise.all([answers("no-cors"), answers("cors")]);
  return answered && !readable ? `${file.host} does not let other pages read this library. Whoever put it there can allow that. Web hosts call it CORS.` : null;
}

/** The same words for a library that a page chose, from the error of opening it. */
export async function libraryFailure(e: unknown, src?: string): Promise<string> {
  if (!gotNoAnswer(e)) return bootErrorMessage("broken");
  return (src ? await whyNoAnswer(src) : null) ?? bootErrorMessage("offline");
}

/**
 * Merge the live (working-store) gallery over the hosted one — live wins on a slug collision (the
 * author's working copy fronts its published snapshot), and the live library's identity (the
 * author's title/summary) fronts the hall. Pure — exported for tests.
 */
export function mergeGalleries(live: ExhibitsJson, hosted: ExhibitsJson | null): ExhibitsJson {
  if (!hosted) return live;
  const liveSet = new Set(live.exhibits.map((e) => e.slug));
  return {
    ...hosted,
    library: live.library,
    exhibits: [...live.exhibits, ...hosted.exhibits.filter((e) => !liveSet.has(e.slug))],
  };
}

/** Take the images that cannot be read out of the tree, so that each counts as absent and the rest open. */
async function withoutUnreadable(fs: MemoryFilesystem, slug: string): Promise<MemoryFilesystem> {
  const exhibit = await (await fs.root()).getDirectory(slug);
  for (const name of ["assets", "assets-thumb"]) {
    const dir = await exhibit.getDirectory(name, { create: true });
    const files: string[] = [];
    for await (const entry of dir.entries()) files.push(entry.name);
    await Promise.all(files.map(async (file) => {
      const start = (await (await dir.getFile(file)).getFile()).slice(0, 1);
      await start.arrayBuffer().catch(() => dir.remove(file));
    }));
  }
  return fs;
}

/** Why a library behind a link does not open while the page keeps the reader offline. */
export const OFFLINE_LIBRARY = "This viewer is offline and can't fetch a library from a URL.";

export type OpenLibrary = ReturnType<typeof createOpenLibrary>;

/**
 * One open library, and everything that is remembered while it is open. Each reader on a page has its own, so
 * that two readers can show two libraries: the tree they read, the files they opened and the pictures they
 * made URLs for are never shared. `allows` is the page's word on what may load.
 */
export function createOpenLibrary(home?: HomeLibrary, allows: (url: string) => boolean = () => true) {
  let requests = new AbortController();
  /** Every request for the library's own files. The page can forbid it, and the reader that left the page stops it. */
  const ask: typeof fetch = (input, init) => allows(String(input))
    ? fetch(input, { signal: requests.signal, ...init })
    : Promise.reject(new Error(OFFLINE_LIBRARY));

  // The published tree the HOSTED read path is pointed at (Archie-6d85).
  //
  // It used to be pinned to this deploy's own `/published`, so no URL existed that opened SOMEBODY
  // ELSE's published tree in a hosted viewer — `?src=` accepted zip bytes only. Repointing this one
  // variable is what makes `#/?src=<tree base>` work, because the hosted reader's `httpSource` is
  // derived from it live (per read) and `toServingOrigin` is the single place a canonical asset URL
  // is rebased onto the serving origin. Both read it live.
  let PUBLISHED = home?.tree ?? ""; // empty: there is no library until one is opened

  /** Read another published tree from here on. Clears the session caches: they are keyed by slug, and two
   *  trees can hold the same slug. */
  function setHostedTreeBase(next: string): void {
    justOpened = null;
    if (next === PUBLISHED) return;
    PUBLISHED = next;
    siteOpened = false;
    hostedCache.clear();
    hostedGeneration = null;
    hostedMarker = undefined;
    hostedShown = null;
  }

  // --- hosted rebase (ADR-0010 portable read seam) ----------------------------------------------
  // The published manifest bakes every local-import asset URL against the CANONICAL origin (BASE,
  // ADR-0013) so IIIF IDs stay stable and citable — but those absolute URLs resolve ONLY on the
  // canonical host. A localhost dev server, a fork, or any re-host serves the SAME tree from a
  // different origin and 404s every local image / thumbnail / baked-DZI tile (unnoticed until now
  // because every bundled sample uses external IIIF, never a local import — cf. tend Issues 9/16).
  // Rebase canonical asset URLs onto the origin the tree is actually SERVED from (`${PUBLISHED}`);
  // remote IIIF / http / data URLs (which don't start with BASE) pass through untouched. Hosted-only:
  // portable mints blob URLs, live reads WORKING_IRI_BASE — neither carries a canonical BASE URL.
  //
  // A reader without a site of its own does not know the canonical origin of the trees it is given. There each
  // manifest says it: it is published at `{base}{slug}/manifest.json` and carries that address as its `id`.
  let base = home?.base;
  const toServingOrigin = (url: string): string =>
    base && url.startsWith(base) ? `${PUBLISHED}/${url.slice(base.length)}` : url;
  const learnBase = (source: JsonSource): JsonSource => home ? source : {
    getOptional: source.getOptional,
    get: async <T>(path: string) => {
      const file = await source.get<T>(path);
      const id = (file as { id?: unknown }).id;
      if (typeof id === "string" && id.endsWith(`/${path}`)) base = id.slice(0, -path.length);
      return file;
    },
  };
  const hostedRebase: NoteTransform = {
    // A library that was never deployed from Studio is published with refs relative to its own tree. As they are,
    // the browser looks for them beside this page. The embed's reader has the same rule (`treeAssetRebase`).
    object: async (o) => mapObjectAssets(o, (url) => publishedAssetUrl(toServingOrigin(url)) ?? url),
    // Note-body visual cites can embed a `${BASE}` image too (STALENESS st4) — the SAME re-host portability
    // gap as object media, previously left as identity. Rewrite `${BASE}` occurrences inside each textual
    // body's `value` to the serving origin (`${PUBLISHED}/`) — a plain substring replacement mirroring
    // `toServingOrigin`, no markup parsing (the canonical BASE prefix is an unambiguous absolute-URL token).
    // Remote/data/blob URLs (not BASE-prefixed) are untouched. Returns the SAME object when nothing changed
    // so the read stays referentially stable for a clean tree.
    note: async (n) => rebaseNoteBodies(n),
  };

  /** Rewrite `${BASE}...` image cites embedded in a note's textual-body values → the serving origin (st4). */
  function rebaseNoteBodies<T extends { body?: unknown }>(n: T): T {
    const rebaseValue = (v: string): string => (base && v.includes(base) ? v.split(base).join(`${PUBLISHED}/`) : v);
    const rebaseBody = (b: unknown): unknown => {
      if (b && typeof b === "object" && typeof (b as { value?: unknown }).value === "string") {
        const value = (b as { value: string }).value;
        const next = rebaseValue(value);
        if (next !== value) return { ...(b as object), value: next };
      }
      return b;
    };
    const body = n.body;
    if (Array.isArray(body)) {
      let changed = false;
      const next = body.map((b) => { const r = rebaseBody(b); if (r !== b) changed = true; return r; });
      return changed ? { ...n, body: next } : n;
    }
    if (body !== undefined) {
      const r = rebaseBody(body);
      if (r !== body) return { ...n, body: r };
    }
    return n;
  }

  // --- portable source (ADR-0008 portable mode) -------------------------------------------------
  // When a `.archie.zip` is opened, the Viewer reads from this Filesystem instead of HTTP.
  let portableFs: Filesystem | null = null;
  let portableRevoke: (() => void) | null = null;
  // Monotonic load id — guards the revoke lifecycle against rapid navigation (A→B→C) and out-of-order
  // await resolution: a load captures the seq before its await and, if superseded on resume, frees its OWN
  // blobs instead of clobbering the live revoke handle (which would leak the live exhibit's blob URLs).
  let portableSeq = 0;
  const portablePictures: PictureUrls = new Map(); // of its gallery

  /** Enter portable mode, reading from `fs` (an opened `.archie.zip`). Frees any prior portable state. */
  function openPortableLibrary(fs: Filesystem): void {
    closePortableLibrary();
    portableFs = fs;
  }

  /** Leave portable mode (revokes the last exhibit's blob URLs). */
  function closePortableLibrary(): void {
    portableSeq++; // supersede any in-flight load so it self-revokes after teardown (open-another / re-open)
    portableRevoke?.();
    portableRevoke = null;
    portableFs = null;
    revokePictures(portablePictures);
  }

  /** True when a `.archie.zip` is open (portable mode); hosted otherwise. */
  function isPortable(): boolean {
    return portableFs !== null;
  }

  // --- live source (Q-3 archie-persistence): the same-origin Studio working store ----------------
  // One canonical store, two apps: the Studio WRITES the working store (OPFS); a Viewer served from
  // the SAME ORIGIN (the GH-Pages co-deploy / the single-origin dev proxy) READS it — an authored
  // exhibit appears here with NO publish step. The library is projected in-memory through the SAME
  // `publishLibrary` the durable publish uses, then read through the SAME portable seam (ADR-0010):
  // live mode is "portable mode over an in-memory projection of the working store". A cross-origin
  // deployment simply never finds the store — the probe quietly returns false and the Viewer behaves
  // exactly as before. Live is additive, never load-bearing.
  //
  // The tree holds the text of the library, and for each image only the File that names it on disk. A
  // full-size image or a video is read when it is shown. So Studio can change or remove one before that, and
  // the browser then refuses to read it: `loadLiveExhibit` looks at the store again when that happens while
  // an exhibit opens. Later it happens only when Studio opens another library, because that removes all the
  // files of the old one: `openExhibitWasReplaced` then says so, and the shell opens the exhibit again.
  let liveFs: MemoryFilesystem | null = null;
  let liveStore: string | null = null; // the directory of the library in `liveFs`
  let openStore: string | null | undefined; // the one of the live exhibit on the screen; undefined = none is

  const livePictures: PictureUrls = new Map();

  let siteOpened = false; // there is a published library at this address
  let liveSlugs: ReadonlySet<string> = new Set();
  let liveRevoke: (() => void) | null = null;
  let unfinished: StudioHasToFinishError | null = null; // why the last look at the store gave no library
  let liveSeq = 0; // mirrors portableSeq — guards the live-source revoke handle against the same load race

  /** Is this slug served from the live working store? Not when a file is open: it can hold the same exhibit. Drives
   *  what the Gallery says is saved only here (`keptIn`): only you can see it; PUBLISH is what puts it on the web (citable). */
  function isLiveSlug(slug: string): boolean {
    return portableFs === null && liveSlugs.has(slug);
  }

  function clearLiveSource(): void {
    liveSeq++;
    liveRevoke?.();
    liveRevoke = null;
    revokePictures(livePictures);
    liveFs = null;
    liveSlugs = new Set();
  }

  /** Is the exhibit on the screen from a library that is no longer the stored one? As of the last look at the store. */
  const openExhibitWasReplaced = (): boolean => liveFs !== null && openStore !== undefined && openStore !== liveStore;

  /**
   * Probe the same-origin Studio working store (OPFS) and project it into an in-memory published
   * tree. True = live exhibits joined the hall. Quiet no on every miss — no OPFS, no store, nothing
   * authored (templates don't count), or a failed read — with one console line either way: the probe
   * outcome must be observable, or "why isn't my exhibit here" is undebuggable (Q-3).
   */
  async function initLiveSource(): Promise<boolean> {
    if (!home) return false;
    unfinished = null;
    try {
      const tree = await home.readLiveTree();
      if (!tree) { clearLiveSource(); return false; }
      revokePictures(livePictures); // a re-probe replaces the tree; the old tree's blob URLs are now dead
      liveFs = tree.fs;
      liveSlugs = tree.slugs;
      liveStore = tree.store;
      console.info(`Archie: live source on — ${liveSlugs.size} local exhibit(s) read from this browser's Studio working store`);
      return true;
    } catch (e) {
      console.warn("Archie: live-source probe failed — showing published exhibits only", e);
      clearLiveSource();
      if (e instanceof StudioHasToFinishError) unfinished = e;
      return false;
    }
  }

  /** Probe the deployment for a baked tree and classify the mode. Short-circuits to "portable" when a
   *  `.archie.zip` is already open. The fetch is glue; the classification is `modeFromProbe` (tested). */
  async function probeViewerMode(): Promise<ViewerMode> {
    if (portableFs || !PUBLISHED) return "portable";
    let probe: ModeProbe;
    try {
      const res = await ask(`${PUBLISHED}/exhibits.json`);
      if (res.status === 404) probe = { kind: "absent" };
      else if (!res.ok) probe = { kind: "http", status: res.status };
      else {
        try {
          await res.json();
          probe = { kind: "ok" };
        } catch (e) {
          // `res.json()` fails two distinguishable ways (WHATWG Fetch): a SyntaxError from `JSON.parse`
          // once the body is fully in hand but isn't valid JSON (a corrupt artifact or a host's HTML
          // error/SPA-fallback page — a deploy problem); a TypeError when the underlying stream read
          // itself fails (the connection dropped mid-transfer, headers already received — a READER
          // connectivity problem, same as the outer fetch-throw below). Route the TypeError case through
          // the existing "network" kind instead of "malformed" so it gets the offline copy, not the
          // "site looks broken" one — this refines the existing offline-vs-broken split, it doesn't add a
          // new outcome.
          if (e instanceof SyntaxError) {
            console.warn("Archie: exhibits.json returned 200 but wasn't valid JSON (corrupt deployment or an HTML error page) —", e);
            probe = { kind: "malformed" };
          } else {
            console.warn("Archie: exhibits.json fetch succeeded but the body read failed (connection likely dropped mid-read) —", e);
            probe = { kind: "network" };
          }
        }
      }
    } catch {
      probe = { kind: "network" };
    }
    return modeFromProbe(probe);
  }

  // --- entry vectors (ADR-0008): open a `.archie.zip` into portable mode -------------------------
  /** Open a picked/dropped `.archie.zip` (the file-open + drag-drop vector). `openArchieLibrary`
   *  (`@render/core`) is the canonical decode + ADR-0020-validate step (ISSUES.md Issue 5) — it accepts
   *  a `Blob` directly, so the captured File passes straight through with no manual `.arrayBuffer()`. */
  async function openLibraryFromFile(file: Blob): Promise<void> {
    openPortableLibrary(await openArchieLibrary(file));
  }

  /** Open a published tree that is in memory: what Studio is about to publish. */
  async function openLibraryFs(fs: Filesystem): Promise<void> {
    await validateArchieMarker(fs);
    openPortableLibrary(fs);
  }

  /**
   * Open a hosted `.archie.zip` by URL (the `?src=` vector), enforcing a size cap. Throws on a too-big,
   * unreachable, or non-OK src. Cross-origin requires the src host to send permissive CORS (ADR-0009).
   * `openArchieLibraryFromUrl` (`@render/core`) is the canonical fetch-under-cap + decode + ADR-0020
   * marker-validate composition (ISSUES.md Issue 5) — the fetch step fully completes (network + both cap
   * checks) before the decode step ever runs.
   */
  async function openLibraryFromSrc(url: string, maxBytes: number = SRC_MAX_BYTES): Promise<void> {
    if (!allows(url)) throw new Error(OFFLINE_LIBRARY);
    // A non-`.zip` src is a published TREE BASE, read lazily over HTTP rather than pulled down as one
    // payload. The static pages' exhibit links
    // need this when a tree is read from anywhere but its canonical host.
    //
    // If the tree read fails AND the base itself serves zip bytes (a `.zip`-less zip link), fall back to
    // the zip path — same order, and the same reason, as the embed's.
    if (!/\.zip(\?|#|$)/i.test(url)) {
      try {
        await openHostedTree(url);
        return;
      } catch (treeErr) {
        const bytes = await fetchZipBytesIfAny(url, { maxBytes, fetch: ask });
        if (bytes) { openPortableLibrary(await openArchieLibrary(bytes, { fromServer: true })); return; }
        throw treeErr; // not a zip either — surface the tree-open error, not the sniff's
      }
    }
    openPortableLibrary(await openArchieLibraryFromUrl(url, { maxBytes, fetch: ask }));
  }

  /**
   * Open a foreign published tree: leave portable mode, repoint the hosted reader, and VALIDATE before
   * committing to it. Validation is the same pair the embed and our own boot both use — the ADR-0020
   * marker gate (lenient on absent, current-required when present) then `exhibits.json` — so a URL that
   * is merely a website fails here rather than rendering an empty hall that looks like an empty library.
   */
  async function openHostedTree(base: string): Promise<void> {
    const previous = PUBLISHED;
    closePortableLibrary();
    setHostedTreeBase(base.replace(/\/+$/, ""));
    try {
      await checkMarker();
      justOpened = await hostedSource().get<ExhibitsJson>("exhibits.json");
    } catch (e) {
      setHostedTreeBase(previous); // don't strand the viewer on a dead tree
      throw e;
    }
  }

  /** The gallery that `openHostedTree` read to see that this is a library. The first `loadGallery` is part of the
   *  same opening, so it does not ask again. */
  let justOpened: ExhibitsJson | null = null;

  async function checkMarker(): Promise<void> {
    const marker = await assertArchieTreeMarker(httpSource);
    refuseSaved(marker);
    rememberHostedSchema(marker); // Archie-5c8d: reads below go through hostedSource(), which migrates
    syncHostedGeneration(marker?.generation ?? null);
  }

  /** The Library Gallery source — `exhibits.json`. Hosted: fetched. Portable: read from the zip.
   *  Live (Q-3): the working-store projection merges over hosted — and carries the hall alone when
   *  no baked tree exists (a clone authoring locally before any publish). */
  async function loadGallery(): Promise<ExhibitsJson> {
    if (portableFs) return loadTreeGallery(portableFs, portablePictures);
    if (!PUBLISHED) throw new Error("No library is open.");
    // ADR-0020 schema gate on the HOSTED tree — the SAME `assertArchieTreeMarker` the embed uses (READPOLICY
    // rp2). Was the gap: the hosted apps/viewer never read `archie.json`, so a wrong-version/foreign published
    // tree rendered garbage instead of refusing cleanly. Lenient-on-absent (a 404 marker → no throw, so a
    // pre-marker tree or a live-only author is unaffected); a PRESENT foreign/wrong-version marker throws
    // NotAnArchieLibraryError, surfaced by ViewerShell. Runs BEFORE the exhibits.json read so a version
    // mismatch is an explicit error, not swallowed as "hosted absent → fall back to live".
    // The marker also carries the publish generation (STALENESS): adopt it BEFORE reading exhibits.json so
    // that read — and every subsequent content fetch this session — is keyed `?g=<generation>`; a republish
    // caught here (refreshLive re-invokes loadGallery) clears the stale session cache.
    let hosted = justOpened;
    justOpened = null;
    let hostedErr: unknown = null;
    if (!hosted) {
      await checkMarker();
      try {
        hosted = await hostedSource().get<ExhibitsJson>("exhibits.json");
        siteOpened = true;
      } catch (e) {
        hostedErr = e; // only fatal when there's no live source to carry the hall
      }
    }
    if (!liveFs) {
      if (hosted) return hosted;
      throw hostedErr;
    }
    return mergeGalleries(await loadTreeGallery(liveFs, livePictures), hosted);
  }

  /** The library-level image index (ADR-0023) — the Gallery wall's ONE-fetch source. Returns null when the
   *  file is absent (an older published tree with no baked index) OR unparsable — the Gallery then hides the
   *  "All images" wall entirely and the exhibit-cards view still works (ADR-0023 degradation contract).
   *  Portable (.archie.zip): read from the opened zip; live-only working store: no baked index → null. */
  async function loadImageIndex(): Promise<ImageIndex | null> {
    try {
      if (portableFs) return await loadTreeImageIndex(portableFs, portablePictures);
      // `getOptional` keeps a missing index SILENT (404 → null = the expected ADR-0023 degradation); a
      // FAILED read (5xx / torn body) throws `FailedReadError` → the outer catch degrades the wall to null
      // (a broken index safely hides the wall, cards still work). An absent index must NOT log a
      // user-facing message for every old tree that legitimately has no images.json — which is why this
      // goes through getOptional, not get.
      const hosted = await hostedSource().getOptional<ImageIndex>("images.json");
      // STALENESS st3: front the LIVE working-store wall over the hosted one, dropping hosted entries for a
      // slug the live source FRONTS (so a colliding-slug wall tile can't route to the live exhibit with a
      // stale hosted object id — the dead-link mergeGalleries left open). The live projection wrote its own
      // images.json (publishLibrary), so read it from the in-memory tree; no baked index there → null → the
      // hosted wall stands alone.
      return liveFs ? mergeImageIndex(await loadTreeImageIndex(liveFs, livePictures), hosted, liveSlugs) : hosted;
    } catch {
      return null; // fetch reject / corrupt JSON → degrade: no wall, cards only
    }
  }

  /** The words of all exhibits, items and notes (ADR-0030). Only for a search: a large library has about 1 MB of them. */
  async function loadWords(): Promise<LibraryWords> {
    const none = { items: [], exhibits: [] };
    const read = async (from: JsonSource): Promise<LibraryWords> => {
      try {
        // A file of another shape is a person's own that was there first, so it says nothing about this library.
        const file = asSearchFile(await from.getOptional<SearchFile>(SEARCH_FILE));
        return file ? { ...wordsIn(file), state: !file.exhibits ? "items" : file.credits ? "whole" : "no-credits" } : { ...none, state: "absent" };
      } catch {
        return { ...none, state: "failed" };
      }
    };
    if (portableFs) return read(await openedSource(portableFs));
    const hosted: LibraryWords = PUBLISHED ? await read(hostedSource()) : { ...none, state: "absent" };
    if (!liveFs) return hosted;
    const slugs = liveSlugs, live = await read(await openedSource(liveFs));
    return {
      items: [...live.items, ...hosted.items.filter((i) => !slugs.has(i.exhibitSlug))],
      exhibits: [...live.exhibits, ...hosted.exhibits.filter((e) => !slugs.has(e.slug))],
      // Without a site there is only this browser, and it has all its words.
      state: hosted.state === "absent" && !siteOpened ? live.state : lesser(live.state, hosted.state),
    };
  }

  // Hosted exhibits come from an IMMUTABLE published tree (it changes only on republish → a full page
  // reload), so a slug's read is cacheable for the session: revisiting an exhibit from the Gallery is
  // then instant instead of re-fetching + re-parsing the (now annotation-laden) manifest. Holds JSON
  // only — hosted images are URLs, not bytes — so it's bounded by what you actually open. NOT used for
  // portable/live: those mint blob URLs under a revoke lifecycle (a cached exhibit would hand back
  // revoked URLs) and live data mutates as you author.
  const hostedCache = new Map<string, PublishedExhibit>();

  // STALENESS (Issue 24): the current published generation, read from the tree's `archie.json` marker at
  // gallery load. Every hosted CONTENT fetch is keyed on it (`?g=<generation>`) so a caching layer can't
  // serve one file from generation A next to another from B; a republish changes it, so a mid-session
  // `loadGallery` (refreshLive) detects the mismatch, clears the session cache, and re-keys the next reads.
  let hostedGeneration: string | null = null;

  /** Append the generation cache-key to a hosted CONTENT fetch. NOT applied to `archie.json` itself —
   *  the marker is the generation ORACLE, so it must be fetched fresh, never pinned to a (possibly stale)
   *  generation of its own. A URL that already carries a query is left alone (never double-keyed). */
  function applyGen(input: RequestInfo | URL): RequestInfo | URL {
    const url = String(input);
    if (!hostedGeneration || url.includes("archie.json") || url.includes("?")) return input;
    return `${url}?g=${encodeURIComponent(hostedGeneration)}`;
  }

  /** Adopt the generation the marker just reported. On a CHANGE (incl. the first non-null, and any mid-session
   *  republish caught by refreshLive), drop the session exhibit cache so no gen-A exhibit survives into gen B. */
  function syncHostedGeneration(generation: string | null): void {
    if (generation === hostedGeneration) return;
    hostedCache.clear();
    hostedGeneration = generation;
  }

  /**
   * Resolve a published-tree asset reference for use as a live `src` (audit V7).
   *
   * `exhibits.json` covers and `images.json` thumbnails are EITHER an absolute URL (a remote IIIF
   * derivative — how most seeded exhibits get their cover) OR a path relative to the published root
   * (`screenshots/assets-thumb/o1-e1-embed.png` — how a local file is referenced). The gallery rendered
   * both raw, so the relative ones resolved against the PAGE and 404'd: the file was on disk the whole
   * time, the URL just never carried `${PUBLISHED}/`. The symptom was an exhibit that looked like it had
   * no cover at all.
   *
   * Absolute URLs (any scheme, protocol-relative, `blob:`, `data:`) and root-absolute paths pass through
   * untouched: the pictures of a library that is in memory are blob URLs by now (`treeAssetBlobUrl`).
   * Empty/undefined → undefined, so the caller's own fallback still fires.
   *
   * The rule is core's `assetUrlAgainst`, shared with the embed; this binds it to this app's base.
   */
  function publishedAssetUrl(ref: string | undefined | null): string | undefined {
    const url = assetUrlAgainst(PUBLISHED, ref);
    return url !== undefined && allows(url) ? url : undefined;
  }

  /** HTTP byte source for the shared reader — GETs tree-relative paths under `${PUBLISHED}`. The TREE
   *  half of the open seam: core's `httpJsonSource` (the ONE composition of `fsJsonSource` over the
   *  read-only `HttpFilesystem` backend) — absent-vs-failed classification, name containment on every
   *  path segment, and the `SRC_MAX_BYTES` response cap all live in core.
   *
   *  The `?g=<generation>` cache key is applied at the fetch boundary via `genFetch`, so a caching
   *  layer can't serve one file from generation A next to another from B — and the BASE is read live
   *  per read (`PUBLISHED` is repointed by `setHostedTreeBase`), so a repointed tree takes effect on
   *  the next read without rebuilding this object. */
  const genFetch: typeof fetch = (input, init) => ask(applyGen(input), init);
  const httpSource: JsonSource = {
    get: <T>(path: string) => httpJsonSource(PUBLISHED, { fetch: genFetch }).get<T>(path),
    getOptional: <T>(path: string) => httpJsonSource(PUBLISHED, { fetch: genFetch }).getOptional<T>(path),
  };

  // Archie-5c8d / Archie-69f9: the schema version the hosted tree declared, learned by the ADR-0020 gate
  // and remembered so every subsequent read migrates. `null` = not yet gated (or no marker), which reads
  // as "nothing to migrate".
  //
  // Why an accessor: every hosted CONTENT read goes through `hostedSource()` — loadGallery's
  // exhibits.json, loadImageIndex's images.json, readExhibitTree's manifest + annotation pages, and the
  // tree-open validation's exhibits.json — so wrapping at this one seam covers every reader. (The only
  // raw `httpSource` read left is the gate's own `archie.json` marker read, which must not migrate.)
  let hostedSchemaFrom: number | null = null;
  let hostedPublishedAt: string | undefined;
  /** Its marker, once it has been read. */
  let hostedMarker: Partial<ArchieMarker> | null | undefined;
  /** Kept, because it asks once which items are hidden. */
  let hostedShown: JsonSource | null = null;
  function hostedSource(): JsonSource {
    return (hostedShown ??= shownSource(hostedSchemaFrom === null ? httpSource : migratingJsonSource(httpSource, hostedSchemaFrom), hostedMarker));
  }
  /** Remember what the gate found, so reads after it migrate. Absent/malformed marker → no migration. */
  function rememberHostedSchema(marker: Partial<ArchieMarker> | null): void {
    hostedMarker = marker;
    hostedShown = null;
    hostedPublishedAt = typeof marker?.publishedAt === "string" ? marker.publishedAt : undefined;
    hostedSchemaFrom = typeof marker?.version === "number" && Number.isFinite(marker.version) ? marker.version : null;
  }

  /** Read a live exhibit. If an image changed since the probe, look at the store once more and read again. */
  async function loadLiveExhibit(fs: MemoryFilesystem, slug: string): Promise<PortableLoad> {
    openStore = liveStore;
    try {
      return await loadPortableExhibit(fs, slug);
    } catch (e) {
      console.warn(`Archie: "${slug}" changed in this browser's Studio library — reading it again`, e);
    }
    const fresh = await home!.readLiveTree().catch(() => null);
    // An exhibit that left the store is still on the reader's screen, so it opens from the tree we have.
    if (!fresh?.slugs.has(slug)) return loadPortableExhibit(await withoutUnreadable(fs, slug), slug);
    // Keep the cover URLs: the gallery behind this exhibit still shows them.
    if (liveFs === fs) { liveFs = fresh.fs; liveSlugs = fresh.slugs; liveStore = fresh.store; }
    openStore = fresh.store;
    return loadPortableExhibit(await withoutUnreadable(fresh.fs, slug), slug);
  }

  /** The addresses that the open library was published for: a link in its text can have any of them. */
  const publishedAt = new Set<string>();
  async function loadPublishedExhibit(slug: string): Promise<PublishedExhibit> {
    const exhibit = await readExhibit(slug);
    if (exhibit.base) publishedAt.add(exhibit.base);
    return exhibit;
  }

  async function readExhibit(slug: string): Promise<PublishedExhibit> {
    openStore = undefined;
    // Portable: read the opened zip via the core seam; free the previous exhibit's blob URLs before
    // minting the next (the revoke lifecycle — browser-verify owed for RAM peak, ADR-0010).
    if (portableFs) {
      portableRevoke?.();
      portableRevoke = null;
      const seq = ++portableSeq;
      const { exhibit, revoke } = await loadPortableExhibit(portableFs, slug);
      // Superseded mid-await by a newer load (rapid nav) or a close? Free THESE blobs now and don't clobber
      // the live revoke handle — the destroyed component discards `exhibit` anyway. (revoke is idempotent.)
      if (seq !== portableSeq) { revoke(); return exhibit; }
      portableRevoke = revoke;
      return exhibit;
    }
    // Live (Q-3): a working-store exhibit reads through the SAME portable seam over the in-memory
    // projection — blob lifecycle mirrors portable's (revoke the previous before minting the next).
    if (liveFs && liveSlugs.has(slug)) {
      liveRevoke?.();
      liveRevoke = null;
      const seq = ++liveSeq;
      const { exhibit, revoke } = await loadLiveExhibit(liveFs, slug);
      if (seq !== liveSeq) { revoke(); return exhibit; }
      liveRevoke = revoke;
      return exhibit;
    }
    // Hosted: the real deployed-consumer path — the shared reader (the domino) over the HTTP source.
    // Served from the session cache on revisit (the published tree is immutable until a reload).
    const cached = hostedCache.get(slug);
    if (cached) return cached;
    const read = await readExhibitTree(learnBase(hostedSource()), slug, hostedRebase); // Archie-5c8d
    const exhibit = hostedPublishedAt === undefined ? read : { ...read, publishedAt: hostedPublishedAt };
    hostedCache.set(slug, exhibit);
    return exhibit;
  }

  return {
    /** The site's own Studio library can come and change while the reader is open. */
    hasLiveSource: home !== undefined,
    keptIn: home?.keptIn ?? "browser",
    /** The identifier of an item, for an exhibit that does not say its own. */
    canvasIdFor: (slug: string, objectId: string): string => canvasIdFor(base ?? "", slug, objectId),
    /** `#/{slug}…` for a link in a text that leads to a place in this library, else null. `viewer`: the page of this reader. */
    placeOf: (href: string, slugs: ReadonlySet<string>, viewer?: string): string | null =>
      placeInLibrary(href, slugs, [OLD_COPIES_VIEWER, PUBLISHED, ...(home ? [home.base] : []), ...publishedAt, ...(viewer ? [viewer] : [])]),
    loadGallery, loadImageIndex, loadWords, loadPublishedExhibit, probeViewerMode, openLibraryFromSrc, openLibraryFromFile, openLibraryFs,
    closePortableLibrary, isPortable, initLiveSource, studioHasToFinish: () => unfinished, isLiveSlug, openExhibitWasReplaced, publishedAssetUrl,
    /** The reader leaves the page: give back every picture URL. */
    /** Stop what is on its way. The next request starts anew. */
    stopRequests(): void { requests.abort(); requests = new AbortController(); },
    dispose(): void { requests.abort(); closePortableLibrary(); clearLiveSource(); },
  };
}
