// The last good list: a copy of library.json, made once per start. The list is one file that every save writes again, so
// a power cut can empty it, and then nothing else says which notes and pictures are an exhibit. Only a person opens the
// copy (damaged-list.ts). It is no place to keep what was deleted: store.ts LAST_LIST.
//
// Not on the desktop. There a save replaces the file in one step, and the folder is the person's: a sync program would
// carry the copy to another computer, where it could name what was deleted here.
import { isBundledExample } from "@render/core";
import { residentProjectDir } from "./resident-store.js";
import { holdSaves, mayPersist } from "./save-queue.svelte.js";
import { LAST_LIST, listIn, readLibraryText, writeLibraryText } from "./store.js";
import { isTauri } from "./tauri-fs.js";

/** Call it once per start, when the page is idle. It stops nothing: when the device is full, an older copy stays. */
export async function keepLastList(): Promise<void> {
  if (isTauri()) return;
  await holdSaves(["library-meta"], async () => {
    if (!mayPersist()) return;
    const project = await residentProjectDir(false);
    const text = project && await readLibraryText(project);
    // With examples only there is nothing to lose, and a first visit leaves nothing.
    if (!text || !listIn(text)?.exhibits.some((e) => !isBundledExample(e))) return;
    if (await readLibraryText(project, LAST_LIST) !== text) await writeLibraryText(project, text, LAST_LIST);
  });
}
