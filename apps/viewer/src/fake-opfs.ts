// fake-opfs.ts — a fake OPFS root for tests: the FSA-handle shape FsaFilesystem consumes,
// backed by a MemoryFilesystem (whose seam conformance fs/conformance.ts already proves).
//
// Why this exists (Archie-cebf): `initLiveSource` is reached ONLY through
// `navigator.storage.getDirectory()`, and node/happy-dom have no OPFS — so no test stood up the
// viewer's LIVE source at all. That gap is why Archie-f34b (a live cover 404'd against the
// published root) shipped unnoticed. This adapter closes the shape gap: FsaFilesystem wants
// FileSystemDirectoryHandle semantics (getDirectoryHandle / getFileHandle /
// async-iteration of `[name, handle]` pairs); MemoryFilesystem speaks the fs seam
// (FsDirectory / FsFile). The adapter is a thin projection of one onto the other — every byte
// read comes from the MemoryFilesystem, so a test seeds it like any writable backend.
//
// The handles are read-only: the live path never creates, writes or removes. Permissions/locks are
// out of scope too (nothing in the live path touches them).

import type { FsDirectory } from "@render/core";
import { MemoryFilesystem } from "@render/core";

/** Seed content: "/"-joined tree-relative path → body (strings are written as UTF-8). */
type OpfsSeed = Record<string, string | ArrayBuffer>;

/** A MemoryFilesystem seeded with `files` — the backing store the fake handles serve. */
export async function seededMemoryFs(files: OpfsSeed): Promise<MemoryFilesystem> {
  const mem = new MemoryFilesystem();
  for (const [path, body] of Object.entries(files)) {
    const parts = path.split("/");
    let dir: FsDirectory = await mem.root();
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectory(p, { create: true });
    const w = await (await dir.getFile(parts[parts.length - 1]!, { create: true })).writable();
    await w.write(body);
    await w.close();
  }
  return mem;
}

/** The ONE handle→seam traversal: walk `parts` off the MemoryFilesystem root (absent → throws). */
async function dirAt(mem: MemoryFilesystem, parts: string[]): Promise<FsDirectory> {
  let dir: FsDirectory = await mem.root();
  for (const p of parts) dir = await dir.getDirectory(p);
  return dir;
}

class FakeFileHandle {
  readonly kind = "file" as const;
  constructor(
    readonly name: string,
    private readonly mem: MemoryFilesystem,
    private readonly dirParts: string[],
  ) {}

  async getFile(): Promise<File> {
    const f = await dirAt(this.mem, this.dirParts).then((d) => d.getFile(this.name));
    return new File([await f.readable()], this.name);
  }
}
class FakeDirHandle {
  readonly kind = "directory" as const;
  constructor(
    readonly name: string,
    private readonly mem: MemoryFilesystem,
    private readonly parts: string[],
  ) {}

  async getDirectoryHandle(name: string): Promise<FakeDirHandle> {
    await dirAt(this.mem, [...this.parts, name]); // absent → throws (OPFS NotFoundError shape)
    return new FakeDirHandle(name, this.mem, [...this.parts, name]);
  }

  async getFileHandle(name: string): Promise<FakeFileHandle> {
    await (await dirAt(this.mem, this.parts)).getFile(name);
    return new FakeFileHandle(name, this.mem, this.parts);
  }

  // FileSystemDirectoryHandle is async-iterable of [name, handle] — FsaDir enumerates it.
  async *[Symbol.asyncIterator](): AsyncGenerator<readonly [string, FakeDirHandle | FakeFileHandle]> {
    for await (const { name, kind } of (await dirAt(this.mem, this.parts)).entries()) {
      yield kind === "directory"
        ? [name, new FakeDirHandle(name, this.mem, [...this.parts, name])] as const
        : [name, new FakeFileHandle(name, this.mem, this.parts)] as const;
    }
  }
}

/** A fake `navigator.storage.getDirectory()` root over a freshly seeded MemoryFilesystem. */
export async function fakeOpfsRoot(files: OpfsSeed = {}): Promise<FileSystemDirectoryHandle> {
  const mem = await seededMemoryFs(files);
  return new FakeDirHandle("", mem, []) as unknown as FileSystemDirectoryHandle;
}
