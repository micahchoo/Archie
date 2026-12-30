// Changes to details (title, description, credit, license, metadata) that Undo can take back, for one thing or for
// many in one act. An Undo puts back only what the act wrote and nobody changed since.
import type { MetadataEntry } from "@render/core";
import type { Act } from "./undo-line.svelte.js";
import { quoted } from "./removal.js";
import { mayPersist } from "./save-queue.svelte.js";

const WORDS = { label: "title", title: "title", summary: "description", rights: "licence", requiredStatement: "credit", metadata: "metadata", unlisted: "gallery visibility", hidden: "visibility to visitors", tileSource: "area", coverItem: "cover" };
export type DetailsPatch = { [K in keyof typeof WORDS]?: any };
/** For each thing that changes, by id, the fields that change. A field that is `undefined` is cleared. */
export type DetailsPatches = ReadonlyMap<string, DetailsPatch>;

/** The things whose details change: the media of an exhibit, the exhibits, or the library itself. */
export interface DetailsOf {
  /** All of them as they are now, by id. Asked once for each step, because looking up each of many in a list is slow. */
  now(): ReadonlyMap<string, DetailsPatch>;
  put(patches: DetailsPatches): void;
  /** “media items”, for a sentence about many. Not given = the library, which has no other beside it. */
  many?: string;
  /** `later`: the act is made, and the line that names it waits until then. */
  offer(act: Act, later?: Promise<void>): void;
  /** After an Undo: bring these things into view. */
  show(ids: readonly string[]): void;
}

const fieldsOf = (patch: DetailsPatch) => Object.keys(patch) as (keyof DetailsPatch)[];
const pick = (from: DetailsPatch, fields: readonly (keyof DetailsPatch)[]): DetailsPatch => Object.fromEntries(fields.map((f) => [f, from[f]]));
const valueOf = (v: unknown) => (Array.isArray(v) && v.length === 0 ? null : v || null); // "", false and an empty list are the same as no value
const same = (a: unknown, b: unknown) => JSON.stringify(valueOf(a)) === JSON.stringify(valueOf(b));

const has = (list: readonly MetadataEntry[], entry: MetadataEntry) => list.some((e) => same(e, entry));
/** `from` without `those`, each once. */
function without(from: readonly MetadataEntry[], those: readonly MetadataEntry[]): MetadataEntry[] {
  const left = [...those];
  return from.filter((e) => { const at = left.findIndex((l) => same(l, e)); if (at >= 0) left.splice(at, 1); return at < 0; });
}
const isTag = (e: MetadataEntry) => e.property === "dcterms:subject";

/**
 * `now` without the change that led from `was` to `wrote`, value by value, as `putBack` does for the parts of a note
 * (render-core spine/put-back.ts). A value that took the place of another gives it back. When somebody changed the new one
 * since, theirs stays alone: an item would else have two dates. Tags take no one's place, so each old one comes back.
 */
function putMetadataBack(now: readonly MetadataEntry[], wrote: readonly MetadataEntry[], was: readonly MetadataEntry[]): { back: readonly MetadataEntry[]; kept: boolean } {
  if (same(now, wrote)) return { back: was, kept: false };
  const added = without(wrote, was), taken = without(was, wrote);
  const of = (e: MetadataEntry) => e.property ?? e.label;
  const olds = new Map(added.map((e) => [e, undefined as MetadataEntry | undefined]));
  const alone = taken.filter((old) => {
    const its = isTag(old) ? undefined : added.find((e) => of(e) === of(old) && !olds.get(e));
    if (its) olds.set(its, old);
    return !its;
  });
  const left = [...added];
  const back = now.flatMap((e) => {
    const at = left.findIndex((a) => same(a, e));
    if (at < 0) return [e];
    const old = olds.get(left.splice(at, 1)[0]!);
    return old ? [old] : [];
  });
  for (const old of alone) {
    if (has(back, old)) continue;
    const last = back.map(of).lastIndexOf(of(old));
    back.splice(last < 0 ? back.length : last + 1, 0, old);
  }
  return { back, kept: left.length > 0 };
}

