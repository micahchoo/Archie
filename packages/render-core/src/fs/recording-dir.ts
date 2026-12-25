import type { FsDirectory, FsFile, FsWritable } from "./seam.js";

/** Test-only directory wrapper that records, in order, the path of every file OPENED for writing. */
export class RecordingDir implements FsDirectory {
  constructor(
    private readonly inner: FsDirectory,
    private readonly log: string[],
    private readonly prefix = "",
  ) {}
  async getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory> {
    return new RecordingDir(await this.inner.getDirectory(name, opts), this.log, `${this.prefix}${name}/`);
  }
  async getFile(name: string, opts?: { create?: boolean }): Promise<FsFile> {
    const f = await this.inner.getFile(name, opts);
    const log = this.log;
    const path = `${this.prefix}${name}`;
    return {
      readable: () => f.readable(),
      getFile: () => f.getFile(),
      size: () => f.size(),
      writable: async (): Promise<FsWritable> => {
        log.push(path);
        return f.writable();
      },
    };
  }
  remove(name: string): Promise<void> {
    return this.inner.remove(name);
  }
  entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }> {
    return this.inner.entries();
  }
}
