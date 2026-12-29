import { describe, it, expect } from "vitest";
import { buildLinkIndex, resolveLink, resolveViewerLink, validateLink, encodeLinkRef, parseLinkRef, rewriteArchieLinks, remapArchieRefs, type LinkTarget, type TimedLinkTarget } from "./link.js";
import { appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asObjectId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";

// Linkability resolution (CONTEXT linkability v1, locked frame). Intra-Library: a structured
// ref resolves to a published display URL (auto-updating if the path changes) and is
// publish-time validatable. Cross-Library: reuse the Q8 deep-link (#/a/<id>) — no new system.

const alice = asClientId("alice");
const n1 = appendNew([], { target: "https://lib.example/intro/canvas/o1", body: { type: "TextualBody", value: "n1" }, lastEditor: alice, modifiedAt: "t", now: 1 }).record;
const n2 = appendNew([], { target: { type: "SpecificResource", source: "https://lib.example/main/canvas/o1", selector: { type: "FragmentSelector", value: "xywh=pixel:1,2,3,4" } }, lastEditor: alice, modifiedAt: "t", now: 2 }).record;
const logs: Record<string, AnnotationLog> = { intro: [n1], main: [n2] };
const exhibits = ["intro", "main", "empty"].map((slug) => ({ id: asExhibitId(slug), slug, objects: [{ id: asObjectId("o1"), source: "https://img/a.jpg", label: "O1" }] }));
const index = () => buildLinkIndex(exhibits, (id) => logs[id] ?? []);

describe("buildLinkIndex — what a link can point at, by exhibit", () => {
  it("lists every exhibit, with its objects and the current version of each note", () => {
    const idx = index();
    expect([...idx.keys()]).toEqual(["intro", "main", "empty"]);
    expect([...idx.get("intro")!.notes.values()]).toEqual([n1]);
    expect([...idx.get("empty")!.objects]).toEqual(["o1"]);
    expect(idx.get("empty")!.notes.size).toBe(0);
  });
});

describe("resolveLink — structured ref -> published display URL (pinned grammar /{slug}/#/a/{id})", () => {
  it("resolves a note link", () => {
    const target: LinkTarget = { exhibitSlug: "main", noteLogicalId: n2.logicalId };
    expect(resolveLink(target, { baseUrl: "https://u.gh.io/lib/" })).toBe(`https://u.gh.io/lib/main/#/a/${n2.logicalId}`);
  });
  it("resolves a region link (xywh) and an exhibit-root link", () => {
    expect(resolveLink({ exhibitSlug: "main", noteLogicalId: n2.logicalId, xywh: "1,2,3,4" }, { baseUrl: "b/" })).toBe(`b/main/#/a/${n2.logicalId}?xywh=1,2,3,4`);
    expect(resolveLink({ exhibitSlug: "main" }, { baseUrl: "b/" })).toBe("b/main/");
  });
});

describe("resolveViewerLink — cite projection to the single-shell Viewer route (routeToHash-symmetric)", () => {
  it("projects a note to the slug-qualified viewer route the router consumes (NOT the dead per-page grammar)", () => {
    const t: LinkTarget = { exhibitSlug: "main", noteLogicalId: n2.logicalId };
    // Regression for the grammar bug: parseRoute reads `#/<slug>/a/<id>`; the old `{slug}/#/a/<id>` dropped the noteId.
    expect(resolveViewerLink(t, { viewerBase: "https://host/viewer/" })).toBe(`https://host/viewer/#/main/a/${n2.logicalId}`);
  });
  it("carries xywh through, and lands a section ref on its section", () => {
    expect(resolveViewerLink({ exhibitSlug: "main", noteLogicalId: n2.logicalId, xywh: "1,2,3,4" }, { viewerBase: "https://host/viewer/" })).toBe(`https://host/viewer/#/main/a/${n2.logicalId}?xywh=1,2,3,4`);
    expect(resolveViewerLink({ exhibitSlug: "main", rangeId: "sec-3" }, { viewerBase: "https://host/viewer/" })).toBe("https://host/viewer/#/main/s/sec-3");
    expect(resolveViewerLink({ exhibitSlug: "main" }, { viewerBase: "https://host/viewer/" })).toBe("https://host/viewer/#/main");
  });
  it("degrades to the durable static-archival anchor when no viewer is configured", () => {
    expect(resolveViewerLink({ exhibitSlug: "main", noteLogicalId: n2.logicalId }, { dataBase: "https://host/lib/" })).toBe(`https://host/lib/main/index.html#note-${n2.logicalId}`);
    expect(resolveViewerLink({ exhibitSlug: "main", rangeId: "sec-3" }, { dataBase: "https://host/lib/" })).toBe("https://host/lib/main/index.html#section-sec-3");
  });
});

describe("validateLink — publish-time target existence check", () => {
  it("passes for an existing note and fails for a missing one", () => {
    const idx = index();
    expect(validateLink({ exhibitSlug: "main", noteLogicalId: n2.logicalId }, idx)).toBe(true);
    expect(validateLink({ exhibitSlug: "main", noteLogicalId: n1.logicalId }, idx)).toBe(false); // n1 is in `intro`, not `main`
    expect(validateLink({ exhibitSlug: "ghost", noteLogicalId: n2.logicalId }, idx)).toBe(false);
  });
  it("an exhibit-root link is valid iff the library has the exhibit, with notes or without", () => {
    const idx = index();
    expect(validateLink({ exhibitSlug: "intro" }, idx)).toBe(true);
    expect(validateLink({ exhibitSlug: "empty" }, idx)).toBe(true);
    expect(validateLink({ exhibitSlug: "ghost" }, idx)).toBe(false);
  });
});

describe("encodeLinkRef / parseLinkRef — the in-body `archie:` structured ref (round-trip)", () => {
  const cases: LinkTarget[] = [
    { exhibitSlug: "bidar", noteLogicalId: n2.logicalId },
    { exhibitSlug: "bidar", noteLogicalId: n2.logicalId, xywh: "1,2,3,4" },
    { exhibitSlug: "bidar", rangeId: "sec-3" },
    { exhibitSlug: "bidar" },
  ];
  it.each(cases)("round-trips %o", (target) => {
    const uri = encodeLinkRef(target);
    expect(uri.startsWith("archie:")).toBe(true);
    expect(parseLinkRef(uri)).toEqual(target);
  });
  it("uses the pinned grammar (scheme + deep-link fragment)", () => {
    expect(encodeLinkRef({ exhibitSlug: "bidar", noteLogicalId: n2.logicalId })).toBe(`archie:bidar/#/a/${n2.logicalId}`);
    expect(encodeLinkRef({ exhibitSlug: "bidar", rangeId: "sec-3" })).toBe("archie:bidar/#/s/sec-3");
    expect(encodeLinkRef({ exhibitSlug: "bidar" })).toBe("archie:bidar/");
  });
  it("rejects non-archie and malformed refs", () => {
    expect(parseLinkRef("https://x/y")).toBeNull();
    expect(parseLinkRef("archie:/#/a/x")).toBeNull(); // empty slug
    expect(parseLinkRef("archie:bidar/#/s/")).toBeNull(); // empty range
    expect(parseLinkRef("archie:bidar/#/weird/x")).toBeNull(); // unknown fragment
  });
});

describe("rewriteArchieLinks — heads-page projection: resolve valid refs, degrade broken ones", () => {
  const idx = index();
  const opts = {
    resolve: (t: LinkTarget) => resolveLink(t, { baseUrl: "https://u.gh.io/lib/" }),
    validate: (t: LinkTarget) => validateLink(t, idx),
  };

  it("rewrites a valid in-body ref to its published display URL", () => {
    const md = `See [the hands](${encodeLinkRef({ exhibitSlug: "main", noteLogicalId: n2.logicalId })}) closely.`;
    const { md: out, broken } = rewriteArchieLinks(md, opts);
    expect(out).toBe(`See [the hands](https://u.gh.io/lib/main/#/a/${n2.logicalId}) closely.`);
    expect(broken).toEqual([]);
  });

  it("degrades a broken ref to plain text and reports it", () => {
    const dead = encodeLinkRef({ exhibitSlug: "main", noteLogicalId: n1.logicalId }); // n1 lives in `intro`, not `main`
    const { md: out, broken } = rewriteArchieLinks(`A [dead link](${dead}) here.`, opts);
    expect(out).toBe("A dead link here.");
    expect(broken).toEqual([{ exhibitSlug: "main", noteLogicalId: n1.logicalId }]);
  });

  it("leaves ordinary markdown links and bodies untouched", () => {
    const md = "Plain [external](https://example.com) and **bold**, no archie refs.";
    expect(rewriteArchieLinks(md, opts)).toEqual({ md, broken: [] });
  });

  it("rewrites multiple refs in one body", () => {
    const a = encodeLinkRef({ exhibitSlug: "main", noteLogicalId: n2.logicalId });
    const b = encodeLinkRef({ exhibitSlug: "intro" });
    const { md: out, broken } = rewriteArchieLinks(`[one](${a}) then [two](${b})`, opts);
    expect(out).toBe(`[one](https://u.gh.io/lib/main/#/a/${n2.logicalId}) then [two](https://u.gh.io/lib/intro/)`);
    expect(broken).toEqual([]);
  });
});

describe("remapArchieRefs — structural, non-destructive in-body ref rewrite (Archie-8c10)", () => {
  it("remaps only the object ref the mapper changes, keeping the archie: scheme (NOT a display URL)", () => {
    const md = `see [x](archie:sample/#/o/o2) and [y](archie:sample/#/o/o5)`;
    const out = remapArchieRefs(md, (t) => (t.objectId === "o2" ? { ...t, objectId: "ex-sample.o2" } : t));
    expect(out).toBe(`see [x](archie:sample/#/o/ex-sample.o2) and [y](archie:sample/#/o/o5)`);
  });

  it("leaves a ref the mapper returns unchanged byte-identical (no round-trip churn)", () => {
    const md = `a note cite [n](archie:main/#/a/L1) and a bare [e](archie:intro/)`;
    expect(remapArchieRefs(md, (t) => t)).toBe(md);
  });

  it("leaves a ref the mapper returns unchanged as it was written, also in a form that the encoder does not make", () => {
    const md = `[no slash](archie:intro) [time](archie:main/#/a/L1?t=10,20)`;
    expect(remapArchieRefs(md, (t) => t)).toBe(md);
  });

  it("keeps the region and the time of a ref that it remaps, unless the mapper changes the region", () => {
    const md = `[r](archie:main/#/a/L1?xywh=percent%3A1,2,3,4) [t](archie:main/#/a/L1?t=10,20) [both](archie:main/#/a/L1?xywh=1,2,3,4&t=5)`;
    expect(remapArchieRefs(md, (t) => ({ ...t, exhibitSlug: "copy" }))).toBe(md.replaceAll("archie:main/", "archie:copy/"));
    expect(remapArchieRefs("[r](archie:main/#/a/L1?xywh=1,2,3,4)", (t) => ({ ...t, xywh: "5,6,7,8" }))).toBe("[r](archie:main/#/a/L1?xywh=5,6,7,8)");
  });

  it("changes only the slug in the text of a link when only the slug changes, so there and back gives the same text", () => {
    const md = `[no slash](archie:letters) [slash](archie:letters/) [two](archie:letters//) [item](archie:letters#/o/letters) [note](archie:letters/#/a/L1?t=1,2&xywh=percent%3A1,2,3,4) [s](archie:letters/#/s/s1?x=1) [other](archie:main)`;
    const move = (from: string, to: string) => (text: string) => remapArchieRefs(text, (t) => (t.exhibitSlug === from ? { ...t, exhibitSlug: to } : t));
    const there = move("letters", "post")(md);
    expect(there).toBe(md.replaceAll("archie:letters", "archie:post"));
    expect(move("post", "letters")(there)).toBe(md);
  });

  it("leaves a MALFORMED archie: link untouched — a migration must never eat it", () => {
    // The link token IS matched by the grammar, but parseLinkRef rejects the slug (S5 hardening) → null.
    const md = `broken [b](archie:foo"bar/#/o/o2) here`;
    expect(parseLinkRef('archie:foo"bar/#/o/o2')).toBeNull();
    expect(remapArchieRefs(md, (t) => ({ ...t, objectId: "SHOULD-NOT-APPLY" }))).toBe(md);
  });

  it("degrades safely on empty / non-string input", () => {
    expect(remapArchieRefs("", (t) => t)).toBe("");
    expect(remapArchieRefs(undefined as unknown as string, (t) => t)).toBe("");
  });
});

describe("a link to a moment of a recording", () => {
  const md = "[then](archie:main/#/a/L1?t=10,20) [both](archie:main/#/a/L1?xywh=1,2,3,4&t=5)";
  it("keeps its time in what a visitor gets, with a region too", () => {
    const resolve = (t: TimedLinkTarget) => resolveViewerLink(t, { viewerBase: "viewer.html" });
    expect(rewriteArchieLinks(md, { resolve }).md).toBe("[then](viewer.html#/main/a/L1?t=10,20) [both](viewer.html#/main/a/L1?xywh=1,2,3,4&t=5)");
  });
  it("comes back to the author as it was written", () => {
    expect(rewriteArchieLinks(md, { resolve: encodeLinkRef }).md).toBe(md);
    expect(parseLinkRef("archie:main/#/a/L1?t=10,20")).toEqual({ exhibitSlug: "main", noteLogicalId: "L1", t: "10,20" });
  });
  it("leads to the note on a text page, which has no player", () => {
    expect(resolveViewerLink(parseLinkRef("archie:main/#/a/L1?t=10")!, { dataBase: "../" })).toBe("../main/index.html#note-L1");
  });
  it("can get another time", () => {
    expect(remapArchieRefs("[then](archie:main/#/a/L1?t=10)", (t) => ({ ...t, t: "12" }))).toBe("[then](archie:main/#/a/L1?t=12)");
  });
});

describe("parseLinkRef — slug hardening (security S5)", () => {
  it("rejects an exhibit slug with markup / attribute-injection characters", () => {
    expect(parseLinkRef('archie:foo"onmouseover="alert(1)/')).toBeNull();
    expect(parseLinkRef("archie:a b/")).toBeNull();
    expect(parseLinkRef("archie:<svg>/")).toBeNull();
  });
  it("still accepts a normal slug", () => {
    expect(parseLinkRef("archie:bidar/")).toEqual({ exhibitSlug: "bidar" });
  });
});
