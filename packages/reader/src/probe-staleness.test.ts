// PROBE (Issues 23/24) — characterizes the hosted viewer's read/staleness behavior via a mocked fetch.
import { describe, it, expect, afterEach, vi } from "vitest";
import { createOpenLibrary, type HomeLibrary } from "./published.js";

/** What Archie's own site gives its reader; this browser has no Studio library. */
const CANONICAL_BASE = "https://archie.example/viewer/published/";
const HOME: HomeLibrary = { tree: "/published", base: CANONICAL_BASE, readLiveTree: async () => null };

const { loadImageIndex, loadPublishedExhibit, loadGallery } = createOpenLibrary(HOME);

afterEach(() => vi.unstubAllGlobals());

type Handler = (url: string) => { status: number; body?: unknown };
function stub(handler: Handler): string[] {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(u);
    const r = handler(u);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      // Hosted reads go through core's HttpFilesystem, which uses only headers.get and arrayBuffer.
      headers: { get: () => null },
      arrayBuffer: async () => new TextEncoder().encode(r.body === undefined ? "" : JSON.stringify(r.body)).buffer,
    } as unknown as Response;
  }));
  return urls;
}

describe("hosted schema gate — loadGallery reads archie.json (READPOLICY rp2)", () => {
  const emptyExhibits = { library: { id: "L", title: "L" }, exhibits: [], presentation: {} };
  it("PRESENT NEWER-version marker → rejects cleanly, advising the READER [rp2]", async () => {
    stub((u) => {
      if (u.includes("archie.json")) return { status: 200, body: { format: "archie-library", version: 999 } };
      if (u.includes("exhibits.json")) return { status: 200, body: emptyExhibits };
      return { status: 404 };
    });
    // Archie-69f9 split the old catch-all "different version" into direction-specific advice. Nothing
    // the author can do to the FILE fixes a newer-than-reader tree, so the message must point at Archie.
    await expect(loadGallery()).rejects.toThrow(/newer version of Archie.*Update Archie/is);
  });

  it("PRESENT OLDER-version marker → still rejects while no migration covers it [rp2, Archie-69f9]", async () => {
    // The direction this suite never covered, and the one 69f9 changed. An older tree is now the
    // MIGRATABLE direction — but only where the registry reaches, and it is empty, so this must still
    // refuse. If someone appends a migration and forgets this reader, this test is what notices.
    stub((u) => {
      if (u.includes("archie.json")) return { status: 200, body: { format: "archie-library", version: 0 } };
      if (u.includes("exhibits.json")) return { status: 200, body: emptyExhibits };
      return { status: 404 };
    });
    await expect(loadGallery()).rejects.toThrow(/no migration for schema v1/i);
  });
  it("an OLDER tree the registry DOES cover migrates on read — the wiring, not just the gate [Archie-5c8d]", async () => {
    // Content reads must go through hostedSource(), which migrates. Red-green: using the raw
    // `httpSource` in loadGallery turns this red.
    const { TREE_MIGRATIONS } = await import("@render/core");
    TREE_MIGRATIONS.push({
      to: 1,
      description: "test",
      scope: "doc",
      path: (p: string) => p === "exhibits.json",
      up: (d: unknown) => ({ ...(d as object), exhibits: [{ id: "E", slug: "e", title: "Migrated", order: 0 }] }),
    });
    try {
      stub((u) => {
        if (u.includes("archie.json")) return { status: 200, body: { format: "archie-library", version: 0 } };
        if (u.includes("exhibits.json")) return { status: 200, body: emptyExhibits };
        return { status: 404 };
      });
      const gallery = await loadGallery();
      expect(gallery.exhibits.map((e) => e.title)).toEqual(["Migrated"]); // fixture ships [] — so this
      // cannot pass by accident of the stub, and an unwired reader returns [] instead.
    } finally {
      TREE_MIGRATIONS.length = 0;
    }
  });

  it("ABSENT marker (404) → lenient-accept when exhibits.json parses [rp2]", async () => {
    stub((u) => {
      if (u.includes("archie.json")) return { status: 404 };
      if (u.includes("exhibits.json")) return { status: 200, body: emptyExhibits };
      return { status: 404 };
    });
    expect((await loadGallery()).exhibits).toEqual([]);
  });
  it("PRESENT foreign marker → rejected [rp2]", async () => {
    stub((u) => (u.includes("archie.json") ? { status: 200, body: { format: "not-archie" } } : { status: 200, body: emptyExhibits }));
    await expect(loadGallery()).rejects.toThrow(/isn't an archie library/i);
  });
});

describe("loadImageIndex — a 5xx images.json degrades to no wall", () => {
  it("images.json 500 → null, the same as an absent index", async () => {
    stub(() => ({ status: 500 }));
    const idx = await loadImageIndex();
    expect(idx).toBeNull();
  });
});

describe("generation keying + hostedCache invalidation (STALENESS st2)", () => {
  const manifest = {
    "@context": "http://iiif.io/api/presentation/3/context.json",
    id: "m", type: "Manifest", label: { none: ["One"] },
    items: [{ id: "https://u/rd/canvas/o1", type: "Canvas", label: { none: ["o1"] }, height: 1, width: 1,
      items: [], annotations: [{ id: "https://u/rd/canvas/o1/annotations.json", type: "AnnotationPage", items: [] }] }],
  };
  const emptyExhibits = { library: { id: "L", title: "L" }, exhibits: [], presentation: {} };
  const serve = (gen: string): Handler => (u) => {
    if (u.includes("archie.json")) return { status: 200, body: { format: "archie-library", version: 1, generation: gen } };
    if (u.includes("exhibits.json")) return { status: 200, body: emptyExhibits };
    if (u.includes("manifest.json")) return { status: 200, body: manifest };
    return { status: 404 };
  };

  // Distinct generation per test: module state (hostedGeneration/hostedCache) persists across tests, so a
  // unique gen makes each first loadGallery a genuine change → a clean cache-clear (no cross-test bleed).
  it("after loadGallery, every hosted CONTENT fetch is keyed ?g=<generation>; archie.json is NOT [st2]", async () => {
    const urls = stub(serve("gk1"));
    await loadGallery();
    await loadPublishedExhibit("rd");
    const content = urls.filter((u) => /manifest\.json|exhibits\.json/.test(u));
    expect(content.length).toBeGreaterThan(0);
    expect(content.every((u) => u.includes("?g=gk1"))).toBe(true); // content pinned to the generation
    expect(urls.filter((u) => u.includes("archie.json")).every((u) => !u.includes("?g="))).toBe(true); // marker fresh
  });

  it("hostedCache serves within a generation, but a generation CHANGE invalidates it (no gen A after B) [st2]", async () => {
    const urls = stub(serve("gk2"));
    await loadGallery();
    await loadPublishedExhibit("rd");
    const a1 = urls.filter((u) => u.includes("rd/manifest.json")).length;
    await loadPublishedExhibit("rd"); // same generation → served from cache
    const a2 = urls.filter((u) => u.includes("rd/manifest.json")).length;
    expect(a2).toBe(a1); // cached within gk2 (no extra fetch)

    vi.unstubAllGlobals();
    const urls2 = stub(serve("gk3")); // republish: archie.json now reports a new generation
    await loadGallery(); // refreshLive path — detects the mismatch, clears the cache
    await loadPublishedExhibit("rd");
    expect(urls2.filter((u) => u.includes("rd/manifest.json")).length).toBe(1); // re-fetched under gk3 (cache busted)
    expect(urls2.some((u) => u.includes("rd/manifest.json?g=gk3"))).toBe(true);
  });
});

describe("hostedRebase note-body ${BASE} cite → serving origin (STALENESS st4)", () => {
  it("rewrites a ${BASE} image URL embedded in a note body; leaves remote URLs alone", async () => {
    const note = {
      id: "https://u/st4/canvas/o1/a1", type: "Annotation",
      target: "https://u/st4/canvas/o1",
      body: { type: "TextualBody", value: `see ![](${CANONICAL_BASE}screenshots/x.png) and https://remote/y.png` },
    };
    const manifest = {
      "@context": "http://iiif.io/api/presentation/3/context.json",
      id: "m", type: "Manifest", label: { none: ["St4"] },
      items: [{ id: "https://u/st4/canvas/o1", type: "Canvas", label: { none: ["o1"] }, height: 1, width: 1,
        items: [], annotations: [{ id: "https://u/st4/canvas/o1/annotations.json", type: "AnnotationPage", items: [note] }] }],
    };
    stub((u) => (u.includes("st4/manifest.json") ? { status: 200, body: manifest } : { status: 404 }));
    const ex = await loadPublishedExhibit("st4");
    const value = (ex.annotationsByObject.o1![0]!.body as { value: string }).value;
    expect(value).toContain("/published/screenshots/x.png"); // ${BASE} cite rebased to the serving origin
    expect(value).not.toContain(CANONICAL_BASE); // no canonical BASE left behind
    expect(value).toContain("https://remote/y.png"); // remote URL untouched
  });
});
