// How much this origin stores, for About this app — see docs/research/browser-storage-quota.md.
//
// Only `usage`. The `quota` that estimate() reports is a privacy constant (Chromium: `usage + 10 GiB`), so
// "nearly full" cannot be known. That storage is full shows only when a write fails, and then the message of
// that import (ingest-flows.ts) or of that save (save-queue.svelte.ts) says so.
//
// NATIVE (Archie-623e Phase 3): the desktop working store is a real folder with no quota and no eviction, and
// `navigator.storage.estimate().usage` would report only OPFS cache residue. So `refreshQuota` leaves usage
// null there, and `requestPersistence` asks for nothing.

import { isTauri } from "./tauri-fs.js";

/** Bytes this origin currently uses, per estimate(). Null = not yet read / engine can't estimate. */
const s = $state<{ usage: number | null }>({ usage: null });

/** Bytes → a short human string. Two significant places under 10 units so "9.3 GB" keeps its
 *  precision while "512 MB" doesn't grow a pointless decimal. */
export function formatBytes(n: number): string {
  const GB = 1024 ** 3, MB = 1024 ** 2, KB = 1024;
  if (n >= GB) { const v = n / GB; return `${v >= 10 ? Math.round(v) : v.toFixed(1)} GB`; }
  if (n >= MB) { const v = n / MB; return `${v >= 10 ? Math.round(v) : v.toFixed(1)} MB`; }
  if (n >= KB) return `${Math.round(n / KB)} KB`;
  return `${n} B`;
}

/** Re-read origin usage. Never throws and never blocks: an engine without `estimate()` (or one that
 *  refuses it in a private window) leaves usage null and no figure shows — never a fabricated zero.
 *  NOTE: only `usage` is read; `quota` is deliberately ignored (it's the privacy constant). */
export async function refreshQuota(): Promise<void> {
  if (isTauri()) { s.usage = null; return; } // native folder: no quota — estimate() would show only OPFS cache
  try {
    const storage = (globalThis.navigator as Navigator & {
      storage?: { estimate?: () => Promise<{ quota?: number; usage?: number }> };
    } | undefined)?.storage;
    const est = await storage?.estimate?.();
    s.usage = est && typeof est.usage === "number" ? est.usage : null;
  } catch {
    s.usage = null; // permissions / private mode — unknown, not zero
  }
}

// One-shot durability request (docs/research/browser-storage-quota.md §2): persist() does NOT
// increase quota — it only exempts this origin from LRU eviction under storage pressure, which for a
// local-first working store is exactly the guarantee worth asking for. Chrome grants or denies
// silently on engagement heuristics (never prompts); Firefox may show a prompt, which is why this
// waits for the FIRST asset write (a user actively keeping bytes) instead of firing at boot.
let persistRequested = false;
export function requestPersistence(): void {
  if (isTauri()) return; // native folder has no eviction to be exempted from — persist() is meaningless
  if (persistRequested) return;
  persistRequested = true;
  try {
    const storage = (globalThis.navigator as Navigator & { storage?: { persist?: () => Promise<boolean> } } | undefined)?.storage;
    void storage?.persist?.()?.catch(() => {}); // denial is fine — best-effort mode just stays
  } catch { /* absent API (headless/test env) — nothing to ask */ }
}

export const storageQuota = {
  get usage(): number | null { return s.usage; },
};
