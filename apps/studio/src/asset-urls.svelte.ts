// Studio editor asset-URL resolution — the masters-on-demand cut out of App.svelte (SCALE-GALLERY
// Phase 1.2). Owns the OPFS `/assets/{name}` → blob: URL machinery the canvas + rail + overview read:
//
//   thumbUrls        — objId → baked THUMBNAIL blob (rail/overview plate). Resolved for the whole exhibit at
//                      open: the first ones before it opens, the others while it is open already.
//   railFallbackUrls — objId → MASTER blob standing in for a missing thumbnail (a legacy import that
//                      predates thumb-baking, or an image already smaller than THUMB_DIM). The eager
//                      wave mints these only for the no-thumb subset — normally EMPTY, since modern
//                      ingest always bakes (`ingest-flows.ts`).
//   masterUrl/Id     — a SINGLE-SLOT cache: the full-res MASTER (canvas/OSD source) for the object in
//                      view, minted ON DEMAND. The old open path minted a master blob per object though
//                      only one is ever shown — N never-viewed URLs pinning OPFS Files. Now the master
//                      is read only on `current` change, id-guarded so a rapid A→B→C switch commits only
//                      C's mint and revokes any superseded one.
//
// A `.svelte.ts` rune module (cf. exhibit-session.svelte.ts): the $state container `s` is never
// reassigned, so getters stay live across the module boundary. All OPFS/blob-URL access is injected
// (deps) so the mint/revoke lifecycle is unit-testable with fakes — the real readers hit OPFS +
// createObjectURL, browser-only.

/** An object as far as URL resolution cares — its id, `source` (`/assets/{name}` or a remote URL), and
 *  `mediaType` (absent/"image" for images; "sound"/"video" for AV, which have no rail plate to paint). */
export interface AssetObject {
  id: string;
  source: string;
  mediaType?: string;
}

export interface AssetUrlDeps {
  /** Resolve an OPFS master to a fresh blob: URL (caller revokes). Null if absent. (store.readAssetUrl) */
  readMaster: (slug: string, name: string) => Promise<string | null>;
  /** Resolve a baked thumbnail to a fresh blob: URL (caller revokes). Null if none baked. (store.readThumbUrl) */
  readThumb: (slug: string, name: string) => Promise<string | null>;
  /** Release a blob: URL (URL.revokeObjectURL). */
  revoke: (url: string) => void;
  /** The OPFS asset name for a source, or null for a non-asset (remote/IIIF) source. (store.isAsset slice) */
  assetName: (source: string) => string | null;
  /**
   * OPTIONAL (Phase 4) — a backend-native asset URL the webview loads DIRECTLY (Tauri convertFileSrc →
   * `asset://…`), used ONLY for AV masters so a multi-GB recording streams from disk with native
   * byte-range seeking instead of materializing into a blob: (store.residentAssetUrl). Returns null when
   * the backend has no such capability (web/OPFS) — AV then falls back to `readMaster` (a blob: URL). NOT a
   * blob: URL, so it is never revoked. Absent in the web wiring; images never use it (they stay blob:).
   */
  resolveNativeAv?: (slug: string, name: string) => Promise<string | null>;
}

/** One after another in groups of this size: a read of 1000 files at once holds the page for more than half a second. The
 *  first group is more than a screen shows. */
const PLATES_AT_ONCE = 60;

