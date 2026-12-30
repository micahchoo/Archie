// Runs the real createIngestFlows factory (not a reimplementation) against a minimal in-memory IngestContext.
// "NEGSPACE row N" in a describe title refers to docs/state/NEGSPACE.md.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { summarizeFolderImport } from "./create-exhibit-dialog.js";
import { createIngestFlows } from "./ingest-flows.js";
import { setWriterGate } from "./save-queue.svelte.js";
import { makeCtx } from "./fake-ingest-context.js";
import { NotStoredError } from "./library-meta.svelte.js";
import { createUndoWire } from "./undo-wire.js";
import { AnnotationSession, MemoryFilesystem, asClientId } from "@render/core";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { stubStore } from "./stub-store.js";
import { saveAssetFile, saveThumbFile, type ExhibitMeta } from "./store.js";
import { bakeDisplayMaster, bakeThumbnail, downscaleIfNeeded } from "./bake.js";
import { count, DRAWN, fixture } from "./location/evidence.js";
import type { ManifestPlan } from "./iiif-import.js";
import type { DiscoveredManifest } from "./collection-import.js";

// OPFS isn't available in the node test env; the AV branch of addObjectFromFile is the
// simplest deterministic path through it (no EXIF/downscale/thumbnail image decoding either), so
// most tests below use audio files and stub the file-write calls.
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  saveAssetFile: vi.fn(async () => {}),
  saveOriginalFile: vi.fn(async () => {}),
  saveThumbFile: vi.fn(async () => {}),
}));

// The TIFF transcode decodes via UTIF + canvas (browser-only, like bake.js) — mock it the same way so
// the WIRING is provable headless: a tiff-MIME file must route here, and its output must become the
// stored master. The real decode is verified in the browser (tiff-transcode.ts header).
vi.mock("./tiff-transcode.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tiff-transcode.js")>()), // real isTiffMime — only the decode is stubbed
  transcodeTiff: vi.fn(async () => ({ blob: new Blob([new Uint8Array([1])], { type: "image/webp" }), width: 8, height: 8 })),
}));

// The image path decodes via bake.ts (createImageBitmap), absent in the test env — mock it so an image
// file's processing is deterministic AND so a marked "corrupt" file can REJECT the way a real undecodable
// image does (bakeDisplayMaster/downscaleIfNeeded throw), which the defect-1 skip-and-tally test needs.
vi.mock("./bake.js", () => ({
  bakeDisplayMaster: vi.fn(async () => ({ blob: new Blob([new Uint8Array([0])]), width: 10, height: 10 })),
  downscaleIfNeeded: vi.fn(async (file: File) => {
    if (file.name.includes("corrupt")) throw new Error("createImageBitmap: undecodable image");
    return { blob: file, width: 10, height: 10 };
  }),
  bakeThumbnail: vi.fn(async () => null),
}));

describe("newExhibitFromManifest — mid-flow exhibit switch (NEGSPACE row 3)", () => {
  it("keeps every planned object on the exhibit the import created, even if the user switches away mid-import", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    // Pre-existing exhibit the user will "switch to" mid-import.
    exhibits.push({ id: "ex-other", slug: "other", title: "Other", objects: [] } as unknown as ExhibitMeta);

    // Stub global fetch to return a 2-canvas P3 manifest; as the batch lands, flip ctx.currentSlug() to
    // "other" — simulating the user clicking into a different exhibit mid-import. The import targets the
    // PINNED slug (passed to appendObjects), so the switch must not redirect any object.
    const manifest = {
      type: "Manifest",
      label: { none: ["Imported"] },
      items: [
        { type: "Canvas", items: [{ items: [{ body: { id: "https://x/1.jpg", type: "Image" } }] }] },
        { type: "Canvas", items: [{ items: [{ body: { id: "https://x/2.jpg", type: "Image" } }] }] },
      ],
    };
    stubSingleFetch(manifest, { contentLength: 512 });

    const origAppendObjects = ctx.lib.appendObjects.bind(ctx.lib);
    let calls = 0;
    ctx.lib.appendObjects = async (slug: string, objs: any[]) => {
      calls++;
      if (calls === 1) switchTo("other"); // user navigates away as the batch lands
      return origAppendObjects(slug, objs);
    };

    await flows.newExhibitFromManifest("https://x/manifest.json");

    const imported = exhibits.find((e) => e.slug === "imported")!;
    const other = exhibits.find((e) => e.slug === "other")!;
    expect(imported.objects.length).toBe(2); // BOTH objects landed on the exhibit the import created
    expect(other.objects.length).toBe(0); // none leaked onto the exhibit the user switched to
  });
});

describe("newExhibitFromFolder — mid-flow exhibit switch (NEGSPACE row 4)", () => {
  it("keeps a group's files on its own exhibit even if the user switches exhibits between files", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-other", slug: "other", title: "Other", objects: [] } as unknown as ExhibitMeta);

    const makeFile = (name: string) => Object.assign(new File([new Uint8Array([0])], name, { type: "audio/mpeg" }), { webkitRelativePath: `roll/${name}` });
    const files = [makeFile("a.mp3"), makeFile("b.mp3")];

    const origAppendObjects = ctx.lib.appendObjects.bind(ctx.lib);
    let calls = 0;
    ctx.lib.appendObjects = async (slug: string, objs: any[]) => {
      calls++;
      if (calls === 1) switchTo("other"); // user navigates away as the group's batch lands
      return origAppendObjects(slug, objs);
    };

    await flows.newExhibitFromFolder(files);

    const roll = exhibits.find((e) => e.slug === "roll")!;
    const other = exhibits.find((e) => e.slug === "other")!;
    expect(roll.objects.length).toBe(2); // both files landed on the folder's own exhibit
    expect(other.objects.length).toBe(0); // none leaked onto the exhibit the user switched to
  });
});

describe("a folder of folders as one exhibit", () => {
  const files = () => ["Box 10/1.mp3", "Box 2/2.mp3", "Box 2/1.mp3", "cover.mp3"].map((path) =>
    Object.assign(new File([new Uint8Array([0])], path.split("/").pop()!, { type: "audio/mpeg" }), { webkitRelativePath: `Archive/${path}` }));
  const itemsOf = (exhibit: ExhibitMeta | undefined) => exhibit?.objects.map((o) => [o.label, ...(o.metadata ?? []).map((m) => `${m.label}: ${m.value}`)].join(" · "));
  const wanted = ["cover", "1 · Folder: Box 2", "2 · Folder: Box 2", "1 · Folder: Box 10"];

  it("comes in folder by folder, and each item keeps the name of its folder", async () => {
    const { ctx, exhibits } = makeCtx();
    await createIngestFlows(ctx).newExhibitFromFolder(files(), "Archive");
    expect(itemsOf(exhibits.find((e) => e.title === "Archive"))).toEqual(wanted);
  });
  it("and the exact name of its file, which storage and a title change", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    exhibits.push({ id: "ex-other", slug: "other", title: "Other", objects: [] } as unknown as ExhibitMeta);
    switchTo("other");
    const flows = createIngestFlows(ctx), names = ["Свадьба 1.mp3", "photo [1].MP3"], [one, two] = names.map((name) => new File([new Uint8Array([0])], name, { type: "audio/mpeg" }));
    await flows.addFiles([one!]);
    await flows.addObjectFromFile(two!);
    expect(exhibits.find((e) => e.slug === "other")!.objects.map((o) => o.fileName)).toEqual(names);
  });
  it("does the same in an exhibit that is there already", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    exhibits.push({ id: "ex-other", slug: "other", title: "Other", objects: [] } as unknown as ExhibitMeta);
    switchTo("other");
    await createIngestFlows(ctx).addFiles(files());
    expect(itemsOf(exhibits.find((e) => e.slug === "other"))).toEqual(wanted);
  });
});

describe("newExhibitFromFolder / newExhibitFromManifest — optional title override (Archie-46bf)", () => {
  const makeFile = (dir: string, name: string) =>
    Object.assign(new File([new Uint8Array([0])], name, { type: "audio/mpeg" }), { webkitRelativePath: `${dir}/${name}` });

  it("uses the override title when the folder makes exactly one exhibit", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    await flows.newExhibitFromFolder([makeFile("roll", "a.mp3")], "My custom title");
    expect(exhibits[0]!.title).toBe("My custom title");
  });

  it("falls back to the folder-derived name when no override is given", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    await flows.newExhibitFromFolder([makeFile("roll", "a.mp3")]);
    expect(exhibits[0]!.title).toBe("roll");
  });

  it("falls back to the folder-derived name when the override is blank/whitespace", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    await flows.newExhibitFromFolder([makeFile("roll", "a.mp3")], "   ");
    expect(exhibits[0]!.title).toBe("roll");
  });

  const oneCanvasManifest = {
    type: "Manifest",
    label: { none: ["Manifest label"] },
    items: [{ type: "Canvas", items: [{ items: [{ body: { id: "https://x/1.jpg", type: "Image" } }] }] }],
  };

  it("uses the override title over the manifest's own label", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    stubSingleFetch(oneCanvasManifest);
    await flows.newExhibitFromManifest("https://x/manifest.json", "My custom title");
    expect(exhibits[0]!.title).toBe("My custom title");
  });

  it("falls back to the manifest's own label when no override is given", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    stubSingleFetch(oneCanvasManifest);
    await flows.newExhibitFromManifest("https://x/manifest.json");
    expect(exhibits[0]!.title).toBe("Manifest label");
  });

  it("falls back to the manifest's own label when the override is blank/whitespace", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    stubSingleFetch(oneCanvasManifest);
    await flows.newExhibitFromManifest("https://x/manifest.json", "   ");
    expect(exhibits[0]!.title).toBe("Manifest label");
  });
});

describe("importing a manifest the dialog already previewed", () => {
  const previewed: ManifestPlan = { title: "Previewed", objects: [{ source: "https://x/previewed.jpg", label: "Previewed page" }] };
  const served = {
    type: "Manifest",
    label: { none: ["Served"] },
    items: [{ type: "Canvas", label: { none: ["Served page"] }, items: [{ items: [{ body: { id: "https://x/served.jpg", type: "Image" } }] }] }],
  };
  const entryPoints = {
    newExhibitFromManifest: (flows: ReturnType<typeof createIngestFlows>, plan?: ManifestPlan) =>
      flows.newExhibitFromManifest("https://x/manifest.json", undefined, plan),
    addManifestToExhibit: (flows: ReturnType<typeof createIngestFlows>, plan?: ManifestPlan) =>
      flows.addManifestToExhibit("https://x/manifest.json", plan),
  };

  for (const [name, run] of Object.entries(entryPoints)) {
    async function importWith(plan?: ManifestPlan) {
      const { ctx, exhibits } = makeCtx();
      if (name === "addManifestToExhibit") await ctx.newExhibit("Mine");
      stubSingleFetch(served);
      await run(createIngestFlows(ctx), plan);
      return exhibits[0]!.objects.map((o) => o.label);
    }

    it(`${name} imports a given plan without fetching`, async () => {
      expect(await importWith(previewed)).toEqual(["Previewed page"]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it(`${name} ends by saying what the manifest holds and the exhibit does not`, async () => {
      const { ctx } = makeCtx();
      const said = vi.spyOn(ctx, "setImportNote");
      if (name === "addManifestToExhibit") await ctx.newExhibit("Mine");
      stubSingleFetch({ ...served, items: [...served.items, { type: "Canvas", items: [] }] });
      await run(createIngestFlows(ctx));
      expect(said).toHaveBeenCalledWith("Added 1 item. Left out: 1 canvas with nothing Archie can show.", "problem");
      said.mockClear();
      await run(createIngestFlows(ctx), structuredClone(previewed));
      if (name === "addManifestToExhibit") expect(said.mock.calls).toEqual([["Added 1 item to “Mine”."]]);
      else expect(said).not.toHaveBeenCalled();
    });

    it(`${name} fetches when no plan is given`, async () => {
      expect(await importWith()).toEqual(["Served page"]);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  }
});

describe("no-byte-cap fixes (NEGSPACE rows 5-7)", () => {
  it("newExhibitFromManifest rejects a huge response via the declared content-length, before reading the body", async () => {
    const { ctx } = makeCtx();
    const flows = createIngestFlows(ctx);
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      headers: new Headers({ "content-length": String(64 * 1024 * 1024) }), // over the 32 MB cap
      arrayBuffer,
    })));
    await flows.newExhibitFromManifest("https://x/huge-manifest.json");
    expect(arrayBuffer).not.toHaveBeenCalled(); // rejected on the declared header — body never read
  });

  it("newExhibitFromManifest rejects a huge response by actual size when content-length is absent/lying", async () => {
    const { ctx, alerts } = makeCtx();
    const flows = createIngestFlows(ctx);
    const big = new ArrayBuffer(33 * 1024 * 1024); // over the 32 MB cap, no content-length header at all
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, headers: new Headers(), arrayBuffer: async () => big })));
    await flows.newExhibitFromManifest("https://x/huge-manifest.json");
    expect(alerts.at(-1)).toMatch(/too large/);
  });

  it("importNotesCsv rejects a file over the local-text-import cap without reading it", async () => {
    const { ctx, notes } = makeCtx();
    const flows = createIngestFlows(ctx);
    const text = vi.fn(async () => "object,comment\n,hi\n");
    const file = { name: "huge.csv", size: 65 * 1024 * 1024, text } as unknown as File;
    await flows.importNotesCsv(file);
    expect(text).not.toHaveBeenCalled();
    expect(notes.at(-1)).toMatch(/too large/);
  });

  it("importNotesWadm rejects a file over the local-text-import cap without reading it", async () => {
    const { ctx, notes } = makeCtx();
    const flows = createIngestFlows(ctx);
    const text = vi.fn(async () => "{}");
    const file = { name: "huge.json", size: 65 * 1024 * 1024, text } as unknown as File;
    await flows.importNotesWadm(file);
    expect(text).not.toHaveBeenCalled();
    expect(notes.at(-1)).toMatch(/too large/);
  });
});

