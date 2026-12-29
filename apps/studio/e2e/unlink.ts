import type { Page } from "@playwright/test";

/** Take the library off its saved copy without a click, as if this browser had never saved it. Reload after it. */
export const unlink = (page: Page): Promise<void> => page.evaluate(async () => {
  localStorage.removeItem("archie.activeBinding.v1");
  const root = await navigator.storage.getDirectory();
  for await (const entry of (root as any).values()) {
    if (entry.kind === "directory") await entry.removeEntry(".linked-copy.json").catch(() => {}); // only the open library has it
  }
});
