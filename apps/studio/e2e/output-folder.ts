import { mkdirSync } from "node:fs";
import { test } from "@playwright/test";

/** A new folder for the running test. Playwright empties the place where it is before each run, so nothing stays
 *  behind in the temp folder of the computer. */
export function outputFolder(name: string): string {
  const dir = test.info().outputPath(name);
  mkdirSync(dir, { recursive: true });
  return dir;
}
