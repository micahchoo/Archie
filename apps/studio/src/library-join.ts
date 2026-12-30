// Join the library of a colleague with one's own: what comes, what changes, and what a person must decide.
// The rules are in docs/adr/0032-join-a-library.md; "here" is one's own library, "there" is the other one. Pure: it writes
// nothing. The caller has read both without damage, and both have item ids of ADR-0026.
import {
  asClientId, asExhibitId, commentTextOf, fieldName, isBundledExample, localSectionId, mintUlid, onOtherPicture, pictureTurns, readdressLog, readdressText, remapArchieRefs, sectionKey, shownPart, stripMarkdown,
  writerVersion,
  type AnnotationLog, type AnnotationRecord, type ClientId, type LogicalId, type Move, type PictureSize, type Reading, type RevId, type RightsFields, type SectionLog, type SectionRecord, type W3CTarget,
  type WorkingExhibitMeta, type WorkingLibraryMeta, type WorkingObjectMeta,
} from "@render/core";
import { after, headsIn, lastWords, saying, settle, union } from "./join-logs.js";
import { versionKey } from "./came-from-file.js";
import { isName } from "./collab-attribution.js";
import { UNNAMED_LIBRARY } from "./library-name.js";
import { catchUp, headsNow, workingStructure } from "./structure-reconcile.js";

export interface JoinSide {
  meta: WorkingLibraryMeta;
  /** By address. */
  logs: Readonly<Record<string, AnnotationLog>>;
  /** The history of the sections, by address. An exhibit without one has its sections in `meta` only. */
  sections: Readonly<Record<string, SectionLog>>;
}

export interface JoinOptions {
  /** What stands before the address in the place of a note. */
  base: string;
  /** For the history of sections that had none. */
  you: ClientId;
  /** Is nothing else stored at this address? */
  isFree?: (slug: string) => boolean;
  /** What the person chose: the details that come from there in place of one's own (the keys of `differs`), and what stays or
   *  comes although somebody deleted it (the keys of `gone` and `deleted`), what stays
   *  away although it was kept there (`returns`), and the orders that come from there (`reordered`). */
  take?: ReadonlySet<string>;
}

/** An item, or an exhibit when `item` is not given, or the library when both are not. */
export interface Thing { title: string; exhibit?: string; item?: string }
/** A section, or a note on an item: then `note` is what it says. */
export type Part = Thing & ({ section: true } | { note: string });
/** Something that one side has and somebody deleted. `by`: who deleted it, and `wrote`: whose words these are, "you" for the
 *  person here; not there when nobody gave a name. Without a `key` it cannot come back: its words are in neither copy. */
