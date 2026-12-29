// The record of an act that changes several files of the store. It is written before the first change that counts, so the
// next start can end what this page did not (the turn of a picture; ADR-0031 has the same for a move).
// A file, and not localStorage: Chromium writes that to the disk late, and a browser that was killed had lost its last
// 16 to 31 s (typing-draft.svelte.ts). In the library's own directory, so another library cannot get it.
// This part is in the startup bundle, so it is only what a start needs.
import { isNotFound, type FsDirectory } from "@render/core";

/** Null: there is none. "torn": the page stopped while it wrote this file, so before all else. */
export async function readRecord<T>(project: FsDirectory, file: string): Promise<T | "torn" | null> {
  let bytes: ArrayBuffer;
  try { bytes = await (await project.getFile(file)).readable(); } catch (e) { if (isNotFound(e)) return null; throw e; }
  try { return JSON.parse(new TextDecoder().decode(bytes)) as T; } catch { return "torn"; }
}

/** Null removes it. */
export async function writeRecord(project: FsDirectory, file: string, record: unknown): Promise<void> {
  if (record === null) return project.remove(file).catch((e: unknown) => { if (!isNotFound(e)) throw e; });
  const w = await (await project.getFile(file, { create: true })).writable();
  await w.write(JSON.stringify(record));
  await w.close();
}
