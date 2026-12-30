// The reader that a published site gets (../reader-files.ts), for Publish to copy and for Preview to run.
import { readerFonts, singleFileFonts, type ViewerBundleFiles } from "@render/core";
import { folder, names } from "virtual:archie-reader";
import { neededPart } from "./missing-part.svelte.js";

const own = (path: string) => new URL(import.meta.env.BASE_URL + path, document.baseURI).href;

async function read(path: string): Promise<Response> {
  const answer = await fetch(own(path));
  if (!answer.ok) throw new Error(`Studio's own file ${path} did not load (${answer.status})`);
  return answer;
}

const font = async (name: string): Promise<ArrayBuffer> => (await read(`fonts/${name}`)).arrayBuffer();
/** The fonts inside their declarations, for the one-file export. */
export const inlineFonts = (): Promise<string> => neededPart(singleFileFonts(font));

/** The reader as one script, for the one-file export. The libraries in it come from the files of the site's reader. */
export const oneFileReader = (): Promise<string> => neededPart(Promise.all([import("@render/archie-viewer/one-file"), import("@render/archie-viewer/single?raw")])
  .then(([{ oneFile }, bundle]) => oneFile(bundle.default, async (name) => (await read(folder + name)).text())));

/** Every file that goes into `_viewer/`. All of them or an error: a part that is missing fails in the visitor's hands. */
export async function readerFiles(): Promise<ViewerBundleFiles> {
  const scripts = Promise.all(names.map(async (name) => [name, await (await read(folder + name)).text()] as const));
  const [code, fonts] = await neededPart(Promise.all([scripts, readerFonts(font)]));
  return new Map<string, string | ArrayBuffer>([...code, ...fonts]);
}

/** Register `<archie-viewer>` in this page. */
export async function defineReader(): Promise<void> {
  await neededPart(import(/* @vite-ignore */ own(`${folder}archie-viewer.js`)));
}

const player = names.find((name) => name.startsWith("wavesurfer."));
/** The player of a recording for Studio's own editor. The reader has it as a file of its own, so Studio needs no second copy. */
export const waveSurfer = async (): Promise<typeof import("wavesurfer.js").default> => {
  const made: typeof import("wavesurfer.js") = await neededPart(import(/* @vite-ignore */ own(`${folder}${player}`)));
  return made.default;
};
