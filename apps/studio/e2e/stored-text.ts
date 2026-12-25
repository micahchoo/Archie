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
  }, text), { message: `"${text}" was never saved`, timeout: 15_000 }).toBe(true);
}
