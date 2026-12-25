import { FsaFilesystem } from "../../packages/render-core/src/fs/fsa.ts";
import type { Filesystem } from "../../packages/render-core/src/fs/seam.ts";

/** Empty the OPFS root and return a filesystem over it. */
export async function freshOpfs(): Promise<Filesystem> {
  const root = await navigator.storage.getDirectory();
  for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
    await root.removeEntry(name, { recursive: true }).catch(() => {});
  }
  return new FsaFilesystem(root);
}
