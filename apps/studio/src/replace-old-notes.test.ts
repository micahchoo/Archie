// The working store reads back every page in an exhibit's history directory. A page of the outgoing
// library that stays behind would therefore show up as a note of the incoming one.
import { beforeEach, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId } from "@render/core";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { openExhibitAnnotationsDir } from "./store.js";

const h = vi.hoisted(() => ({ root: null as unknown as MemoryFilesystem }));
vi.mock("./resident-store.js", () => ({
  residentRootFs: async () => h.root,
  residentProjectAtRoot: () => false,
  residentProjectDir: async () => (await h.root.root()).getDirectory("archie-demo-project", { create: true }),
  residentExternallyChanged: async () => false,
  restampResident: async () => {},
}));

const alice = asClientId("alice");
const withNote = (value: string) => {
  const s = new AnnotationSession(alice);
  s.createNote({ target: "https://example.org/canvas/1", body: { type: "TextualBody", value } });
  return s;
};
const stored = async (slug: string) => (await AnnotationSession.load((await openExhibitAnnotationsDir(slug))!, alice)).notes()
  .map((n) => (n.body as { value: string }).value);

beforeEach(() => { h.root = new MemoryFilesystem(); });

it("a replaced library leaves no note behind, also under a slug that the old library no longer listed", async () => {
  for (const slug of ["listed", "unlisted"]) await withNote("old").save((await openExhibitAnnotationsDir(slug))!);
  const ctx = replaceCtx();
  ctx.lib.meta.exhibits = [{ id: "listed", slug: "listed", title: "Listed", objects: [] }] as never;

  const exhibit = (slug: string) => ({ id: slug, slug, title: slug, objects: [] });
  await createIngestFlows(ctx).replaceProjectFrom({
    library: { id: "lib", exhibits: [exhibit("listed"), exhibit("unlisted")] },
    logs: { listed: withNote("new").entries, unlisted: withNote("new").entries },
  } as never);

  expect(await stored("listed")).toEqual(["new"]);
  expect(await stored("unlisted")).toEqual(["new"]);
});
