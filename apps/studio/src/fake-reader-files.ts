// `reader-files.ts` for a test: a unit test has no server to fetch Studio's own files from, so they come from the disk.
// unit-test-setup.ts puts it in every test.
import { readFile } from "node:fs/promises";
import { TREE_VIEWER_FONT, type ViewerBundleFiles } from "@render/core";
import { names } from "virtual:archie-reader";

const at = (path: string) => new URL(path, import.meta.url);

export const readerFont = async (): Promise<ArrayBuffer> => new Uint8Array(await readFile(at(`../public/fonts/${TREE_VIEWER_FONT}`))).buffer;

export const readerFiles = async (): Promise<ViewerBundleFiles> => new Map<string, string | ArrayBuffer>([
  ...await Promise.all(names.map(async (name) => [name, await readFile(at(`../../../packages/archie-viewer/dist/${name}`), "utf8")] as const)),
  [TREE_VIEWER_FONT, await readerFont()],
]);