describe("the same notes from a file again", () => {
  const csv = () => new File(["object,comment,x,y,w,h\n,one,1,10,20,20\n,two,2,10,20,20\n,three,3,10,20,20\n"], "n.csv");
  const page = (canvas: string, unit = "pixel:") => new File([JSON.stringify({ type: "AnnotationPage", items: ["one", "two", "three"].map((value, i) => ({
    type: "Annotation", body: [{ type: "TextualBody", value, purpose: "commenting" }],
    target: { type: "SpecificResource", source: canvas, selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: `xywh=${unit}${i},10,20,20` } },
  })) })], "n.json");
  it.each(["csv", "wadm"] as const)("%s: a note that is gone is added again, and one that is here is not, also when its text was changed", async (kind) => {
    const { ctx, notes, exhibits, switchTo } = makeCtx();
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [{ id: "o1", source: "/m.png", label: "Item", width: 100, height: 100 }] } as unknown as ExhibitMeta);
    switchTo("a");
    const session = new AnnotationSession(() => asClientId("alice")), wire = createUndoWire(() => session, () => {});
    Object.assign(ctx, { session: () => wire, currentObjectId: () => "o1", canvasIdOf: (id: string) => `https://example.org/canvas/${id}` });
    const flows = createIngestFlows(ctx);
    const put = async () => { await (kind === "csv" ? flows.importNotesCsv(csv()) : flows.importNotesWadm(page(ctx.canvasIdOf("o1")))); return [wire.notes().length, notes.at(-1)]; };
    const from = kind === "csv" ? " from your CSV" : "";
    expect(await put()).toEqual([3, `Added 3 notes${from}.`]);
    wire.undo();
    expect(await put()).toEqual([3, `Added 3 notes${from}.`]);
    expect(await put()).toEqual([3, "No notes were added. 3 are already here."]);
    if (kind === "wadm") { // the page of a public copy has the same boxes without the unit
      await flows.importNotesWadm(page(ctx.canvasIdOf("o1"), ""));
      expect([wire.notes().length, notes.at(-1)]).toEqual([3, "No notes were added. 3 are already here."]);
    }
    const [first, second] = wire.notes();
    wire.editNote(first!.logicalId, { body: [{ type: "TextualBody", value: "One, corrected", purpose: "commenting" }] });
    wire.deleteNote(second!.logicalId); // on purpose: the file asks for it again, and one Undo takes that back
    expect(await put()).toEqual([3, `Added 1 note${from}. 2 are already here.`]);
    wire.undo();
    expect(wire.notes()).toHaveLength(2);
  });
});

it("a place in percent on a picture without a size waits under “To place”, and the message says so", async () => {
  const waits: unknown[] = [];
  const { ctx, notes, exhibits, switchTo } = makeCtx({ addPendingNotes: (all) => { const fresh = all.length - waits.length; waits.push(...all.slice(waits.length)); return fresh; } });
  exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [{ id: "o1", source: "/m.png", label: "Item" }] } as unknown as ExhibitMeta);
  switchTo("a");
  const wire = createUndoWire(() => new AnnotationSession(() => asClientId("alice")), () => {});
  Object.assign(ctx, { session: () => wire, canvasIdOf: (id: string) => `https://example.org/canvas/${id}` });
  const put = () => createIngestFlows(ctx).importNotesWadm(new File([JSON.stringify({ type: "Annotation", body: "a note", target: "https://example.org/canvas/o1#xywh=percent:1,2,3,4" })], "n.json"));
  await put();
  expect([waits, notes.at(-1)]).toEqual([[{ objectId: "o1", comment: "a note", tags: [] }], "1 note waits under “To place” until you draw its region."]);
  await put();
  expect([waits.length, notes.at(-1)]).toEqual([1, "No notes were added. 1 is already here."]);
});

describe("notes from a file for a picture that was turned here (ADR-0033)", () => {
  const start = (kind: "csv" | "wadm", answer: () => boolean = () => true) => {
    const asked: [readonly string[], number][] = [], waits: unknown[] = [];
    const { ctx, notes, exhibits, switchTo } = makeCtx({
      confirmTurned: async (labels, n) => { asked.push([labels, n]); return answer(); },
      addPendingNotes: (all) => { waits.push(...all); return all.length; },
    });
    const item = (id: string, label: string, turned?: 1) => ({ id, label, source: "/m.png", width: 100, height: 100, ...(turned ? { turned } : {}) });
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [item("map", "Map of 1890", 1), item("plan", "Plan", 1), item("flat", "Letter")] } as unknown as ExhibitMeta);
    switchTo("a");
    const session = new AnnotationSession(() => asClientId("alice")), wire = createUndoWire(() => session, () => {});
    Object.assign(ctx, { session: () => wire, canvasIdOf: (id: string) => `https://example.org/canvas/${id}` });
    const flows = createIngestFlows(ctx);
    const put = (...on: string[]) => kind === "csv"
      ? flows.importNotesCsv(new File([`object,comment,x,y,w,h\n${on.map((id, i) => `${id},n${i},1,10,20,20`).join("\n")}\n`], "n.csv"))
      : flows.importNotesWadm(new File([JSON.stringify({ type: "AnnotationPage", items: on.map((id, i) => ({
        type: "Annotation", body: [{ type: "TextualBody", value: `n${i}`, purpose: "commenting" }], target: `https://example.org/canvas/${id}#xywh=1,10,20,20`,
      })) })], "n.json"));
    return { asked, waits, wire, notes, put, flows, switchTo };
  };
  describe.each(["csv", "wadm"] as const)("%s", (kind) => {
    it("asks first, and names the turned pictures that get notes and no other", async () => {
      let before = -1;
      const t = start(kind, () => { before = t.wire.notes().length; return true; });
      await t.put("map", "map", "flat");
      expect(t.asked).toEqual([[["Map of 1890"], 2]]);
      expect([before, t.wire.notes().length]).toEqual([0, 3]);
    });
    it("adds nothing when the person stops, or is in another exhibit by then", async () => {
      const no = start(kind, () => false);
      await no.put("map", "flat");
      expect([no.wire.notes().length, no.notes.at(-1)]).toEqual([0, "No notes were added."]);
      const left = start(kind, () => { left.switchTo("b"); return true; });
      await left.put("map");
      expect(left.wire.notes()).toHaveLength(0);
    });
    it("does not ask for pictures that were not turned, or for notes that are here already", async () => {
      const t = start(kind);
      await t.put("flat");
      expect(t.asked).toHaveLength(0);
      await t.put("map");
      await t.put("map");
      expect(t.asked).toHaveLength(1);
    });
  });
  it("does not ask for the rows of a list that have no place", async () => {
    const t = start("csv");
    await t.flows.importNotesCsv(new File(["object,comment\nmap,somewhere\n"], "n.csv"));
    expect([t.asked.length, t.waits.length]).toEqual([0, 1]);
  });
});

// ── Collection ingest (Archie-656a, PLAN §5–6) ──────────────────────────────────────────────────
const ref = (id: string, trail: string[], label?: string): DiscoveredManifest =>
  ({ id, trail, ...(label ? { label } : {}) });

// A minimal one-canvas P3 manifest whose label is `label` — createExhibitFromPlan slugs the exhibit from it.
const manifestJson = (label: string) => ({
  type: "Manifest",
  label: { none: [label] },
  items: [{ type: "Canvas", items: [{ items: [{ body: { id: `https://x/${label}.jpg`, type: "Image" } }] }] }],
});

/** Stub global fetch for a pool of manifest URLs. `delay` staggers completion (to force out-of-order
 *  arrival); `status >= 400` makes that URL fail (→ skip). Honors the AbortSignal passed by fetchJsonCapped
 *  — a delayed fetch rejects with an AbortError the instant the signal fires, so the abort-mid-fetch path
 *  is actually exercised. Returns the spy so a test can count calls. */
function stubManifestPool(cfg: Record<string, { label?: string; delay?: number; status?: number }>) {
  const spy = vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
    const c = cfg[url];
    if (!c) throw new Error(`unexpected fetch: ${url}`);
    const signal = init?.signal;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (c.delay) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, c.delay);
        signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); });
      });
    }
    const bytes = new TextEncoder().encode(JSON.stringify(manifestJson(c.label ?? "X")));
    return { ok: !c.status || c.status < 400, status: c.status ?? 200, headers: new Headers(), arrayBuffer: async () => bytes.buffer };
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** Stub global fetch to return one document for ANY URL (the collection preview's root fetch). */
function stubSingleFetch(json: unknown, opts: { contentLength?: number } = {}) {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  const spy = vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers(opts.contentLength ? { "content-length": String(opts.contentLength) } : {}),
    arrayBuffer: async () => bytes.buffer,
  }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

describe("newExhibitsFromCollection — reorder buffer (PLAN §6)", () => {
  it("commits exhibits in selected order even when fetches complete out of order", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const selected = [ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"]), ref("https://x/m3", ["Root"])];
    // Adversarial: m3 resolves FIRST, m1 LAST — a naive commit-as-they-arrive would reorder the library.
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 40 }, "https://x/m2": { label: "M2", delay: 25 }, "https://x/m3": { label: "M3", delay: 10 } });
    const res = await flows.newExhibitsFromCollection(selected, {});
    expect(exhibits.map((e) => e.title)).toEqual(["M1", "M2", "M3"]);
    expect(res.createdSlugs).toEqual(["m1", "m2", "m3"]); // commit order === selected order
    expect(res.skipped).toEqual([]);
    expect(res.cancelled).toBe(false);
  });
});

describe("newExhibitsFromCollection — skip-and-continue (PLAN §6)", () => {
  it("skips a failed manifest, records it, and keeps the surviving exhibits in order", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const selected = [ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"], "Second"), ref("https://x/m3", ["Root"])];
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 10 }, "https://x/m2": { status: 404, delay: 5 }, "https://x/m3": { label: "M3", delay: 8 } });
    const res = await flows.newExhibitsFromCollection(selected, {});
    expect(exhibits.map((e) => e.title)).toEqual(["M1", "M3"]); // the middle failure did not abort the batch
    expect(res.createdSlugs).toEqual(["m1", "m3"]);
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0]!.id).toBe("https://x/m2");
    expect(res.skipped[0]!.label).toBe("Second"); // ref label carried onto the skip record
    expect(res.skipped[0]!.reason).toMatch(/Couldn't open/);
  });
});

describe("newExhibitsFromCollection — cancellation (PLAN §6)", () => {
  it("stops after abort, keeps the committed prefix, and reports cancelled", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const controller = new AbortController();
    const selected = [ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"]), ref("https://x/m3", ["Root"])];
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 5 }, "https://x/m2": { label: "M2", delay: 5 }, "https://x/m3": { label: "M3", delay: 5 } });
    const res = await flows.newExhibitsFromCollection(selected, {
      signal: controller.signal,
      onProgress: (done) => { if (done === 1) controller.abort(); }, // cancel right after the first commit
    });
    expect(res.createdSlugs).toEqual(["m1"]); // the committed prefix survives
    expect(res.cancelled).toBe(true);
    expect(res.fatal).toBeNull(); // a user cancel is not a storage failure
    expect(res.skipped).toEqual([]); // un-committed slots are abandoned, NOT recorded as skips
    expect(exhibits.map((e) => e.title)).toEqual(["M1"]); // nothing further committed
  });
});

