// Branded id types + constructors for the annotation spine (ADR-0003 / Q-3).
//
// Brand pattern adopted from anvil anvil-uri.ts:14-21 (ADR-0029): a phantom unique
// symbol makes nominally-distinct string subtypes that erase at build time.
//
// Id scheme (CONTEXT.md "deceptively-simple" ID row): ULID logical ids, the
// {logicalId}/v{n} version grammar, never-reuse. Logical ids are time-ordered so
// the append-only log sorts naturally and the version DAG has a stable spine.

declare const __brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [__brand]: B };

/** Stable identity of a Note across all its versions (a ULID). */
export type LogicalId = Brand<string, "LogicalId">;
/**
 * The DAG-node id: per-record-unique ULID, the `parent` pointer's target.
 * Distinct from the citation id `{logicalId}/v{n}` (n >= 1), which collides under concurrency
 * (ADR-0003 Refinement 2026-05-25). This is git's commit-hash to the citation id's tag.
 */
export type RevId = Brand<string, "RevId">;
/** The author/agent that wrote a version (merge `lastEditor`). */
export type ClientId = Brand<string, "ClientId">;
/** An Exhibit identity (IIIF Manifest scope). */
export type ExhibitId = Brand<string, "ExhibitId">;
/** A Library identity (IIIF Collection scope). */
export type LibraryId = Brand<string, "LibraryId">;
/** An Object identity, unique within its Exhibit (the canvas-id stem). */
export type ObjectId = Brand<string, "ObjectId">;

// ---- ULID (dependency-free; Crockford base32) ----

const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // excludes I L O U
const TIME_LEN = 10;
const RAND_LEN = 16;
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function encodeTime(time: number, len: number): string {
  if (!Number.isFinite(time) || time < 0 || !Number.isInteger(time)) {
    throw new RangeError(`ULID time must be a non-negative integer ms, got ${time}`);
  }
  let str = "";
  let t = time;
  for (let i = len - 1; i >= 0; i--) {
    const mod = t % 32;
    str = ENCODING[mod] + str;
    t = (t - mod) / 32;
  }
  return str;
}

function encodeRandom(len: number, rng: () => number): string {
  let str = "";
  for (let i = 0; i < len; i++) {
    str += ENCODING[Math.floor(rng() * 32)];
  }
  return str;
}

/** The next ULID up: add one to the last character, and carry. */
function increment(ulid: string): string {
  let i = ulid.length - 1;
  while (ulid[i] === "Z") i--;
  return ulid.slice(0, i) + ENCODING[ENCODING.indexOf(ulid[i]!) + 1] + "0".repeat(ulid.length - 1 - i);
}

let lastMinted = "";

/**
 * Mint a fresh raw ULID string (time prefix + random suffix) — the shared core of
 * every branded mint (LogicalId / RevId / ObjectId). The time prefix is big-endian, so
 * larger timestamps sort lexicographically later (ADR-0003 spine). Ids sort in the order they
 * were minted, also inside one millisecond (the ULID spec's monotonic rule): an import mints all its
 * notes at once, and the note list follows id order. Pass `now` (ms) for an id that depends on the
 * arguments alone, as tests and fixtures need.
 * Callers brand the result to their own id type — see mintLogicalId / mintRevId / mintObjectId.
 */
export function mintUlid(now?: number, rng: () => number = Math.random): string {
  const fresh = encodeTime(now ?? Date.now(), TIME_LEN) + encodeRandom(RAND_LEN, rng);
  if (now !== undefined) return fresh;
  return (lastMinted = fresh.slice(0, TIME_LEN) > lastMinted.slice(0, TIME_LEN) ? fresh : increment(lastMinted));
}

/** Mint a fresh LogicalId (see mintUlid for the injectable clock/rng and time ordering). */
export function mintLogicalId(now?: number, rng: () => number = Math.random): LogicalId {
  return mintUlid(now, rng) as LogicalId;
}

/**
 * Mint a fresh per-record DAG node id (ULID). Same encoding as logical ids but a
 * distinct brand: every appended record gets its own rev, so the parent pointer is
 * collision-free even when two concurrent edits share a `{logicalId}/v{n}` citation id.
 */
export function mintRevId(now?: number, rng: () => number = Math.random): RevId {
  return mintUlid(now, rng) as RevId;
}

