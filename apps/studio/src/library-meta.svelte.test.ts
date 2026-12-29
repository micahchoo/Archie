import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Guard the persist / touchBinding seam (STEP-5 §2) — the part of the manual smoke (item #8, binding
// chip) that IS automatable: which methods persist, and that onAfterPersist (= App's touchBinding) fires.
// Mock ./store so saveLibraryMeta is a spy and store.ts's OPFS code never loads.
const saveLibraryMeta = vi.fn(async (_: LibraryMeta) => {});
vi.mock("./store.js", () => ({ saveLibraryMeta }));

const { createLibraryStore } = await import("./library-meta.svelte.js");
const { openedLibrary, forgetLibraryForTests } = await import("./open-library.js");
type LibraryMeta = import("./store.js").LibraryMeta;

const initial = (): LibraryMeta => ({ title: "L", exhibits: [{ id: "e1", slug: "a", title: "A", objects: [] }] });
describe("library-meta store (rune wrapper)", () => {
  beforeEach(() => {
    saveLibraryMeta.mockClear();
    vi.useFakeTimers(); // patch* waits 500 ms before it saves
  });
  afterEach(() => { vi.useRealTimers(); });

  it("patchExhibit mutates meta synchronously, then persists once (debounced) + fires onAfterPersist", async () => {
    const onAfterPersist = vi.fn();
    const lib = createLibraryStore(initial(), { onAfterPersist });
    lib.patchExhibit("a", { title: "A!" });
    expect(lib.meta.exhibits[0]!.title).toBe("A!"); // live read through the getter — instant
    await vi.advanceTimersByTimeAsync(0);
    expect(saveLibraryMeta).not.toHaveBeenCalled(); // debounced — no write yet
    await vi.advanceTimersByTimeAsync(500); // settle the debounced fire-and-forget persist
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    expect(onAfterPersist).toHaveBeenCalledTimes(1);
  });

  it("a burst of patch* edits coalesces into ONE library.json write (the write-amplification fix)", async () => {
    const onAfterPersist = vi.fn();
    const lib = createLibraryStore(initial(), { onAfterPersist });
    const full = "A new description"; // simulate per-keystroke oninput → cumulative substrings
    for (let i = 1; i <= full.length; i++) lib.patchExhibit("a", { summary: full.slice(0, i) });
    await vi.advanceTimersByTimeAsync(500);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1); // ONE write for the whole burst, not one-per-keystroke
    expect(lib.meta.exhibits[0]!.summary).toBe(full); // the final coalesced state persisted
  });

  it("the mark of the section history is stored, and is no edit: nothing hears of it, also when another library opens first", async () => {
    const onAfterPersist = vi.fn(), onDirty = vi.fn();
    const lib = createLibraryStore(initial(), { onAfterPersist, onDirty });
    lib.markSections("a", ["v1"]);
    lib.markSections("a", ["v2"]);
    expect(lib.unsaved).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    expect(saveLibraryMeta.mock.lastCall).toMatchObject([{ exhibits: [{ sectionsFrom: ["v2"] }] }, true]);
    lib.markSections("a", ["v3"]);
    lib.setMeta(initial());
    await vi.advanceTimersByTimeAsync(500);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    expect([onAfterPersist.mock.calls, onDirty.mock.calls]).toEqual([[], []]);
  });

  it.each([
    ["an edit before the mark", (lib: ReturnType<typeof createLibraryStore>) => { lib.patchExhibit("a", { title: "x" }); lib.markSections("a", ["v1"]); }],
    ["an edit after the mark", (lib: ReturnType<typeof createLibraryStore>) => { lib.markSections("a", ["v1"]); lib.patchExhibit("a", { title: "x" }); }],
    ["a mark for words that only library.json had", (lib: ReturnType<typeof createLibraryStore>) => lib.markSections("a", ["v1"], true)],
  ])("%s is an edit", async (_, act) => {
    const onAfterPersist = vi.fn(), lib = createLibraryStore(initial(), { onAfterPersist });
    act(lib);
    expect(lib.unsaved).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(onAfterPersist).toHaveBeenCalledTimes(1);
    expect(lib.unsaved).toBe(false);
  });

  it("every edit of an exhibit dates that exhibit only, and shown or library-wide changes date none", async () => {
    const two = (): LibraryMeta => ({ exhibits: ["a", "b"].map((slug) => ({ id: slug, slug, title: slug, objects: [{ id: "o1", source: "", label: "" }] })) });
    const obj = { id: "o2", source: "", label: "" };
    const edits: ((lib: ReturnType<typeof createLibraryStore>) => unknown)[] = [
      (lib) => lib.patchExhibit("a", { title: "A" }),
      (lib) => lib.patchExhibits(new Map([["a", { rights: "x" }]])),
      (lib) => lib.patchObjects("a", new Map([["o1", { label: "x" }]])),
      (lib) => lib.appendObject("a", obj),
      (lib) => lib.appendObjects("a", [obj]),
      (lib) => lib.setObjects("a", []),
      (lib) => lib.removeObjects("a", ["o1"]),
      (lib) => lib.notesChanged("a"),
    ];
    vi.setSystemTime("2026-12-27T10:00:00Z");
    for (const edit of edits) {
      const lib = createLibraryStore(two());
      await edit(lib);
      expect(lib.meta.exhibits.map((e) => e.changedAt), String(edit)).toEqual(["2026-12-27T10:00:00.000Z", undefined]);
    }
    const lib = createLibraryStore(two());
    lib.patchLibrary({ title: "L" });
    await lib.restoreExhibits(two().exhibits, ["a"]); // Undo of a deletion gives back what was there, with its date
    expect(lib.meta.exhibits.some((e) => e.changedAt)).toBe(false);
    lib.setMeta(two());
    expect(lib.meta.exhibits.some((e) => e.changedAt)).toBe(false);
  });

  it("notes that change again and again do not write library.json each time, but the order stays right", async () => {
    const lib = createLibraryStore({ exhibits: ["a", "b"].map((slug) => ({ id: slug, slug, title: slug, objects: [] })) });
    for (let i = 0; i < 20; i++) { lib.notesChanged("a"); await vi.advanceTimersByTimeAsync(1000); }
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    lib.notesChanged("b"); await vi.advanceTimersByTimeAsync(1000);
    lib.notesChanged("a"); await vi.advanceTimersByTimeAsync(1000); // "b" was the newest
    expect(saveLibraryMeta).toHaveBeenCalledTimes(3);
    const [a, b] = lib.meta.exhibits;
    expect(a!.changedAt! > b!.changedAt!).toBe(true);
  });

  it("setMeta does NOT persist (boot reconcile / replaceProjectFrom keep their own timing)", async () => {
    const onAfterPersist = vi.fn();
    const lib = createLibraryStore(initial(), { onAfterPersist });
    lib.setMeta({ title: "X", exhibits: [] });
    expect(lib.meta.title).toBe("X");
    await vi.advanceTimersByTimeAsync(600);
    expect(saveLibraryMeta).not.toHaveBeenCalled();
    expect(onAfterPersist).not.toHaveBeenCalled();
  });

  it("explicit persist() writes + fires onAfterPersist (used by the conditional/await callers)", async () => {
    const onAfterPersist = vi.fn();
    const lib = createLibraryStore(initial(), { onAfterPersist });
    await lib.persist();
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    expect(onAfterPersist).toHaveBeenCalledTimes(1);
  });

  it("an edit is unsaved from the keystroke until it is in the store, also after a write that failed", async () => {
    const lib = createLibraryStore(initial());
    expect(lib.unsaved).toBe(false);
    lib.patchLibrary({ title: "New" });
    expect(lib.unsaved).toBe(true);
    saveLibraryMeta.mockRejectedValueOnce(new Error("quota"));
    await lib.persist();
    expect(lib.unsaved).toBe(true);
    await lib.persist();
    expect(lib.unsaved).toBe(false);
  });

  it("a FAILED write does not fire onAfterPersist (the binding chip must not claim sync)", async () => {
    const onAfterPersist = vi.fn();
    saveLibraryMeta.mockRejectedValueOnce(new Error("quota"));
    const lib = createLibraryStore(initial(), { onAfterPersist });
    await lib.persist();
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
    expect(onAfterPersist).not.toHaveBeenCalled();
  });

  it("addExhibit that cannot be stored says so, and takes the exhibit away again", async () => {
    saveLibraryMeta.mockRejectedValueOnce(new Error("quota"));
    const dirt: unknown[] = [];
    const lib = createLibraryStore(initial(), { onDirty: (d) => dirt.push(d) });
    await expect(lib.addExhibit({ id: "e2", slug: "b", title: "B", objects: [] })).rejects.toThrow(/“B” wasn't created.*couldn't be stored/);
    expect(lib.meta.exhibits.map((e) => e.slug)).toEqual(["a"]);
    expect(dirt.at(-1)).toEqual({ kind: "exhibit-removed", slug: "b" });
  });

  it("media that cannot be stored stays on screen, because it may carry notes, and the caller hears of it", async () => {
    const scan = { id: "o1", source: "scan.jpg", label: "Scan" };
    const lib = createLibraryStore(initial(), {});
    saveLibraryMeta.mockRejectedValueOnce(new Error("quota"));
    await expect(lib.appendObjects("a", [scan])).rejects.toThrow(/not stored/);
    saveLibraryMeta.mockRejectedValueOnce(new Error("quota"));
    await expect(lib.appendObject("a", { ...scan, id: "o2" })).rejects.toThrow(/not stored/);
    expect(lib.meta.exhibits[0]!.objects.map((o) => o.id)).toEqual(["o1", "o2"]);
  });

  it("addExhibit that cannot be stored leaves another library alone that was opened meanwhile", async () => {
    const lib = createLibraryStore(initial());
    openedLibrary("first");
    let fail!: (e: Error) => void;
    saveLibraryMeta.mockImplementationOnce(() => new Promise<void>((_, no) => { fail = no; }));
    const refused = expect(lib.addExhibit({ id: "ex-b", slug: "b", title: "B", objects: [] })).rejects.toThrow(/“B” wasn't created/);
    await vi.waitFor(() => expect(saveLibraryMeta).toHaveBeenCalled());
    openedLibrary("second");
    lib.setMeta({ title: "Second", exhibits: [{ id: "ex-b", slug: "b", title: "Its own B", objects: [] }] });
    fail(new Error("full"));
    await refused;
    expect(lib.meta.exhibits.map((e) => e.title)).toEqual(["Its own B"]);
    forgetLibraryForTests();
  });

  it("awaitable addExhibit appends and persists before resolving", async () => {
    const lib = createLibraryStore(initial(), {});
    await lib.addExhibit({ id: "e2", slug: "b", title: "B", objects: [] });
    expect(lib.meta.exhibits.map((e) => e.slug)).toEqual(["a", "b"]);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1);
  });

  it("bulk appendObjects appends N objects in ONE persist + fires ONE exhibit-assets dirt (the ingest-batch scale-fix)", async () => {
    const onDirty = vi.fn();
    const lib = createLibraryStore(initial(), { onDirty });
    const objs = Array.from({ length: 5 }, (_, i) => ({ id: `o${i + 1}`, source: `s${i + 1}`, label: `${i + 1}` }));
    await lib.appendObjects("a", objs);
    expect(lib.meta.exhibits[0]!.objects.map((o) => o.id)).toEqual(["o1", "o2", "o3", "o4", "o5"]); // order preserved
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1); // ONE write for the whole batch, not one per object
    expect(onDirty.mock.calls.map((c) => c[0])).toEqual([{ kind: "exhibit-assets", slug: "a" }]); // ONE dirt, keyed by slug
  });

  it("appendObjects on an empty batch is a no-op — no persist, no dirt (identity preserved)", async () => {
    const onDirty = vi.fn();
    const lib = createLibraryStore(initial(), { onDirty });
    const before = lib.meta;
    await lib.appendObjects("a", []);
    expect(lib.meta).toBe(before); // same reference — no spurious re-render
    expect(saveLibraryMeta).not.toHaveBeenCalled();
    expect(onDirty).not.toHaveBeenCalled();
  });

  it("bulk removeObjects drops N objects in ONE persist (Phase 2 — no per-object write amplification)", async () => {
    const lib = createLibraryStore(
      { title: "L", exhibits: [{ id: "e1", slug: "a", title: "A", objects: [{ id: "o1", source: "s1", label: "1" }, { id: "o2", source: "s2", label: "2" }, { id: "o3", source: "s3", label: "3" }] }] },
      {},
    );
    await lib.removeObjects("a", new Set(["o1", "o3"]));
    expect(lib.meta.exhibits[0]!.objects.map((o) => o.id)).toEqual(["o2"]);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1); // ONE write for the whole bulk delete
  });

  it("bulk removeExhibits drops N exhibits in ONE persist + fires exhibit-removed per removed slug", async () => {
    const onDirty = vi.fn();
    const lib = createLibraryStore(
      { title: "L", exhibits: [{ id: "e1", slug: "a", title: "A", objects: [] }, { id: "e2", slug: "b", title: "B", objects: [] }, { id: "e3", slug: "c", title: "C", objects: [] }] },
      { onDirty },
    );
    await lib.removeExhibits(["a", "c", "nope"]); // "nope" is not present — must NOT emit a bogus prune
    expect(lib.meta.exhibits.map((e) => e.slug)).toEqual(["b"]);
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1); // ONE write for the whole bulk delete, not per-slug
    expect(onDirty.mock.calls.map((c) => c[0])).toEqual([
      { kind: "exhibit-removed", slug: "a" },
      { kind: "exhibit-removed", slug: "c" },
    ]); // per removed slug only (bnd.markExhibitRemoved is per-slug); absent "nope" queues nothing
  });

  it("bulk patchExhibits applies a rights patch to N exhibits in ONE persist + fires exhibit dirt per present slug", async () => {
    const onDirty = vi.fn();
    const lib = createLibraryStore(
      { title: "L", exhibits: [{ id: "e1", slug: "a", title: "A", objects: [] }, { id: "e2", slug: "b", title: "B", objects: [] }, { id: "e3", slug: "c", title: "C", objects: [] }] },
      { onDirty },
    );
    lib.patchExhibits(new Map(["a", "c", "nope"].map((slug) => [slug, { rights: "http://cc/by" }]))); // "nope" is not present
    await vi.advanceTimersByTimeAsync(500);
    expect(lib.meta.exhibits.find((e) => e.slug === "a")!.rights).toBe("http://cc/by");
    expect(lib.meta.exhibits.find((e) => e.slug === "c")!.rights).toBe("http://cc/by");
    expect(lib.meta.exhibits.find((e) => e.slug === "b")!.rights).toBeUndefined(); // unselected untouched
    expect(saveLibraryMeta).toHaveBeenCalledTimes(1); // ONE write for the whole bulk edit, not per-slug
    expect(onDirty.mock.calls.map((c) => c[0])).toEqual([
      { kind: "exhibit", slug: "a" },
      { kind: "exhibit", slug: "c" },
    ]); // same per-slug `exhibit` dirt as singular patchExhibit (bnd.markExhibitDirty); absent "nope" none
  });
});
