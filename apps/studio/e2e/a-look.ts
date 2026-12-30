import type { Page } from "@playwright/test";

/** What a person does between two acts: look. A press at the same place, or of the same key, that comes without it is the
 *  rest of the press before, and does nothing (src/one-press.ts). */
export const aLook = (page: Page): Promise<void> => page.waitForTimeout(550);