/** Brand an existing ULID string as a RevId. Throws on malformed input. */
export function asRevId(s: string): RevId {
  if (typeof s !== "string" || !ULID_RE.test(s)) {
    throw new TypeError(`invalid RevId (expected 26-char ULID): ${JSON.stringify(s)}`);
  }
  return s as RevId;
}

/** Brand an existing string as a LogicalId, validating ULID format. Throws on malformed input. */
export function asLogicalId(s: string): LogicalId {
  if (typeof s !== "string" || !ULID_RE.test(s)) {
    throw new TypeError(`invalid LogicalId (expected 26-char ULID): ${JSON.stringify(s)}`);
  }
  return s as LogicalId;
}

// The `{ULID}/v{n}` shape, composed from ULID_RE so the charset is never spelled twice.
const VERSION_ID_SRC = `(${ULID_RE.source.replace(/^\^|\$$/g, "")})\\/v([1-9][0-9]*)`;

// A PUBLISHED annotation id is `{baseUrl}{slug}/annotations/{ULID}/v{n}` (publish/site.ts `citeBase`).
// Anchored on `/annotations/` AND on the end of the string, so a base path that happens to contain
// `/annotations/` cannot shift the match — the failure mode a `split("/").at(-2)` would have had, and
// which would have been invisible until someone deployed under such a path.
const PUBLISHED_NOTE_ID_RE = new RegExp(`\\/annotations\\/${VERSION_ID_SRC}$`);

/**
 * The logical (stable, version-free) id of a note, from EITHER form callers hold: a bare ULID as it
 * appears in an address (`#/<slug>/a/<ULID>`), or a full published annotation IRI. Anything else —
 * a tombstoned cite, a foreign IRI, a malformed hand-typed id — is `null`, never a throw (ADR-0003:
 * a miss degrades honestly).
 *
 * WHY THIS EXISTS. The cite ladder's note rung had NEVER resolved (V100). `route.ts` parses one path
 * segment out of `#/<slug>/a/<id>`, while published ids are full IRIs, and the note resolver compared
 * the two with `===`. Nothing could satisfy it, and both halves were individually correct — the bug
 * lived only in the seam. Normalising BOTH sides through this helper is what closes it, and it is why
 * the comparison must never go back to matching raw ids.
 */
export function logicalIdOf(id: string | null | undefined): LogicalId | null {
  if (typeof id !== "string") return null;
  const s = id.trim();
  if (s === "") return null;
  if (ULID_RE.test(s)) return s as LogicalId; // already a bare logical id (the address-bar form)
  const m = s.match(PUBLISHED_NOTE_ID_RE);
  return m ? (m[1] as LogicalId) : null;
}

function nonEmpty(s: string, what: string): string {
  if (typeof s !== "string" || s.length === 0) {
    throw new TypeError(`${what} must be a non-empty string`);
  }
  return s;
}

/** Brand a non-empty string as a ClientId. */
export function asClientId(s: string): ClientId {
  return nonEmpty(s, "ClientId") as ClientId;
}

/** Brand a non-empty string as an ExhibitId. */
export function asExhibitId(s: string): ExhibitId {
  return nonEmpty(s, "ExhibitId") as ExhibitId;
}

/** Brand a non-empty string as a LibraryId. */
export function asLibraryId(s: string): LibraryId {
  return nonEmpty(s, "LibraryId") as LibraryId;
}

/** Brand a non-empty string as an ObjectId. */
export function asObjectId(s: string): ObjectId {
  return nonEmpty(s, "ObjectId") as ObjectId;
}

// ---- Path-segment containment (the ONE name-safety predicate) ----

/**
 * Reject a child name that could escape its parent before it is joined onto a real path or URL.
 * The ONE rule set every string-joining consumer shares — mirrors the FSA (File System Access)
 * rule: empty, ".", "..", or any name bearing a separator / NUL is invalid. `what` is the
 * error-message noun phrase naming the rejected thing, so each caller keeps its own user-facing
 * wording ("unsafe path segment" for the path-joining fs backends, "invalid {role}" for the
 * composed-key halves) while the containment logic itself lives once.
 *
 * Callers upstream must NOT be trusted to have sanitized the segment — exhibit slugs, object ids,
 * section localIds, and archive entry names are untrusted input (same trust boundary as the
 * untrusted-archive open seam).
 */
export function assertSafeSegment(segment: string, what: string): void {
  if (segment === "" || segment === "." || segment === ".." || /[/\\]/.test(segment) || segment.includes("\0")) {
    throw new Error(`${what}: ${JSON.stringify(segment)}`);
  }
}
