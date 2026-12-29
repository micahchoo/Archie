/**
 * A lazily-read `File` for the path-based backends (Tauri, Node) — the seam's "getFile() never
 * pre-materializes" contract (Archie-623e). `new File([], name)` is a real, `instanceof File` handle;
 * `size` is redefined from a stat (no read) and the READ methods (`arrayBuffer`/`stream`/`text`) pull
 * the bytes on demand via `read`, which must return a fresh right-sized copy on each call because
 * `arrayBuffer()` hands its backing buffer to the caller.
 * `slice()` throws — a lazy backend can't produce a synchronous sub-Blob. A consumer that wants a part of
 * the file asks `bytesFrom` or `lastBytes`, which use `readPart`. Do NOT pass this
 * to `URL.createObjectURL` / `createImageBitmap` / `new Blob([file])` / `postMessage` either: those read the
 * (empty) internal byte sequence, not these methods — give them `await wholeFile(f)`.
 *
 * `lastModified` is the time of the file on the disk. Without `mtimeMs` it is the present time, as for any new
 * `File`, so two looks at the same file then differ.
 *
 * Fidelity note: `stream()` reads the whole file in one pull — a Tauri PATH cannot back a chunk-lazy
 * web File, so this is lazy at the CALL boundary, not bounded-memory on consume. The desktop publish
 * path is unaffected: the zip sink materializes each entry whole regardless, and true chunk-streaming
 * only occurs OPFS-source→folder-target (the web / migration leg), never Tauri-source.
 */
export function lazyFile(name: string, size: number, read: () => Promise<Uint8Array>, readPart: ReadPart, mtimeMs?: number, address?: string): File {
  const file = new File([], name, mtimeMs === undefined ? {} : { lastModified: mtimeMs });
  const def = (key: string, value: unknown): void => {
    Object.defineProperty(file, key, { value, configurable: true });
  };
  def("size", size);
  def("arrayBuffer", async (): Promise<ArrayBuffer> => (await read()).buffer as ArrayBuffer);
  def("text", async (): Promise<string> => new TextDecoder().decode(await read()));
  def("stream", (): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        controller.enqueue(await read());
        controller.close();
      },
    }),
  );
  def("slice", () => {
    throw new Error(
      "lazy File does not support slice(); read via arrayBuffer()/stream() or the seam's readable()",
    );
  });
  parts.set(file, readPart);
  if (address !== undefined) addresses.set(file, address);
  return file;
}

/** `length` bytes of a file from `from` on, without a read of the rest. */
export type ReadPart = (from: number, length: number) => Promise<Uint8Array>;
const parts = new WeakMap<Blob, ReadPart>();

const addresses = new WeakMap<Blob, string>();
/** Where the page can load this very file from the disk (FsFile.resolveUrl), on a backend that has such addresses. A file
 *  that was made from this one has none. */
export const addressOf = (file: Blob): string | undefined => addresses.get(file);

/** `file` with its bytes inside it, for all that takes them out by itself: a decoder, a worker, an address. A file whose
 *  `arrayBuffer` is a method of its own has none inside, and is read into memory. Any other comes back as it is. */
export const wholeFile = async (file: Blob): Promise<Blob> => (Object.hasOwn(file, "arrayBuffer") ? new Blob([await file.arrayBuffer()], { type: file.type }) : file);

/** `length` bytes of a file of any backend from `from` on, or as many as it has there. It throws when it does not get them all. */
export async function bytesFrom(file: Blob, from: number, length: number): Promise<Uint8Array> {
  const want = Math.min(length, file.size - from), readPart = parts.get(file);
  const got = readPart ? await readPart(from, want) : new Uint8Array(await file.slice(from, from + want).arrayBuffer());
  if (got.byteLength !== want) throw new Error(`${got.byteLength} of ${want} bytes could be read`);
  return got;
}
/** The last `length` bytes of a file of any backend, or all of a shorter one. */
export const lastBytes = (file: Blob, length: number): Promise<Uint8Array> => bytesFrom(file, Math.max(0, file.size - length), length);
