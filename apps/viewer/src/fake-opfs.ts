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
  for (const [path, body] of Object.entries(files)) await seed(mem, path, body);
  return mem;
}

async function seed(mem: MemoryFilesystem, path: string, body: string | ArrayBuffer): Promise<void> {
  const parts = path.split("/");
  let dir: FsDirectory = await mem.root();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectory(p, { create: true });
  const w = await (await dir.getFile(parts[parts.length - 1]!, { create: true })).writable();
  await w.write(body);
  await w.close();
}

/** The ONE handle→seam traversal: walk `parts` off the MemoryFilesystem root (absent → throws). */
async function dirAt(mem: MemoryFilesystem, parts: string[]): Promise<FsDirectory> {
  let dir: FsDirectory = await mem.root();
  for (const p of parts) dir = await dir.getDirectory(p);
  return dir;
}

/** The files behind the fake handles. A test can change them, and can see which ones were read. */
class FakeDisk {
  readonly reads: string[] = [];
  /** How many bytes of each file went into memory. */
  readonly bytes = new Map<string, number>();
  private readonly versions = new Map<string, number>();
  constructor(readonly mem: MemoryFilesystem) {}

  version(path: string): number { return this.versions.get(path) ?? 0; }
  async write(path: string, body: string | ArrayBuffer): Promise<void> {
    await seed(this.mem, path, body);
    this.versions.set(path, this.version(path) + 1);
  }
  async remove(path: string): Promise<void> {
    const parts = path.split("/");
    await (await dirAt(this.mem, parts.slice(0, -1))).remove(parts.at(-1)!);
    this.versions.set(path, this.version(path) + 1);
  }
}

/** A browser's `File` is a snapshot: after its file is written again or removed, every read of it fails. */
class SnapshotFile extends File {
  private readonly version: number;
  constructor(bytes: ArrayBuffer, name: string, private readonly disk: FakeDisk, private readonly path: string) {
    super([bytes], name);
    this.version = disk.version(path);
  }
  private read(size: number): void {
    if (this.disk.version(this.path) !== this.version) throw new DOMException("The file changed after it was opened", "NotReadableError");
    this.disk.reads.push(this.path);
    this.disk.bytes.set(this.path, (this.disk.bytes.get(this.path) ?? 0) + size);
  }
  override async arrayBuffer(): Promise<ArrayBuffer> { this.read(this.size); return super.arrayBuffer(); }
  override slice(start?: number, end?: number, type?: string): Blob {
    const part = super.slice(start, end, type);
    const read = part.arrayBuffer.bind(part);
    part.arrayBuffer = async () => { this.read(part.size); return read(); };
    return part;
  }
}

class FakeFileHandle {
  readonly kind = "file" as const;
  constructor(
    readonly name: string,
    private readonly disk: FakeDisk,
    private readonly dirParts: string[],
  ) {}

  async getFile(): Promise<File> {
    const f = await dirAt(this.disk.mem, this.dirParts).then((d) => d.getFile(this.name));
    return new SnapshotFile(await f.readable(), this.name, this.disk, [...this.dirParts, this.name].join("/"));
  }
}
class FakeDirHandle {
  readonly kind = "directory" as const;
  constructor(
    readonly name: string,
    private readonly disk: FakeDisk,
    private readonly parts: string[],
  ) {}

  async getDirectoryHandle(name: string): Promise<FakeDirHandle> {
    await dirAt(this.disk.mem, [...this.parts, name]); // absent → throws (OPFS NotFoundError shape)
    return new FakeDirHandle(name, this.disk, [...this.parts, name]);
  }

  async getFileHandle(name: string): Promise<FakeFileHandle> {
    await (await dirAt(this.disk.mem, this.parts)).getFile(name);
    return new FakeFileHandle(name, this.disk, this.parts);
  }

  // FileSystemDirectoryHandle is async-iterable of [name, handle] — FsaDir enumerates it.
  async *[Symbol.asyncIterator](): AsyncGenerator<readonly [string, FakeDirHandle | FakeFileHandle]> {
    for await (const { name, kind } of (await dirAt(this.disk.mem, this.parts)).entries()) {
      yield kind === "directory"
        ? [name, new FakeDirHandle(name, this.disk, [...this.parts, name])] as const
        : [name, new FakeFileHandle(name, this.disk, this.parts)] as const;
    }
  }
}

/** A fake `navigator.storage.getDirectory()` root over freshly seeded files, and the disk under it. */
export async function fakeOpfs(files: OpfsSeed = {}): Promise<{ root: FileSystemDirectoryHandle; disk: FakeDisk }> {
  const disk = new FakeDisk(await seededMemoryFs(files));
  return { root: new FakeDirHandle("", disk, []) as unknown as FileSystemDirectoryHandle, disk };
}

export const fakeOpfsRoot = async (files: OpfsSeed = {}): Promise<FileSystemDirectoryHandle> => (await fakeOpfs(files)).root;
