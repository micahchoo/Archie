// A site that got original photos from an earlier Archie: the next publish takes them off, and says so before the press.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { asExhibitId, asLibraryId, asObjectId, type Library } from "@render/core";
import BeforePublish from "./BeforePublish.svelte";
import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";

const exhibit = (slug: string, title: string, originalName?: string): Library["exhibits"][number] => ({
  id: asExhibitId(slug), slug, title, objects: [{ id: asObjectId(`${slug}-1`), source: "/assets/a.png", label: "A", width: 1, height: 1, ...(originalName ? { originalName } : {}) }],
});
const library: Library = { id: asLibraryId("l"), title: "L", exhibits: [exhibit("letters", "Family letters", "phone.heic"), exhibit("maps", "Maps", "scan.tif"), exhibit("plain", "Plain")] };
const target = { owner: "me", repo: "site", token: "t" };
const TOP = ["index.html", "letters", "maps", "plain"].map((path) => ({ path, type: path.includes(".") ? "blob" : "tree" }));
/** GitHub with these folders on the branch. */
const online = (folders: Record<string, string[] | number>) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const at = decodeURIComponent(url.split("/git/trees/")[1]!);
    asked.push(at);
    const there = at === "gh-pages" ? TOP : folders[at] ?? 404;
    return typeof there === "number" ? new Response("{}", { status: there }) : Response.json({ tree: at === "gh-pages" ? there : (there as string[]).map((path) => ({ path, type: "tree" })) });
  });
  return asked;
};
const goes = () => createPublishFlows(publishDeps(() => library)).whatGoes(target);
afterEach(() => vi.unstubAllGlobals());

it("names the exhibits whose original photos go, in the words of the screen", async () => {
  const asked = online({ "gh-pages:letters": ["assets", "assets-original"], "gh-pages:maps": ["assets"] });
  const going = await goes();
  expect(going).toEqual([{ name: "letters/assets-original", folder: true, originalsOf: "Family letters" }]);
  expect(asked).toEqual(["gh-pages", "gh-pages:letters", "gh-pages:maps"]); // nothing for an exhibit without originals
  const { body } = render(BeforePublish, { props: { url: "https://me.github.io/site/", probe: null, tier: "archival", exhibitCount: 3, going, onselecttier: () => {} } });
  const said = body.replace(/<!--.*?-->|<[^>]+>/g, "").replace(/\s+/g, " ");
  expect(said).toContain("The original photos of “Family letters”. An earlier Archie put them there, and no page showed them. Your library keeps them.");
  expect(said).not.toContain("assets-original");
});

it("says nothing of originals when the site has none, and does not guess when GitHub gives no answer", async () => {
  online({ "gh-pages:maps": ["assets"] });
  expect(await goes()).toEqual([]);
  online({ "gh-pages:letters": 500 });
  await expect(goes()).rejects.toThrow("500");
});
