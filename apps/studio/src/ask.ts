import { isTauri } from "./tauri-fs.js";

/** A question with yes or no. The desktop app replaces `window.confirm` by a call of a command that its plugin does not
 *  have (tauri-plugin-dialog 2.7.1, init.ts), so there every such question failed. The plugin's own function works. */
export async function ask(question: string): Promise<boolean> {
  if (!isTauri()) return window.confirm(question);
  const { confirm } = await import("@tauri-apps/plugin-dialog");
  return confirm(question, { title: "Archie" });
}
