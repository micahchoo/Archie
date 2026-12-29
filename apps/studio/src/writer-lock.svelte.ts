// Cross-tab single-writer discipline (ISSUES.md Issue 22 / docs/state/TABS.md). OPFS is origin-shared, so
// two Studio tabs on the same library interleave writes over the same files — last-writer-wins, silent.
// The browser ships the primitive to stop this: navigator.locks. The FIRST tab to open the library takes
// an EXCLUSIVE Web Lock held for the tab's lifetime and becomes the WRITER; a second tab that can't get
// the lock is a READER (read-only). The store itself asks `canWrite` at every write (resident-store.ts), so a
// reader tab cannot overwrite the writer's edits.
//
// A reader never becomes the writer in place: what it shows is from its own start, and its first save would
// put that old copy over the writer's work. It RELOADS, and the new page claims the role with `steal` before
// it reads the store. App does that when a person takes over, and when the writer closes (`onPromoted`).
//
// Where navigator.locks is absent (an older WebKitGTK / Tauri webview), a BroadcastChannel claim protocol
// stands in: a newcomer asks "who holds it?"; a live holder answers, so the newcomer is a reader; the
// holder heartbeats and, on close, says "bye". An existing reader is NOT told here when the writer closes: it
// must take over or reload. Same read-only/take-over shape, weaker guarantee (a lost heartbeat window), but far
// better than no coordination.
//
// A `.svelte.ts` rune module: the $state container is never reassigned, so `canWrite` reads live across
// modules (cf. save-queue.svelte.ts). The lock providers are injected so the logic is headless-testable.

import { safeGet } from "./persisted.js";

/** The subset of the Web Locks API this module uses (injected so tests can supply a fake or the real one). */
export interface LocksLike {
  request(
    name: string,
    options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    callback: (lock: unknown | null) => Promise<void> | void,
  ): Promise<void>;
}

export interface WriterLockOptions {
  /** Defaults to `navigator.locks` when present. Pass `null` to force the BroadcastChannel fallback. */
  locks?: LocksLike | null;
  /** BroadcastChannel factory (fallback path). Defaults to the global `BroadcastChannel`. */
  makeChannel?: (name: string) => BroadcastChannelLike | null;
  /** Heartbeat interval for the fallback, ms. Small in tests. */
  fallbackIntervalMs?: number;
  /** The writer closed and this reader is next. It holds the lock and still may not write: reload it. */
  onPromoted?: () => void;
  /** This tab was the writer and another tab took the role. */
  onDemoted?: () => void;
}

