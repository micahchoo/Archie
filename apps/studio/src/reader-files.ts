// The reader that a published site gets (../reader-files.ts), for Publish to copy and for Preview to run.
import { TREE_VIEWER_FONT, type ViewerBundleFiles } from "@render/core";
import { folder, names } from "virtual:archie-reader";
import { neededPart } from "./missing-part.svelte.js";

const own = (path: string) => new URL(import.meta.env.BASE_URL + path, document.baseURI).href;

async function read(path: string): Promise<Response> {
  const answer = await fetch(own(path));
  if (!answer.ok) throw new Error(`Studio's own file ${path} did not load (${answer.status})`);
  return answer;
}

const font = async (): Promise<ArrayBuffer> => (await read(`fonts/${TREE_VIEWER_FONT}`)).arrayBuffer();
export const readerFont = (): Promise<ArrayBuffer> => neededPart(font());

/** Every file that goes into `_viewer/`. All of them or an error: a part that is missing fails in the visitor's hands. */
export async function readerFiles(): Promise<ViewerBundleFiles> {
  const files = [...names.map(async (name) => [name, await (await read(folder + name)).text()] as const), font().then((bytes) => [TREE_VIEWER_FONT, bytes] as const)];
  return new Map<string, string | ArrayBuffer>(await neededPart(Promise.all(files)));
}

/** Register `<archie-viewer>` in this page. */
export async function defineReader(): Promise<void> {
  await neededPart(import(/* @vite-ignore */ own(`${folder}archie-viewer.js`)));
}