/** The act that led from `were` to what is there now. Null = nothing is different. */
export function detailsAct(of: DetailsOf, were: DetailsPatches, said?: string): Act | null {
  const all = of.now();
  const changes = [...were].flatMap(([id, was]) => {
    const now = all.get(id);
    const fields = fieldsOf(was).filter((f) => now && !same(was[f], now[f]));
    return now && fields.length > 0 ? [{ id, was, fields, now: pick(now, fields) }] : [];
  });
  if (changes.length === 0) return null;
  const [{ id, was }] = changes as [typeof changes[0]];
  const words = [...new Set(changes.flatMap((c) => c.fields.map((f) => WORDS[f])))].join(" and ");
  const thing = all.get(id)!;
  const name: string = was.label || was.title || thing.label || thing.title || "Untitled";
  const message = said ?? `Changed the ${words} of ${!of.many ? "the library" : changes.length > 1 ? `${changes.length} ${of.many}` : quoted([name])}.`;
  /** What an Undo writes in one thing now, and whether it leaves something that was changed since. */
  const backOf = (thing: DetailsPatch | undefined, { was, fields, now }: typeof changes[0]): { patch: DetailsPatch; kept: boolean } => {
    const patch: DetailsPatch = {};
    let kept = false;
    for (const f of thing ? fields : []) {
      if (same(thing![f], was[f])) continue; // it is back already, by this Undo in another line or by hand
      if (same(thing![f], now[f])) patch[f] = was[f];
      else if (f === "metadata") {
        const meta = putMetadataBack(thing![f] ?? [], now[f] ?? [], was[f] ?? []);
        if (!same(meta.back, thing![f])) patch[f] = meta.back;
        kept ||= meta.kept;
      } else kept = true;
    }
    return { patch, kept };
  };
  let keeping: string[] = [];
  return {
    message: () => {
      const all = of.now();
      return changes.some((c) => fieldsOf(backOf(all.get(c.id), c).patch).length > 0) ? message : null;
    },
    undo: () => {
      const all = of.now();
      const steps = changes.map((c) => ({ id: c.id, ...backOf(all.get(c.id), c) }));
      // By the title that the item has after this: the one that the act gave it is gone.
      keeping = steps.filter((s) => s.kept).map(({ id, patch }) => { const thing = { ...all.get(id)!, ...patch }; return thing.label || thing.title || "Untitled"; });
      const back = steps.filter((s) => fieldsOf(s.patch).length > 0).map((s) => [s.id, s.patch] as const);
      of.put(new Map(back));
      of.show(back.map(([id]) => id));
    },
    kept: () => (keeping.length === 0 ? null : `${keptNames(keeping)} ${keeping.length === 1 ? "keeps" : "keep"} what you changed later.`),
  };
}

const keptNames = (names: readonly string[]) => (names.length === 1 ? `“${names[0]}”` : names.length === 2 ? `“${names[0]}” and “${names[1]}”` : `“${names[0]}”, “${names[1]}” and ${names.length - 2} more`);

/** A window can be open while another tab takes over. This is the one place where such acts are stored, so here a tab that can
 *  only read refuses them. Not what is typed: the last words
 *  of a tab that loses its turn come after that moment, and are parked for the other one (onDemoted in App). */
export function createDetailsEdits(win: Window) {
  // Typing is one act, from the first letter until the author leaves the field.
  let typing: { field: Element; of: DetailsOf; id: string; was: DetailsPatch; left: AbortController } | null = null;
  // The line with Undo moves the page down. When a press on a button ends the typing, the line waits until that
  // press is over, or the button would move away from under it and the click would be lost.
  let pressed = false;
  let waiting: (() => void)[] = [];
  // The mouse events too: a finger sends them, and leaves the field, only after its pointerup.
  for (const start of ["pointerdown", "mousedown"]) win.addEventListener(start, () => { pressed = true; }, true);
  for (const end of ["pointerup", "pointercancel", "mouseup"]) win.addEventListener(end, () => setTimeout(() => {
    pressed = false;
    for (const show of waiting.splice(0)) show();
  }), true);

  /** Undefined: nothing is pressed. */
  const pressEnd = (): Promise<void> | undefined => (pressed ? new Promise((resolve) => waiting.push(resolve)) : undefined);

  function offer(of: DetailsOf, act: Act) {
    of.offer(act, pressEnd());
  }

  function finish() {
    if (!typing) return;
    const { of, id, was, left } = typing;
    typing = null;
    left.abort();
    const act = detailsAct(of, new Map([[id, was]]));
    if (!act) return;
    queueMicrotask(() => offer(of, act)); // a drawer that closes sends the blur while Svelte is at work, and refuses new state
  }

  return {
    pressEnd,
    /** Change one thing. */
    one(of: DetailsOf, id: string, patch: DetailsPatch) {
      const field = win.document.activeElement;
      const was = pick(of.now().get(id) ?? {}, fieldsOf(patch));
      if (typing && (typing.field !== field || typing.id !== id || fieldsOf(patch).some((f) => !(f in typing!.was)))) finish();
      if (!typing && field?.matches("textarea, input:not([type=checkbox])")) {
        typing = { field, of, id, was, left: new AbortController() };
        const { signal } = typing.left;
        field.addEventListener("blur", finish, { signal });
        win.document.addEventListener("focusin", finish, { signal }); // a field that is taken away sends no blur in some browsers
      }
      of.put(new Map([[id, patch]]));
      if (typing) return;
      const act = detailsAct(of, new Map([[id, was]]));
      if (act) offer(of, act); // a field that reports only its end (`change`) is no longer the active one by then
    },
    /** Change many at once. `said` = what the line says, when "Changed the …" is not enough.
     *  False: this tab can only read, and nothing changed. The window that asked stays open and says so. */
    many(of: DetailsOf, patches: DetailsPatches, said?: string): boolean {
      if (!mayPersist()) return false;
      const all = of.now();
      const were = new Map([...patches].map(([id, patch]) => [id, pick(all.get(id) ?? {}, fieldsOf(patch))]));
      of.put(patches);
      const act = detailsAct(of, were, said);
      if (act) of.offer(act);
      return true;
    },
  };
}