/** The BroadcastChannel surface the fallback needs (injectable for tests). */
export interface BroadcastChannelLike {
  postMessage(msg: unknown): void;
  close(): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

const LOCK_PREFIX = "archie.writer.";
/** How long a newcomer without Web Locks waits for a writer to answer. Studio reads nothing until then, so
 *  this delays its start. A writer answers from a message event, not from its heartbeat, so the wait can be
 *  short; one that was too busy to answer in time still wins when its answer comes (see "held"). */
const CLAIM_WAIT_MS = 300;

// Same key App.svelte's identity code reads/writes (Archie-198c). Read lazily at message-send time
// (never captured once at module init) so a rename in Library Details reaches the next heartbeat
// without a reload — cheap here, unlike the session-identity capture lag documented for Archie-7e5b S4.
const DISPLAY_NAME_KEY = "archie.displayName.v1";
// Names cross a same-origin BroadcastChannel/localStorage boundary — still untrusted text (devtools,
// a stale/hostile script could write the key). Cap defensively; render via plain Svelte interpolation
// at the call site, never {@html}.
const MAX_NAME_LEN = 60;

/** The current tab's display name, or null for anonymous (absent/blank/unreadable — private mode etc). */
function readDisplayName(): string | null {
  const trimmed = safeGet(DISPLAY_NAME_KEY)?.trim();
  return trimmed ? trimmed.slice(0, MAX_NAME_LEN) : null;
}

function defaultLocks(): LocksLike | null {
  const nav = (globalThis as { navigator?: { locks?: LocksLike } }).navigator;
  return nav?.locks ?? null;
}
function defaultChannel(name: string): BroadcastChannelLike | null {
  const BC = (globalThis as { BroadcastChannel?: new (n: string) => BroadcastChannelLike }).BroadcastChannel;
  try { return BC ? new BC(name) : null; } catch { return null; } // Firefox, with all storage blocked for the site
}

export function createWriterLock(libraryId: string, opts: WriterLockOptions = {}) {
  const name = `${LOCK_PREFIX}${libraryId}`;
  const locks = opts.locks === undefined ? defaultLocks() : opts.locks;
  const makeChannel = opts.makeChannel ?? defaultChannel;
  const beat = opts.fallbackIntervalMs ?? 3000;

  const s = $state<{
    canWrite: boolean;
    otherTabActive: boolean;
    promoted: boolean;
    usingFallback: boolean;
    otherName: string | null;
  }>({
    canWrite: false, // this tab may persist
    otherTabActive: false, // another tab holds the writer role, or this one only shows its old copy
    promoted: false, // a reader that holds the lock and waits for its reload
    usingFallback: false, // true when coordinating via BroadcastChannel (no Web Locks)
    otherName: null, // display name of the tab holding the writer role; null = unknown/anonymous
  });

  // — Web Locks path state —
  let releaseHeld: (() => void) | null = null; // resolves the held-promise → frees our lock
  let readerWatch: AbortController | null = null; // the queued blocking request that promotes a reader

  function becomeWriter() { s.canWrite = true; s.otherTabActive = false; s.otherName = null; startPresenceHeartbeat(); }
  function becomeReader() {
    const wrote = s.canWrite;
    s.canWrite = false; s.otherTabActive = true; s.promoted = false;
    stopPresenceHeartbeat();
    if (wrote) opts.onDemoted?.();
  }
  /** Flip to read-only AND queue for the writer's release, so if the current writer later closes this
   *  tab is promoted (only one tab left → it should be able to save). */
  function demoteToReader() { becomeReader(); watchForRelease(); }

  /** Hold the lock (options decide ifAvailable / steal / queued). The returned promise resolves TRUE the
   *  moment this tab holds the lock (writer), FALSE if `ifAvailable` and another tab holds it. `onLost`
   *  fires if we were holding and the lock was then stolen by another tab (steal). */
  function requestHold(
    options: { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    onAcquired: () => void,
    onLost: () => void,
  ): Promise<boolean> {
    if (!locks) return Promise.resolve(false);
    let acquired = false;
    let resolveAcq: (v: boolean) => void = () => {};
    const acq = new Promise<boolean>((r) => { resolveAcq = r; });
    void locks
      .request(name, { mode: "exclusive", ...options }, async (lock) => {
        if (!lock) { resolveAcq(false); return; } // ifAvailable and someone else holds it
        acquired = true;
        onAcquired();
        resolveAcq(true);
        await new Promise<void>((resolve) => { releaseHeld = resolve; });
      })
      .catch(() => { if (acquired) onLost(); else resolveAcq(false); }); // stolen while holding → onLost; aborted before acquiring → not acquired
    return acq;
  }

  /** Reader promotion: queue a blocking exclusive request; when the writer releases/closes, we get the
   *  lock, so that no other tab starts to write before this one has reloaded. Aborted on release. */
  function watchForRelease() {
    readerWatch?.abort();
    readerWatch = new AbortController();
    void requestHold({ signal: readerWatch.signal }, () => { s.promoted = true; opts.onPromoted?.(); }, demoteToReader);
  }

  // — BroadcastChannel fallback path —
  const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let ch: BroadcastChannelLike | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let claimTimer: ReturnType<typeof setTimeout> | null = null;
  let lastHolderBeat = 0;

  function fallbackClaim(steal: boolean, settled: () => void) {
    s.usingFallback = true;
    ch = makeChannel(name);
    if (!ch) { becomeWriter(); settled(); return; } // no channel either → optimistic solo writer (single-tab floor)
    ch.onmessage = (ev) => {
      const m = ev.data as { t?: string; from?: string; to?: string; name?: string | null };
      if (!m || m.from === tabId) return;
      if (m.t === "who") { if (s.canWrite) ch!.postMessage({ t: "held", from: tabId, to: m.from, name: readDisplayName() }); return; }
      if (m.t === "held" || m.t === "beat") {
        lastHolderBeat = Date.now();
        if (s.canWrite) {
          if (m.t !== "held" || m.to !== tabId) return;
          stopHeartbeat(); // the answer to our own question came late: that tab was here first
        }
        becomeReader();
        s.otherName = m.name ?? null;
        settled();
        return;
      }
      if (m.t === "takeover") { lastHolderBeat = Date.now(); stopHeartbeat(); becomeReader(); s.otherName = m.name ?? null; settled(); return; }
      // Holder left: if our claim window is still open, its timer promotes us. After that, only
      // a reload does.
      if (m.t === "bye") { lastHolderBeat = 0; s.otherName = null; }
    };
    if (steal) { ch.postMessage({ t: "takeover", from: tabId, name: readDisplayName() }); startWritingFallback(); settled(); return; }
    // Ask who holds it; if nobody answers within a claim window, we become the writer.
    lastHolderBeat = 0;
    ch.postMessage({ t: "who", from: tabId });
    claimTimer = setTimeout(() => {
      if (lastHolderBeat === 0) startWritingFallback(); // otherwise the held/beat handler already made us a reader
      settled();
    }, Math.min(CLAIM_WAIT_MS, beat));
  }
  function startWritingFallback() {
    if (claimTimer) { clearTimeout(claimTimer); claimTimer = null; } // a resolved writer must not be demoted by a stale claim timer
    becomeWriter();
    startHeartbeat();
  }
  function startHeartbeat() {
    stopHeartbeat();
    heartbeat = setInterval(() => ch?.postMessage({ t: "beat", from: tabId, name: readDisplayName() }), beat);
  }
  function stopHeartbeat() { if (heartbeat) { clearInterval(heartbeat); heartbeat = null; } }

  // — Presence channel (name-only; carries the display name where the lock mechanism itself can't) —
  // Web Locks (navigator.locks) hands back an opaque lock object — no payload travels with it, so a
  // reader that wins the claim purely via Web Locks has no way to learn WHO the writer is. A lightweight
  // BroadcastChannel, used ONLY to announce a name (never for canWrite/otherTabActive — Web Locks still
  // decides those), fills the gap. The BroadcastChannel fallback path doesn't need this: its own
  // "held"/"beat"/"takeover" messages above already carry `name` directly.
  let presenceCh: BroadcastChannelLike | null = null;
  let presenceHeartbeat: ReturnType<typeof setInterval> | null = null;

  function setupPresenceListener() {
    if (!locks) return; // fallback path already carries names on its coordination messages
    presenceCh = makeChannel(`${name}.presence`);
    if (!presenceCh) return; // no BroadcastChannel either → otherName stays unknown, banner falls back to impersonal copy
    presenceCh.onmessage = (ev) => {
      const m = ev.data as { t?: string; from?: string; name?: string | null };
      if (!m || m.from === tabId || m.t !== "iam") return;
      s.otherName = m.name ?? null;
    };
  }
  function announcePresence() { presenceCh?.postMessage({ t: "iam", from: tabId, name: readDisplayName() }); }
  function startPresenceHeartbeat() {
    if (!presenceCh) return;
    stopPresenceHeartbeat();
    announcePresence();
    presenceHeartbeat = setInterval(announcePresence, beat);
  }
  function stopPresenceHeartbeat() { if (presenceHeartbeat) { clearInterval(presenceHeartbeat); presenceHeartbeat = null; } }
  setupPresenceListener();

  return {
    /** This tab may persist (it is the writer). The save-queue gate reads this. */
    get canWrite(): boolean { return s.canWrite; },
    /** Another tab holds the writer role → this tab is read-only. Drives the banner. */
    get otherTabActive(): boolean { return s.otherTabActive; },
    /** The writer closed and this reader holds the lock, but it may write only after a reload. */
    get promoted(): boolean { return s.promoted; },
    /** True when coordinating via the BroadcastChannel fallback (no Web Locks). */
    get usingFallback(): boolean { return s.usingFallback; },
    /** Display name of the tab holding the writer role (Archie-198c), or null when unknown/anonymous —
     *  callers fall back to impersonal copy in that case. Only meaningful while `otherTabActive`. */
    get otherName(): string | null { return s.otherName; },

    /** Acquire the writer role if free, else become a read-only reader (with Web Locks, promoted if
     *  the writer later closes). With `steal`, take it from the tab that has it. Resolves when the role
     *  is settled; read nothing from the store before that. Call once at library open. `alone`: this page
     *  shares its store with no other tab (a private window), so there is nothing to ask. */
    async claim({ steal = false, alone = false }: { steal?: boolean; alone?: boolean } = {}): Promise<void> {
      if (alone) { s.canWrite = true; return; }
      if (!locks) return new Promise((settled) => fallbackClaim(steal, settled));
      // ifAvailable: got it → writer; not got → reader, then queue for the writer's release. Awaiting the
      // resolved boolean makes the writer/reader decision deterministic (no microtask race).
      if (!(await requestHold(steal ? { steal } : { ifAvailable: true }, becomeWriter, demoteToReader))) demoteToReader();
    },

    /** Give up the writer role (tab close / project close). */
    release(): void {
      readerWatch?.abort();
      releaseHeld?.();
      releaseHeld = null;
      stopPresenceHeartbeat();
      presenceCh?.close();
      presenceCh = null;
      if (s.usingFallback) { stopHeartbeat(); if (claimTimer) clearTimeout(claimTimer); ch?.postMessage({ t: "bye", from: tabId }); ch?.close(); ch = null; }
      s.canWrite = false;
      s.otherTabActive = false;
      s.promoted = false;
      s.otherName = null;
    },
  };
}
