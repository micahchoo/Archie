// The overview's ingest feedback, as a render model.
//
// WHY THIS EXISTS: `importStatus` (App) is written by the four ticking ingest flows (ingest-flows.ts
// addUrlObjects/addFiles/newExhibitFromFolder/importManifestObjects) and cleared in their `finally` blocks — but its only renderer lived inside App's
// editor-branch status strip, so an import started from the OVERVIEW's own Add media button
// (ExhibitOverview → onaddobject) showed the user nothing at all.
// This module folds three separate signals — in-flight run count, the per-item tick, and the terminal
// note — into ONE discriminated union. exhibit-messages.svelte.ts keeps them for each exhibit.
//
// It is a PURE function on purpose. ExhibitOverview.svelte and App.svelte carry no unit coverage (only
// the extracted reducers overview-move-mode.ts / overview-selection.ts do), so the ordering rules below
// — which signal wins, when a stale note is suppressed — would otherwise be gated by svelte-check alone.

/** One tick from a ticking ingest flow: the item being worked on, and how many there are. */
export type IngestStatus = { name: string; index: number; total: number };

/** How a terminal import message should read. Declared by the flow that composes the message, because
 *  nothing downstream can infer it: an ingest flow that REFUSES (no OPFS, over quota, no open exhibit)
 *  composes its note and then RESOLVES normally, so "the promise rejected" is not the signal. */
/** "full": a problem, and the reason is that this device has no space left. */
export type ImportTone = "ok" | "problem" | "full";

/** The terminal message a flow composes when it finishes. */
export type IngestNote = {
  message: string;
  /** False for a refusal, a partial loss, or a throw. The producing flow declares it through
   *  ImportTone, because a refusal resolves normally. Drives the ✓-vs-⚠ glyph on the outcome line. */
  ok: boolean;
  /** The device has no space left. */
  full?: boolean;
  /** The one item that the message is about. */
  item?: string;
  /** For a refusal: whether its reason still holds. The message leaves when it does not. */
  stands?: () => boolean;
  /** Stays until the author closes it, also a success: it says something that they have to know. */
  stays?: boolean;
};

export type IngestActivity =
  /** A run is underway but hasn't reported a total yet — the silent discovery phases: fetchManifestPlan
   *  (up to 32MB), traverseCollection, newExhibitFromFolder's EXIF pre-pass. Renders as an
   *  indeterminate spinner, so a slow start doesn't read as a hang. */
  | { kind: "preparing" }
  /** A run with a known total. Renders as a determinate bar. */
  | { kind: "running"; name: string; index: number; total: number; done: number }
  /** The run finished; this is what happened. Persists until dismissed, or, for a success, until the
   *  author goes on to another screen or item (App's goOn). */
  | { kind: "done"; message: string; ok: boolean; full?: boolean; item?: string };

/**
 * Fold App's live ingest signals into the one thing the overview band renders.
 *
 * Precedence is deliberate:
 *  1. `status` wins over everything — a live tick is the most specific thing we know.
 *  2. `busy` without a tick is the discovery lead-in (spinner, not bar).
 *  3. `note` shows only once nothing is in flight.
 *
 * @param busy   count of ingest runs currently in flight (App increments around each flow call)
 * @param status the latest per-item tick, or null between runs
 * @param note   the terminal message from the last completed run, or null if none/dismissed
 */
export function ingestActivityOf(
  busy: number,
  status: IngestStatus | null,
  note: IngestNote | null,
): IngestActivity | null {
  if (status) {
    // `done` is index-1, not index: every tick site sets the status BEFORE processing that item
    // (addFiles ticks the file's name ahead of addObjectFromFile), so `index` names the item
    // being worked on and index-1 is the count actually landed. The bar therefore tops out at
    // (total-1)/total rather than ever painting a full track mid-run — completion is signalled by the
    // flip to the `done` line, not by a filled bar.
    const done = status.index - 1;
    return { kind: "running", name: status.name, index: status.index, total: status.total, done };
  }
  if (busy > 0) return { kind: "preparing" };
  if (note) return { kind: "done", message: note.message, ok: note.ok, ...(note.full ? { full: true } : {}), ...(note.item ? { item: note.item } : {}) };
  return null;
}

/** A handle on one ingest run's slice of the shared status slot. */
export type ImportRun = {
  /** Report this run's current item. Displayed only while this run LEADS (see tracker). */
  tick: (s: IngestStatus) => void;
  /** The run is over — success or failure, the flows call this in their `finally`. Removes only this
   *  run's entry; a sibling still in flight keeps (or takes over) the display. */
  end: () => void;
};

/**
 * Arbitrate N concurrent ingest runs over the ONE status slot App renders.
 *
 * The bug this closes: every ingest call site is fire-and-forget, so two drops overlap — and with all
 * four ticking flows writing one unkeyed global, their ticks ALTERNATED in the band (the filename and
 * "N of M" flapping between two unrelated batches), and whichever run finished first nulled the slot
 * out from under the survivor mid-run. Both are display-arbitration problems, so the fix lives here —
 * in front of the publish callback — not in the flows (which now just tick their own handle) and not
 * in App (whose `setImportStatus` seam keeps its exact signature, test doubles untouched).
 *
 * Policy: the OLDEST run that has reported a status leads — ticks never alternate between runs. The
 * lead moves only when a run ends (the next-oldest reported run takes over; when all end, null) or —
 * the one bounded exception — when an OLDER run reports late: a younger run may lead briefly while an
 * older one is still in its silent discovery phase (the folder flow awaits newExhibit before its first
 * tick), and the older run takes over on its first tick. Begin-order is fixed, so the lead can only
 * move backward once per late reporter — never flapping.
 */
export function createImportRunTracker(publish: (s: IngestStatus | null) => void): { begin: () => ImportRun } {
  const runs: { id: number; status: IngestStatus | null }[] = [];
  let seq = 0;
  const emit = () => publish(runs.find((r) => r.status)?.status ?? null);
  return {
    begin() {
      const id = ++seq;
      runs.push({ id, status: null });
      return {
        tick(s: IngestStatus) {
          const r = runs.find((x) => x.id === id);
          if (r) { r.status = s; emit(); }
        },
        end() {
          const i = runs.findIndex((x) => x.id === id);
          if (i !== -1) { runs.splice(i, 1); emit(); }
        },
      };
    },
  };
}
