// The reader that a published site gets (../reader-files.ts), for Publish to copy and for Preview to run.
import { TREE_VIEWER_FONT, type ViewerBundleFiles } from "@render/core";
import { folder, names } from "virtual:archie-reader";

const own = (path: string) => new URL(import.meta.env.BASE_URL + path, document.baseURI).href;

async function read(path: string): Promise<Response> {
  const answer = await fetch(own(path));
  if (!answer.ok) throw new Error(`Studio's own file ${path} did not load (${answer.status})`);
  return answer;
}

export const readerFont = async (): Promise<ArrayBuffer> => (await read(`fonts/${TREE_VIEWER_FONT}`)).arrayBuffer();

/** Every file that goes into `_viewer/`. All of them or an error: a part that is missing fails in the visitor's hands. */
export async function readerFiles(): Promise<ViewerBundleFiles> {
  const [font, ...scripts] = await Promise.all([readerFont(), ...names.map(async (name) => (await read(folder + name)).text())]);
  return new Map<string, string | ArrayBuffer>([...scripts.map((text, i) => [names[i]!, text] as const), [TREE_VIEWER_FONT, font]]);
}

/** Register `<archie-viewer>` in this page. */
export async function defineReader(): Promise<void> {
  await import(/* @vite-ignore */ own(`${folder}archie-viewer.js`));
}
