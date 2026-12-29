// What Archie says about each exhibit: the import that runs in it, and how things ended. A message belongs to
// one exhibit. It waits there until the author has seen it, and it does not follow them into another one.
import { createImportRunTracker, ingestActivityOf, type ImportRun, type IngestActivity, type IngestNote, type IngestStatus } from "./ingest-activity.js";

interface Entry {
  runs: number;
  status: IngestStatus | null;
  notes: IngestNote[];
  /** The last note came while the author was somewhere else. */
  missed: boolean;
}

/** One import, tied to its exhibit. What it says last is its result, and is shown when it ends. */
export interface ExhibitRun extends ImportRun { say: (note: IngestNote) => void }

/** @param onScreen the address of the exhibit that the author has open, or null in the library */
export function createExhibitMessages(onScreen: () => string | null) {
  let entries = $state<Record<string, Entry>>({});
  const trackers = new WeakMap<Entry, ReturnType<typeof createImportRunTracker>>();

  function entryOf(slug: string): Entry {
    entries[slug] ??= { runs: 0, status: null, notes: [], missed: false };
    const entry = entries[slug]!; // the reactive one, so an import that outlives forget() writes to nobody
    if (!trackers.has(entry)) trackers.set(entry, createImportRunTracker((s) => { entry.status = s; }));
    return entry;
  }
  function add(slug: string, entry: Entry, note: IngestNote, keep: boolean): void {
    entry.notes = [...entry.notes.filter((n) => keep || n.stays), note];
    entry.missed = onScreen() !== slug;
  }
  const activityOf = ({ runs, status, notes }: Entry): IngestActivity | null => ingestActivityOf(runs, status,
    notes.length > 0 ? { message: notes.map((n) => n.message).join(" "), ok: notes.every((n) => n.ok), full: notes.some((n) => n.full), ...(notes.length === 1 && notes[0]!.item ? { item: notes[0]!.item } : {}) } : null);

  return {
    /** What to show in this exhibit. */
    of(slug: string): IngestActivity | null { return entries[slug] ? activityOf(entries[slug]) : null; },
    /** Results that came while the author was somewhere else, to say where they are now. */
    get elsewhere(): { slug: string; message: string; ok: boolean; full?: boolean }[] {
      return Object.entries(entries).flatMap(([slug, entry]) => {
        const said = entry.missed && slug !== onScreen() ? activityOf(entry) : null;
        return said?.kind === "done" ? [{ slug, message: said.message, ok: said.ok, ...(said.full ? { full: true } : {}) }] : [];
      });
    },
    get importing(): boolean { return Object.values(entries).some((e) => e.runs > 0); },

    /** Start an import in this exhibit. The old messages go, unless another import there has not ended: its
     *  result may be among them, and nobody has seen that yet. */
    begin(slug: string): ExhibitRun {
      const entry = entryOf(slug);
      if (entry.runs === 0) entry.notes = [];
      entry.runs += 1;
      const run = trackers.get(entry)!.begin();
      let result: IngestNote | null = null;
      return {
        tick: run.tick,
        say: (note) => { result = note; },
        end: () => {
          run.end();
          entry.runs -= 1;
          if (result) add(slug, entry, result, true);
        },
      };
    },
    /** Say something that is not the result of an import. It takes the place of what is on screen. */
    say(slug: string, note: IngestNote): void {
      const entry = entryOf(slug);
      add(slug, entry, note, entry.runs > 0);
    },
    dismiss(slug: string): void { if (entries[slug]) entries[slug].notes = []; },
    /** The author goes on, so a success that was on screen has done its work. A problem stays in its exhibit. */
    goOn(): void {
      for (const [slug, entry] of Object.entries(entries)) {
        const said = activityOf(entry);
        if (said?.kind === "done" && said.ok) entry.notes = entry.notes.filter((n) => n.stays);
        else if (slug === onScreen()) entry.missed = false;
      }
    },
    /** Drop the refusals whose reason has gone. */
    dropSettled(): void {
      for (const entry of Object.values(entries)) {
        if (entry.notes.some((n) => n.stands?.() === false)) entry.notes = entry.notes.filter((n) => n.stands?.() !== false);
      }
    },
    /** This exhibit has another address now. */
    move(from: string, to: string): void { if (entries[from]) { entries[to] = entries[from]; delete entries[from]; } },
    /** This exhibit is gone, or, without a name, all of them. */
    forget(slug?: string): void { if (slug === undefined) entries = {}; else delete entries[slug]; },
  };
}