describe("an import of exhibits that a closing page stops", () => {
  let fs: MemoryFilesystem;
  beforeEach(() => { forgetLibraryForTests(); stubStore(fs = new MemoryFilesystem()); });
  afterEach(() => { vi.unstubAllGlobals(); });
  /** The addresses in the import's own record (stopped-imports.ts), at each moment that an exhibit has just been stored. */
  function recordedAtEachStore(ctx: ReturnType<typeof makeCtx>["ctx"]): string[][] {
    const recorded: string[][] = [], create = ctx.newExhibitInLibrary;
    ctx.newExhibitInLibrary = async (...args) => {
      const slug = await create(...args);
      const file = await (await (await fs.root()).getDirectory("archie-demo-project")).getFile("storing.json");
      const list = JSON.parse(new TextDecoder().decode(await file.readable())) as { import?: { slugs: string[] } }[];
      recorded.push(list.find((entry) => entry.import)!.import!.slugs);
      return slug;
    };
    return recorded;
  }
  it("has each exhibit in its record as soon as it is stored, or the next page would count one too few and Undo leave it", async () => {
    const { ctx } = makeCtx(), recorded = recordedAtEachStore(ctx);
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 1 }, "https://x/m2": { label: "M2", delay: 1 } });
    await createIngestFlows(ctx).newExhibitsFromCollection([ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"])], {});
    expect(recorded).toEqual([["m1"], ["m1", "m2"]]);
  });
  it("also from a folder of folders", async () => {
    const { ctx } = makeCtx(), recorded = recordedAtEachStore(ctx);
    const of = (path: string) => Object.defineProperty(new File([new Uint8Array(4)], path.split("/").at(-1)!, { type: "image/jpeg" }), "webkitRelativePath", { value: path });
    await createIngestFlows(ctx).newExhibitsFromFolder([of("top/box-1/a.jpg"), of("top/box-2/b.jpg")]);
    expect(recorded).toEqual([["box-1"], ["box-1", "box-2"]]);
  });
});

describe("an import whose tab loses the writer role", () => {
  afterEach(() => { setWriterGate(() => true); });
  const photos = (n: number) => Array.from({ length: n }, (_, i) => new File([new Uint8Array(4)], `${i}.jpg`, { type: "image/jpeg" }));
  const TAKEN = "Another tab took over editing, so this import has ended. That tab says how much of it is there. What you see here can be more, and is not stored. Add the rest in the other tab.";
  it("ends at once, says why, and does not speak of a full device", async () => {
    const { ctx, exhibits } = makeCtx();
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    await ctx.openExhibit("a");
    let writer = true;
    setWriterGate(() => writer);
    vi.mocked(saveAssetFile).mockImplementation(async () => { if (vi.mocked(saveAssetFile).mock.calls.length > 2) writer = false; });
    vi.mocked(saveAssetFile).mockClear();
    await expect(createIngestFlows(ctx).addFiles(photos(40))).rejects.toThrow(TAKEN);
    expect(vi.mocked(saveAssetFile).mock.calls.length).toBeLessThan(5);
    vi.mocked(saveAssetFile).mockImplementation(async () => {});
  });
  it("tells the window that made several exhibits", async () => {
    const { ctx } = makeCtx();
    let writer = true;
    setWriterGate(() => writer);
    vi.mocked(saveAssetFile).mockImplementationOnce(async () => { writer = false; });
    const of = (path: string) => Object.defineProperty(new File([new Uint8Array(4)], path.split("/").at(-1)!, { type: "image/jpeg" }), "webkitRelativePath", { value: path });
    const out = await createIngestFlows(ctx).newExhibitsFromFolder([of("top/box-1/a.jpg"), of("top/box-1/b.jpg"), of("top/box-2/b.jpg")]);
    expect(out).toMatchObject({ takenOver: TAKEN, createdSlugs: ["box-1"] });
    expect(summarizeFolderImport(out, 2)).toMatchObject({ tone: "fatal", headline: TAKEN });
  });
});

describe("newExhibitsFromCollection — commit failure is fatal but non-throwing (Archie-656a review)", () => {
  it("stops the batch, keeps the committed prefix, records the poisoned slot, and never retries it", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    // The store takes away an exhibit that it cannot save, and throws (addExhibit). m1 is saved; m2 is not.
    const create = ctx.newExhibitInLibrary;
    let saves = 0;
    ctx.newExhibitInLibrary = async (...args: Parameters<typeof create>) => {
      saves++;
      if (args[0] === "M2") throw new Error("storage exploded");
      return create(...args);
    };
    const selected = [ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"], "Second"), ref("https://x/m3", ["Root"])];
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 15 }, "https://x/m2": { label: "M2", delay: 10 }, "https://x/m3": { label: "M3", delay: 5 } });
    const res = await flows.newExhibitsFromCollection(selected, {}); // resolves — must NOT throw
    expect(res.createdSlugs).toEqual(["m1"]);
    expect(exhibits.map((e) => [e.title, e.objects.length])).toEqual([["M1", 1]]); // no half-made M2
    expect(res.fatal).toMatch(/storage exploded/); // the storage error surfaced as fatal
    expect(res.cancelled).toBe(false); // storage failure ≠ user cancel
    expect(res.skipped.map((s) => s.id)).toEqual(["https://x/m2"]); // m2 recorded as a skip (was not imported); m3 never reached
    expect(res.skipped[0]!.label).toBe("Second");
    expect(res.skipped[0]!.reason).toMatch(/Couldn't save/);
    expect(saves).toBe(2); // m1 + the single m2 attempt; no retry of m2, m3 never launched
  });
});

describe("newExhibitsFromCollection — another library is opened meanwhile", () => {
  const names = ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"];
  const selected = names.map((n) => ref(`https://x/${n}`, ["Root"]));
  /** The opened library takes the place of the old one, and has exhibits at the addresses of the import. */
  function openOther(exhibits: ExhibitMeta[]) {
    exhibits.splice(0, exhibits.length, ...names.map((n) => ({ id: `own-${n}`, slug: n.toLowerCase(), title: `Own ${n}`, objects: [] }) as unknown as ExhibitMeta));
    openedLibrary("lib-other");
  }
  const own = names.map((n) => [`Own ${n}`, 0]);
  const found = (exhibits: ExhibitMeta[]) => exhibits.map((e) => [e.title, e.objects.length]);
  beforeEach(() => openedLibrary("lib-first"));
  afterEach(() => forgetLibraryForTests());

  it("adds nothing more, starts no more downloads, and gives nothing to undo", async () => {
    const { ctx, exhibits } = makeCtx();
    const spy = stubManifestPool(Object.fromEntries(names.map((n, i) => [`https://x/${n}`, { label: n, delay: 5 + i }])));
    let asked = 0;
    const res = await createIngestFlows(ctx).newExhibitsFromCollection(selected, {
      onProgress: (done) => { if (done === 1) { openOther(exhibits); asked = spy.mock.calls.length; } },
    });
    expect(found(exhibits)).toEqual(own);
    expect(res.createdSlugs).toEqual([]);
    expect(res.inOpenLibrary()).toBe(false);
    expect(spy.mock.calls.length).toBe(asked);
    expect(asked).toBeLessThan(names.length);
  });

  it("gives nothing to undo when it is opened during the last save", async () => {
    const { ctx, exhibits } = makeCtx();
    stubManifestPool(Object.fromEntries(names.map((n) => [`https://x/${n}`, { label: n, delay: 5 }])));
    const create = ctx.newExhibitInLibrary;
    let saves = 0;
    ctx.newExhibitInLibrary = async (...args: Parameters<typeof create>) => {
      const slug = await create(...args);
      if (++saves === names.length) openOther(exhibits); // the save itself succeeds: it stores the opened library
      return slug;
    };
    const res = await createIngestFlows(ctx).newExhibitsFromCollection(selected, {});
    expect(saves).toBe(names.length);
    expect(res.createdSlugs).toEqual([]);
    expect(found(exhibits)).toEqual(own);
  });

  it("a finished import knows later that its library is gone", async () => {
    const { ctx, exhibits } = makeCtx();
    stubManifestPool(Object.fromEntries(names.map((n) => [`https://x/${n}`, { label: n }])));
    const res = await createIngestFlows(ctx).newExhibitsFromCollection(selected, {});
    expect(res.createdSlugs).toHaveLength(names.length);
    expect(res.inOpenLibrary()).toBe(true);
    openOther(exhibits);
    expect(res.inOpenLibrary()).toBe(false);
  });
});

describe("newExhibitsFromCollection — one save for each exhibit", () => {
  it("creates each exhibit complete, with all its pages and details, and changes it no more", async () => {
    const { ctx, exhibits } = makeCtx();
    const plan = (title: string): ManifestPlan => ({
      title, summary: "Its own summary", rights: "http://rights.example/", requiredStatement: { label: "Credit", value: title }, metadata: [{ label: "Date", value: "1400" }],
      objects: Array.from({ length: 60 }, (_, i) => ({ source: `https://x/${title}/${i}.jpg`, label: `${title} page ${i}` })),
    });
    const planCache = new Map(["M1", "M2", "M3"].map((n) => [`https://x/${n}`, plan(n)]));
    const create = vi.spyOn(ctx, "newExhibitInLibrary");
    const later = [vi.spyOn(ctx.lib, "appendObjects"), vi.spyOn(ctx.lib, "appendObject"), vi.spyOn(ctx.lib, "patchExhibit")];
    await createIngestFlows(ctx).newExhibitsFromCollection([...planCache.keys()].map((id) => ref(id, ["Yale", "Set"])), { planCache });
    expect(create).toHaveBeenCalledTimes(3);
    for (const spy of later) expect(spy).not.toHaveBeenCalled();
    for (const ex of exhibits) {
      expect(ex.objects.map((o) => o.label)).toEqual(Array.from({ length: 60 }, (_, i) => `${ex.title} page ${i}`));
      expect(ex).toMatchObject({ summary: "From: Yale › Set", rights: "http://rights.example/", requiredStatement: { label: "Credit", value: ex.title }, metadata: [{ label: "Date", value: "1400" }] });
    }
    expect(new Set(exhibits.flatMap((e) => e.objects.map((o) => o.id))).size).toBe(180);
  });
});

describe("newExhibitsFromCollection — all slots skipped", () => {
  it("returns an empty committed prefix with every manifest recorded as a skip", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    stubManifestPool({ "https://x/m1": { status: 500, delay: 5 }, "https://x/m2": { status: 500, delay: 5 } });
    const res = await flows.newExhibitsFromCollection([ref("https://x/m1", ["R"]), ref("https://x/m2", ["R"])], {});
    expect(res.createdSlugs).toEqual([]);
    expect(res.skipped.map((s) => s.id)).toEqual(["https://x/m1", "https://x/m2"]);
    expect(res.cancelled).toBe(false);
    expect(res.fatal).toBeNull();
    expect(exhibits).toEqual([]); // nothing minted
  });
});

describe("newExhibitsFromCollection — plan cache (PLAN §5)", () => {
  it("uses a cached plan without refetching that manifest", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const spy = stubManifestPool({ "https://x/m2": { label: "M2", delay: 5 } }); // ONLY m2 is fetchable
    const leftOut = { canvases: 2, extras: 0, unadjusted: 0, notes: 0, noteLists: 0 };
    const planCache = new Map<string, ManifestPlan>([
      ["https://x/m1", { title: "Cached M1", objects: [{ source: "https://x/c.jpg", label: "C" }], leftOut }],
    ]);
    const selected = [ref("https://x/m1", ["Root"]), ref("https://x/m2", ["Root"])];
    const res = await flows.newExhibitsFromCollection(selected, { planCache });
    expect(exhibits.map((e) => e.title)).toEqual(["Cached M1", "M2"]);
    expect(res.createdSlugs).toEqual(["cached-m1", "m2"]);
    expect(res.incomplete).toEqual([{ title: "Cached M1", leftOut }]);
    expect(spy.mock.calls.map((c) => c[0])).toEqual(["https://x/m2"]); // m1 never hit the network
  });
});

