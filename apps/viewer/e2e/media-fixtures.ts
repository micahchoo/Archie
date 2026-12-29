import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

/** Serve the seed recording with real bytes and Range support so Chromium can seek it. `seconds` is its real length;
 *  "not told" is a recording of a second whose file does not say how long it is, as one that a browser made. */
export async function withRecording(page: Page, seconds: number | "not told" = 296): Promise<void> {
  const [body, type] = seconds === "not told"
    ? [await readFile(fileURLToPath(new URL("no-length-1s.webm", import.meta.url))), "audio/webm"] as const
    : [silence(seconds), "audio/wav"] as const;
  await page.route("https://archive.org/download/kryptogramm/**", (route) => {
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers()["range"] ?? "");
    if (!range) return route.fulfill({ status: 200, body, headers: { "content-type": type, "accept-ranges": "bytes", "content-length": String(body.length) } });
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : body.length - 1;
    const slice = body.subarray(start, end + 1);
    return route.fulfill({ status: 206, body: slice, headers: { "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${body.length}`, "content-length": String(slice.length) } });
  });
}

/** What the published exhibit says of the seed recording's length. `undefined`: nothing. */
export async function withPublishedLength(page: Page, seconds: number | undefined): Promise<void> {
  await page.route("**/published/voynich/manifest.json*", async (route) => {
    const manifest = await (await route.fetch()).json() as { items: { duration?: number; items: { items: { body: { duration?: number } }[] }[] }[] };
    const recordings = manifest.items.filter((canvas) => canvas.duration !== undefined);
    if (recordings.length !== 1) throw new Error(`${recordings.length} recordings in the exhibit, not 1`);
    for (const part of [recordings[0]!, recordings[0]!.items[0]!.items[0]!.body]) if (seconds === undefined) delete part.duration; else part.duration = seconds;
    return route.fulfill({ json: manifest });
  });
}

function silence(seconds: number): Buffer {
  const rate = 8000;
  const samples = rate * seconds;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + samples, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34); header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 0x80)]);
}
