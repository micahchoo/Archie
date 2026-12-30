// PV-2a — the hosted/portable data seam (ADR-0008 / ADR-0010). Verifies that opening a `.archie.zip`
// switches the Viewer's read path to the in-memory Filesystem (core's loadPortableExhibit) with media
// resolved to blob URLs, and that the open/close/isPortable state machine behaves.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { FailedReadError, MemoryFilesystem, ZipFilesystem, publishLibrary, tryResolveFile, appendEdit, appendNew, publicLibrary, asClientId, asExhibitId, asLibraryId, asObjectId, type Library, type AnnotationLog, type ExhibitsJson } from "@render/core";
import { StudioHasToFinishError, createOpenLibrary, modeFromProbe, bootErrorMessage, libraryFailure, whyNoAnswer, mergeGalleries, type HomeLibrary } from "./published.js";

/** What Archie's own site gives its reader; this browser has no Studio library. */
const CANONICAL_BASE = "https://archie.example/viewer/published/";
const HOME: HomeLibrary = { tree: "/published", base: CANONICAL_BASE, readLiveTree: async () => null };

const BASE = "https://u.gh.io/lib/";
const SLUG = "voynich";
const ASSET_NAME = "plate.png";
const author = asClientId("curator");
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); // PNG sig — bytes survive the round-trip
const canvasId = `${BASE}${SLUG}/canvas/o1`;

const library: Library = {
  id: asLibraryId("L"), title: "Lib",
  exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "Voynich", objects: [{ id: asObjectId("o1"), source: `/assets/${ASSET_NAME}`, label: "folio 1" }] }],
};

async function buildArchiveBytes(): Promise<Uint8Array> {
  const fs = new ZipFilesystem();
  let log: AnnotationLog = [];
  ({ log } = appendNew(log, { target: canvasId, body: { type: "TextualBody", value: "a head note" }, lastEditor: author, modifiedAt: "t", now: 1 }));
  const logs: Record<string, AnnotationLog> = { e1: log };
  await publishLibrary(fs, library, (id) => logs[id] ?? [], {
    baseUrl: BASE,
    getAsset: async (slug, name) => (slug === SLUG && name === ASSET_NAME ? PNG_BYTES.slice().buffer : null),
  });
  return fs.toZip();
}
const zipFile = async () => new Blob([(await buildArchiveBytes()).slice().buffer]);

let {
  closePortableLibrary, isPortable, loadGallery, loadImageIndex, loadPublishedExhibit, probeViewerMode,
  openLibraryFromFile, openLibraryFromSrc, publishedAssetUrl,
} = createOpenLibrary(HOME);
const openZip = async () => openLibraryFromFile(await zipFile());

afterEach(() => { closePortableLibrary(); vi.unstubAllGlobals(); });
// Nothing outside a library remembers it, so a new one is a clean start.
beforeEach(() => {
  ({
    closePortableLibrary, isPortable, loadGallery, loadImageIndex, loadPublishedExhibit, probeViewerMode,
    openLibraryFromFile, openLibraryFromSrc, publishedAssetUrl,
  } = createOpenLibrary(HOME));
});

