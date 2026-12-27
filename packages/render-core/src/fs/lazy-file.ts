/**
 * A lazily-read `File` for the path-based backends (Tauri, Node) — the seam's "getFile() never
 * pre-materializes" contract (Archie-623e). `new File([], name)` is a real, `instanceof File` handle;
 * `size` is redefined from a stat (no read) and the READ methods (`arrayBuffer`/`stream`/`text`) pull
 * the bytes on demand via `read`, which must return a fresh right-sized copy on each call because
 * `arrayBuffer()` hands its backing buffer to the caller.
 * `slice()` throws — a lazy backend can't produce a synchronous sub-Blob and no seam consumer
 * slices getFile() (they read arrayBuffer()/stream(); a blob: URL uses `readable()`). Do NOT pass this
 * to `URL.createObjectURL` / `createImageBitmap` / `createWritable().write` either: those read the
 * (empty) internal byte sequence, not these methods — MATERIALIZE via `new Blob([await f.arrayBuffer()])`
 * first (see the seam.ts getFile() contract and publish-flows.svelte.ts `tileObject`).
 *
 * `lastModified` is the time of the file on the disk. Without `mtimeMs` it is the present time, as for any new
 * `File`, so two looks at the same file then differ.
 *
 * Fidelity note: `stream()` reads the whole file in one pull — a Tauri PATH cannot back a chunk-lazy
 * web File, so this is lazy at the CALL boundary, not bounded-memory on consume. The desktop publish
 * path is unaffected: the zip sink materializes each entry whole regardless, and true chunk-streaming
 * only occurs OPFS-source→folder-target (the web / migration leg), never Tauri-source.
 */
export function lazyFile(name: string, size: number, read: () => Promise<Uint8Array>, mtimeMs?: number): File {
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
  return file;
}
