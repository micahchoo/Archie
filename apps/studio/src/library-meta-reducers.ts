// Pure reducers over LibraryMeta. Plain (no runes) so they're unit-testable headless; the rune store
// (library-meta.svelte.ts) calls these and owns reactivity + persistence. Each returns a NEW object
// graph (unmatched refs preserved) so Svelte `$derived`/props invalidate correctly.
import { inOrderOf } from "./overview-selection.js";
import type { LibraryMeta, ExhibitMeta, ObjectMeta } from "./store.js";

/** The keys of `T` that are OPTIONAL (`?`) — i.e. the only fields safe to CLEAR. `{} extends Pick<T, K>`
 *  holds exactly when K may be absent, so a required field (id / slug / title / objects) maps to `never`. */
type ClearableKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];

/** A patch over an exhibit where an OPTIONAL field may be SET or explicitly CLEARED (present-`undefined`),
 *  while a REQUIRED field can only ever be SET. Unlike `Partial<ExhibitMeta>` (whose optional props stay
 *  non-`undefined` under `exactOptionalPropertyTypes`, so `{ rights: undefined }` is rejected), a present
 *  `undefined` on an optional key is legal here — the type form of the reducers' "absent key = leave, present-
 *  `undefined` = clear" convention. But `{ title: undefined }` / `{ id: undefined }` are COMPILE ERRORS: a
 *  present-`undefined` required key would be DELETED by applyPatch, corrupting the exhibit. Built by
 *  omitting the clearable keys from `Partial` (an intersection would re-narrow away the `| undefined`) and
 *  re-adding them widened. `Partial<ExhibitMeta>` stays assignable, so existing set-only callers are unaffected.
 *  See `applyPatch` for how CLEAR is realized (the key is DROPPED, matching RightsEditor's `delete`). */
type MetaPatch<T> = Omit<Partial<T>, ClearableKeys<T>> & { [K in ClearableKeys<T>]?: T[K] | undefined };
export type ExhibitMetaPatch = MetaPatch<ExhibitMeta>;
export type ObjectMetaPatch = MetaPatch<ObjectMeta>;

/** Apply a SET/CLEAR patch to one exhibit or object, returning a clean value: absent key = leave (base value kept),
 *  present-`undefined` = clear (key dropped), present value = set. Dropping the cleared key (rather than
 *  storing `undefined`) matches the model's convention — RightsEditor clears via `delete next.rights`, and
 *  `exactOptionalPropertyTypes` forbids an `undefined`-valued optional in the result — so a naive
 *  `{ ...e, ...fields }` spread (which would widen `rights` to `string | undefined`) can't be used. The lone
 *  cast is sound: the loop leaves no `undefined`-valued key, so `next` is well-formed. */
function applyPatch<T extends object>(e: T, fields: MetaPatch<T>): T {
  const next: T = { ...e };
  const bag = next as unknown as Record<string, unknown>; // a same-reference view for the dynamic-key set/clear below
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) delete bag[key];
    else bag[key] = value;
  }
  return next;
}

/** Merge top-level library fields (title/summary/rights). */
export function patchLibraryIn(meta: LibraryMeta, fields: Partial<LibraryMeta>): LibraryMeta {
  return { ...meta, ...fields };
}

/** Patch one exhibit (matched by slug); other exhibits keep their identity. */
export function patchExhibitIn(meta: LibraryMeta, slug: string, fields: Partial<ExhibitMeta>): LibraryMeta {
  return { ...meta, exhibits: meta.exhibits.map((e) => (e.slug === slug ? { ...e, ...fields } : e)) };
}

/** Patch many exhibits in one pass, each with its own set/clear patch, by slug. Unmatched exhibits keep identity,
 *  and unknown slugs are ignored. No patch at all → the SAME meta ref (no spurious persist/re-render). */