describe("newExhibitsFromCollection — provenance stamping (PLAN §8)", () => {
  it("stamps the collection trail into each exhibit's summary", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    stubManifestPool({ "https://x/m1": { label: "M1", delay: 5 } });
    await flows.newExhibitsFromCollection([ref("https://x/m1", ["Yale", "Voynich"])], {});
    expect((exhibits[0] as any).summary).toBe("From: Yale › Voynich");
  });
});

describe("fetchCollectionPreview (PLAN §5)", () => {
  it("classifies a manifest URL to the single-manifest signal AND carries its parsed plan — one fetch, no double-fetch (D2)", async () => {
    const { ctx } = makeCtx();
    const flows = createIngestFlows(ctx);
    const spy = stubSingleFetch(manifestJson("Solo"));
    const preview = await flows.fetchCollectionPreview("https://x/manifest.json");
    expect(preview.kind).toBe("manifest");
    if (preview.kind !== "manifest") return;
    // The root doc was already fetched + parsed here, so the plan rides along — the dialog renders title +
    // count from it instead of re-fetching the same URL via previewManifest (was the pre-cbf6 double fetch).
    expect(preview.plan.title).toBe("Solo");
    expect(preview.plan.objects).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1); // exactly ONE network hit for the whole manifest preview
  });

  it("maps a manifest-shaped doc that can't be planned to an error (not a payload-less manifest signal) — D2 edge", async () => {
    const { ctx } = makeCtx();
    const flows = createIngestFlows(ctx);
    // classifyIiifDocument sees a Manifest, but it has no canvases → manifestToExhibit throws; D2 must map
    // that to an error the dialog renders, never a `manifest` result carrying an unusable/undefined plan.
    stubSingleFetch({ type: "Manifest", label: { none: ["Empty"] }, items: [] });
    const preview = await flows.fetchCollectionPreview("https://x/empty.json");
    expect(preview.kind).toBe("error");
  });

  it("returns over-manifest-cap status and the exact count for a too-large collection", async () => {
    const { ctx } = makeCtx();
    const flows = createIngestFlows(ctx);
    // 1001 manifest members > the default cap of 1000 → the traversal refuses with the true count.
    const items = Array.from({ length: 1001 }, (_, i) => ({ id: `https://x/m${i}`, type: "Manifest" }));
    stubSingleFetch({ type: "Collection", label: { none: ["Big"] }, items });
    const preview = await flows.fetchCollectionPreview("https://x/collection.json");
    expect(preview.kind).toBe("collection");
    if (preview.kind !== "collection") return;
    expect(preview.rootTitle).toBe("Big");
    expect(preview.result.status).toBe("over-manifest-cap");
    expect(preview.result.manifests).toHaveLength(1001);
  });

  it("returns the traversal for an in-cap collection", async () => {
    const { ctx } = makeCtx();
    const flows = createIngestFlows(ctx);
    const items = [{ id: "https://x/m1", type: "Manifest" }, { id: "https://x/m2", type: "Manifest" }];
    stubSingleFetch({ type: "Collection", label: { none: ["Two" ] }, items });
    const preview = await flows.fetchCollectionPreview("https://x/collection.json");
    expect(preview.kind).toBe("collection");
    if (preview.kind !== "collection") return;
    expect(preview.result.status).toBe("ok");
    expect(preview.result.manifests.map((m) => m.id)).toEqual(["https://x/m1", "https://x/m2"]);
  });

  it("aborts SILENTLY when the signal fires during the root fetch — no alert, discardable outcome", async () => {
    const { ctx, alerts } = makeCtx();
    const flows = createIngestFlows(ctx);
    const controller = new AbortController();
    stubManifestPool({ "https://x/c.json": { label: "C", delay: 10000 } }); // hangs until aborted
    const p = flows.fetchCollectionPreview("https://x/c.json", controller.signal);
    controller.abort(); // a newer keystroke supersedes this preview
    const preview = await p;
    expect(preview.kind).toBe("aborted");
    expect(alerts).toEqual([]); // NOT one "couldn't open" modal per abandoned keystroke
  });

  it("aborts mid-traversal WITHOUT surfacing a phantom-skip collection result", async () => {
    const { ctx, alerts } = makeCtx();
    const flows = createIngestFlows(ctx);
    const controller = new AbortController();
    const root = { type: "Collection", label: { none: ["Root"] }, items: [{ id: "https://x/sub", type: "Collection" }] };
    const jsonResp = (json: unknown) => {
      const bytes = new TextEncoder().encode(JSON.stringify(json));
      return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => bytes.buffer };
    };
    // Root resolves fine; the sub-collection fetch fires the abort DURING traversal, then throws — the
    // traversal folds that into a fetch-failed skip, but the aborted preview must discard the whole result.
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "https://x/root.json") return jsonResp(root);
      if (url === "https://x/sub") { controller.abort(); throw new DOMException("Aborted", "AbortError"); }
      throw new Error(`unexpected fetch: ${url}`);
    }));
    const preview = await flows.fetchCollectionPreview("https://x/root.json", controller.signal);
    expect(preview.kind).toBe("aborted"); // NOT { kind: "collection" } carrying a fetch-failed skip
    expect(alerts).toEqual([]);
  });
});

// ── Import batching: library.json persist count (scale-fix) ──────────────────────────────────────
// The blocker: every imported object drove one whole-library.json rewrite (O(N²) cumulative bytes). The
// import loops now commit a run of objects in ONE appendObjects call: per IMPORT_PERSIST_CHUNK (25) for files and
// links, whole for a manifest. Each appendObjects call = ONE library.json persist. These pin the count so the amplification can't creep back.
describe("import batches library.json persists (scale-fix)", () => {
  it("a 100-file drop commits in 4 persists, one per 25 files", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a"); // addFiles imports into the open exhibit
    const appendObjectsSpy = vi.spyOn(ctx.lib, "appendObjects");
    const appendObjectSpy = vi.spyOn(ctx.lib, "appendObject");
    const files = Array.from({ length: 100 }, (_, i) => new File([new Uint8Array([0])], `f${i}.mp3`, { type: "audio/mpeg" }));

    await flows.addFiles(files);

    const objs = exhibits.find((e) => e.slug === "a")!.objects;
    expect(objs.length).toBe(100); // every file added
    expect(new Set(objs.map((o) => o.id)).size).toBe(100); // unique ids across the batch
    expect(appendObjectsSpy).toHaveBeenCalledTimes(4); // batched at 25 — not 100 library.json rewrites
    expect(appendObjectSpy).not.toHaveBeenCalled();
  });

  /** Drop `count` recordings that take `each` ms, into a library whose list takes `store` ms to write: how many items each write brought. */
  async function writesOf(count: number, each: number, store: number): Promise<number[]> {
    const { ctx, exhibits, switchTo } = makeCtx(), writes: number[] = [], append = ctx.lib.appendObjects;
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.mocked(saveAssetFile).mockImplementation(async () => { now += each; });
    ctx.lib.appendObjects = async (slug, objects) => { now += store; writes.push(objects.length); await append(slug, objects); };
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    try { await createIngestFlows(ctx).addFiles(Array.from({ length: count }, (_, i) => new File(["x"], `f${i}.mp3`, { type: "audio/mpeg" }))); }
    finally { vi.mocked(performance.now).mockRestore(); vi.mocked(saveAssetFile).mockImplementation(async () => {}); }
    return writes;
  }
  it("a slow import is stored when 2 seconds have passed, so a page that dies loses little", async () => {
    expect(await writesOf(10, 700, 10)).toEqual([3, 3, 3, 1]);
    expect(await writesOf(3, 5000, 10)).toEqual([1, 1, 1]);
  });
  it("a library whose list is slow to write is written less often, and never later than each 25 items", async () => {
    expect(await writesOf(30, 1000, 200)).toEqual([2, 10, 10, 8]);
    expect(await writesOf(60, 1000, 2000)).toEqual([2, 25, 25, 8]);
  });

  // A manifest waits for nothing between its pages, so steps only made the page slower, and a tab that closed
  // early kept a part of the pages.
  it("a 60-canvas manifest is stored whole, in one persist", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const appendObjectsSpy = vi.spyOn(ctx.lib, "appendObjects");
    const items = Array.from({ length: 60 }, (_, i) =>
      ({ type: "Canvas", items: [{ items: [{ body: { id: `https://x/${i}.jpg`, type: "Image" } }] }] }));
    stubSingleFetch({ type: "Manifest", label: { none: ["Mid"] }, items });

    await flows.newExhibitFromManifest("https://x/mid.json");

    expect(exhibits[0]!.objects.length).toBe(60);
    expect(new Set(exhibits[0]!.objects.map((o) => o.id)).size).toBe(60); // a distinct ULID per canvas
    expect(appendObjectsSpy.mock.calls.map((c) => (c[1] as unknown[]).length)).toEqual([60]);
  });
});

// ── Code-review defect 1 (dropped chunk) + concurrent-flow id distinctness ─────────────────────────
describe("addFiles — the thumbnail that comes with the master", () => {
  const thumb = new Blob(["with the master"]), rebaked = new Blob(["baked again"]);
  afterEach(() => { vi.mocked(bakeThumbnail).mockReset().mockResolvedValue(null); });

  async function addOne(withMaster: { thumb?: Blob | null }) {
    const { ctx, exhibits, switchTo } = makeCtx();
    exhibits.push({ id: "ex-t", slug: "t", title: "T", objects: [] } as unknown as ExhibitMeta);
    switchTo("t");
    vi.mocked(saveThumbFile).mockClear();
    vi.mocked(bakeThumbnail).mockClear();
    vi.mocked(downscaleIfNeeded).mockImplementationOnce(async (file) => ({ blob: file, width: 900, height: 600, ...withMaster }));
    await createIngestFlows(ctx).addFiles([new File([new Uint8Array([0])], "photo.png", { type: "image/png" })]);
    return { objects: exhibits[0]!.objects, saved: vi.mocked(saveThumbFile).mock.calls.map((c) => c[2]) };
  }

  it("stores it without a second bake", async () => {
    const { objects, saved } = await addOne({ thumb });
    expect(saved).toEqual([thumb]);
    expect(saved[0]).toBe(thumb);
    expect(objects[0]!.thumbnail).toMatch(/photo\.png$/);
    expect(bakeThumbnail).not.toHaveBeenCalled();
  });

  it("takes null as the answer: the master is small, so there is no thumbnail to bake", async () => {
    const { objects, saved } = await addOne({ thumb: null });
    expect(objects).toHaveLength(1);
    expect(saved).toEqual([]);
    expect(bakeThumbnail).not.toHaveBeenCalled();
  });

  it("bakes it from the master when it did not come", async () => {
    vi.mocked(bakeThumbnail).mockResolvedValueOnce(rebaked);
    const { objects, saved } = await addOne({});
    expect(saved[0]).toBe(rebaked);
    expect(objects[0]!.thumbnail).toMatch(/photo\.png$/);
  });

  it("adds the image without a thumbnail when that fails too", async () => {
    vi.mocked(bakeThumbnail).mockRejectedValueOnce(new Error("no thumbnail"));
    const { objects, saved } = await addOne({});
    expect(objects).toHaveLength(1);
    expect(objects[0]!.thumbnail).toBeUndefined();
    expect(saved).toEqual([]);
  });
});

