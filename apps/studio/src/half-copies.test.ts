import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFilesystem } from "@render/core/node";
import { expect, it } from "vitest";
import { removeHalfCopies } from "./half-copies.js";

const ID = "01MB357CA1NCGKSRM7QK817MAT-";

it("removes the half copy of an app that was killed, and nothing that is written now, has another name, or came from somebody else", async () => {
  const at = mkdtempSync(join(tmpdir(), "archie-half-"));
  try {
    const library = await new NodeFilesystem(at).root();
    await removeHalfCopies(library); // an empty library
    const open = async (path: string) => {
      const parts = path.split("/"), file = parts.pop()!;
      let dir = library;
      for (const part of parts) dir = await dir.getDirectory(part, { create: true });
      return (await dir.getFile(file, { create: true })).writable();
    };
    const put = async (path: string) => { const w = await open(path); await w.write("x"); await w.close(); };
    for (const path of [`${ID}film.mp4`, `${ID}film.mp4.tmp-1`, `${ID}old.mp4.tmp-41`, `${ID}notes.tmp-old`, "holiday.mp4.tmp-3"]) await put(`exhibits/a/assets/${path}`);
    for (const path of [`exhibits/a/assets-thumb/${ID}film.webp.tmp-7`, "exhibits/a/annotations/index.json.tmp-2", "mine.tmp-3"]) await put(path);
    const now = await open(`exhibits/a/assets/${ID}new.mp4`);
    await now.write(new Blob(["half"])); // a Blob goes to the disk at once
    await removeHalfCopies(library);
    expect(readdirSync(join(at, "exhibits/a/assets")).sort()).toEqual([`${ID}film.mp4`, `${ID}new.mp4`, expect.stringMatching(/-new\.mp4\.tmp-\d+$/), `${ID}notes.tmp-old`, "holiday.mp4.tmp-3"]);
    await now.close();
    expect(readdirSync(join(at, "exhibits/a/assets")).sort()).toEqual([`${ID}film.mp4`, `${ID}new.mp4`, `${ID}notes.tmp-old`, "holiday.mp4.tmp-3"]);
    expect([readdirSync(join(at, "exhibits/a/assets-thumb")), readdirSync(join(at, "exhibits/a/annotations")), readdirSync(at).sort()]).toEqual([[], ["index.json.tmp-2"], ["exhibits", "mine.tmp-3"]]);
  } finally { rmSync(at, { recursive: true, force: true }); }
});
