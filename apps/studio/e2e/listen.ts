import type { Page } from "@playwright/test";

/** All that a screen reader is told by a live region, from now on. */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const told: string[] = [], LIVE = "[role=status], [role=alert], [aria-live]", was = new WeakMap<Element, string>();
    const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const look = (tell: boolean) => { for (const el of document.querySelectorAll(LIVE)) { if (el.getAttribute("aria-live") === "off") continue; const now = words(el); if (tell && now && now !== (was.get(el) ?? "")) told.push(now); was.set(el, now); } };
    look(false);
    new MutationObserver(() => look(true)).observe(document, { subtree: true, childList: true, characterData: true });
    (window as unknown as { told: string[] }).told = told;
  });
  return () => page.evaluate(() => (window as unknown as { told: string[] }).told.splice(0));
}
