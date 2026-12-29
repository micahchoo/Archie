// A folder to link, on a disk that a test can make slow: then a save into it does not end before the test says so.
import { expect, type Page } from "@playwright/test";

/** For addInitScript, or for evaluate in a page that is open. */
export function folderOnSlowDisk(): void {
  const dirs = FileSystemDirectoryHandle.prototype as any, files = FileSystemFileHandle.prototype as any, { createWritable } = files, { getDirectoryHandle } = dirs, own = new WeakSet();
  dirs.queryPermission = dirs.requestPermission = async () => "granted";
  (window as any).showDirectoryPicker = async () => { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("chosen", { create: true }); own.add(dir); return dir; };
  dirs.getDirectoryHandle = async function (...of: any[]) { const dir = await getDirectoryHandle.apply(this, of); if (own.has(this)) own.add(dir); return dir; };
  const { getFileHandle } = dirs;
  dirs.getFileHandle = async function (...of: any[]) { const file = await getFileHandle.apply(this, of); if (own.has(this)) own.add(file); return file; };
  // A slow disk: what is written in the folder waits while `slow` is there.
  files.createWritable = async function (...of: any[]) { if (own.has(this)) { while ((window as any).slow) { (window as any).held = true; await new Promise((r) => setTimeout(r, 50)); } } return createWritable.apply(this, of); };
}
export const slow = (page: Page, on: boolean) => page.evaluate((on) => { (window as any).slow = on; }, on);
/** A save into the folder has begun, and it waits. */
export const folderWaits = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).held), { timeout: 30_000 }).toBe(true);
