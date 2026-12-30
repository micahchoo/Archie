// What the file of a picture was before Archie made it smaller. A person deletes their own file after what Archie says about it.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { AsAdded } from "../model/model.js";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";
import { libraryToWorking, workingToLibrary, type WorkingLibraryMeta } from "./working.js";

const scan: AsAdded = { width: 10000, height: 7000, type: "image/jpeg" }, photo: AsAdded = { width: 3000, height: 4000, type: "image/jpeg", kept: true };
const META = { exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [
  { id: "1", source: "/assets/1-scan.jpg", label: "Scan", width: 6000, height: 4200, asAdded: scan },
  { id: "2", source: "/assets/2-photo.jpg", label: "Photo", width: 3000, height: 4000, asAdded: photo },
  { id: "3", source: "/assets/3-turned.jpg", label: "Turned", width: 3000, height: 4000, originalName: "3-phone.jpg", asAdded: photo },
  { id: "4", source: "/assets/4-old.jpg", label: "Old", width: 6000, height: 4200 },
] }] } as WorkingLibraryMeta;
async function copy(opts: Partial<PublishOptions>) {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, workingToLibrary(META), () => [], { baseUrl: "https://y.example/", getAsset: async () => new Uint8Array([1]).buffer, ...opts } as PublishOptions);
  return libraryToWorking((await loadLibrary(fs)).library).exhibits[0]!.objects.map((o) => o.asAdded);
}

it("a save keeps it, and a copy for visitors does not have it", async () => {
  expect(await copy({ getOriginal: async () => new Uint8Array([2]).buffer })).toEqual([scan, photo, photo, undefined]);
  expect(await copy({ presentOnly: true })).toEqual([undefined, undefined, undefined, undefined]);
});

it("a copy without the originals does not say that it has the file of a turned photo", async () => {
  const { kept: _, ...gone } = photo;
  expect(await copy({})).toEqual([scan, photo, gone, undefined]);
  expect(await copy({ getOriginal: async () => null })).toEqual([scan, photo, gone, undefined]);
});
