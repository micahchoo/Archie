// The desktop app asks Studio before its window closes (src-tauri/src/lib.rs). The answer comes when the last words are
// stored, and not half a second after the last key.
import { expect, test } from "@playwright/test";
import { createLocalArticle } from "./local-article.js";

test("the words of a section typed just before the window closes are stored when Studio lets it close", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  // The part of the app that the page talks to. The page itself stays a page in a browser, with the browser's storage.
  await page.route(/tauri-apps_api_core/, (route) => route.fulfill({ contentType: "text/javascript", body: "export const invoke = (command) => window.toTheApp(command);" }));
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await page.getByRole("link", { name: /^Narrative/ }).or(page.getByRole("button", { name: /^Narrative/ })).first().click();
  const text = page.locator("[data-section-id] [contenteditable]").first();
  await text.click();
  await page.keyboard.type("The wheel turned until 1911");
  const stored = await page.evaluate(() => new Promise<string>((done) => {
    (window as any).toTheApp = async (command: string) => {
      const root = await navigator.storage.getDirectory(); let found: string[] = [];
      const walk = async (dir: any): Promise<void> => { for await (const e of dir.values()) if (e.kind === "directory") await walk(e); else if (e.name === "library.json") found.push(await (await e.getFile()).text()); };
      // The app can remove a file of its own during the walk, and that ends the list of its folder: then once more.
      for (let tries = 0; ; tries++) try { found = []; await walk(root); break; } catch (e) { if (tries === 20) throw e; }
      done(command + found.join());
    };
    window.dispatchEvent(new CustomEvent("archie:close", { cancelable: true }));
  }));
  expect(stored).toMatch(/^close_now/);
  expect(stored).toContain("The wheel turned until 1911");
});
