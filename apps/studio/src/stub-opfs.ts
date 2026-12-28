import { vi } from "vitest";

type Node = Map<string, Node | string>;

/** Test helper: an OPFS root over nested Maps, stubbed onto `navigator.storage`, for tests that need the
 *  real store modules. The node env has none. As in OPFS, a write lands when it closes. */
export function stubOpfs(): { text(path: string): string | undefined; put(path: string, text: string): void; dump(): string; full(is: boolean): void } {
  let full = false;
  const root: Node = new Map();
  const absent = (name: string) => new DOMException(`missing ${name}`, "NotFoundError");
  const child = (dir: Node, name: string, create: boolean | undefined, make: () => Node | string) => {
    if (!dir.has(name)) {
      if (!create) throw absent(name);
      dir.set(name, make());
    }
    return dir.get(name)!;
  };
  const dirHandle = (dir: Node): unknown => ({
    getDirectoryHandle: async (name: string, o?: { create?: boolean }) => dirHandle(child(dir, name, o?.create, () => new Map()) as Node),
    getFileHandle: async (name: string, o?: { create?: boolean }) => {
      child(dir, name, o?.create, () => "");
      return {
        getFile: async () => new File([dir.get(name) as string], name),
        createWritable: async () => {
          if (full) throw new DOMException("no space left", "QuotaExceededError");
          let next = "";
          return { write: async (data: string | Blob | ArrayBuffer) => { next += typeof data === "string" ? data : await new Blob([data]).text(); }, close: async () => { dir.set(name, next); } };
        },
      };
    },
    removeEntry: async (name: string) => { if (!dir.delete(name)) throw absent(name); },
    [Symbol.asyncIterator]: async function* () {
      for (const [name, node] of [...dir]) yield [name, { kind: typeof node === "string" ? "file" : "directory" }];
    },
  });
  const walk = (path: string, create: boolean) => {
    const names = path.split("/");
    const leaf = names.pop()!;
    let dir: Node | undefined = root;
    for (const name of names) {
      if (create && !dir?.has(name)) dir?.set(name, new Map());
      dir = dir?.get(name) as Node | undefined;
    }
    return { dir, leaf };
  };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => dirHandle(root) } });
  return {
    text: (path) => { const { dir, leaf } = walk(path, false); return dir?.get(leaf) as string | undefined; },
    put: (path, text) => { const { dir, leaf } = walk(path, true); dir!.set(leaf, text); },
    /** Every file with its content, and every directory: two equal dumps mean that nothing was written. */
    /** A full device refuses each write, and still removes files. */
    full: (is) => { full = is; },
    dump: () => JSON.stringify([...root], (_k, v: unknown) => (v instanceof Map ? [...v] : v)),
  };
}
