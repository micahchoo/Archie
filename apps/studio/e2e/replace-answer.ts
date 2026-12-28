import type { Page } from "@playwright/test";

/** The question before another library takes the place of the author's own. */
export const replaceQuestion = (page: Page) => page.getByRole("alertdialog", { name: /^Replace / });

/** Answer it: the other library may take its place. */
export const answerReplace = (page: Page) => replaceQuestion(page).getByRole("button", { name: "Replace", exact: true }).click();
