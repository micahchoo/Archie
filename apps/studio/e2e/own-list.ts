import type { Page } from "@playwright/test";

/** A test that changes files in a saved folder stands for another Archie. That one also writes their sizes in its list, and
 *  without them the folder looks like a copy of which only a part has come. */
export const listAsWritten = (page: Page, folder: string): Promise<void> => page.evaluate(async (folder) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  const file = async (path: string) => {
    const names = path.split("/"), last = names.pop()!;
    let dir = root;
    for (const name of names) dir = await dir.getDirectoryHandle(name);
    return dir.getFileHandle(last);
  };
  const list = JSON.parse(await (await (await file("archie-files.json")).getFile()).text());
  for (const path of Object.keys(list.files)) list.files[path] = (await (await file(path)).getFile()).size;
  const w = await (await file("archie-files.json")).createWritable();
  await w.write(JSON.stringify(list));
  await w.close();
}, folder);