describe("a reader in someone else's page", () => {
  it("has no library, and looks for none", async () => {
    const asked = vi.fn();
    vi.stubGlobal("fetch", asked);
    const { loadGallery, probeViewerMode, initLiveSource, hasLiveSource } = createOpenLibrary();
    await expect(loadGallery()).rejects.toThrow("No library is open.");
    expect(await probeViewerMode()).toBe("portable");
    expect(await initLiveSource()).toBe(false);
    expect(hasLiveSource).toBe(false);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("the words of a library", () => {
  const own: Library = { ...library, exhibits: [{ ...library.exhibits[0]!, title: "Own" }] };
  const other: Library = { ...library, exhibits: [...library.exhibits, { ...library.exhibits[0]!, id: asExhibitId("e2"), slug: "maps" }] };
  const treeOf = async (lib: Library) => { const fs = new MemoryFilesystem(); await publishLibrary(fs, lib, () => [], { baseUrl: BASE }); return fs; };
  const serve = (fs: MemoryFilesystem, search?: () => Response) => vi.stubGlobal("fetch", async (url: string) => {
    if (search && url.includes("search.json")) return search();
    const file = await tryResolveFile(fs, url.replace(/^\/published\//, "").replace(/\?.*/, "").split("/"));
    return file ? new Response(await file.readable()) : new Response(null, { status: 404 });
  });
  const slugs = async (reader: ReturnType<typeof createOpenLibrary>) => { const { items, state } = await reader.loadWords(); return [state, ...items.map((i) => i.exhibitSlug)]; };

  it("come from the site, from a zip, or from this browser before the site", async () => {
    serve(await treeOf(other));
    const reader = createOpenLibrary({ ...HOME, readLiveTree: async () => ({ fs: await treeOf(own), slugs: new Set([SLUG]), store: "s" }) as never });
    expect(await slugs(reader)).toEqual(["whole", SLUG, "maps"]);
    await reader.initLiveSource();
    expect(await slugs(reader)).toEqual(["whole", SLUG, "maps"]);
    expect(reader.isLiveSlug(SLUG)).toBe(true);
    await reader.openLibraryFromFile(await zipFile());
    expect(reader.isLiveSlug(SLUG)).toBe(false); // the same exhibit, but from a file
    expect((await reader.loadWords()).items).toMatchObject([{ exhibitSlug: SLUG, words: "folio 1", notes: [{ text: "a head note" }] }]);
  });
  it("have the credit of each item and exhibit", async () => {
    const by = (value: string) => ({ requiredStatement: { label: "Credit", value } }), e = library.exhibits[0]!;
    serve(await treeOf({ ...library, exhibits: [{ ...e, ...by("The parish"), objects: e.objects.map((o) => ({ ...o, ...by("Tollmar") })) }] }));
    expect(await createOpenLibrary(HOME).loadWords()).toMatchObject({ items: [{ credit: "Tollmar" }], exhibits: [{ credit: "The parish" }] });
  });
  it.each([
    ["an older site has none", () => new Response(null, { status: 404 }), "absent"],
    ["a person's own file", () => Response.json({ items: [{ name: "x" }] }), "absent"],
    ["a site from before the texts were in it", () => Response.json({ items: [] }), "items"],
    ["a site from before the credits were in it", () => Response.json({ items: [], exhibits: [] }), "no-credits"],
    ["a credit that is not in the list", () => Response.json({ items: [{ exhibitSlug: "a", objectId: "o", words: "x", credit: 3 }], exhibits: [], credits: [] }), "absent"],
    ["a server that is down", () => new Response(null, { status: 503 }), "failed"],
    ["half a file", () => new Response('{"items":[{"ex'), "failed"],
  ])("%s", async (_, search, state) => {
    serve(await treeOf(other), search);
    expect(await slugs(createOpenLibrary(HOME))).toEqual([state]);
  });
  it("of an older site stay limited when this browser has exhibits too", async () => {
    serve(await treeOf(other), () => new Response(null, { status: 404 }));
    const reader = createOpenLibrary({ ...HOME, readLiveTree: async () => ({ fs: await treeOf(own), slugs: new Set([SLUG]), store: "s" }) as never });
    await reader.initLiveSource();
    await reader.loadGallery();
    expect(await slugs(reader)).toEqual(["absent", SLUG]);
  });
});

describe("when a library was published", () => {
  const siteFrom = async (publishedAt?: string) => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, () => [], { baseUrl: BASE, ...(publishedAt ? { publishedAt } : {}) });
    vi.stubGlobal("fetch", async (url: string) => {
      const file = await tryResolveFile(fs, url.replace(/^\/published\//, "").replace(/\?.*/, "").split("/"));
      return file ? new Response(await file.readable()) : new Response(null, { status: 404 });
    });
    return fs;
  };
  it("each of its exhibits says it", async () => {
    await siteFrom("2025-12-28T10:00:00.000Z");
    await loadGallery();
    expect((await loadPublishedExhibit(SLUG)).publishedAt).toBe("2025-12-28T10:00:00.000Z");
  });
  it("one from before Archie wrote that says nothing, and today is no answer", async () => {
    await siteFrom();
    await loadGallery();
    expect(await loadPublishedExhibit(SLUG)).not.toHaveProperty("publishedAt");
  });
  it("an exhibit of this browser's own library was not published with the site", async () => {
    await siteFrom("2025-12-28T10:00:00.000Z");
    const own = new MemoryFilesystem();
    await publishLibrary(own, library, () => [], { baseUrl: BASE });
    const reader = createOpenLibrary({ ...HOME, readLiveTree: async () => ({ fs: own, slugs: new Set([SLUG]), store: "s" }) as never });
    await reader.initLiveSource();
    await reader.loadGallery();
    expect(await reader.loadPublishedExhibit(SLUG)).not.toHaveProperty("publishedAt");
  });
});

describe("an author's own copy with a hidden item", () => {
  const own: Library = { ...library, exhibits: [
    { ...library.exhibits[0]!, cover: "https://SECRET.example/iiif/full/480,/0/default.jpg", objects: [{ id: asObjectId("SECRET"), source: "https://SECRET.example/iiif/info.json", label: "SECRET title", hidden: true }, ...library.exhibits[0]!.objects] },
    { id: asExhibitId("e2"), slug: "other", title: "Other", summary: "See [the letter](archie:voynich/#/o/SECRET)", objects: [{ id: asObjectId("o2"), source: "https://img.example/two.jpg", label: "two" }] },
  ] };
  const log = appendNew([], { target: `${BASE}${SLUG}/canvas/SECRET`, body: { type: "TextualBody", value: "SECRET note" }, lastEditor: author, modifiedAt: "t", now: 1 }).log;
  const copy = async <F extends MemoryFilesystem | ZipFilesystem>(fs: F) => { await publishLibrary(fs, own, (id) => (id === "e1" ? log : []), { baseUrl: BASE, getAsset: async () => PNG_BYTES.slice().buffer }); return fs; };
  const fromServer = async () => {
    const fs = await copy(new MemoryFilesystem());
    vi.stubGlobal("fetch", async (url: string) => {
      const file = await tryResolveFile(fs, url.replace(/^.*\/(?:published|lib)\//, "").replace(/\?.*/, "").split("/"));
      return file ? new Response(await file.readable()) : new Response(null, { status: 404 });
    });
  };
  it.each<[string, () => Promise<ReturnType<typeof createOpenLibrary>>]>([
    ["a file", async () => { const r = createOpenLibrary(); await r.openLibraryFromFile(new Blob([(await copy(new ZipFilesystem())).toZip().slice().buffer])); return r; }],
    ["a folder on somebody's server", async () => { await fromServer(); const r = createOpenLibrary(); await r.openLibraryFromSrc("https://museum.example/lib/"); return r; }],
    ["the site of this page", async () => { await fromServer(); return createOpenLibrary(HOME); }],
    ["this browser's Studio library", async () => { vi.stubGlobal("fetch", async () => new Response(null, { status: 404 })); const fs = await copy(new MemoryFilesystem()); const r = createOpenLibrary({ ...HOME, readLiveTree: async () => ({ fs, slugs: new Set([SLUG, "other"]), store: "s" }) }); await r.initLiveSource(); return r; }],
  ])("from %s shows nothing of it, whatever is opened first", async (_, open) => {
    for (const exhibitFirst of [true, false]) {
      const reader = await open(), read = [() => reader.loadGallery(), () => reader.loadImageIndex(), () => reader.loadWords()], seen: unknown[] = [];
      const exhibits = [() => reader.loadPublishedExhibit(SLUG), () => reader.loadPublishedExhibit("other")];
      for (const next of exhibitFirst ? [...exhibits, ...read] : [...read, ...exhibits]) seen.push(await next());
      expect(JSON.stringify(seen)).toContain("folio 1");
      expect(JSON.stringify(seen)).toContain("See the letter");
      expect(JSON.stringify(seen)).not.toContain("SECRET");
      reader.dispose();
    }
  });
});

describe("a zip for others, with only what visitors can see", () => {
  it("opens with its pictures, its notes as they are now, and the words of a section whose item is hidden", async () => {
    const own: Library = { ...library, exhibits: [{ ...library.exhibits[0]!, objects: [{ id: asObjectId("h"), source: "/assets/h.png", label: "SECRET", hidden: true }, ...library.exhibits[0]!.objects], sections: [{ id: "s", title: "About it", objectId: "h", prose: "Words that stay" }] }] };
    const first = appendNew([], { target: canvasId, body: { type: "TextualBody", value: "old wording" }, lastEditor: author, now: 1 });
    const { log } = appendEdit(first.log, first.record.logicalId, { body: { type: "TextualBody", value: "as it is now" }, lastEditor: author });
    const shown = publicLibrary(own, () => log), fs = new ZipFilesystem();
    await publishLibrary(fs, shown.library, shown.getLog, { presentOnly: true, getAsset: async () => PNG_BYTES.slice().buffer });
    await openLibraryFromFile(new Blob([fs.toZip().slice().buffer]));
    expect((await loadGallery()).exhibits.map((e) => [e.title, e.cover?.slice(0, 5)])).toEqual([["Voynich", "blob:"]]);
    const { objects, annotationsByObject, sections } = await loadPublishedExhibit(SLUG);
    expect(objects.map((o) => [o.label, o.source.slice(0, 5)])).toEqual([["folio 1", "blob:"]]);
    expect(annotationsByObject.o1!.map((n) => (n.body as { value: string }).value)).toEqual(["as it is now"]);
    expect(sections!.map((s) => [s.objectId, s.prose])).toEqual([["", "Words that stay"]]);
  });
});

describe("two open libraries", () => {
  it("opening, reading and closing one leaves the other as it was", async () => {
    const one = createOpenLibrary(HOME);
    const other = createOpenLibrary(HOME);
    await one.openLibraryFromFile(await zipFile());
    await other.openLibraryFromFile(await zipFile());
    const mine = (await one.loadPublishedExhibit(SLUG)).objects[0]!.source;
    await other.loadPublishedExhibit(SLUG);
    other.dispose();
    expect(other.isPortable()).toBe(false);
    expect(one.isPortable()).toBe(true);
    expect(new Uint8Array(await (await fetch(mine)).arrayBuffer())).toEqual(PNG_BYTES);
    one.dispose();
    await expect(fetch(mine)).rejects.toThrow(); // and it gives its own pictures back
  });
});

describe("published.ts hosted/portable seam (PV-2a)", () => {
  it("defaults to hosted (not portable)", () => {
    expect(isPortable()).toBe(false);
  });

  it("an opened file → portable; loadGallery + loadPublishedExhibit read the zip", async () => {
    await openZip();
    expect(isPortable()).toBe(true);

    const gallery = await loadGallery();
    expect(gallery.exhibits.map((e) => e.slug)).toContain(SLUG);

    const ex = await loadPublishedExhibit(SLUG);
    expect(ex.title).toBe("Voynich");
    expect(ex.objects[0]!.source.startsWith("blob:")).toBe(true); // embedded media resolved via the core seam
    expect(Array.isArray(ex.readings)).toBe(true);
  });

  it("an opened file shows its own pictures in the gallery and in All images", async () => {
    await openZip();
    const pictures = [(await loadGallery()).exhibits[0]!.cover!, (await loadImageIndex())!.images[0]!.thumbnail!];
    for (const picture of pictures) expect(new Uint8Array(await (await fetch(picture)).arrayBuffer())).toEqual(PNG_BYTES);
  });

  it("a superseded concurrent load self-revokes its blobs, keeping the live exhibit's (revoke-race guard)", async () => {
    await openZip();
    const revoked: string[] = [];
    const spy = vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => { revoked.push(String(u)); });
    try {
      // Two loads in flight at once (rapid re-navigation). First call = older seq (superseded), second =
      // latest (survivor). The guard must free the superseded load's OWN blobs and NOT clobber the live
      // revoke handle — without it, both set the handle (last wins) and the first load's blob URLs leak.
      const [a, b] = await Promise.all([loadPublishedExhibit(SLUG), loadPublishedExhibit(SLUG)]);
      const supersededSrc = a.objects[0]!.source; // first call → older seq
      const liveSrc = b.objects[0]!.source; // second call → latest seq (the visible exhibit)
      expect(supersededSrc.startsWith("blob:")).toBe(true);
      expect(liveSrc.startsWith("blob:")).toBe(true);
      expect(supersededSrc).not.toBe(liveSrc); // each load minted its own blob set
      expect(revoked).toContain(supersededSrc); // the superseded load freed its own blobs (no leak)
      expect(revoked).not.toContain(liveSrc); // the live exhibit's blobs were NOT revoked (no early-free)
    } finally {
      spy.mockRestore();
    }
  });

  it("closePortableLibrary returns to hosted", async () => {
    await openZip();
    expect(isPortable()).toBe(true);
    closePortableLibrary();
    expect(isPortable()).toBe(false);
  });
});

describe("mode-detect classifier (ADR-0008) — modeFromProbe", () => {
  // Archie-a2b9: the old single "error" mode collapsed offline and corrupt-deploy, so the shell blamed
  // the reader's connection for a broken deployment. The split is now the contract.
  it("ok → hosted; absent(404) → portable (the ONLY portable signal — never silently portable on failure)", () => {
    expect(modeFromProbe({ kind: "ok" })).toBe("hosted");
    expect(modeFromProbe({ kind: "absent" })).toBe("portable");
  });
  it("offline-vs-deploy split: network throw → offline; 5xx / corrupt body → broken", () => {
    expect(modeFromProbe({ kind: "network" })).toBe("offline");
    expect(modeFromProbe({ kind: "http", status: 500 })).toBe("broken");
    expect(modeFromProbe({ kind: "malformed" })).toBe("broken");
  });
});

describe("probeViewerMode (fetch + classify the four+ outcomes)", () => {
  const stubFetch = (r: { status?: number; json?: unknown; throws?: boolean; bodyReadError?: unknown }) =>
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (r.throws) throw new Error("network down");
      const status = r.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => {
          if (r.bodyReadError !== undefined) throw r.bodyReadError;
          if (r.json === undefined) throw new SyntaxError("bad json");
          return r.json;
        },
      } as unknown as Response;
    }));

  it("short-circuits to portable when a zip is already open (no fetch needed)", async () => {
    await openZip();
    stubFetch({ status: 200, json: { library: {}, exhibits: [] } });
    expect(await probeViewerMode()).toBe("portable");
  });

  it("200 + valid JSON → hosted", async () => { stubFetch({ status: 200, json: { library: {}, exhibits: [] } }); expect(await probeViewerMode()).toBe("hosted"); });
  it("404 → portable (no baked tree)", async () => { stubFetch({ status: 404 }); expect(await probeViewerMode()).toBe("portable"); });
  it("500 → broken (deploy problem, not the reader's connection)", async () => { stubFetch({ status: 500 }); expect(await probeViewerMode()).toBe("broken"); });
  it("network throw → offline", async () => { stubFetch({ throws: true }); expect(await probeViewerMode()).toBe("offline"); });
  it("200 + malformed body (SyntaxError from JSON.parse) → broken (corrupt deployment)", async () => { stubFetch({ status: 200 }); expect(await probeViewerMode()).toBe("broken"); });
  // Optional classifier split (Archie-569d): a TypeError from the body read (the connection dropped
  // mid-transfer, after a 200/headers already arrived) is a READER connectivity failure, not a corrupt
  // deploy — distinct from the SyntaxError case above, which is a fully-received-but-invalid body.
  it("200 + body-read TypeError (connection dropped mid-read) → offline, not broken", async () => {
    stubFetch({ status: 200, bodyReadError: new TypeError("Failed to fetch") });
    expect(await probeViewerMode()).toBe("offline");
  });
});

// Archie-a2b9 done-when: an offline boot and a corrupt-JSON boot show DIFFERENT, accurate messages.
// The copy lives in published.ts (bootErrorMessage) — beside the classifier, not in ViewerShell — so
// this suite can pin it without a DOM.
describe("bootErrorMessage — offline vs deploy-problem copy (Archie-a2b9)", () => {
  it("offline and corrupt-JSON boots read differently, and each is accurate", () => {
    const offline = bootErrorMessage("offline"); //       boot path: fetch threw → probe "network"
    const corrupt = bootErrorMessage("broken"); //        boot path: 200 + unparsable JSON → "malformed"
    expect(offline).not.toBe(corrupt);
    expect(offline).toMatch(/connection/i); //            accurate: the reader's side — check the wifi
    expect(corrupt).not.toMatch(/check your connection/i); // must NOT blame the reader's connection
    expect(corrupt).toMatch(/publish/i); //               accurate: the deploy's side — republish to fix
  });
  it("a probe-ok-but-load-failed boot (e.g. wrong-version marker) reads as a deploy problem, not offline", () => {
    // boot() reaches bootErrorMessage with "hosted" when exhibits.json probes fine yet loadGallery threw
    // (NotAnArchieLibraryError from a wrong-version archie.json marker) — same republish-to-fix copy.
    expect(bootErrorMessage("hosted")).toBe(bootErrorMessage("broken"));
  });
});

describe("libraryFailure — why the library that a page chose does not open", () => {
  it("blames the connection only when nothing answered", async () => {
    expect(await libraryFailure(new FailedReadError("archie.json", new TypeError("Failed to fetch")))).toBe(bootErrorMessage("offline"));
    expect(await libraryFailure(new FailedReadError("archie.json", new DOMException("timed out", "TimeoutError")))).toBe(bootErrorMessage("offline"));
    expect(await libraryFailure(new TypeError("Failed to fetch"))).toBe(bootErrorMessage("offline"));
    expect(await libraryFailure(new Error("a part of Archie", { cause: new TypeError("Failed to fetch dynamically imported module") }))).toBe(bootErrorMessage("offline"));
  });
  it("says that the site is broken when it answered with something else than a library", async () => {
    for (const e of [new SyntaxError("Unexpected token <"), new Error("no such file: exhibits.json"), new FailedReadError("exhibits.json", new Error("HTTP 500"), { status: 500 })])
      expect(await libraryFailure(e)).toBe(bootErrorMessage("broken"));
  });
  describe("and nothing came from another site", () => {
    /** A host: does it answer, and does it let this page read? */
    const host = (answers: boolean, reads: boolean) => (async (_file, init) => {
      if (answers && (reads || init?.mode === "no-cors")) return new Response(null);
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const page = "https://page.test/article";
    beforeEach(() => { vi.stubGlobal("location", new URL(page)); });
    afterEach(() => { vi.unstubAllGlobals(); });
    it("says when the host is there and lets no other page read", async () => {
      expect(await whyNoAnswer("https://files.test/a.archie.zip", host(true, false))).toMatch(/^files\.test does not let other pages read this library\..*CORS/);
      expect(await whyNoAnswer("https://files.test/tree/", host(true, false))).toMatch(/^files\.test does not/);
    });
    it("does not guess: a host that is silent, one that lets it read by now, and the page's own", async () => {
      expect(await whyNoAnswer("https://files.test/a.archie.zip", host(false, false))).toBeNull();
      expect(await whyNoAnswer("https://files.test/a.archie.zip", host(true, true))).toBeNull();
      expect(await whyNoAnswer("a.archie.zip", host(true, false))).toBeNull();
    });
  });
});

describe("entry vectors (file + ?src=)", () => {
  it("openLibraryFromFile opens a .archie.zip blob into portable mode", async () => {
    await openLibraryFromFile(new Blob([new Uint8Array(await buildArchiveBytes())]));
    expect(isPortable()).toBe(true);
    expect((await loadGallery()).exhibits.map((e) => e.slug)).toContain(SLUG);
  });

  it("openLibraryFromSrc fetches + opens; rejects an over-cap library without opening", async () => {
    const bytes = await buildArchiveBytes();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, headers: { get: () => String(bytes.byteLength) }, arrayBuffer: async () => bytes.slice().buffer,
    } as unknown as Response)));
    await openLibraryFromSrc("https://h/x.archie.zip");
    expect(isPortable()).toBe(true);

    closePortableLibrary();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, headers: { get: () => "999" }, arrayBuffer: async () => bytes.slice().buffer,
    } as unknown as Response)));
    await expect(openLibraryFromSrc("https://h/x.archie.zip", 10)).rejects.toThrow(/too large/);
    expect(isPortable()).toBe(false); // rejected before opening
  });

  it("a library that its author saved opens from their disk, and not from a server", async () => {
    const fs = new ZipFilesystem();
    await publishLibrary(fs, library, () => [], { saved: true });
    const bytes = fs.toZip().slice().buffer;
    const files = new Map<string, unknown>([["archie.json", { format: "archie-library", version: 1, generator: "archie", saved: true }], ["exhibits.json", { exhibits: [] }]]);
    vi.stubGlobal("fetch", async (url: string) => (url.endsWith(".zip") ? new Response(bytes) : files.has(url.replace(/^.*\//, "")) ? Response.json(files.get(url.replace(/^.*\//, ""))) : new Response(null, { status: 404 })));
    for (const url of ["https://h/x.archie.zip", "https://h/work/"]) await expect(openLibraryFromSrc(url), url).rejects.toThrow("This is a saved library, not the website.");
    expect(isPortable()).toBe(false);
    await openLibraryFromFile(new Blob([bytes]));
    expect(isPortable()).toBe(true);
  });

  it("openLibraryFromSrc throws on a non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response)));
    await expect(openLibraryFromSrc("https://h/x.archie.zip")).rejects.toThrow(/couldn't open the library/i);
  });

  it("ADR-0020: rejects a JUNK zip (no collection.json/exhibits.json) with a friendly Error, never entering portable mode", async () => {
    // A genuinely non-Archie zip: neither marker NOR a structural index file. Lenient-on-absent
    // accepts an UNMARKED real export (collection.json/exhibits.json present); only a zip with
    // neither is rejected.
    const fs = new ZipFilesystem();
    const f = await (await fs.root()).getFile("hello.txt", { create: true });
    const w = await f.writable();
    await w.write("not archie");
    await w.close();
    const bytes = fs.toZip();
    await expect(openLibraryFromFile(new Blob([new Uint8Array(bytes)]))).rejects.toThrow(/isn't an archie library/i);
    expect(isPortable()).toBe(false); // rejected by the marker gate before it opens
  });

  it("ADR-0020 lenient-on-absent: ACCEPTS an UNMARKED real export (exhibits.json, no archie.json)", async () => {
    // The regression: a pre-marker real export has exhibits.json but no archie.json — it must still open.
    const fs = new ZipFilesystem();
    const f = await (await fs.root()).getFile("exhibits.json", { create: true });
    const w = await f.writable();
    await w.write(JSON.stringify({ library: { id: "x", title: "Recovered" }, exhibits: [] }));
    await w.close();
    const bytes = fs.toZip();
    await openLibraryFromFile(new Blob([new Uint8Array(bytes)]));
    expect(isPortable()).toBe(true); // accepted — structurally a valid Archie library
    closePortableLibrary();
  });
});

// Live source (Q-3): the hall-merge invariants. The OPFS probe is covered in live-source.test.ts.
describe("mergeGalleries (live over hosted)", () => {
  const card = (slug: string, order: number) => ({ slug, title: slug, order });
  const live: ExhibitsJson = { library: { id: "demo", title: "My Library" }, exhibits: [card("mine", 0), card(SLUG, 1)], presentation: {} };
  const hosted: ExhibitsJson = { library: { id: "L", title: "Samples" }, exhibits: [card(SLUG, 0), card("other", 1)], presentation: {} };

  it("live alone carries the hall when no baked tree exists", () => {
    expect(mergeGalleries(live, null)).toBe(live);
  });

  it("live wins a slug collision; hosted-only exhibits remain; the live library identity fronts", () => {
    const merged = mergeGalleries(live, hosted);
    expect(merged.library.title).toBe("My Library");
    expect(merged.exhibits.map((e) => e.slug)).toEqual(["mine", SLUG, "other"]);
    // The colliding slug is the LIVE entry (the author's working copy fronts its published snapshot).
    expect(merged.exhibits.filter((e) => e.slug === SLUG)).toHaveLength(1);
    expect(merged.exhibits.find((e) => e.slug === SLUG)!.order).toBe(1);
  });
});

// V7: a tree-relative cover/thumbnail resolved against the PAGE and 404'd, so an exhibit whose baked
// cover was sitting on disk rendered as a bare title. Absolute refs must pass through untouched — most
// seeded covers are remote IIIF derivatives, and a live/OPFS-fronted exhibit hands us a usable URL.
describe("publishedAssetUrl — tree-relative refs need the serving base (V7)", () => {
  it("prefixes a tree-relative path", () => {
    expect(publishedAssetUrl("screenshots/assets/o1.png")).toMatch(/published\/screenshots\/assets\/o1\.png$/);
  });
  it("passes absolute and special-scheme URLs through untouched", () => {
    for (const u of [
      "https://collections.library.yale.edu/iiif/2/1/full/400,/0/default.jpg",
      "http://x/y.png",
      "//cdn.example/z.png",
      "/already/rooted.png",
      "blob:http://localhost/abc",
      "data:image/png;base64,iVBOR",
    ]) expect(publishedAssetUrl(u)).toBe(u);
  });
});

// Archie-6d85 — `?src=` used to accept zip BYTES only, and the hosted tree read was pinned to this
// deploy's own /published. So no URL existed that opened somebody else's published tree here. A
// non-.zip src is a TREE BASE.
describe("?src= opens a published TREE, not only a zip (Archie-6d85)", () => {
  const TREE = "https://elsewhere.example/lib";
  /** A tree host: archie.json + exhibits.json under `base`, 404 for anything else. */
  function serveTree(base: string, opts: { marker?: unknown; exhibits?: unknown } = {}) {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const path = url.startsWith(`${base}/`) ? url.slice(base.length + 1).split("?")[0] : null;
      const body = path === "archie.json" ? (opts.marker ?? { format: "archie-library", version: 1 })
        : path === "exhibits.json" ? (opts.exhibits ?? { library: { title: "Foreign" }, exhibits: [] })
        : null;
      if (body === null) return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer } as unknown as Response;
    });
  }

  it("a non-.zip src repoints the hosted reader at that tree — and does NOT enter portable mode", async () => {
    vi.stubGlobal("fetch", serveTree(TREE));
    await openLibraryFromSrc(TREE);
    expect(isPortable()).toBe(false); // a tree is read lazily over HTTP, not pulled down as one payload
    expect((await loadGallery()).library.title).toBe("Foreign");
  });

  // "" = a library that was never deployed from Studio: its tree has relative refs.
  const REMOTE = "https://collections.library.yale.edu/iiif/2/1006076";
  it.each([
    ["Archie's own site", HOME, CANONICAL_BASE],
    ["Archie's own site", HOME, ""],
    ["someone's page", undefined, "https://first-host.example/lib/"],
    ["someone's page", undefined, ""],
  ])("on %s, reads an exhibit's image, thumbnail and tile directory from the serving tree (%#)", async (_page, home, baseUrl) => {
    const { openLibraryFromSrc, loadPublishedExhibit } = createOpenLibrary(home);
    const fs = new MemoryFilesystem();
    const imported: Library = {
      id: asLibraryId("L"), title: "Lib",
      exhibits: [{ id: asExhibitId("e1"), slug: "rebased", title: "R", objects: [{ id: asObjectId("o1"), source: "/assets/pic.jpg", thumbnail: "/assets/pic.jpg", label: "Big" },
        { id: asObjectId("o2"), source: REMOTE, label: "Elsewhere" }] }],
    };
    await publishLibrary(fs, imported, () => [], {
      baseUrl,
      getAsset: async () => new Uint8Array([1]).buffer,
      getThumbnail: async () => new Uint8Array([2]).buffer,
      tileObject: async () => ({
        descriptor: { kind: "dzi", width: 8, height: 6, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "pic.jpg_files" },
        tiles: new Map([["0/0_0.jpg", new Blob([new Uint8Array([3])])]]),
      }),
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const file = await tryResolveFile(fs, String(input).slice(TREE.length + 1).split("?")[0]!.split("/"));
      return file ? new Response(await file.readable()) : new Response("", { status: 404 });
    }));
    await openLibraryFromSrc(TREE);
    const { objects } = await loadPublishedExhibit("rebased");
    expect(objects[0]).toMatchObject({
      source: `${TREE}/rebased/assets/pic.jpg`,
      thumbnail: `${TREE}/rebased/assets-thumb/pic.jpg`,
      tileSource: { kind: "dzi", filesPath: `${TREE}/rebased/pic.jpg_files` },
    });
    expect(objects[1]!.source).toBe(REMOTE); // never on this tree
  });

  it("a trailing slash is normalised, so the tree's own links work either way", async () => {
    vi.stubGlobal("fetch", serveTree(TREE));
    await openLibraryFromSrc(`${TREE}/`);
    expect(publishedAssetUrl("a.png")).toBe(`${TREE}/a.png`);
  });

  it("a URL that is merely a WEBSITE fails, and does not strand the viewer on a dead tree", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, headers: { get: () => null } } as unknown as Response)));
    await expect(openLibraryFromSrc("https://example.com/blog")).rejects.toThrow();
    // The base must be restored — otherwise every subsequent hosted read would 404 against the
    // failed URL and the viewer would look permanently broken rather than having refused one src.
    expect(publishedAssetUrl("a.png")).not.toContain("example.com");
  });

  it("a WRONG-SCHEMA marker is refused (the ADR-0020 gate applies to a foreign tree too)", async () => {
    vi.stubGlobal("fetch", serveTree(TREE, { marker: { format: "not-archie", version: 1 } }));
    await expect(openLibraryFromSrc(TREE)).rejects.toThrow();
    expect(publishedAssetUrl("a.png")).not.toContain(TREE);
  });

  it("a .zip-LESS url that actually serves zip bytes still opens as a zip (the embed's fallback)", async () => {
    const bytes = await buildArchiveBytes();
    // No archie.json, no exhibits.json — the tree read fails; the body is a real zip.
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, headers: { get: () => String(bytes.byteLength) },
      arrayBuffer: async () => bytes.slice().buffer,
    } as unknown as Response)));
    await openLibraryFromSrc("https://h/library-download");
    expect(isPortable()).toBe(true);
    expect((await loadGallery()).exhibits.map((e) => e.slug)).toContain(SLUG);
  });
});

it("says why this browser's own library is not in the gallery while Studio has a change to finish, and stops when it is", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let end: "waits" | "broken" | "done" = "waits";
  const reader = createOpenLibrary({ ...HOME, readLiveTree: async () => {
    if (end === "waits") throw new StudioHasToFinishError("/studio/");
    if (end === "broken") throw new Error("not readable");
    return null;
  } });
  expect(reader.studioHasToFinish()).toBeNull();
  await reader.initLiveSource();
  expect(reader.studioHasToFinish()?.studio).toBe("/studio/");
  end = "broken";
  await reader.initLiveSource();
  expect(reader.studioHasToFinish()).toBeNull();
  end = "waits";
  await reader.initLiveSource();
  end = "done";
  await reader.initLiveSource();
  expect(reader.studioHasToFinish()).toBeNull();
});
