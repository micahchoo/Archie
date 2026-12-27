import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountEmbed } from "./offline.js";

// HANDOFF: this test reads the zip that apps/studio/e2e/loop.spec.ts saves, so that spec must
// run first on the same machine. CI's e2e-viewer job does that (.github/workflows/checks.yml). A copy left in the temporary
// folder by an earlier local run also makes it pass: set ARCHIE_FLOW014_ZIP, for both suites, to a path
// of this run's own.
test("FLOW-014 opens the exact ZIP exported by Studio and shows its authored note", async ({ page }) => {
  const zipPath = process.env.ARCHIE_FLOW014_ZIP || join(tmpdir(), "archie-flow014-exported.archie.zip");
  const entries = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).trim().split("\n");
  let note = "";
  for (const entry of entries.filter((x) => x.endsWith("annotations.json"))) {
    const body = execFileSync("unzip", ["-p", zipPath, entry], { encoding: "utf8" });
    const match = body.match(/E2E publish note [^"\\]+/);
    if (match) { note = match[0]; break; }
  }
  expect(note, "Studio export contains an authored note").not.toBe("");

  const viewer = await mountEmbed(page);
  await viewer.evaluate(async (el, bytes) => {
    await (el as HTMLElement & { openFile(file: File): Promise<void> }).openFile(
      new File([new Uint8Array(bytes as number[])], "studio-export.archie.zip"),
    );
  }, Array.from(readFileSync(zipPath)));
  await expect(viewer.locator(".intro h1")).toBeVisible({ timeout: 30_000 });
  // The card, not its title: a cover that does not load shows the title as well.
  await viewer.getByRole("button", { name: "The Rosettes (copy)" }).click();
  await expect(viewer.getByRole("button", { name: /Cosmological/ })).toBeVisible({ timeout: 30_000 });
  await viewer.getByRole("button", { name: /Cosmological/ }).click();
  await expect(viewer).toContainText(note, { timeout: 30_000 });
});
