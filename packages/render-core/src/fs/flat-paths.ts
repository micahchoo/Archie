// Directory semantics over a flat set of "/"-joined, root-relative paths (root = ""), for the backends
// whose directories are only path prefixes. Native paths use `joinPath` in names.ts instead: there the
// root can itself end in "/".

/** Join a root-relative directory prefix ("" for the root) and a child name. */
export function joinRelative(prefix: string, name: string): string {
  return prefix === "" ? name : `${prefix}/${name}`;
}

/** Is `path` a file in `keys`, or a directory implied by one? */
export function hasPath(keys: Iterable<string>, path: string): boolean {
  for (const k of keys) if (k === path || k.startsWith(`${path}/`)) return true;
  return false;
}

/** The immediate children of `prefix`. `keys` may be a live Map iterator: a file removed and re-created
 *  while the caller awaits moves to the end of the Map, so files are de-duped as well as directories. */
export function* listChildren(keys: Iterable<string>, prefix: string): Generator<{ name: string; kind: "file" | "directory" }> {
  const pre = prefix === "" ? "" : `${prefix}/`;
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k.startsWith(pre)) continue;
    const rest = k.slice(pre.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      if (!seen.has(rest)) {
        seen.add(rest);
        yield { name: rest, kind: "file" };
      }
    } else {
      const dir = rest.slice(0, slash);
      if (!seen.has(`d:${dir}`)) {
        seen.add(`d:${dir}`);
        yield { name: dir, kind: "directory" };
      }
    }
  }
}
