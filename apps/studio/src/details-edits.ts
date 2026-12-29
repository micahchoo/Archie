// Changes to details (title, description, credit, license, metadata) that Undo can take back, for one thing or for
// many in one act. An Undo puts back only what the act wrote and nobody changed since.
import type { Act } from "./undo-line.svelte.js";
import { quoted } from "./removal.js";

const WORDS = { label: "title", title: "title", summary: "description", rights: "license", requiredStatement: "credit", metadata: "metadata", unlisted: "gallery visibility", hidden: "visibility to visitors", tileSource: "area" };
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
const same = (a: unknown, b: unknown) => JSON.stringify(a || null) === JSON.stringify(b || null); // "" and false are the same as no value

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
  const stillThere = (all: ReadonlyMap<string, DetailsPatch>, { id, fields, now }: typeof changes[0]) => {
    const thing = all.get(id);
    return thing ? fields.filter((f) => same(thing[f], now[f])) : [];
  };
  return {
    message: () => {
      const all = of.now();
      return changes.some((c) => stillThere(all, c).length > 0) ? message : null;
    },
    undo: () => {
      const all = of.now();
      const back = changes.map((c) => [c.id, pick(c.was, stillThere(all, c))] as const).filter(([, patch]) => fieldsOf(patch).length > 0);
      of.put(new Map(back));
      of.show(back.map(([id]) => id));
    },
  };
}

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

  function offer(of: DetailsOf, act: Act) {
    if (pressed) of.offer(act, new Promise((resolve) => waiting.push(resolve)));
    else of.offer(act);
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
    /** Change many at once. `said` = what the line says, when "Changed the …" is not enough. */
    many(of: DetailsOf, patches: DetailsPatches, said?: string) {
      const all = of.now();
      const were = new Map([...patches].map(([id, patch]) => [id, pick(all.get(id) ?? {}, fieldsOf(patch))]));
      of.put(patches);
      const act = detailsAct(of, were, said);
      if (act) of.offer(act);
    },
  };
}
