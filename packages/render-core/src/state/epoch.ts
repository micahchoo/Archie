// The global epoch and the one push edge this layer has.
//
// Ported from tldraw `packages/state/src/lib/transactions.ts` (clone a91c1d1): the global epoch
// counter and `advanceGlobalEpoch` (:74-83, :227-229). Its transactions are not ported.
//
// DIVERGENCE — the reactor half is gone. tldraw's `flushChanges` (:145) walks each changed
// atom's `children` to collect effect schedulers, with `globalIsReacting` / `cleanupReactors`
// coordinating writes that happen DURING a reaction. Archie has no effect schedulers, so
// there is nothing to traverse and the whole apparatus collapses into `notifyListeners()`
// below: one flat, un-routed "something changed" tick.
//
// That is a real trade, stated rather than hidden. A tick tells a subscriber THAT the world
// moved, never WHICH signal moved, so every subscriber re-pulls. It is the right shape here
// only because re-pulling is cheap: a computed whose parents' epochs are unchanged returns its
// cached value by reference (`computed.ts`, cache-hit path), so a subscriber that re-reads and
// finds `===` does no downstream work. If this layer ever grows N independent subscribers with
// expensive pulls, routing has to come back — and that means back-edges.

/** The epoch a signal has before it has ever been computed. `atom` starts at the CURRENT epoch
 *  (it has a value immediately); `computed` starts here, which is how it recognises "never run"
 *  (tldraw `Computed.ts:268` `isNew`). */
export const GLOBAL_START_EPOCH = 0;

let globalEpoch = GLOBAL_START_EPOCH + 1;

export function getGlobalEpoch(): number {
  return globalEpoch;
}

/** Bumped by every atom write that passes the equality check. Monotonic; never reset. */
export function advanceGlobalEpoch(): void {
  globalEpoch++;
}

// ── The push edge ──

export type EpochListener = () => void;

const listeners = new Set<EpochListener>();

/**
 * Run `fn` once after every `atom.set` that changes a value. Returns an unsubscribe function.
 *
 * This is the seam a UI framework binds to — see "USING IT FROM A FRAMEWORK" in `index.ts`. It is
 * deliberately the ONLY push in the layer.
 */
export function onEpochChange(fn: EpochListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let notifying = false;
let notifyAgain = false;

function notifyListeners(): void {
  // Zero-subscriber fast path. Load-bearing for the spine's per-edit hot path
  // (`.claude/rules/perf-measure-the-flow.md` §3): `head-index.perf.test.ts` drives
  // `createNote` 20 000 times with nobody subscribed, and this must not allocate.
  if (listeners.size === 0) return;
  if (notifying) {
    // A listener wrote to an atom. Don't recurse — drain in the loop below instead, so the
    // stack depth is bounded no matter how many times listeners bounce off each other.
    notifyAgain = true;
    return;
  }
  notifying = true;
  try {
    do {
      notifyAgain = false;
      // Snapshot: a listener may unsubscribe itself or another during the pass.
      for (const fn of Array.from(listeners)) fn();
    } while (notifyAgain);
  } finally {
    notifying = false;
    notifyAgain = false;
  }
}

/**
 * Called by `atom.set` after the value has changed.
 * @internal
 */
export function atomDidChange(): void {
  notifyListeners();
}
