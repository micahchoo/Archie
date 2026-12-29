// `reader-files.ts` for a test: a unit test has no server to fetch Studio's own files from, so they come from the disk.
// unit-test-setup.ts puts it in every test.
import { readFile } from "node:fs/promises";
import { oneFile } from "@render/archie-viewer/one-file";
import { readerFonts, singleFileFonts, type ViewerBundleFiles } from "@render/core";
import { names } from "virtual:archie-reader";

const at = (path: string) => new URL(path, import.meta.url);
const font = async (name: string): Promise<ArrayBuffer> => new Uint8Array(await readFile(at(`../public/fonts/${name}`))).buffer;

export const inlineFonts = (): Promise<string> => singleFileFonts(font);

const part = (name: string): Promise<string> => readFile(at(`../../../packages/archie-viewer/dist/${name}`), "utf8");
export const oneFileReader = async (): Promise<string> => oneFile((await import("@render/archie-viewer/single?raw")).default, part);

export const readerFiles = async (): Promise<ViewerBundleFiles> => new Map<string, string | ArrayBuffer>([
  ...await Promise.all(names.map(async (name) => [name, await part(name)] as const)),
  ...await readerFonts(font),
]);