export type Deletion = Part & { key?: string; by?: string; wrote?: string };
/** A note that says something else after this: `note` now, `next` then, each with who wrote those words. */
export type NewerNote = Thing & { note: string; next: string; wrote?: string; by?: string };
/** A detail that both have, with something else in it. One's own stays, unless its `key` is in `take`. */
export type Difference = Thing & { key: string; field: string; mine: string; theirs: string };
export interface JoinPlan {
  /** False = everything of "there" is here already. */
  changes: boolean;
  /** The joined library. */
  joined: JoinSide;
  /** The items whose files come, from the exhibit at `from` in the other library to the one at `to` here. */
  media: { item: string; from: string; to: string }[];
  exhibits: Thing[];
  /** Exhibits that do not come, because each of their items is in another exhibit here, or has an id that is in use. */
  leftOut: (Thing & { why: "items are here" | "ids in use" })[];
  /** Items that come to exhibits that are here. One that was removed here on purpose looks the same. */
  items: Thing[];
  notes: { came: number; back: number };
  /** Who wrote the notes that come first, and how many. "" for those without a name. */
  cameBy: Record<string, number>;
  /** Notes of which only the other library has a newer version. */
  newer: NewerNote[];
  /** Notes and sections that have two versions since this join, and the addresses of their exhibits. They count nowhere else. */
  review: { notes: number; sections: number; in: string[] };
  /** The versions of those that came from there (`versionKey`). */
  came: string[];
  /** The sections that come. */
  sections: number;
  /** What was here and is not any more, because it was deleted there. */
  gone: Deletion[];
  /** What does not come, because it is deleted: `there`, before this library knew it, or `here`. */
  deleted: (Deletion & { where: "there" | "here" })[];
  /** How many of `gone` and `deleted` the person kept. */
  kept: { notes: number; sections: number };
  /** What is deleted here and comes back, because it was kept there after that. `by`: who deleted it. Every file of a
   *  colleague who kept it brings it, so the person has to know, and can leave it out. */
  returns: Deletion[];
  /** How many of `returns` the person left out. */
  out: { notes: number; sections: number };
  /** Notes and sections of which only the history changes. */
  history: { notes: number; sections: number };
  /** Sections that say something else after this, or are at another place in the story. */
  changed: Part[];
  /** Exhibits that this join takes out of the gallery. */
  unlisted: Thing[];
  /** Items that come without their picture or recording: the other library has it not. `previewJoin` looks for them. */
  lacks: Thing[];
  filled: (Thing & { fields: string[] })[];
  differs: Difference[];
  /** Readings that come to exhibits that are here. */
  readings: Thing[];
  /** The details that came in place of one's own. */
  taken: (Thing & { fields: string[] })[];
  /** Items that this join hides from visitors. */
  hidden: Thing[];
  /** Exhibits whose items are in another order there, and the library when its exhibits are. One's own order stays, unless
   *  its `key` is in `take`. */
  reordered: (Thing & { key: string })[];
  /** Exhibits that have another address there. One's own stays: to change one makes links of a website lead nowhere, so
   *  the person does that alone, where Archie says so (ADR-0031). */
  addresses: (Thing & { theirs: string })[];
  /** When somebody last worked on the other copy, or "". */
  lastWork: string;
  /** Are both copies of one library? Then what comes can also be something that was removed here. */
  isSameWork: boolean;
  /** Items whose picture is turned another way there. The one here stays as it is. Rule 11. */
  turned: Thing[];
  /** Items that have another file there, because one side replaced it (ADR-0037). The one here stays. */
  replaced: Thing[];
  /** Notes and sections whose place could not be turned. They stay in the file. */
  waits: (Thing & { text: string; why: string })[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const latest = (versions: readonly { modifiedAt: string }[]) => versions.reduce((max, v) => (v.modifiedAt > max ? v.modifiedAt : max), "");
const placeOf = (target: W3CTarget, base: string): string | undefined => {
  const iri = typeof target === "string" ? target : target.source;
  return iri.startsWith(base) ? /^[^/]+\/canvas\/([^/#]+)/.exec(iri.slice(base.length))?.[1] : undefined;
};
function byNote(log: AnnotationLog): Map<LogicalId, AnnotationRecord[]> {
  const notes = new Map<LogicalId, AnnotationRecord[]>();
  for (const v of log) { const all = notes.get(v.logicalId); if (all) all.push(v); else notes.set(v.logicalId, [v]); }
  return notes;
}
const textOf = (v: AnnotationRecord) => stripMarkdown(commentTextOf(v) ?? "");
const words = (s: { title: string; objectId: string; start?: string; prose?: string }) => JSON.stringify([s.title, s.objectId, shownPart(s.start) ?? "", s.prose ?? ""]);

// --- which exhibit is which -------------------------------------------------------------------------------------

/** An id that a migration composed can be equal by chance. */
const isProof = (a: WorkingObjectMeta, b: WorkingObjectMeta) => !/\.o\d+$/.test(a.id) || a.source === b.source;

/** For each exhibit there, by address, the one here that is the same. Rule 1. */
function partners(here: JoinSide, there: JoinSide): Map<string, WorkingExhibitMeta> {
  const own = here.meta.exhibits.filter((e) => !isBundledExample(e));
  const itemAt = new Map(own.flatMap((e) => e.objects.map((o) => [o.id, { e, o }] as const)));
  const revAt = new Map<string, WorkingExhibitMeta>();
  for (const e of own) for (const v of [...here.logs[e.slug] ?? [], ...here.sections[e.slug] ?? []]) revAt.set(v.rev, e);
  const pairs = there.meta.exhibits.flatMap((t) => {
    const shares = new Map<WorkingExhibitMeta, number>(), add = (e: WorkingExhibitMeta | undefined) => { if (e) shares.set(e, (shares.get(e) ?? 0) + 1); };
    for (const o of t.objects) { const at = itemAt.get(o.id); if (at && isProof(at.o, o)) add(at.e); }
    for (const v of [...there.logs[t.slug] ?? [], ...there.sections[t.slug] ?? []]) add(revAt.get(v.rev));
    for (const s of t.sections ?? []) add(own.find((e) => e.sections?.some((x) => x.id === s.id && x.title === s.title && x.prose === s.prose)));
    // One with nothing in it has only its name.
    if (t.objects.length === 0 && !t.sections?.length && shares.size === 0) add(own.find((e) => e.title === t.title));
    return [...shares].map(([e, n]) => ({ t, e, n: e.slug === t.slug ? Infinity : n }));
  }).sort((a, b) => (a.n === b.n ? 0 : b.n - a.n));
  const found = new Map<string, WorkingExhibitMeta>(), taken = new Set<WorkingExhibitMeta>();
  for (const { t, e } of pairs) if (!found.has(t.slug) && !taken.has(e)) { found.set(t.slug, e); taken.add(e); }
  return found;
}

/** The notes there that are one with a note here, though no id says so: "Keep a copy" of an example gives each note a new id
 *  (keep-copy.ts), and both people kept it. Two such notes had the same words at the same place once. Only on an item of an
 *  example: on an item of one's own, two people can each write "?". */
function twins(here: JoinSide, there: JoinSide, isPartner: ReadonlyMap<string, WorkingExhibitMeta>, base: string): Map<LogicalId, LogicalId> {
  const found = new Map<LogicalId, LogicalId>(), isMinted = (item: string) => /^[0-9A-Z]{26}$/.test(item);
  /** What a version says, without the addresses and the ids of the exhibit that it is in. */
  const once = (v: AnnotationRecord) => saying(v).replaceAll(base, "\n").replace(/\n[^/"]+\/canvas/g, "").replace(/\(archie:[^)]*\)/g, "()");
  const said = (versions: readonly AnnotationRecord[]) => { const place = placeOf(versions[0]!.target, base); return place === undefined || isMinted(place) ? [] : versions.filter((v) => !v.deleted).map(once); };
  for (const [slug, partner] of isPartner) {
    const own = byNote(here.logs[partner.slug] ?? []), theirs = byNote(there.logs[slug] ?? []), free = new Map<string, LogicalId[]>();
    for (const [id, versions] of own) if (!theirs.has(id)) for (const text of new Set(said(versions))) free.set(text, [...free.get(text) ?? [], id]);
    if (free.size === 0) continue;
    const taken = new Set<LogicalId>();
    for (const [id, versions] of theirs) {
      const twin = own.has(id) ? undefined : said(versions).flatMap((text) => free.get(text) ?? []).find((one) => !taken.has(one));
      if (twin) { found.set(id, twin); taken.add(twin); }
    }
  }
  return found;
}
/** The same library with other ids for some notes, also in the links to them. */
function withNoteIds({ meta, logs, sections }: JoinSide, ids: ReadonlyMap<LogicalId, LogicalId>): JoinSide {
  const links = <T>(value: T): T => relinked(value, (text) => (text.includes("archie:") ? remapArchieRefs(text, (t) => { const id = t.noteLogicalId && ids.get(t.noteLogicalId); return id ? { ...t, noteLogicalId: id } : t; }) : text));
  return { meta: links(meta), sections: links(sections), logs: Object.fromEntries(Object.entries(logs).map(([slug, log]) => [slug, log.map((v) => ({ ...links(v), logicalId: ids.get(v.logicalId) ?? v.logicalId }))])) };
}

// --- details ------------------------------------------------------------------------------------------------------

type Details = RightsFields & { label?: string; title?: string; summary?: string };
const NAMES = { label: "title", title: "title", summary: "description", rights: "licence" } as const;

type Changes = { filled: string[]; taken: string[]; differs: Pick<Difference, "key" | "field" | "mine" | "theirs">[] };
/** The key of a detail. An item keeps its id, and an exhibit here its address, from the question to the join. */
const keyOf = (t: Pick<Thing, "exhibit" | "item">, detail: string) => JSON.stringify([t.exhibit, t.item, detail]);

/** One's own details, with the other's where they are empty and where the person takes them. Rule 8. */
function joinDetails<T extends Details>(own: T, other: Details, of: Pick<Thing, "exhibit" | "item">, chosen: ReadonlySet<string>): { next: T } & Changes {
  const next: Details = { ...own }, filled: string[] = [], taken: string[] = [], differs: Changes["differs"] = [];
  const text = (v: unknown) => (Array.isArray(v) ? v.join("; ") : String(v));
  const take = (field: string, mine: unknown, theirs: unknown, fill: () => void, detail = field) => {
    if (blank(theirs) || same(mine, theirs)) return;
    const key = keyOf(of, detail);
    if (blank(mine)) { fill(); filled.push(field); }
    else if (chosen.has(key)) { fill(); taken.push(field); }
    else differs.push({ key, field, mine: text(mine), theirs: text(theirs) });
  };
  for (const f of Object.keys(NAMES) as (keyof typeof NAMES)[]) take(NAMES[f], own[f], other[f], () => { next[f] = other[f]!; });
  take("credit", own.requiredStatement?.value, other.requiredStatement?.value, () => { next.requiredStatement = other.requiredStatement!; });
  const fieldOf = (m: { property?: string; label?: string }) => m.property ?? m.label ?? "";
  const valuesOf = (d: Details, field: string) => (d.metadata ?? []).filter((m) => fieldOf(m) === field && !blank(m.value));
  for (const field of new Set((other.metadata ?? []).map(fieldOf))) {
    const mine = valuesOf(own, field), theirs = valuesOf(other, field);
    if (theirs.length === 0) continue;
    take(fieldName(field) ?? field, mine.length > 0 ? mine.map((m) => m.value) : "", theirs.map((m) => m.value), () => {
      const all = next.metadata ?? [], at = all.findIndex((m) => fieldOf(m) === field), rest = all.filter((m) => fieldOf(m) !== field);
      next.metadata = at < 0 ? [...rest, ...theirs] : [...rest.slice(0, at), ...theirs, ...rest.slice(at)];
    }, `metadata ${field}`);
  }
  return { next: filled.length + taken.length > 0 ? next as T : own, filled, taken, differs };
}

/** Every text in `value` with its links at the new addresses. */
function relinked<T>(value: T, change: (md: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (Array.isArray(value)) return value.map((v) => relinked(v, change)) as T;
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relinked(v, change)])) as T : value;
}

/** Do the two have what is in both in another order? */
function isReordered(mine: readonly string[], theirs: readonly string[]): boolean {
  const isThere = new Set(theirs), isHere = new Set(mine);
  return !same(mine.filter((id) => isThere.has(id)), theirs.filter((id) => isHere.has(id)));
}

/** `mine`, with what is in both in the order of `theirs`. What only one's own has keeps its place. */
function inOrderOf<T extends object>(mine: readonly T[], idOf: (one: T) => string, theirs: readonly string[]): T[] {
  const byId = new Map(mine.map((one) => [idOf(one), one])), both = theirs.flatMap((id) => byId.get(id) ?? []), isBoth = new Set(both);
  let n = 0;
  return mine.map((one) => (isBoth.has(one) ? both[n++]! : one));
}

// --- the plan -----------------------------------------------------------------------------------------------------

export function planJoin(here: JoinSide, other: JoinSide, options: JoinOptions): JoinPlan {
  const { base, you, isFree = () => true, take = new Set<string>() } = options;
  const plan: JoinPlan = {
    changes: false, joined: here, media: [], exhibits: [], leftOut: [], items: [], notes: { came: 0, back: 0 }, cameBy: {}, newer: [],
    review: { notes: 0, sections: 0, in: [] }, came: [], sections: 0, gone: [], deleted: [], kept: { notes: 0, sections: 0 }, readings: [], changed: [], unlisted: [], lacks: [], filled: [], differs: [], taken: [], hidden: [], reordered: [], isSameWork: false, turned: [], replaced: [], waits: [],
    returns: [], out: { notes: 0, sections: 0 }, history: { notes: 0, sections: 0 }, addresses: [],
    lastWork: [...other.meta.exhibits.map((e) => e.changedAt ?? ""), latest(Object.values(other.logs).flat()), latest(Object.values(other.sections).flat())].reduce((a, b) => (b > a ? b : a), ""),
  };
  const isPartner = partners(here, other), twinOf = twins(here, other, isPartner, base), twin = new Set(twinOf.values());
  const there = twinOf.size === 0 ? other : withNoteIds(other, twinOf);
  plan.isSameWork = isPartner.size > 0;
  const itemHere = new Map<string, { slug: string; item: WorkingObjectMeta }>(), itemThere = new Map<string, WorkingObjectMeta>();
  for (const e of here.meta.exhibits) if (!isBundledExample(e)) for (const o of e.objects) itemHere.set(o.id, { slug: e.slug, item: o });

  // Where each exhibit and each item of "there" goes. Rules 1 and 2.
  const used = new Set(here.meta.exhibits.flatMap((e) => [e.slug, e.id.replace(/^ex-/, "")])); // ADR-0031: the first address of an exhibit is not free
  const addressFor = (slug: string): string => {
    let at = slug;
    for (let n = 2; used.has(at) || at === "sample" || !isFree(at); n++) at = `${slug}-${n}`;
    used.add(at);
    return at;
  };
  const targets = new Map<string, string>(), moves: Move[] = [], come: { from: WorkingExhibitMeta; to: string }[] = [], skipped = new Set<string>();
  for (const t of there.meta.exhibits) {
    const partner = isPartner.get(t.slug), byChance = !partner && t.objects.some((o) => itemHere.has(o.id) && !isProof(itemHere.get(o.id)!.item, o));
    const allHere = !partner && t.objects.length > 0 && !t.sections?.length && t.objects.every((o) => itemHere.has(o.id));
    let to: string;
    if (partner) to = partner.slug;
    else if (byChance || allHere) {
      plan.leftOut.push({ title: t.title, exhibit: t.slug, why: byChance ? "ids in use" : "items are here" });
      if (byChance) skipped.add(t.slug);
      to = byChance ? addressFor(t.slug) : itemHere.get(t.objects[0]!.id)!.slug; // links to it lead nowhere, or to its first item's exhibit
    } else {
      to = addressFor(t.slug);
      come.push({ from: t, to });
      plan.exhibits.push({ title: t.title, exhibit: to });
    }
    targets.set(t.slug, to);
    if (to !== t.slug) moves.push({ from: { slug: t.slug }, to: { slug: to } });
    if (skipped.has(t.slug)) continue;
    for (const o of t.objects) {
      itemThere.set(o.id, o);
      const at = itemHere.get(o.id)?.slug ?? to;
      if (at !== to) moves.push({ from: { slug: t.slug, objectId: o.id }, to: { slug: at } });
    }
  }
  const theirs = there.meta.exhibits.filter((t) => !skipped.has(t.slug));

  // All of "there", at the addresses of "here". Rule 3.
  const itemOfNote = new Map<LogicalId, string>();
  for (const t of theirs) for (const [id, versions] of byNote(there.logs[t.slug] ?? [])) { const item = placeOf(headsIn(versions)[0]!.target, base); if (item) itemOfNote.set(id, item); }
  const relink = <T>(value: T): T => (moves.length === 0 ? value : relinked(value, (md) => readdressText(md, moves, (id) => itemOfNote.get(id))));
  const quartersOf = (item: string | undefined): number => {
    const mine = item === undefined ? undefined : itemHere.get(item)?.item, other = item === undefined ? undefined : itemThere.get(item);
    return mine && other ? (((pictureTurns.of(mine) - pictureTurns.of(other)) % 4) + 4) % 4 : 0;
  };
  const isReplaced = (item: string): boolean => itemHere.get(item)?.item.replaced !== itemThere.get(item)?.replaced;
  /** What brings a place on the picture there to the picture here: first the turn, then the size of another file. Undefined:
   *  the places are the same. */
  const wayHere = (item: string | undefined) => {
    const mine = item === undefined ? undefined : itemHere.get(item)?.item, other = item === undefined ? undefined : itemThere.get(item), quarters = quartersOf(item);
    if (!mine || !other || (quarters === 0 && !isReplaced(item!))) return undefined;
    const from: PictureSize = quarters % 2 ? { width: other.height, height: other.width } : other, to: PictureSize = isReplaced(item!) ? mine : from;
    return {
      target: (target: W3CTarget) => { const t = pictureTurns.target(target, other, quarters); return t.unscalable === undefined ? onOtherPicture.target(t.value, from, to) : t; },
      part: (start: string) => { const t = pictureTurns.fragment(start, other, quarters); return t.unscalable === undefined ? onOtherPicture.fragment(t.value, from, to) : t; },
    };
  };

  // The items, with their marks and their details. Rules 2, 8 and 10.
  const tell = (thing: Thing, { filled, taken, differs }: Changes) => {
    if (filled.length > 0) plan.filled.push({ ...thing, fields: filled });
    if (taken.length > 0) plan.taken.push({ ...thing, fields: taken });
    plan.differs.push(...differs.map((d) => ({ ...thing, ...d })));
  };
  const exhibits = new Map(here.meta.exhibits.map((e) => [e.slug, e]));
  const patched = new Map<string, Map<string, WorkingObjectMeta>>();
  const newcomers = (t: WorkingExhibitMeta, to: string): WorkingObjectMeta[] => t.objects.filter((o) => !itemHere.has(o.id)).map((o) => {
    plan.media.push({ item: o.id, from: t.slug, to });
    if (o.hidden) plan.hidden.push({ title: o.label, exhibit: to, item: o.id });
    return relink(o);
  });
  for (const t of theirs) for (const o of t.objects) {
    const at = itemHere.get(o.id);
    if (!at) continue;
    const thing = { title: at.item.label || o.label, exhibit: at.slug, item: o.id }, details = joinDetails(at.item, relink(o), thing, take);
    tell(thing, details);
    if (isReplaced(o.id)) plan.replaced.push(thing);
    else if (quartersOf(o.id) !== 0) plan.turned.push(thing);
    const hides = o.hidden && !at.item.hidden;
    if (hides) plan.hidden.push(thing);
    if (hides || details.next !== at.item) patched.set(at.slug, (patched.get(at.slug) ?? new Map()).set(o.id, hides ? { ...details.next, hidden: true } : details.next));
  }
  for (const [slug, items] of patched) { const e = exhibits.get(slug)!; exhibits.set(slug, { ...e, objects: e.objects.map((o) => items.get(o.id) ?? o) }); }
  const pairs = theirs.flatMap((t) => { const mine = isPartner.get(t.slug); return mine ? [{ t, mine }] : []; });
  for (const { t, mine } of pairs) if (t.slug !== mine.slug) plan.addresses.push({ title: mine.title, exhibit: mine.slug, theirs: t.slug });
  /** Does the person take the order that is there? */
  const takesOrder = (thing: Thing, own: readonly string[], other: readonly string[]): boolean => {
    if (!isReordered(own, other)) return false;
    const key = keyOf(thing, "order"), isTaken = take.has(key);
    if (isTaken) plan.taken.push({ ...thing, fields: ["order"] }); else plan.reordered.push({ ...thing, key });
    return isTaken;
  };
  for (const { t, mine: partner } of pairs) {
    let e = exhibits.get(partner.slug)!;
    const details = joinDetails(e, relink({ title: t.title, summary: t.summary, rights: t.rights, requiredStatement: t.requiredStatement, metadata: t.metadata } as Details), { exhibit: e.slug }, take);
    const came = newcomers(t, partner.slug), readings = joinReadings(e.readings ?? [], relink(t.readings ?? []), e.slug, take);
    tell({ title: e.title, exhibit: e.slug }, { ...details, taken: [...details.taken, ...readings.taken], differs: [...details.differs, ...readings.differs] });
    plan.readings.push(...readings.came.map((r) => ({ title: r.name, exhibit: e.slug })));
    plan.items.push(...came.map((o) => ({ title: o.label, exhibit: e.slug, item: o.id })));
    e = details.next;
    if (came.length > 0) e = { ...e, objects: [...e.objects, ...came] };
    const order = t.objects.map((o) => o.id);
    if (takesOrder({ title: partner.title, exhibit: partner.slug }, partner.objects.map((o) => o.id), order)) e = { ...e, objects: inOrderOf(e.objects, (o) => o.id, order) };
    if (readings.taken.length > 0 || readings.list.length > (e.readings?.length ?? 0)) e = { ...e, readings: readings.list };
    // The item that is the cover, by its title. One that is not in this exhibit here cannot be it.
    const titleOf = (id: string | undefined) => e.objects.find((o) => o.id === id)?.label, theirCover = titleOf(t.coverItem), cover = titleOf(e.coverItem);
    if (theirCover !== undefined && t.coverItem !== e.coverItem) {
      const thing = { title: e.title, exhibit: e.slug }, key = keyOf(thing, "cover"), isTaken = take.has(key);
      if (cover !== undefined && !isTaken) plan.differs.push({ ...thing, key, field: "cover", mine: cover, theirs: theirCover });
      else {
        e = { ...e, coverItem: t.coverItem! };
        (cover === undefined ? plan.filled : plan.taken).push({ ...thing, fields: ["cover"] });
      }
    }
    if (t.unlisted && !e.unlisted) { // a join makes nothing public
      e = { ...e, unlisted: true };
      plan.unlisted.push({ title: e.title, exhibit: e.slug });
    }
    exhibits.set(partner.slug, e);
  }
  const exhibitOrder = pairs.map((p) => p.mine.slug), isTheirOrder = takesOrder({ title: here.meta.title ?? "" }, here.meta.exhibits.map((e) => e.slug), exhibitOrder);
  for (const { from, to } of come) {
    const { seedVersion: _, ...rest } = from, linked = relink(rest), objects = newcomers(from, to);
    if (objects.length < from.objects.length) delete linked.cover; // it can be the picture of an item that is in another exhibit here
    exhibits.set(to, { ...linked, slug: to, id: `ex-${to}`, objects });
  }
  const library = joinDetails(here.meta, relink({ title: there.meta.title === UNNAMED_LIBRARY ? undefined : there.meta.title, summary: there.meta.summary, rights: there.meta.rights, requiredStatement: there.meta.requiredStatement, metadata: there.meta.metadata } as Details), {}, take);
  tell({ title: here.meta.title ?? "" }, library);

  // The notes. Rules 4 to 6, 9 and 11.
  const homeOf = new Map([...exhibits].filter(([, e]) => !isBundledExample(e)).flatMap(([slug, e]) => e.objects.map((o) => [o.id, slug] as const)));
  const mine = new Map<LogicalId, { slug: string; versions: AnnotationRecord[] }>();
  for (const [slug, log] of Object.entries(here.logs)) for (const [id, versions] of byNote(log)) mine.set(id, { slug, versions });
  const logs = new Map(Object.entries(here.logs).map(([slug, log]) => [slug, byNote(log)]));
  /** The readings that a note could bring to the exhibit at an address, by that address and their id there. */
  const readings = new Map<string, Reading>();
  /** The id that a reading of `t` has in the exhibit at `slug`. The same name is the same reading (ADR-0031). */
  const readingsAt = (slug: string, t: WorkingExhibitMeta) => {
    const ids = new Map<string, string>();
    return (id: string): string => {
      const other = t.readings?.find((r) => r.id === id), list = exhibits.get(slug)?.readings ?? [];
      const found = other && matching(list, other, targets.get(t.slug) === slug);
      if (!other || found) return found?.id ?? id;
      const now = ids.get(id) ?? (list.some((r) => r.id === id) ? mintUlid() : id);
      ids.set(id, now);
      readings.set(`${slug} ${now}`, { ...relink(other), id: now });
      return now;
    };
  };
  /** A note shows it now, so it comes along. */
  const showReading = (slug: string, id: string) => {
    const comes = readings.get(`${slug} ${id}`), e = exhibits.get(slug);
    if (comes && e && !e.readings?.some((r) => r.id === id)) exhibits.set(slug, { ...e, readings: [...e.readings ?? [], comes] });
  };
  const touched = new Set<string>();
  /** Of the versions that wait for a choice, those that only the other library had. */
  const tellCame = (id: string, heads: readonly { rev: RevId; modifiedAt: string }[], from: readonly { rev: RevId }[], known: ReadonlySet<RevId>) => {
    if (heads.length > 1) plan.came.push(...heads.filter((h) => !known.has(h.rev) && from.some((v) => v.rev === h.rev)).map((h) => versionKey(id, h)));
  };
  const personOf = (v: { lastEditor: ClientId } | undefined): string | undefined => (v === undefined || !isName(String(v.lastEditor)) ? undefined : v.lastEditor === you ? "you" : String(v.lastEditor));
  /** Of a note or a section that is deleted after the join: say it, unless both sides had it deleted, or keep it when the
   *  person asked for that. A deletion wins over the older words in every order of adding, so each order has to tell. */
  const settleDeletion = <R extends AnnotationRecord | SectionRecord>(what: "notes" | "sections", id: string, own: readonly R[], incoming: readonly R[], next: R[], partOf: (was: R | undefined) => Part): R[] => {
    const heads = headsIn(next), alive = (vs: readonly R[]) => headsIn(vs).find((h) => !h.deleted);
    if (heads.length === 0 || heads.some((h) => !h.deleted)) return next;
    const mine = alive(own), theirs = alive(incoming);
    if (own.length > 0 && !mine && !theirs) return next;
    const was = mine ?? theirs ?? lastWords(next, heads[0]!), by = personOf(heads[0]), wrote = personOf(was);
    // Who deletes only what nobody else wrote on has changed their mind before the file was made.
    if (own.length === 0 && by !== undefined && was && next.every((v) => personOf(v) === by)) return next;
    const key = was && JSON.stringify(["keep", what, id]);
    if (was && take.has(key!)) { plan.kept[what]++; return [...next, after(`kept ${was.rev}`, was, heads)]; }
    const deletion: Deletion = { ...partOf(was), ...(key ? { key } : {}), ...(by ? { by } : {}), ...(wrote ? { wrote } : {}) };
    if (mine) plan.gone.push(deletion);
    else plan.deleted.push({ ...deletion, where: own.length > 0 ? "here" : "there" });
    return next;
  };
  /** Of a note or a section that is deleted here and present after the join: say it, or leave it out when the person asked for that. */
  const settleReturn = <R extends AnnotationRecord | SectionRecord>(what: "notes" | "sections", id: string, own: readonly R[], next: R[], partOf: (was: R) => Part): R[] => {
    const heads = headsIn(next), [now, ...others] = heads, mine = headsIn(own);
    if (!now || now.deleted || others.length > 0 || mine.length === 0 || mine.some((h) => !h.deleted)) return next;
    const key = JSON.stringify(["out", what, id]), by = personOf(mine[0]), wrote = personOf(now);
    if (take.has(key)) { plan.out[what]++; return [...next, after("out", mine[0]!, heads)]; }
    plan.returns.push({ ...partOf(now), key, ...(by ? { by } : {}), ...(wrote ? { wrote } : {}) });
    return next;
  };
  /** Counts a change that no other part of the plan says. The question may not say "This changes:" and then nothing. */
  const orHistory = (what: "notes" | "sections") => {
    const told = () => plan.notes.came + plan.notes.back + plan.sections + plan.newer.length + plan.changed.length + plan.review[what] + plan.gone.length + plan.deleted.length + plan.returns.length + plan.kept[what] + plan.out[what];
    const before = told();
    return () => { if (told() === before) plan.history[what]++; };
  };
  const inReview = (what: "notes" | "sections", slug: string) => {
    plan.review[what]++;
    if (!plan.review.in.includes(slug)) plan.review.in.push(slug);
  };
  for (const t of theirs) {
    const log = readdressLog(there.logs[t.slug] ?? [], moves, base, (id) => itemOfNote.get(id));
    for (const [id, incoming] of byNote(log)) {
      const had = mine.get(id), known = new Set(had?.versions.map((v) => v.rev));
      let why: string | undefined, versions = incoming.map((v) => {
        const way = known.has(v.rev) ? undefined : wayHere(placeOf(v.target, base));
        if (!way) return v;
        const turned = way.target(v.target);
        if (turned.unscalable === undefined) return { ...v, target: turned.value };
        if (headsIn(incoming).includes(v) && !v.deleted) why = turned.unscalable; // an old version is only read
        return v;
      });
      if (why !== undefined) {
        const head = headsIn(incoming).at(-1)!, item = placeOf(head.target, base)!;
        plan.waits.push({ title: itemHere.get(item)!.item.label, exhibit: homeOf.get(item)!, item, text: textOf(head), why });
        continue;
      }
      // The note is where its item is.
      const homes = [...headsIn(union(had?.versions ?? [], versions))].sort((a, b) => Number(a.deleted) - Number(b.deleted)).flatMap((h) => homeOf.get(placeOf(h.target, base) ?? "") ?? []);
      const home = had && (homes.length === 0 || homes.includes(had.slug)) ? had.slug : homes[0] ?? targets.get(t.slug)!;
      const readAs = readingsAt(home, t);
      versions = versions.map((v) => (v.reading !== undefined && readAs(v.reading) !== v.reading ? { ...v, reading: readAs(v.reading) } : v));

      const item = placeOf(headsIn(incoming).at(-1)!.target, base), comes = item !== undefined && !itemHere.has(item);
      let next = had && twin.has(id) ? joinVersions(had.versions, versions, saying)
        : settle(comes ? union(versions, had?.versions ?? []) : union(had?.versions ?? [], versions)); // the picture of an item that comes is theirs, and so are the places on it
      let heads = headsIn(next), isBack = false;
      const count = orHistory("notes");
      if (had && heads.length === 1 && heads[0]!.deleted) {
        // Only one side has the item, and the note lived on it there. Rule 5.
        const livedOn = (vs: readonly AnnotationRecord[], has: (item: string) => boolean, lacks: (item: string) => boolean) =>
          headsIn(vs).some((h) => { const at = placeOf(h.target, base); return !h.deleted && at !== undefined && has(at) && lacks(at); });
        const inHere = (i: string) => itemHere.has(i), inThere = (i: string) => itemThere.has(i);
        const last = (livedOn(had.versions, inHere, (i) => !inThere(i)) || livedOn(versions, inThere, (i) => !inHere(i))) && lastWords(next, heads[0]!);
        if (last) { next = [...next, after("back", last, heads)]; heads = headsIn(next); isBack = true; plan.notes.back++; }
      }
      const inItem = placeOf((headsIn(had?.versions ?? []).find((h) => !h.deleted) ?? heads[0]!).target, base);
      if (had || (inItem !== undefined && homeOf.has(inItem))) { // else the item is on neither side
        const partOf = (was: AnnotationRecord | undefined): Part => ({ title: exhibits.get(home)?.objects.find((o) => o.id === inItem)?.label ?? "", exhibit: home, item: inItem ?? "", note: was ? textOf(was) : "" });
        next = settleDeletion("notes", id, had?.versions ?? [], versions, next, partOf);
        if (!isBack) next = settleReturn("notes", id, had?.versions ?? [], next, partOf);
        heads = headsIn(next);
      }
      const alive = heads.filter((h) => !h.deleted), wasAlive = headsIn(had?.versions ?? []).filter((h) => !h.deleted);
      for (const h of alive) if (h.reading !== undefined) showReading(home, h.reading);
      if (had && had.slug === home && same(next, had.versions)) continue;
      plan.changes = true;
      tellCame(id, heads, versions, known);
      if (!had && alive.length > 0) {
        const first = personOf(writerVersion(incoming) ?? incoming.reduce((a, b) => (b.rev < a.rev ? b : a))) ?? "";
        plan.notes.came++;
        plan.cameBy[first] = (plan.cameBy[first] ?? 0) + 1;
      }
      if (heads.length > 1 && headsIn(had?.versions ?? []).length < 2) inReview("notes", home);
      else if (wasAlive.length > 0 && alive.length > 0 && !same(alive.map(saying), wasAlive.map(saying))) {
        const was = wasAlive[0]!, now = alive[0]!, wrote = personOf(was), by = personOf(now), item = placeOf(was.target, base) ?? "";
        plan.newer.push({ title: itemHere.get(item)?.item.label ?? "", exhibit: home, item, note: textOf(was), next: textOf(now), ...(wrote ? { wrote } : {}), ...(by ? { by } : {}) });
      }
      count();
      if (had && had.slug !== home) { logs.get(had.slug)!.delete(id); touched.add(had.slug); }
      touched.add(home);
      logs.set(home, (logs.get(home) ?? new Map<LogicalId, AnnotationRecord[]>()).set(id, next));
      const e = exhibits.get(home), at = latest(versions.filter((v) => !known.has(v.rev)));
      if (e && at > (e.changedAt ?? "")) exhibits.set(home, { ...e, changedAt: at });
    }
  }

  // The stories. Rule 7.
  const stories = new Map(Object.entries(here.sections));
  for (const t of theirs) {
    const slug = targets.get(t.slug)!, e = exhibits.get(slug)!, came = come.some((c) => c.from === t);
    if (!came && !isPartner.has(t.slug)) continue;
    const id = asExhibitId(e.id);
    const own = came ? [] : catchUp(here.sections[slug] ?? [], id, here.meta.exhibits.find((x) => x.slug === slug)!.sections ?? [], { lastEditor: you, from: e.sectionsFrom });
    const incoming = catchUp((there.sections[t.slug] ?? []).map((v) => ({ ...v, logicalId: sectionKey(id, localSectionId(v.logicalId)) })), id, t.sections ?? [], { lastEditor: asClientId("unknown") }).map(relink);
    const next: SectionRecord[] = [], keys = new Set([...own, ...incoming].map((v) => v.logicalId));
    let changed = came && incoming.length > 0;
    for (const key of keys) {
      const had = own.filter((v) => v.logicalId === key), known = new Set(had.map((v) => v.rev));
      let why: string | undefined;
      const versions = incoming.filter((v) => v.logicalId === key).map((v, _, all): SectionRecord => {
        const way = known.has(v.rev) || !v.start ? undefined : wayHere(v.objectId);
        if (!way) return v;
        const turned = way.part(v.start!);
        if (turned.unscalable !== undefined && headsIn(all).includes(v)) why = turned.unscalable;
        return { ...v, start: turned.value };
      });
      if (why !== undefined) {
        const head = headsIn(versions).at(-1)!, item = itemHere.get(head.objectId)!;
        plan.waits.push({ title: item.item.label, exhibit: slug, item: head.objectId, text: head.title, why });
        next.push(...had);
        continue;
      }
      const count = orHistory("sections"), id = `${slug} ${localSectionId(key)}`, partOf = (was: SectionRecord | undefined): Part => ({ title: was?.title ?? "", exhibit: slug, section: true });
      const settled = settleDeletion("sections", id, had, versions, joinVersions(had, versions, (v) => (v.deleted ? "deleted" : words(v))), partOf);
      const joined = settleReturn("sections", id, had, settled, partOf), heads = headsIn(joined);
      next.push(...joined);
      if (same(joined, had)) continue;
      changed = true;
      tellCame(localSectionId(key), heads, versions, known);
      const alive = heads.filter((h) => !h.deleted), wasAlive = headsIn(had).filter((h) => !h.deleted);
      if (heads.length > 1 && headsIn(had).length < 2) inReview("sections", slug);
      else if (wasAlive.length === 0) plan.sections += alive.length > 0 && had.length === 0 ? 1 : 0;
      else if (alive.length > 0 && !same(alive.map(saying), wasAlive.map(saying))) plan.changed.push({ title: alive[0]!.title, exhibit: slug, section: true });
      count();
    }
    if (!changed) continue;
    plan.changes = true;
    stories.set(slug, next);
    const now = exhibits.get(slug)!, { sections } = workingStructure(next, new Set());
    exhibits.set(slug, { ...now, sections, sectionsFrom: headsNow(next), ...(latest(incoming) > (now.changedAt ?? "") ? { changedAt: latest(incoming) } : {}) });
  }

  plan.changes ||= plan.exhibits.length + plan.items.length + plan.filled.length + plan.taken.length + plan.hidden.length > 0 || here.meta.exhibits.some((e) => exhibits.get(e.slug) !== e);
  if (!plan.changes) return plan;
  plan.joined = {
    meta: { ...library.next, exhibits: isTheirOrder ? inOrderOf([...exhibits.values()], (e) => e.slug, exhibitOrder) : [...exhibits.values()] },
    logs: Object.fromEntries([...logs].map(([slug, notes]) => [slug, touched.has(slug) ? [...notes.values()].flat() : here.logs[slug]!])),
    sections: Object.fromEntries(stories),
  };
  return plan;
}

/** The reading in `list` that `there` is. In two copies of one exhibit an id is enough, because a reading can get another name. */
function matching(list: readonly Reading[], there: Reading, sameExhibit: boolean): Reading | undefined {
  const name = (r: Reading) => r.name.trim().toLowerCase(), byId = list.find((r) => r.id === there.id);
  return byId && (sameExhibit || name(byId) === name(there)) ? byId : list.find((r) => name(r) === name(there));
}
/** One's own readings, then those that only the other has. One that both have is a detail of the exhibit. Rule 8. */
function joinReadings(own: readonly Reading[], theirs: readonly Reading[], exhibit: string, chosen: ReadonlySet<string>): { list: Reading[]; came: Reading[] } & Pick<Changes, "taken" | "differs"> {
  const list = [...own], came: Reading[] = [], taken: string[] = [], differs: Changes["differs"] = [];
  const says = (r: Reading) => [r.name, r.description ?? "", r.prose ?? "", r.colour ?? ""], text = (r: Reading) => says(r).filter((s) => !blank(s)).join("; ");
  for (const r of theirs) {
    const found = matching(own, r, true);
    if (!found) { list.push(r); came.push(r); continue; }
    if (same(says(found), says(r))) continue;
    const key = keyOf({ exhibit }, `reading ${found.id}`), field = `reading “${found.name}”`;
    if (!chosen.has(key)) { differs.push({ key, field, mine: text(found), theirs: text(r) }); continue; }
    list[list.indexOf(found)] = { ...r, id: found.id }; // notes here have that id
    taken.push(field);
  }
  return { list, came, taken, differs };
}

/** The versions of one section, or of one note. Without a version that both have, what they say is compared. */
function joinVersions<R extends AnnotationRecord | SectionRecord>(own: readonly R[], theirs: readonly R[], says: (v: R) => string): R[] {
  if (own.length === 0 || theirs.length === 0 || own.some((v) => theirs.some((o) => o.rev === v.rev))) return settle(union(own, theirs));
  const has = (all: readonly R[], heads: readonly R[]) => heads.every((h) => all.some((v) => says(v) === says(h)));
  const mine = headsIn(own), other = headsIn(theirs);
  if (has(own, other)) return [...own]; // nothing that was not here before
  const all = union(own, theirs);
  return mine.length === 1 && other.length === 1 && has(theirs, mine) ? [...all, after("later", other[0]!, [mine[0]!, other[0]!])] : settle(all);
}
