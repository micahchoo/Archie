// buildSingleFileHtml — the self-contained export document (archie-linkability Q-3).
//
// The assertions that matter are the ones about what the file must NEVER do, because a file:// page
// cannot fetch anything: no relative fetch, no module script, no sibling asset reference. A test that
// only checked "the bundle is in there" would pass a document that still tried to load its library
// over the network and failed silently in the one environment this feature exists for.
import { describe, it, expect } from "vitest";
import { toBase64 } from "@render/core";
import { buildSingleFileHtml } from "./single-file-export.js";

const bundle = 'console.log("viewer bundle");';
const font = new Uint8Array([0x77, 0x4f, 0x46, 0x32]); // "wOF2"
const libraryBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]); // "PK\x03\x04" + filler

describe("buildSingleFileHtml", () => {
  it("inlines the bundle and the library — nothing is fetched at run time", () => {
    const html = buildSingleFileHtml({ font, bundle, libraryBytes, title: "Field Notes" });
    expect(html).toContain('console.log("viewer bundle")');
    expect(html).toContain(toBase64(libraryBytes));
    expect(html).toContain(`url(data:font/woff2;base64,${toBase64(font)})`);
    // No relative fetch/XHR/src of a sibling file: every one of these is refused from file://.
    expect(html).not.toMatch(/fetch\(["']\.\//);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/type=["']module["']/i);
  });

  it("round-trips the library bytes through the base64 payload", () => {
    const html = buildSingleFileHtml({ font, bundle, libraryBytes });
    const payload = /type="application\/vnd\.archie\.library\+base64">([^<]*)</.exec(html)?.[1] ?? "";
    const bin = atob(payload.trim());
    expect(Uint8Array.from(bin, (c) => c.charCodeAt(0))).toEqual(libraryBytes);
  });

  it("holds a large library in parts that together are its bytes", () => {
    const large = new Uint8Array(3 * 1024 * 1024 + 1).map((_, i) => i % 251);
    const html = buildSingleFileHtml({ font, bundle, libraryBytes: large });
    const parts = [...html.matchAll(/type="application\/vnd\.archie\.library\+base64">([^<]*)</g)].map((m) => Buffer.from(m[1]!, "base64"));
    expect(parts.map((part) => part.length)).toEqual([3 * 1024 * 1024, 1]);
    expect(Buffer.concat(parts).equals(large)).toBe(true);
  });

  it("neutralizes </script> inside the bundle so the document cannot truncate", () => {
    // The HTML tokenizer ends a <script> at the first `</script` in raw text — it does not parse JS
    // string literals. Minified code carrying that sequence would cut the document mid-bundle.
    const html = buildSingleFileHtml({ font, bundle: 'var s = "</script>";', libraryBytes });
    expect(html).toContain(String.raw`var s = "<\/script>";`);
    // Exactly four closing script tags: the first words, payload, bundle, boot — none smuggled in by the bundle text.
    expect(html.match(/<\/script>/g)).toHaveLength(4);
  });

  it("escapes the title rather than injecting it", () => {
    const html = buildSingleFileHtml({ font, bundle, libraryBytes, title: '<img src=x onerror="alert(1)">' });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("falls back to a neutral title rather than an empty <title>", () => {
    expect(buildSingleFileHtml({ font, bundle, libraryBytes, title: "   " })).toContain("<title>Archie library</title>");
    expect(buildSingleFileHtml({ font, bundle, libraryBytes })).toContain("<title>Archie library</title>");
  });

  it("surfaces a boot failure instead of leaving the reader looking merely empty", () => {
    // Without this the element sits on its drop zone, which reads as "empty library" rather than
    // "this file is broken" — the same absent-vs-failed distinction render-core-data-integrity draws.
    expect(buildSingleFileHtml({ font, bundle, libraryBytes })).toContain("This archive couldn't be opened");
  });
});

// The export has a limit that REFUSES, where the zip's guards warn. SINGLE_FILE_MAX_BYTES of publish-flows.svelte.ts says why.
describe("the deposit copy's size — the basis of the cap", () => {
  it("the document grows ~1.35x the library — the number the cap is set against", () => {
    // 4 bytes → 8 base64 chars is the format's floor; at scale the ratio is 4/3 plus the wrapper.
    const html = buildSingleFileHtml({ font, bundle: "", libraryBytes: new Uint8Array(3000) });
    const payload = /base64">([^<]*)</.exec(html)?.[1] ?? "";
    expect(payload.length).toBe(4000); // 3000 bytes → 4000 chars, exactly 4/3
  });
});
