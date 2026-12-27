import { expect, type Page } from "@playwright/test";

/** Wait until `text` is in Studio's browser storage. Studio saves shortly after an edit, and on an
 *  unsaved library the status line keeps saying "Save to disk", so nothing on screen marks that save. */
export async function expectStored(page: Page, text: string): Promise<void> {
  await expect.poll(() => page.evaluate(async (wanted) => {
    async function holds(dir: any): Promise<boolean> {
      for await (const entry of dir.values()) {
        if (entry.kind === "directory") { if (await holds(entry)) return true; }
        else if (/\.jsonl?$/.test(entry.name)) {
          // A file can be replaced between the listing and the read. The next poll sees the new one.
          const body = await entry.getFile().then((f: File) => f.text()).catch(() => "");
          if (body.includes(wanted)) return true;
        }
      }
      return false;
    }
    return holds(await navigator.storage.getDirectory());
  }, text), { message: `"${text}" was never saved`, intervals: [100], timeout: 15_000 }).toBe(true);
}

/** Read Studio's storage, again if a save is replacing the files just then. An error that stays is thrown. */
export async function readStored<T>(read: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await read(); } catch (error) {
      if (tries === 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Titles and object labels in the stored library, for a wait on a removal: `expectStored` can only wait for
 *  text to arrive. */
export function storedExhibits(page: Page): Promise<{ title: string; objects: string[] }[]> {
  return readStored(() => page.evaluate(async () => {
    const store = await import("/studio/src/store.ts");
    const meta = await store.loadLibraryMeta();
    return meta.exhibits.map((e: any) => ({ title: e.title, objects: (e.objects ?? []).map((o: any) => o.label) }));
  }));
}
