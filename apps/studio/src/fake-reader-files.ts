// `reader-files.ts` for a test: a unit test has no server to fetch Studio's own files from, so they come from the disk.
// unit-test-setup.ts puts it in every test.
import { readFile } from "node:fs/promises";
import { readerFonts, singleFileFonts, type ViewerBundleFiles } from "@render/core";
import { names } from "virtual:archie-reader";

const at = (path: string) => new URL(path, import.meta.url);
const font = async (name: string): Promise<ArrayBuffer> => new Uint8Array(await readFile(at(`../public/fonts/${name}`))).buffer;

export const inlineFonts = (): Promise<string> => singleFileFonts(font);

export const readerFiles = async (): Promise<ViewerBundleFiles> => new Map<string, string | ArrayBuffer>([
  ...await Promise.all(names.map(async (name) => [name, await readFile(at(`../../../packages/archie-viewer/dist/${name}`), "utf8")] as const)),
  ...await readerFonts(font),
]);