export function createAssetUrls(deps: AssetUrlDeps) {
  const s = $state<{
    thumbUrls: Record<string, string>;
    railFallbackUrls: Record<string, string>;
    missing: Record<string, true>; // images whose file is not in the store
    masterSlug: string | null; // which EXHIBIT the slot's object belongs to (object ids repeat across exhibits)
    masterId: string | null; // which object's master fills the slot
    masterSource: string | null; // the `source` that it was read from: a turned picture is another file. Null = not said yet
    masterUrl: string | null; // the current object's canvas/OSD master blob
    masterReady: boolean; // the current object's source is resolved (the canvas mount gate)
  }>({ thumbUrls: {}, railFallbackUrls: {}, missing: {}, masterSlug: null, masterId: null, masterSource: null, masterUrl: null, masterReady: false });
  // Monotonic mint token: ensureMaster stamps each call, and a resolve commits only if still current —
  // a rapid switch bumps the token, so an in-flight older mint drops its URL instead of clobbering.
  let mintSeq = 0;
  let plateSeq = 0; // the same for the groups of plates: another exhibit, or none, ends them

  const revokeAll = (m: Record<string, string>) => { for (const u of Object.values(m)) deps.revoke(u); };
  function revokeThumbs() {
    revokeAll(s.thumbUrls);
    revokeAll(s.railFallbackUrls);
    s.thumbUrls = {};
    s.railFallbackUrls = {};
    s.missing = {};
    ++plateSeq;
  }
  function revokeMaster() {
    if (s.masterUrl) deps.revoke(s.masterUrl);
    s.masterUrl = null;
    s.masterId = null;
    s.masterSlug = null;
    s.masterSource = null;
    s.masterReady = false;
  }
  /** True when the slot holds THIS exhibit's THIS object (ids repeat across exhibits, so slug matters). */
  const slotMatches = (slug: string, obj: AssetObject) => s.masterSlug === slug && s.masterId === obj.id && (s.masterSource ?? obj.source) === obj.source;
  /** An asset that paints a rail/overview plate — AV (sound/video) objects have none, so skip their mint. */
  const paintsPlate = (o: AssetObject) => !o.mediaType || o.mediaType === "image";

  return {
    // — reactive reads (live getters) —
    /** Is `obj`'s canvas/OSD source ready to mount? The gate the Canvas/AvEditor `{#key}` mounts behind:
     *  a non-asset is ready at once; an asset is ready only when its master is minted AND in the slot for
     *  THIS exhibit (so a switch away — or a same-id object in another exhibit — can't mount against the
     *  outgoing object's still-present master). */
    sourceReadyFor(slug: string, obj: AssetObject | undefined): boolean {
      if (!obj) return false;
      if (deps.assetName(obj.source) === null) return true;
      return s.masterReady && slotMatches(slug, obj);
    },
    /** The rail/overview plate URL for an object (baked thumb, else a master fallback). "" until resolved. */
    thumbFor(id: string): string { return s.thumbUrls[id] ?? s.railFallbackUrls[id] ?? ""; },
    /** The same without the fallback: a full image in its place is not a small one. */
    bakedThumbFor(id: string): string | undefined { return s.thumbUrls[id]; },
    /** Is the picture of this object gone from the store? False while it is not known. */
    isMissing(id: string): boolean { return id in s.missing; },
    /** The canvas/OSD source for the (current) object: a non-asset's own URL, or the minted master slot. */
    canvasSource(slug: string, obj: AssetObject | undefined): string {
      if (!obj) return "";
      if (deps.assetName(obj.source) === null) return obj.source; // non-asset (IIIF/remote) — used directly
      return slotMatches(slug, obj) ? (s.masterUrl ?? obj.source) : obj.source; // asset — the slot when it matches
    },

    /**
     * The plates of an exhibit at open: baked thumbnails for the common case, plus a master fallback for the no-thumb
     * subset (legacy imports; normally empty). Masters for VIEWING are NOT minted here: that is ensureMaster's job.
     * Injected into exhibit-session's atomic `open` (awaited before the swap), so it resolves with the first group; the
     * others follow by themselves.
     */
    async resolveThumbs(slug: string, objs: ReadonlyArray<AssetObject>): Promise<void> {
      revokeThumbs();
      // Also drop the master slot on exhibit open (belt-and-braces vs. object-id reuse across exhibits, and
      // it restores the blank-during-open canvas; the current object's master re-mints via ensureMaster).
      revokeMaster();
      const seq = plateSeq;
      const assets = objs.flatMap((o) => { const name = deps.assetName(o.source); return name === null ? [] : [{ o, name }]; });
      const group = async (at: number): Promise<void> => {
        await Promise.all(assets.slice(at, at + PLATES_AT_ONCE).map(async ({ o, name }) => {
          const thumb = await deps.readThumb(slug, name);
          // No baked thumb → the master AS the plate, but only for what HAS a plate: AV objects paint none.
          const url = thumb ?? (paintsPlate(o) ? await deps.readMaster(slug, name) : null);
          if (seq !== plateSeq) { if (url) deps.revoke(url); return; }
          if (s.thumbUrls[o.id]) { if (url) deps.revoke(url); } // an import has set it (setPlate)
          else if (url) (thumb ? s.thumbUrls : s.railFallbackUrls)[o.id] = url;
          else if (paintsPlate(o)) s.missing[o.id] = true;
        }));
      };
      await group(0);
      void (async () => {
        for (let at = PLATES_AT_ONCE; at < assets.length && seq === plateSeq; at += PLATES_AT_ONCE) await group(at);
      })().catch((e) => console.warn("[assets] some pictures of the exhibit could not be read", e));
    },

    /**
     * Mint the CURRENT object's master ON DEMAND. Non-asset objects (IIIF/remote) need no mint — their
     * source is used directly, so `masterReady` flips true at once. An object already in the slot is a
     * no-op. Otherwise: stamp the mint, read the master, and commit only if a newer switch hasn't
     * superseded this one (else revoke the just-read URL — no leak, no stale canvas source).
     */
    async ensureMaster(slug: string, obj: AssetObject | undefined): Promise<void> {
      const name = obj ? deps.assetName(obj.source) : null;
      if (!obj || !name) { revokeMaster(); s.masterReady = true; return; }
      // Already in the slot for THIS exhibit — no re-mint. Bump the token so any older in-flight mint
      // (from a switch this call cancels) drops its result instead of clobbering the settled slot.
      // A slot with a null URL is settled too: the file is missing. The caller's $effect runs again when
      // the slot changes, so a retry here would repeat without end. Opening another object, or the
      // exhibit again, clears the slot and so tries again.
      if (slotMatches(slug, obj)) { ++mintSeq; s.masterSource = obj.source; s.masterReady = true; return; }
      const seq = ++mintSeq;
      s.masterReady = false;
      let url: string | null = null;
      try {
        // AV masters (sound/video): prefer a backend-native `asset://` URL (streams from disk, native
        // byte-range seeking — no heap) when the backend offers one (Tauri, Phase 4). Images ALWAYS take
        // the blob: path (readMaster); AV falls back to it on web (resolveNativeAv absent / returns null).
        const isAv = obj.mediaType === "sound" || obj.mediaType === "video";
        if (isAv && deps.resolveNativeAv) url = await deps.resolveNativeAv(slug, name);
        url ??= await deps.readMaster(slug, name);
      } catch { url = null; } // an unexpected reject must not stick "Loading"
      if (seq !== mintSeq) { if (url) deps.revoke(url); return; } // superseded by a newer switch / seed
      revokeMaster(); // free the outgoing object's master before installing this one
      s.masterUrl = url; // null → canvasSource falls back to the raw source (a broken read fails visibly, not forever)
      s.masterId = obj.id;
      s.masterSource = obj.source;
      s.masterSlug = slug;
      s.masterReady = true;
    },

    /**
     * INGEST: seed a just-imported object's master into the slot BEFORE it becomes current, so the canvas
     * mounts against the blob (not the unresolved `/assets/` path) — closes the first-import OSD race
     * (`ingest-flows.ts`). The subsequent ensureMaster for this object no-ops (the slot already matches).
     * Bumps the mint token so an in-flight ensureMaster (an import fired mid-mint) can't overwrite the seed.
     */
    seedMaster(slug: string, id: string, url: string): void {
      revokeMaster();
      ++mintSeq;
      s.masterUrl = url;
      s.masterId = id;
      s.masterSlug = slug;
      s.masterReady = true;
    },

    /**
     * INGEST: register a just-imported object's rail/overview plate (its baked thumb, or its master when
     * no thumb was baked) so the plate shows before the next exhibit reopen re-runs resolveThumbs. A
     * SEPARATE URL from the master slot (the caller mints its own) — the slot is revoked on object switch
     * while the plate must persist for the exhibit.
     */
    setPlate(id: string, url: string): void {
      const prev = s.thumbUrls[id];
      if (prev && prev !== url) deps.revoke(prev);
      s.thumbUrls[id] = url;
      delete s.missing[id];
    },

    /** Free every blob: URL and reset — leaving an exhibit (backToLibrary) or deleting the loaded one. */
    revokeAll(): void {
      ++mintSeq; // a read still running is released when it lands, not kept
      revokeThumbs();
      revokeMaster();
    },
  };
}