export function patchExhibitsIn(meta: LibraryMeta, patches: ReadonlyMap<string, ExhibitMetaPatch>): LibraryMeta {
  if (patches.size === 0) return meta;
  return { ...meta, exhibits: meta.exhibits.map((e) => { const p = patches.get(e.slug); return p ? applyPatch(e, p) : e; }) };
}

/** The same for the objects of one exhibit (matched by slug), by object id. */
export function patchObjectsIn(meta: LibraryMeta, slug: string, patches: ReadonlyMap<string, ObjectMetaPatch>): LibraryMeta {
  if (patches.size === 0) return meta;
  return {
    ...meta,
    exhibits: meta.exhibits.map((e) =>
      e.slug === slug ? { ...e, objects: e.objects.map((o) => { const p = patches.get(o.id); return p ? applyPatch(o, p) : o; }) } : e,
    ),
  };
}

/** The same for the objects of many exhibits, each exhibit with the time of the change. In one pass: a new list of all
 *  exhibits for each of them is slow in a library that has hundreds. */
export function patchItemsIn(meta: LibraryMeta, bySlug: ReadonlyMap<string, ReadonlyMap<string, ObjectMetaPatch>>, changedAt: string): LibraryMeta {
  return {
    ...meta,
    exhibits: meta.exhibits.map((e) => {
      const patches = bySlug.get(e.slug);
      return patches ? { ...e, changedAt, objects: e.objects.map((o) => { const p = patches.get(o.id); return p ? applyPatch(o, p) : o; }) } : e;
    }),
  };
}

export function appendObjectIn(meta: LibraryMeta, slug: string, obj: ObjectMeta): LibraryMeta {
  return { ...meta, exhibits: meta.exhibits.map((e) => (e.slug === slug ? { ...e, objects: [...e.objects, obj] } : e)) };
}

export function addExhibitIn(meta: LibraryMeta, ex: ExhibitMeta): LibraryMeta {
  return { ...meta, exhibits: [...meta.exhibits, ex] };
}

/** Put these exhibits in this order, by id. The others, such as the examples, keep their places. */
export function orderExhibitsIn(meta: LibraryMeta, ids: readonly string[]): LibraryMeta {
  return { ...meta, exhibits: inOrderOf(meta.exhibits, ids.map((id) => ({ id }))) };
}

/** Remove a SET of objects from one exhibit in one pass (bulk delete, Phase 2). Survivors keep their
 *  canonical relative order; other exhibits keep identity. One filter over `ids` (a Set) so a large
 *  selection is O(objects), not O(objects × ids). */
export function removeObjectsIn(meta: LibraryMeta, slug: string, ids: ReadonlySet<string> | readonly string[]): LibraryMeta {
  const drop = ids instanceof Set ? ids : new Set(ids);
  if (drop.size === 0) return meta; // nothing to remove — preserve identity (no spurious persist/re-render)
  return {
    ...meta,
    exhibits: meta.exhibits.map((e) =>
      e.slug === slug ? { ...e, objects: e.objects.filter((o) => !drop.has(o.id)) } : e,
    ),
  };
}

/** Remove a SET of exhibits in one pass (bulk delete / undo-import, collection-import Phase 2).
 *  Survivors keep their order; unknown slugs are ignored (removal is idempotent).
 *  One filter over `slugs` (a Set) so a 520-slug undo is O(exhibits), not O(exhibits × slugs).
 *  Removing every exhibit → empty `exhibits[]` (a truly-empty library — the caller does NOT reseed
 *  DEFAULT_EXHIBITS; Archie-3f4c). */
export function removeExhibitsIn(meta: LibraryMeta, slugs: ReadonlySet<string> | readonly string[]): LibraryMeta {
  const drop = slugs instanceof Set ? slugs : new Set(slugs);
  if (drop.size === 0) return meta; // nothing to remove — preserve identity (no spurious persist/re-render)
  return { ...meta, exhibits: meta.exhibits.filter((e) => !drop.has(e.slug)) };
}