describe("addFiles — one file rejects mid-batch (code-review defect 1)", () => {
  it("skips the undecodable file, keeps + flushes the successes, and reports the tally", async () => {
    const { ctx, exhibits, notes, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    const appendObjectsSpy = vi.spyOn(ctx.lib, "appendObjects");
    // 5 images in ONE chunk; the middle one rejects in downscaleIfNeeded (the bake mock throws on "corrupt").
    const img = (name: string) => new File([new Uint8Array([0])], name, { type: "image/png" });
    const files = [img("f0.png"), img("f1.png"), img("corrupt.png"), img("f3.png"), img("f4.png")];

    await flows.addFiles(files);

    const objs = exhibits.find((e) => e.slug === "a")!.objects;
    expect(objs.length).toBe(4); // the 4 decodable files survived — NOT lost when the corrupt one threw
    expect(new Set(objs.map((o) => o.id)).size).toBe(4); // unique ids
    expect(appendObjectsSpy).toHaveBeenCalledTimes(1); // the survivors were flushed in the one end-of-drop persist
    expect(notes.at(-1)).toMatch(/Added 4 files/); // success count surfaced
    // …and the skip now says WHY. This file rejected in downscaleIfNeeded — the decode phase — so the
    // summary names that cause and the file, instead of the old content-free "1 couldn't be added."
    expect(notes.at(-1)).toMatch(/“corrupt\.png” isn't a readable image/);
    expect(notes.at(-1)).toMatch(/damaged, or in a format this browser can't open/);
    expect(notes.at(-1)).not.toMatch(/no reason Archie could identify/); // it WAS identified
  });

  it("folds many failures of one kind into a single clause, not one line per file", async () => {
    // The guard against a wall of text: 4 undecodable files must read as ONE sentence, with three
    // names and a count: who gave Archie fifty scans has to know which ones to scan again.
    const { ctx, notes, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-b", slug: "b", title: "B", objects: [] } as unknown as ExhibitMeta);
    switchTo("b");
    const img = (name: string) => new File([new Uint8Array([0])], name, { type: "image/png" });
    await flows.addFiles([img("ok.png"), img("corrupt-1.png"), img("corrupt-2.png"), img("corrupt-3.png"), img("corrupt-4.png")]);

    const summary = notes.at(-1)!;
    expect(summary).toMatch(/Added 1 file/);
    expect(summary).toMatch(/4 images couldn't be read/);
    expect(summary).toContain("“corrupt-1.png”, “corrupt-2.png”, “corrupt-3.png” and 1 more");
  });

  it("reports an unsupported file by its kind, not as an anonymous failure", async () => {
    const { ctx, notes, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-c", slug: "c", title: "C", objects: [] } as unknown as ExhibitMeta);
    switchTo("c");
    await flows.addFiles([new File([new Uint8Array([0])], "notes.pdf", { type: "application/pdf" })]);

    expect(notes.at(-1)).toContain("1 file is left out: “notes.pdf”. Archie takes only images, audio and video. To add the PDF, save its pages as images");
  });
});

describe("concurrent flows — manual add during an import batch mints a distinct id (Archie-9ea8)", () => {
  it("a manual addObject while a batch's flush is in flight never collides on object id", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    // Suspend the batch's FIRST appendObjects flush on a gate: while it's parked, its 25 objects are minted
    // but NOT yet in meta. Fire a manual addObject in that window — it must land a DIFFERENT id. This was the
    // cross-flow collision (old code-review defect 2, when ids were ordinal `o${n}` read off delayed meta and
    // needed a reservation registry); ULIDs (mintObjectId) make distinctness structural, so this now just
    // pins that the two concurrent flows still never share an id.
    let releaseGate!: () => void;
    const gate = new Promise<void>((r) => { releaseGate = r; });
    let flushReached!: () => void;
    const reached = new Promise<void>((r) => { flushReached = r; });
    const origAppendObjects = ctx.lib.appendObjects.bind(ctx.lib);
    let first = true;
    ctx.lib.appendObjects = async (slug: string, objs: any[]) => {
      if (first) { first = false; flushReached(); await gate; }
      return origAppendObjects(slug, objs);
    };
    const files = Array.from({ length: 25 }, (_, i) => new File([new Uint8Array([0])], `f${i}.mp3`, { type: "audio/mpeg" }));

    const importP = flows.addFiles(files); // 25 files → one chunk → flush parks on the gate
    await reached; // batch is now suspended mid-flush: 25 objects minted, not yet in meta
    await flows.addObject("https://x/manual.mp3", "Manual"); // manual add in the mid-flush window
    releaseGate();
    await importP;

    const ids = exhibits.find((e) => e.slug === "a")!.objects.map((o) => o.id);
    expect(ids.length).toBe(26); // 25 batched + 1 manual
    expect(new Set(ids).size).toBe(26); // NO duplicate id across the two flows
  });
});

// ── Failure containment: newExhibitFromManifest never leaks an unhandled rejection (scale-fix) ─────
describe("newExhibitFromManifest — failure containment", () => {
  it("catches an exhibit-create/append throw, surfaces it via ctx.alert, and does not reject", async () => {
    const { ctx, alerts } = makeCtx();
    const flows = createIngestFlows(ctx);
    // Make exhibit creation reject (the realistic throw source — a save failure is non-throwing/saveStatus).
    ctx.newExhibit = async () => { throw new Error("boom"); };
    stubSingleFetch({
      type: "Manifest", label: { none: ["X"] },
      items: [{ type: "Canvas", items: [{ items: [{ body: { id: "https://x/1.jpg", type: "Image" } }] }] }],
    });

    await expect(flows.newExhibitFromManifest("https://x/m.json")).resolves.toBeUndefined(); // no unhandled rejection
    expect(alerts.at(-1)).toMatch(/Couldn't finish importing/); // surfaced through the existing alert channel
  });

  const book = (pages: number): ManifestPlan => ({
    title: "Register", objects: Array.from({ length: pages }, (_, i) => ({ source: `https://x/${i}.jpg`, label: `f. ${i}`, width: 8, height: 6 })),
  });
  /** As the library store does it: what is added stays on the screen, and the refused write throws. */
  function fullDevice() {
    const made = makeCtx(), append = made.ctx.lib.appendObjects.bind(made.ctx.lib);
    made.ctx.lib.appendObjects = async (slug, objects) => { await append(slug, objects); throw new NotStoredError("Not stored."); };
    return made;
  }

  it.each([
    [60, "“Register” is stored, but its 60 items are not. They are on the screen, and a reload loses them."],
    [1, "“Register” is stored, but its item is not. It is on the screen, and a reload loses it."],
  ])("a full device: all %i pages are on the screen, and the message says what is stored", async (pages, message) => {
    const { ctx, exhibits, alerts } = fullDevice();
    await createIngestFlows(ctx).newExhibitFromManifest("https://x/m.json", undefined, book(pages));
    expect(exhibits[0]!.objects).toHaveLength(pages);
    expect(alerts).toEqual([message]);
  });

  it("a full device: an exhibit that could not be made says that, and not that some of it came in", async () => {
    const { ctx, alerts } = makeCtx();
    ctx.newExhibit = async () => { throw new NotStoredError("“Register” wasn't created."); };
    await createIngestFlows(ctx).newExhibitFromManifest("https://x/m.json", undefined, book(60));
    expect(alerts).toEqual(["“Register” wasn't created."]);
  });

  it("a full device: pages for the open exhibit all reach the screen, and the caller hears that they are not stored", async () => {
    const { ctx, exhibits, notes } = fullDevice();
    await ctx.newExhibit("Mine");
    await expect(createIngestFlows(ctx).addManifestToExhibit("https://x/m.json", book(60))).rejects.toThrow(NotStoredError);
    expect(exhibits[0]!.objects).toHaveLength(60);
    expect(notes).toEqual([]); // no "Added 60 items"
  });
});

describe("newExhibitFromManifest — descriptive metadata lands on the exhibit + objects (Archie-c6bf)", () => {
  it("stamps summary/rights/credit on the minted exhibit and carries per-canvas entries onto objects", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    const manifest = {
      type: "Manifest",
      label: { none: ["Described"] },
      summary: { none: ["An institutional description."] },
      rights: "http://creativecommons.org/publicdomain/mark/1.0/",
      requiredStatement: { label: { none: ["Held by"] }, value: { none: ["Y Library"] } },
      metadata: [{ label: { none: ["Author"] }, value: { none: ["Ada"] } }],
      items: [
        { type: "Canvas", metadata: [{ label: { none: ["Date"] }, value: { none: ["1843"] } }], items: [{ items: [{ body: { id: "https://x/1.jpg", type: "Image" } }] }] },
        { type: "Canvas", items: [{ items: [{ body: { id: "https://x/2.jpg", type: "Image" } }] }] },
      ],
    };
    stubSingleFetch(manifest, { contentLength: 1024 });

    await flows.newExhibitFromManifest("https://x/manifest.json");

    const ex = exhibits.find((e) => e.slug === "described")! as any;
    expect(ex.summary).toBe("An institutional description.");
    expect(ex.rights).toBe("http://creativecommons.org/publicdomain/mark/1.0/");
    expect(ex.requiredStatement).toEqual({ label: "Held by", value: "Y Library" });
    expect(ex.metadata).toEqual([{ property: "dcterms:creator", label: "Author", value: "Ada" }]);
    expect(ex.objects[0]!.metadata).toEqual([{ property: "dcterms:date", value: "1843" }]);
    expect(ex.objects[1]!.metadata).toBeUndefined();
  });
});

describe("storage failure stops the batch early (no-preflight contract, docs/research/browser-storage-quota.md)", () => {
  // The quota preflight is gone: Chromium's estimate() headroom is a ~10 GiB privacy constant, so the
  // only honest storage signal is the write itself failing. These tests pin the replacement contract:
  // first storage refusal → stop, keep the committed prefix, count the rest as not attempted.
  const makeAudio = (name: string, rel?: string) =>
    Object.assign(new File([new Uint8Array([0])], name, { type: "audio/mpeg" }), { webkitRelativePath: rel ?? name });

  it("addFiles: keeps the pre-failure adds, refuses the failing file as 'storage', never attempts the rest", async () => {
    const { ctx, exhibits, notes } = makeCtx();
    const flows = createIngestFlows(ctx);
    await ctx.newExhibit("Drop target");

    const store = vi.mocked(await import("./store.js"));
    store.saveAssetFile.mockClear(); // the module mock is file-wide — count only THIS test's writes
    store.saveAssetFile
      .mockImplementationOnce(async () => {}) // a.mp3 lands
      .mockImplementationOnce(async () => { throw new Error("QuotaExceededError: device full"); }); // b.mp3 fails
    // c.mp3 / d.mp3 must never reach the writer — the loop stops at the storage refusal.

    await flows.addFiles([makeAudio("a.mp3"), makeAudio("b.mp3"), makeAudio("c.mp3"), makeAudio("d.mp3")]);

    expect(exhibits.find((e) => e.slug === "drop-target")!.objects.length).toBe(1); // committed prefix survives
    expect(store.saveAssetFile).toHaveBeenCalledTimes(2); // stop means STOP: no doomed writes for c/d
    const note = notes.at(-1)!;
    expect(note).toContain("Added 1 file");
    expect(note).toContain("“b.mp3” wasn't added, because it couldn't be stored"); // the storage refusal names its cause
    expect(note).toContain("The remaining 2 files were not attempted.");
  });

  it("newExhibitsFromFolder: a full device in the first exhibit stops before the second is made", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);

    const store = vi.mocked(await import("./store.js"));
    store.saveAssetFile.mockClear(); // the module mock is file-wide — count only THIS test's writes
    store.saveAssetFile
      .mockImplementationOnce(async () => {}) // roll/a.mp3 lands
      .mockImplementationOnce(async () => { throw new Error("QuotaExceededError: device full"); }); // roll/b.mp3 fails

    const done = await flows.newExhibitsFromFolder([
      makeAudio("a.mp3", "top/roll/a.mp3"),
      makeAudio("b.mp3", "top/roll/b.mp3"),
      makeAudio("c.mp3", "top/roll/c.mp3"),
      makeAudio("d.mp3", "top/spool/d.mp3"),
      makeAudio("e.mp3", "top/spool/e.mp3"),
    ]);

    // Group 1 (roll) was minted and keeps its committed prefix; group 2 (spool) must NOT exist —
    // stopping before minting it is exactly the titled-but-empty-exhibit trail the old preflight
    // guarded against, now handled without the phantom-quota refusal.
    expect(exhibits.find((e) => e.slug === "roll")!.objects.length).toBe(1);
    expect(exhibits.find((e) => e.slug === "spool")).toBeUndefined();
    expect(store.saveAssetFile).toHaveBeenCalledTimes(2);
    expect(done.createdSlugs).toEqual(["roll"]);
    expect(done.files).toBe(1);
    expect(done.troubles.join(" ")).toContain("“b.mp3” wasn't added, because it couldn't be stored");
    expect(done.troubles.join(" ")).toContain("The remaining 3 files were not attempted."); // 1 left in roll + 2 in spool
  });
});

describe("TIFF ingest routes through the transcode (docs/research/browser-storage-quota.md follow-up 3)", () => {
  it("stores a tiff-MIME file as a .webp master with the transcoder's dimensions", async () => {
    const { ctx, exhibits } = makeCtx();
    const flows = createIngestFlows(ctx);
    await ctx.newExhibit("Scans");

    const transcode = vi.mocked(await import("./tiff-transcode.js"));
    transcode.transcodeTiff.mockClear();

    const tif = new File([new Uint8Array([0x49, 0x49, 0x2a, 0x00])], "BHC_006_GMT_AF_261a.tif", { type: "image/tiff" });
    await flows.addFiles([tif]);

    expect(transcode.transcodeTiff).toHaveBeenCalledTimes(1); // routed to the TIFF branch, not createImageBitmap
    const obj = exhibits.find((e) => e.slug === "scans")!.objects[0]! as any;
    expect(obj.source).toMatch(/\.webp$/); // the stored master is the transcode's WebP, extension truthful
    expect(obj.width).toBe(8);
    expect(obj.height).toBe(8);
  });

  it("notes of each picture what the file was, and if that file is kept, and says so", async () => {
    const { ctx, exhibits, notes } = makeCtx(), flows = createIngestFlows(ctx), copy = new Blob([new Uint8Array([1, 2])], { type: "image/jpeg" });
    await ctx.newExhibit("Scans");
    vi.mocked(await import("./bake.js")).downscaleIfNeeded.mockResolvedValueOnce({ blob: copy, width: 6000, height: 4200, from: { width: 10000, height: 7000 } });
    await flows.addFiles([new File([new Uint8Array([1])], "bowl.jpg", { type: "image/jpeg" }), new File([new Uint8Array([2])], "textile.tif", { type: "image/tiff" }), new File([new Uint8Array([3])], "sherd.png", { type: "image/png" })]);
    expect(exhibits.find((e) => e.slug === "scans")!.objects.map((o) => o.asAdded)).toEqual([
      { width: 10000, height: 7000, type: "image/jpeg" },
      { width: 8, height: 8, type: "image/tiff" }, // the same size, but no TIFF
      { width: 10, height: 10, type: "image/png", kept: true },
    ]);
    expect(notes.at(-1)).toContain("Added 3 files to “Scans”. 1 picture was larger than 6,000 pixels. Archie keeps it at 6,000 pixels. 1 TIFF is now a WebP copy, because browsers can't show a TIFF. Keep your originals.");
  });

  it("a web view that writes a PNG instead gives the file the name of a PNG", async () => {
    const { ctx, exhibits } = makeCtx(), flows = createIngestFlows(ctx);
    await ctx.newExhibit("Scans");
    const png = { blob: new Blob([new Uint8Array([1, 2])], { type: "image/png" }), width: 8, height: 8 };
    vi.mocked(await import("./tiff-transcode.js")).transcodeTiff.mockResolvedValueOnce(png);
    vi.mocked(await import("./bake.js")).downscaleIfNeeded.mockResolvedValueOnce(png);
    await flows.addFiles([new File([new Uint8Array([0x49])], "a.tif", { type: "image/tiff" }), new File([new Uint8Array([0x52])], "large.webp", { type: "image/webp" })]);
    expect(exhibits.find((e) => e.slug === "scans")!.objects.map((o) => o.source.replace(/^.*-/, ""))).toEqual(["a.png", "large.png"]);
  });

  it("classifies a TIFF the decoder rejects as 'undecodable' — named, not just counted", async () => {
    const { ctx, exhibits, notes } = makeCtx();
    const flows = createIngestFlows(ctx);
    await ctx.newExhibit("Scans");

    const transcode = vi.mocked(await import("./tiff-transcode.js"));
    transcode.transcodeTiff.mockClear();
    transcode.transcodeTiff.mockImplementationOnce(async () => { throw new Error("UTIF found no IFDs"); });

    await flows.addFiles([new File([new Uint8Array([0])], "damaged.tif", { type: "image/tiff" })]);

    expect(exhibits.find((e) => e.slug === "scans")!.objects.length).toBe(0);
    expect(notes.at(-1)!).toContain("“damaged.tif” isn't a readable image");
  });
});

describe("a picture that is drawn again at import keeps its credits", () => {
  const LINES = ["KEEP creator", "KEEP rights", "KEEP credit", "KEEP caption", "https://KEEP.example/licence"];
  it.each<[string, string, string, keyof typeof DRAWN]>([
    ["a photo that is turned upright", "owner.jpg", "image/jpeg", "jpg"],
    ["a picture over the size limit", "owner.png", "image/png", "png"],
    ["a TIFF that becomes a WebP", "owner.tif", "image/tiff", "webp"],
  ])("%s", async (_name, name, type, kind) => {
    const { ctx, exhibits } = makeCtx();
    await ctx.newExhibit("Photos");
    const store = vi.mocked(await import("./store.js"));
    store.saveAssetFile.mockClear();
    store.saveOriginalFile.mockClear();
    const drawn = { blob: new Blob([DRAWN[kind]]), width: 24, height: 32, thumb: null };
    vi.mocked(bakeDisplayMaster).mockResolvedValueOnce(drawn);
    if (kind === "png") vi.mocked(downscaleIfNeeded).mockResolvedValueOnce(drawn);
    vi.mocked(await import("./tiff-transcode.js")).transcodeTiff.mockResolvedValueOnce(drawn);

    const file = new File([fixture(name)], name, { type });
    await createIngestFlows(ctx).addFiles([file]);

    expect(exhibits.find((e) => e.slug === "photos")!.objects).toHaveLength(1);
    const master = Buffer.from(await (store.saveAssetFile.mock.calls[0]![2] as Blob).arrayBuffer());
    expect(LINES.filter((line) => count(fixture(name), line) > 0 && count(master, line) === 0)).toEqual([]);
    expect(count(master, "KEEP")).toBeGreaterThan(5);
    expect(count(master, "SECRET")).toBe(0);
    // The photo from before the turn is stored as it came.
    expect(store.saveOriginalFile.mock.calls.map((c) => c[2] === file)).toEqual(kind === "jpg" ? [true] : []);
    vi.mocked(bakeDisplayMaster).mockReset().mockResolvedValue({ blob: new Blob([new Uint8Array([0])]), width: 10, height: 10 });
    vi.mocked(await import("./tiff-transcode.js")).transcodeTiff.mockReset().mockResolvedValue({ blob: new Blob([new Uint8Array([1])], { type: "image/webp" }), width: 8, height: 8 });
  });
});

// ── imageDims: desktop native-fetch dimension probe (Archie-fada) ────────────────────────────────
// On desktop a CORS-restricted / redirecting host fails the plain <img> probe; when a native fetcher is
// injected (ctx.fetchRemoteAsBlobUrl, Tauri-only) imageDims pulls the bytes to a same-origin blob: URL
// and probes THAT. The desktop RUNTIME (packaged webview) is OWED to the a09d smoke; these pin the wiring.
describe("imageDims — remote dimension probe routes through the injected native fetcher (Archie-fada)", () => {
  let probedSrc: string | null = null;
  let revokeSpy: ReturnType<typeof vi.fn>;
  const origImage = (globalThis as { Image?: unknown }).Image;
  const origRevoke = (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  // A minimal <img> that resolves its dimensions off `src` on the next microtask (a "unreadable" src errors).
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(v: string) {
      probedSrc = v;
      queueMicrotask(() => {
        if (v.includes("unreadable")) { this.onerror?.(); return; }
        this.naturalWidth = 640; this.naturalHeight = 480; this.onload?.();
      });
    }
  }
  beforeEach(() => {
    probedSrc = null;
    revokeSpy = vi.fn();
    (globalThis as { Image?: unknown }).Image = FakeImage;
    (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL = revokeSpy;
  });
  afterEach(() => {
    (globalThis as { Image?: unknown }).Image = origImage;
    (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL = origRevoke;
  });

  it("desktop: pulls remote bytes natively → probes the blob: URL → revokes it", async () => {
    const fetchRemoteAsBlobUrl = vi.fn(async (_u: string) => "blob:probe-xyz");
    const { ctx } = makeCtx({ fetchRemoteAsBlobUrl });
    const flows = createIngestFlows(ctx);
    const dims = await flows.imageDims("https://host/pic.jpg");
    expect(fetchRemoteAsBlobUrl).toHaveBeenCalledWith("https://host/pic.jpg");
    expect(probedSrc).toBe("blob:probe-xyz"); // probed the native blob, not the remote URL
    expect(dims).toEqual({ w: 640, h: 480 });
    expect(revokeSpy).toHaveBeenCalledWith("blob:probe-xyz");
  });

  it("web: no fetcher → probes the raw URL directly (byte-identical to before)", async () => {
    const { ctx } = makeCtx(); // no fetchRemoteAsBlobUrl
    const flows = createIngestFlows(ctx);
    const dims = await flows.imageDims("https://host/pic.jpg");
    expect(probedSrc).toBe("https://host/pic.jpg");
    expect(dims).toEqual({ w: 640, h: 480 });
  });

  it("desktop: a blob:/data: source is NOT re-fetched (the probe guard is http(s)-only)", async () => {
    const fetchRemoteAsBlobUrl = vi.fn(async () => "blob:should-not-happen");
    const { ctx } = makeCtx({ fetchRemoteAsBlobUrl });
    const flows = createIngestFlows(ctx);
    await flows.imageDims("blob:local-master");
    expect(fetchRemoteAsBlobUrl).not.toHaveBeenCalled();
    expect(probedSrc).toBe("blob:local-master");
  });

  it("desktop: a native-fetch throw falls back to probing the raw URL (never worse than web)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchRemoteAsBlobUrl = vi.fn(async () => { throw new Error("host down"); });
    const { ctx } = makeCtx({ fetchRemoteAsBlobUrl });
    const flows = createIngestFlows(ctx);
    const dims = await flows.imageDims("https://host/pic.jpg");
    expect(probedSrc).toBe("https://host/pic.jpg"); // fell back to the raw URL
    expect(dims).toEqual({ w: 640, h: 480 });
    warn.mockRestore();
  });
});

// ── imageDims: the size is known before the last byte ────────────────────────────────────────────
describe("imageDims — takes the size as soon as the browser knows it", () => {
  const origImage = (globalThis as { Image?: unknown }).Image;
  // Every value that the probe gave to `src`, and the one picture that the test drives by hand.
  let srcs: string[];
  let img: SlowImage;
  class SlowImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    constructor() { img = this; }
    set src(v: string) { srcs.push(v); }
  }
  beforeEach(() => {
    srcs = [];
    vi.useFakeTimers();
    (globalThis as { Image?: unknown }).Image = SlowImage;
  });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { Image?: unknown }).Image = origImage;
  });
  const probe = () => {
    let dims: { w: number; h: number } | null | undefined;
    void createIngestFlows(makeCtx().ctx).imageDims("https://host/pic.jpg").then((d) => { dims = d; });
    return () => dims;
  };

  it("gives the size while the picture still loads, and stops the download", async () => {
    const dims = probe();
    await vi.advanceTimersByTimeAsync(500);
    expect(dims()).toBeUndefined(); // the server is slow; nothing is known yet
    img.naturalWidth = 4000; img.naturalHeight = 3000; // the first bytes came; `onload` never does
    await vi.advanceTimersByTimeAsync(500);
    expect(dims()).toEqual({ w: 4000, h: 3000 });
    expect(srcs).toEqual(["https://host/pic.jpg", ""]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets the pictures that the author sees first load on, and stops the others", async () => {
    const all: { src: string; stopped: boolean }[] = [];
    (globalThis as { Image?: unknown }).Image = class {
      naturalWidth = 0;
      naturalHeight = 0;
      private at = -1;
      set src(v: string) {
        if (!v) { all[this.at]!.stopped = true; return; }
        this.at = all.push({ src: v, stopped: false }) - 1;
        setTimeout(() => { this.naturalWidth = 4000; this.naturalHeight = 3000; }, 10); // and `onload` never comes
      }
    };
    const { ctx, exhibits, switchTo } = makeCtx();
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    const flows = createIngestFlows(ctx);
    const links = Array.from({ length: 30 }, (_, i) => ({ source: `https://host/${i}.jpg`, label: `${i}` }));
    void flows.addUrlObjects(links);
    await vi.advanceTimersByTimeAsync(5000);
    void flows.addObject("https://host/one.jpg", "one");
    await vi.advanceTimersByTimeAsync(500);
    expect(exhibits[0]!.objects.map((o) => [o.width, o.height])).toEqual(Array(31).fill([4000, 3000]));
    expect(all.filter((p) => p.stopped).map((p) => p.src)).toEqual(links.slice(25).map((l) => l.source));
  });

  it("without an early size, waits for the whole picture and leaves it alone", async () => {
    const dims = probe();
    await vi.advanceTimersByTimeAsync(5000);
    expect(dims()).toBeUndefined();
    img.naturalWidth = 4000; img.naturalHeight = 3000; img.onload?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(dims()).toEqual({ w: 4000, h: 3000 });
    expect(srcs).toEqual(["https://host/pic.jpg"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a picture that fails has no size, and nothing keeps watching it", async () => {
    const dims = probe();
    await vi.advanceTimersByTimeAsync(100);
    img.onerror?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(dims()).toBeNull();
    expect(srcs).toEqual(["https://host/pic.jpg"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("imageDims — a server that takes the question and never answers", () => {
  const origImage = (globalThis as { Image?: unknown }).Image;
  let srcs: string[];
  /** Knows its size `after` this many ms; a silent one never does. `onload` never comes. */
  const pictures = (after: (src: string) => number | null) => {
    (globalThis as { Image?: unknown }).Image = class {
      naturalWidth = 0;
      naturalHeight = 0;
      set src(v: string) {
        srcs.push(v);
        const ms = v ? after(v) : null;
        if (ms !== null) setTimeout(() => { this.naturalWidth = 4000; this.naturalHeight = 3000; }, ms);
      }
    };
  };
  beforeEach(() => { srcs = []; vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { Image?: unknown }).Image = origImage;
  });
  const probe = () => {
    let dims: { w: number; h: number } | null | undefined;
    void createIngestFlows(makeCtx().ctx).imageDims("https://host/pic.jpg", true).then((d) => { dims = d; });
    return () => dims;
  };

  it("gives up after 20 seconds, stops the download, and leaves no timer", async () => {
    pictures(() => null);
    const dims = probe();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(dims()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(dims()).toBeNull();
    expect(srcs).toEqual(["https://host/pic.jpg", ""]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the size of a slow picture that answers just before that", async () => {
    pictures(() => 19_900);
    const dims = probe();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(dims()).toEqual({ w: 4000, h: 3000 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not hold a list of links: all are added in order, and the message counts those without a size", async () => {
    pictures((src) => (src.includes("silent") ? null : 10));
    const { ctx, exhibits, switchTo, notes } = makeCtx();
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    const flows = createIngestFlows(ctx);
    void flows.addUrlObjects(["one", "silent", "three"].map((label) => ({ source: `https://host/${label}.jpg`, label })));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(exhibits[0]!.objects.map((o) => [o.label, o.width])).toEqual([["one", 4000], ["silent", undefined], ["three", 4000]]);
    expect(notes.at(-1)).toBe("Added 3 linked images to “A” — they stay on their server; Archie keeps the links. The size of 1 image could not be read.");

    void flows.addUrlObjects([{ source: "https://host/four.jpg", label: "four" }]);
    await vi.advanceTimersByTimeAsync(100);
    expect(notes.at(-1)).toBe("Added 1 linked image to “A” — they stay on their server; Archie keeps the links.");
  });
});

// ── The view is steered ONCE per import, not once per chunk (Archie-4855) ────────────────────────
// The bug: `beginBatch`'s chunk flush called setCurrentObjectId every IMPORT_PERSIST_CHUNK (25) files.
// Each move fires App.svelte's rail effect — `scrollIntoView({ behavior: "smooth" })` — plus a
// roving-tabindex jump and a master re-mint, so a 100-file import scrolled the rail out from
// under the pointer four times and a 1,000-file one forty times. Clicking an object mid-import missed.
//
// These count the CALLS, because the count is the whole defect: steering to the newest object is
// correct behaviour, doing it repeatedly mid-run is not.
describe("import steers the view once, not per chunk (Archie-4855)", () => {
  it("a 100-file drop moves the current object EXACTLY once, to the last object", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    const steerSpy = vi.spyOn(ctx, "setCurrentObjectId");
    const files = Array.from({ length: 100 }, (_, i) => new File([new Uint8Array([0])], `f${i}.mp3`, { type: "audio/mpeg" }));

    await flows.addFiles(files);

    const objs = exhibits.find((e) => e.slug === "a")!.objects;
    expect(objs.length).toBe(100); // the import really happened — otherwise 0 steers passes vacuously
    // Four chunks at 25. Pre-fix this was 4; the contract is 1.
    expect(steerSpy).toHaveBeenCalledTimes(1);
    // And it lands on the TAIL, so the reader still ends up looking at what just arrived.
    expect(steerSpy).toHaveBeenLastCalledWith(objs[objs.length - 1]!.id);
  });

  it("a single-file add still steers, so the common case is unchanged", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-b", slug: "b", title: "B", objects: [] } as unknown as ExhibitMeta);
    switchTo("b");
    const steerSpy = vi.spyOn(ctx, "setCurrentObjectId");

    await flows.addFiles([new File([new Uint8Array([0])], "one.mp3", { type: "audio/mpeg" })]);

    const objs = exhibits.find((e) => e.slug === "b")!.objects;
    expect(objs.length).toBe(1);
    expect(steerSpy).toHaveBeenCalledTimes(1); // the fix must not cost the single-add its steer
    expect(steerSpy).toHaveBeenLastCalledWith(objs[0]!.id);
  });
});

describe("an import leaves an author who has an item open on that item", () => {
  // A new note goes on the current item, so an import that moved it put the note on another picture.
  const add = {
    "a folder": (f: ReturnType<typeof createIngestFlows>) => f.addFiles(Array.from({ length: 30 }, (_, i) => new File([new Uint8Array([0])], `f${i}.mp3`, { type: "audio/mpeg" }))),
    "a list of links": (f: ReturnType<typeof createIngestFlows>) => f.addUrlObjects([{ source: "https://x.org/a.mp3", label: "a" }, { source: "https://x.org/b.mp3", label: "b" }]),
    "one link": (f: ReturnType<typeof createIngestFlows>) => f.addObject("https://x.org/a.mp3", "a"),
  };
  for (const [what, run] of Object.entries(add)) it(`when it adds ${what}, also if the item was opened while it ran`, async () => {
    let open = false;
    const { ctx, exhibits, switchTo, notes } = makeCtx({ itemOpen: () => open });
    exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    switchTo("a");
    for (const name of ["appendObject", "appendObjects"] as const) {
      const store = ctx.lib[name] as (...args: unknown[]) => Promise<void>;
      (ctx.lib as any)[name] = async (...args: unknown[]) => { await store(...args); open = true; }; // the plates are on screen, and the author opens one
    }
    const steerSpy = vi.spyOn(ctx, "setCurrentObjectId"), seedSpy = vi.spyOn(ctx, "seedMaster");
    await run(createIngestFlows(ctx));
    expect(exhibits[0]!.objects.length).toBeGreaterThan(0);
    expect(steerSpy).not.toHaveBeenCalled();
    expect(seedSpy).not.toHaveBeenCalled(); // the slot holds the picture on screen
    expect(notes.at(-1)).toMatch(/^Added .*“A”/); // the author does not see the new item, so is told of it
  });
});

// ── The master slot is seeded ONCE per import, at the steer — never per file (channel 212399b4) ──
// The bug: `beginBatch.add` called seedMaster per ingested file. The slot is SINGULAR, so each seed
// evicted the object on SCREEN (revoking its blob URL under live OSD); sourceReadyFor(current) went
// false, App's canvas mount gate dropped, ensureMaster re-minted, and the canvas reloaded once per
// ingested object. Since Archie-4855 steers once at flush, only the steered-to object's seed is ever
// consumed — these pin the seed to the steer: same count, same target, seed-before-steer (Archie-9db6).
describe("import seeds the master slot once, at the steer (ingest-reload fix)", () => {
  it("a 100-file drop seeds EXACTLY once — the steered-to tail, and BEFORE the steer", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-s", slug: "s", title: "S", objects: [] } as unknown as ExhibitMeta);
    switchTo("s");
    const seedSpy = vi.spyOn(ctx, "seedMaster");
    const steerSpy = vi.spyOn(ctx, "setCurrentObjectId");
    const files = Array.from({ length: 100 }, (_, i) => new File([new Uint8Array([0])], `f${i}.mp3`, { type: "audio/mpeg" }));

    await flows.addFiles(files);

    const objs = exhibits.find((e) => e.slug === "s")!.objects;
    expect(objs.length).toBe(100);
    // Pre-fix this was 100 (one slot eviction per file). The contract: only the object the view will
    // land on may touch the slot.
    expect(seedSpy).toHaveBeenCalledTimes(1);
    expect(seedSpy).toHaveBeenLastCalledWith("s", objs[objs.length - 1]!.id, expect.any(String));
    // 9db6's ordering survives the move: blob in the slot BEFORE `current` flips to it.
    expect(seedSpy.mock.invocationCallOrder[0]!).toBeLessThan(steerSpy.mock.invocationCallOrder[0]!);
  });

  it("a single-file add still seeds its object before the steer (the 9db6 race stays closed)", async () => {
    const { ctx, exhibits, switchTo } = makeCtx();
    const flows = createIngestFlows(ctx);
    exhibits.push({ id: "ex-t", slug: "t", title: "T", objects: [] } as unknown as ExhibitMeta);
    switchTo("t");
    const seedSpy = vi.spyOn(ctx, "seedMaster");
    const steerSpy = vi.spyOn(ctx, "setCurrentObjectId");

    await flows.addFiles([new File([new Uint8Array([0])], "one.mp3", { type: "audio/mpeg" })]);

    const objs = exhibits.find((e) => e.slug === "t")!.objects;
    expect(objs.length).toBe(1);
    expect(seedSpy).toHaveBeenCalledTimes(1);
    expect(seedSpy).toHaveBeenLastCalledWith("t", objs[0]!.id, expect.any(String));
    expect(seedSpy.mock.invocationCallOrder[0]!).toBeLessThan(steerSpy.mock.invocationCallOrder[0]!);
  });
});

describe("addUrlObjects — size probes overlap inside each persist window", () => {
  const origImage = (globalThis as { Image?: unknown }).Image;
  const origRevoke = (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  // Every probe waits here until the test settles it, so overlap and finish order are set, not timed.
  let waiting: { src: string; settle: (ok: boolean) => void }[];
  let probed: string[];
  let maxInFlight: number;
  class HeldImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(src: string) {
      probed.push(src);
      waiting.push({
        src,
        settle: (ok) => {
          if (!ok) { this.onerror?.(); return; }
          this.naturalWidth = 1000 + numberIn(src);
          this.naturalHeight = 2000 + numberIn(src);
          this.onload?.();
        },
      });
      maxInFlight = Math.max(maxInFlight, waiting.length);
    }
  }
  const numberIn = (src: string) => Number(/(\d+)\.jpg/.exec(src)![1]);
  const linksOf = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ source: `https://host/scans/${i + 1}.jpg`, label: `scan ${i + 1}` }));
  /** Let every promise that can move, move. The flow itself uses no timers. */
  const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  /** Settle held probes, newest first, until none is left that `may` allows. */
  const drain = async (may: (src: string) => boolean = () => true, ok: (src: string) => boolean = () => true) => {
    for (;;) {
      await idle();
      const at = waiting.map((w) => may(w.src)).lastIndexOf(true);
      if (at === -1) return;
      const [probe] = waiting.splice(at, 1);
      probe!.settle(ok(probe!.src));
    }
  };
  const start = (overrides: Parameters<typeof makeCtx>[0] = {}) => {
    const made = makeCtx(overrides);
    made.exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
    made.switchTo("a");
    return { ...made, flows: createIngestFlows(made.ctx), saved: () => made.exhibits[0]!.objects };
  };

  beforeEach(() => {
    waiting = [];
    probed = [];
    maxInFlight = 0;
    (globalThis as { Image?: unknown }).Image = HeldImage;
    (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL = () => {};
  });
  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as { Image?: unknown }).Image = origImage;
    (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL = origRevoke;
  });

  it("web: probes four links at once, and each link once", async () => {
    const { flows, saved } = start();
    const links = linksOf(30);
    const run = flows.addUrlObjects(links);
    await drain();
    await run;
    expect(maxInFlight).toBe(4);
    expect([...probed].sort()).toEqual(links.map((l) => l.source).sort());
    expect(saved()).toHaveLength(30);
  });

  it("desktop: fetches one whole image at a time", async () => {
    let held = 0;
    let maxHeld = 0;
    const fetchRemoteAsBlobUrl = vi.fn(async (url: string) => {
      maxHeld = Math.max(maxHeld, ++held);
      await idle();
      held--;
      return `blob:${url}`;
    });
    const { flows, saved } = start({ fetchRemoteAsBlobUrl });
    const run = flows.addUrlObjects(linksOf(6));
    let done = false;
    void run.then(() => { done = true; });
    while (!done) await drain();
    expect(fetchRemoteAsBlobUrl).toHaveBeenCalledTimes(6);
    expect(maxHeld).toBe(1);
    expect(maxInFlight).toBe(1);
    expect(saved()).toHaveLength(6);
  });

  it("keeps list order, sizes and id order when probes finish out of order", async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => ++now); // each mint gets a later ULID, so id order = mint order
    const { flows, saved } = start();
    const links = linksOf(30);
    const run = flows.addUrlObjects(links);
    const finished: string[] = [];
    await drain(() => true, (src) => { finished.push(src); return true; });
    await run;
    expect(finished).not.toEqual(links.map((l) => l.source)); // the probes really did finish out of order
    expect(saved().map((o) => [o.source, o.label, o.width, o.height])).toEqual(
      links.map((l, i) => [l.source, l.label, 1001 + i, 2001 + i]),
    );
    const ids = saved().map((o) => o.id);
    expect(new Set(ids).size).toBe(30);
    expect(ids).toEqual([...ids].sort());
  });

  it("adds a link whose probe fails, without a size", async () => {
    const { flows, saved } = start();
    const run = flows.addUrlObjects(linksOf(5));
    await drain(() => true, (src) => !src.endsWith("/2.jpg"));
    await run;
    expect(saved().map((o) => o.width)).toEqual([1001, undefined, 1003, 1004, 1005]);
    expect(saved()[1]).not.toHaveProperty("width");
    expect(saved()[1]).not.toHaveProperty("height");
  });

  it("saves the first 25 before a stall at link 27", async () => {
    const { flows, saved } = start();
    const run = flows.addUrlObjects(linksOf(60));
    await drain((src) => !src.endsWith("/27.jpg"));
    expect(waiting.map((w) => w.src)).toEqual(["https://host/scans/27.jpg"]);
    expect(saved().map((o) => o.label)).toEqual(linksOf(25).map((l) => l.label));
    await drain();
    await run;
    expect(saved()).toHaveLength(60);
  });

  it("a failed second save keeps the first 25, rejects, and probes no further", async () => {
    const { ctx, flows, saved } = start();
    const append = ctx.lib.appendObjects.bind(ctx.lib);
    let saves = 0;
    ctx.lib.appendObjects = async (slug, objs) => {
      if (++saves === 2) throw new Error("disk full");
      return append(slug, objs);
    };
    const outcome = expect(flows.addUrlObjects(linksOf(60))).rejects.toThrow("disk full");
    await drain();
    await outcome;
    expect(saved().map((o) => o.label)).toEqual(linksOf(25).map((l) => l.label));
    expect(probed).toHaveLength(50);
  });

  it("progress moves when a probe starts, and never goes back", async () => {
    const ticks: (number | null)[] = [];
    const { flows } = start({ setImportStatus: (s) => ticks.push(s && s.index) });
    const run = flows.addUrlObjects(linksOf(30));
    await idle();
    expect(ticks).toEqual([1, 2, 3, 4]); // four started, none finished
    await drain();
    await run;
    expect(ticks).toEqual([...Array.from({ length: 30 }, (_, i) => i + 1), null]);
  });

  it("skips blank links without shrinking a save below 25", async () => {
    const { ctx, flows, saved } = start();
    const sizes: number[] = [];
    const append = ctx.lib.appendObjects.bind(ctx.lib);
    ctx.lib.appendObjects = async (slug, objs) => { sizes.push(objs.length); return append(slug, objs); };
    const run = flows.addUrlObjects([{ source: "  ", label: "blank" }, ...linksOf(30)]);
    await drain();
    await run;
    expect(sizes).toEqual([25, 5]);
    expect(saved().map((o) => o.label)).toEqual(linksOf(30).map((l) => l.label));
  });

  // What can happen to the exhibit while a server is slow to answer.
  const meanwhile = {
    "the exhibit is deleted": (exhibits: ExhibitMeta[]) => { exhibits.splice(0, 1); },
    "another library is opened, with an exhibit at the same address": (exhibits: ExhibitMeta[]) => {
      exhibits.splice(0, 1, { id: "ex-own", slug: "a", title: "Own A", objects: [] } as unknown as ExhibitMeta);
      openedLibrary("lib-other");
    },
  };
  for (const [what, happens] of Object.entries(meanwhile)) {
    describe(`when ${what}`, () => {
      beforeEach(() => openedLibrary("lib-first"));
      afterEach(() => forgetLibraryForTests());

      it("one link is not added, and nothing says that it was", async () => {
        const { exhibits, flows, notes } = start({ itemOpen: () => true });
        const run = flows.addObject("https://host/scans/1.jpg", "leaf");
        await idle();
        happens(exhibits);
        await drain();
        await run;
        expect(exhibits.flatMap((e) => e.objects)).toEqual([]);
        expect(notes.join()).not.toContain("Added");
      });

      it("a list of links stops, and nothing says that they were added", async () => {
        const { exhibits, flows, notes } = start();
        const run = flows.addUrlObjects(linksOf(60));
        await idle();
        happens(exhibits);
        await drain();
        await run;
        expect(exhibits.flatMap((e) => e.objects)).toEqual([]);
        expect(probed).toHaveLength(25); // the group that it had begun, and none after it
        expect(notes.join()).not.toContain("Added");
      });
    });
  }
});

describe("newExhibitsFromFolder — a folder of folders", () => {
  beforeEach(() => openedLibrary("lib-first"));
  afterEach(() => forgetLibraryForTests());
  const file = (path: string, type = "audio/mpeg") => Object.assign(new File(["x"], path.split("/").pop()!, { type }), { webkitRelativePath: path });
  const boxes = (n: number, each = 2) => Array.from({ length: n * each }, (_, i) => file(`top/box-${Math.floor(i / each) + 1}/${i}.mp3`));

  it("makes all exhibits without opening one, counts them, and says nothing in an alert", async () => {
    let opened = 0;
    const plates: string[] = [];
    // No exhibit is open on the library page, so its store is not ready. That is no reason to leave files out.
    const { ctx, exhibits, alerts, notes } = makeCtx({ newExhibit: async () => { opened++; }, storeReady: () => false, setPlate: (id) => plates.push(id) });
    const seen: string[] = [];
    const done = await createIngestFlows(ctx).newExhibitsFromFolder(boxes(3), { onProgress: (n, of) => seen.push(`${n}/${of}`) });
    expect(done).toMatchObject({ createdSlugs: ["box-1", "box-2", "box-3"], files: 6, troubles: [], cancelled: false, fatal: null });
    expect(done.inOpenLibrary()).toBe(true);
    expect(exhibits.map((e) => e.objects.length)).toEqual([2, 2, 2]);
    expect(seen).toEqual(["0/3", "1/3", "2/3", "3/3"]);
    expect([opened, alerts, notes, plates]).toEqual([0, [], [], []]);
  });

  it("stops where the person says so, keeps what is there, and names the exhibit that has only a part", async () => {
    const { ctx, exhibits } = makeCtx();
    const stop = new AbortController();
    const store = vi.mocked(await import("./store.js"));
    store.saveAssetFile.mockClear();
    store.saveAssetFile.mockImplementation(async () => { if (store.saveAssetFile.mock.calls.length === 3) stop.abort(); });
    const done = await createIngestFlows(ctx).newExhibitsFromFolder(boxes(3), { signal: stop.signal });
    store.saveAssetFile.mockImplementation(async () => {});
    expect(done).toMatchObject({ createdSlugs: ["box-1", "box-2"], files: 3, cancelled: true, cut: { title: "box-2", added: 1, of: 2 } });
    expect(exhibits.map((e) => e.objects.length)).toEqual([2, 1]);
  });

  it("an exhibit that cannot be stored ends it, and what came before stays", async () => {
    let made = 0;
    const { ctx, exhibits } = makeCtx();
    const create = ctx.newExhibitInLibrary;
    ctx.newExhibitInLibrary = async (...a) => { if (++made === 2) throw new Error("disk full"); return create(...a); };
    const done = await createIngestFlows(ctx).newExhibitsFromFolder(boxes(3));
    expect(done).toMatchObject({ createdSlugs: ["box-1"], fatal: "disk full" });
    expect(exhibits).toHaveLength(1);
  });

  it("another library that opens meanwhile gets nothing, and nothing of it can be undone", async () => {
    const { ctx, exhibits } = makeCtx();
    const done = await createIngestFlows(ctx).newExhibitsFromFolder(boxes(3), { onProgress: (n) => { if (n === 1) openedLibrary("lib-other"); } });
    expect(done.createdSlugs).toEqual([]);
    expect(done.inOpenLibrary()).toBe(false);
    expect(exhibits).toHaveLength(1);
  });

  it("names a film that no browser plays", async () => {
    const { ctx } = makeCtx();
    const done = await createIngestFlows(ctx).newExhibitsFromFolder([file("top/a/one.mp3"), file("top/b/parade.mpg", "video/mpeg")]);
    expect(done.troubles).toEqual([expect.stringContaining("Visitors can't play “parade.mpg”. No browser plays this kind of file.")]);
  });
});

describe("what is said when media are added to an exhibit", () => {
  const start = (over: Parameters<typeof makeCtx>[0] = {}) => {
    const said: { message: string; tone: string | undefined; item: string | undefined }[] = [];
    const made = makeCtx({ setImportNote: (message, tone, item) => { if (message) said.push({ message, tone, item }); }, ...over });
    made.exhibits.push({ id: "ex-a", slug: "a", title: "Harbour", objects: [] } as unknown as ExhibitMeta);
    made.switchTo("a");
    return { ...made, said, flows: createIngestFlows(made.ctx) };
  };
  /** An image server: what it does with an address. */
  const images = (answer: "loads" | "fails") => vi.stubGlobal("Image", class {
    onload: (() => void) | null = null; onerror: (() => void) | null = null; naturalWidth = 0; naturalHeight = 0;
    set src(v: string) { if (v) queueMicrotask(() => { if (answer === "fails") return this.onerror?.(); this.naturalWidth = 40; this.naturalHeight = 30; this.onload?.(); }); }
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a film that no browser plays is added, and is named at once", async () => {
    const { flows, said, exhibits } = start();
    await flows.addFiles([new File(["x"], "parade.mpg", { type: "video/mpeg" })]);
    expect(exhibits[0]!.objects).toHaveLength(1);
    expect(said).toEqual([{ message: expect.stringMatching(/^Added 1 file to “Harbour”\. Visitors can't play “parade\.mpg”\./), tone: "problem", item: undefined }]);
  });

  it("a recording that this browser refuses is added, and is named in the same line", async () => {
    class Refuses extends EventTarget {
      error: object | null = null;
      removeAttribute() {}
      load() {}
      set src(_: string) { queueMicrotask(() => { this.error = { code: 4 }; this.dispatchEvent(new Event("error")); }); }
    }
    vi.stubGlobal("document", { createElement: () => new Refuses() });
    const { flows, said, exhibits } = start();
    await flows.addFiles([new File(["x"], "talk.mp3", { type: "audio/mpeg" })]);
    expect(exhibits[0]!.objects).toHaveLength(1);
    expect(said).toEqual([{ message: expect.stringMatching(/^Added 1 file to “Harbour”\. Archie could not play “talk\.mp3”\./), tone: "problem", item: undefined }]);
  });

  it("a link says that it was added, and to which item it leads", async () => {
    images("loads");
    const { flows, said, exhibits } = start();
    await flows.addObject("https://host/pier.jpg", "The pier");
    expect(said).toEqual([{ message: "Added “The pier” to “Harbour”.", tone: "ok", item: exhibits[0]!.objects[0]!.id }]);
  });

  it("a page that is not a picture makes no item, and the message says why", async () => {
    images("fails");
    const { flows, said, exhibits } = start();
    await flows.addObject("https://www.youtube.com/watch?v=abc", "");
    expect(exhibits[0]!.objects).toEqual([]);
    expect(said).toEqual([{ message: expect.stringContaining("Nothing was added: there is no picture at https://www.youtube.com/watch?v=abc."), tone: "problem", item: undefined }]);
  });

  it("a link to a film that no browser plays makes no item", async () => {
    const { flows, said, exhibits } = start();
    await flows.addObject("https://host/films/parade.mpg?dl=1", "");
    expect(exhibits[0]!.objects).toEqual([]);
    expect(said[0]!.message).toContain("Nothing was added: no browser plays “parade.mpg”.");
  });

  it("files keep landing when the author leaves the exhibit while they are added", async () => {
    let ready = true;
    const { flows, said, exhibits } = start({ storeReady: () => ready, setImportStatus: (s) => { if (s?.index === 2) ready = false; } });
    await flows.addFiles(["1", "2", "3"].map((n) => new File(["x"], `${n}.mp3`, { type: "audio/mpeg" })));
    expect(exhibits[0]!.objects).toHaveLength(3);
    expect(said.map((n) => n.message)).toEqual(["Added 3 files to “Harbour”."]);
  });
});
