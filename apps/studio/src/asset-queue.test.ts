// Issue 26 / docs/state/ASSETQ.md: binary asset writes route through the save-queue (failures visible) and
// no quota preflight gates an import (Q3 reversed, see below). Drives the real createIngestFlows factory with a minimal
// IngestContext; the store writers are mocked so a test can force a write failure deterministically.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeCtx } from "./fake-ingest-context.js";

// Controllable store writers. Each test flips *Fail to make the next write reject (an OPFS/quota error).
const saveAssetFile = vi.fn(async () => {});
const saveOriginalFile = vi.fn(async () => {});
const saveThumbFile = vi.fn(async () => {});
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  saveAssetFile,
  saveOriginalFile,
  saveThumbFile,
}));

const { createIngestFlows: makeFlows } = await import("./ingest-flows.js");
type ExhibitMeta = import("./store.js").ExhibitMeta;
const { saveStatus, resetSaveQueueForTests } = await import("./save-queue.svelte.js");

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** A context with exhibit "a" already open. */
function makeOpenCtx() {
  const made = makeCtx();
  made.exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] } as unknown as ExhibitMeta);
  made.switchTo("a");
  return made;
}

const av = (name = "clip.mp3") => new File([new Uint8Array([1, 2, 3])], name, { type: "audio/mpeg" });

describe("asset writes route through the save-queue (Issue 26 / ASSETQ Q1)", () => {
  beforeEach(() => {
    resetSaveQueueForTests();
    saveAssetFile.mockReset().mockResolvedValue(undefined);
    saveOriginalFile.mockReset().mockResolvedValue(undefined);
    saveThumbFile.mockReset().mockResolvedValue(undefined);
    vi.unstubAllGlobals();
  });

  it("a successful AV import is visible-green and appends the object", async () => {
    const { ctx, exhibits } = makeOpenCtx();
    const flows = makeFlows(ctx);
    const r = await flows.addObjectFromFile(av());
    expect(r.added).toBe(true);
    expect(exhibits[0]!.objects.length).toBe(1);
    await tick(); // the list of new files is written once more, without this one (storing.ts)
    expect(saveStatus.health).toBe("saved");
  });

  it("a FAILED asset write aborts the add with its reason (no dangling ref), and the save status does not speak of it", async () => {
    const { ctx, exhibits } = makeOpenCtx();
    const flows = makeFlows(ctx);
    saveAssetFile.mockRejectedValueOnce(new Error("OPFS write failed"));
    const r = await flows.addObjectFromFile(av());
    await tick();
    expect(r.added).toBe(false); // reference-after-bytes: no object appended
    expect(exhibits[0]!.objects.length).toBe(0); // library.json would reference nothing
    expect(r.reason).toBe("storage"); // the import's message is the one place that says so
    expect(saveStatus.error).toBeNull();
  });
});

describe("no quota preflight — estimate() never gates an import (reverses Issue 26 / ASSETQ Q3)", () => {
  // The Q3 preflight compared the batch to `estimate().quota - usage`. Chromium reports quota as
  // `usage + 10 GiB` — a static privacy constant (kStaticStorageQuota) — so that arithmetic refused
  // any batch over ~9.5 GB regardless of real headroom (measured: a 17.8 GB import refused with
  // ~1 TB of enforced-quota headroom; docs/research/browser-storage-quota.md). The write itself is
  // the only truthful signal now; the clean-refusal property Q3 proved lives on in the write path
  // (reference-after-bytes: a failed write appends no object) and the stop-early contract
  // (ingest-flows.test.ts "storage failure stops the batch early").
  beforeEach(() => {
    resetSaveQueueForTests();
    saveAssetFile.mockReset().mockResolvedValue(undefined);
    vi.unstubAllGlobals();
  });

  function stubEstimate(quota: number, usage: number) {
    vi.stubGlobal("navigator", { storage: { estimate: async () => ({ quota, usage }) } });
  }

  it("a batch larger than the REPORTED headroom still attempts its writes — the constant must not gate", async () => {
    const { ctx, exhibits } = makeOpenCtx();
    const flows = makeFlows(ctx);
    stubEstimate(1000, 999); // reported headroom ~1 byte; the import is 3 bytes — the old preflight refused this
    const files = { 0: av(), length: 1, item: () => av() } as unknown as FileList;
    await flows.addFiles(files);
    expect(saveAssetFile).toHaveBeenCalled(); // the write is attempted; only a REAL failure refuses
    expect(exhibits[0]!.objects.length).toBe(1);
  });
});
