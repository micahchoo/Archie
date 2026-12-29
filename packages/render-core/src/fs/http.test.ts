// HttpFilesystem targeted tests — the read-side guarantees the backend must re-establish
// (tauri-fs-seam discipline): absent-vs-failed classification (render-core-data-integrity #2),
// name containment on URL joins, capped reads, and the read-only refusals. The conformance-style
// read parity is covered separately (http.conformance.test.ts); this file pins the HTTP-specific
// seams, including composition with `fsJsonSource` — the real consumption path.

import { describe, it, expect, vi, afterEach } from "vitest";
import { HttpFilesystem, ReadOnlyFilesystemError } from "./http.js";
import { readText } from "./test-read.js";
import { fsJsonSource, FailedReadError } from "../publish/read.js";

const BASE = "https://host/published";

/** A stubbed fetch over a URL→Response-factory map (factories: a Response body reads once).
 *  Unrouted URLs 404, mirroring a static host. Records every requested URL. */
function stub(routes: Record<string, () => Response | Promise<Response>>): {
  fetchImpl: typeof fetch;
  requested: string[];
} {
  const requested: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    const make = routes[url];
    return make ? make() : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, requested };
}

describe("HttpFilesystem reads", () => {
  it("reads a nested file via lazy directory handles (one GET total)", async () => {
    const { fetchImpl, requested } = stub({ [`${BASE}/voynich/manifest.json`]: () => new Response("m") });
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    expect(await readText(fs, "voynich/manifest.json")).toBe("m");
    expect(requested).toEqual([`${BASE}/voynich/manifest.json`]); // no probe requests, exactly one GET
  });

  it("normalizes a base without a trailing slash (and keeps one with it)", async () => {
    const { fetchImpl, requested } = stub({ [`${BASE}/a.json`]: () => new Response("x") });
    expect(await readText(new HttpFilesystem(`${BASE}/`, { fetch: fetchImpl }), "a.json")).toBe("x");
    expect(requested).toEqual([`${BASE}/a.json`]);
  });
});

describe("HttpFilesystem base-URL join (query/fragment-carrying bases)", () => {
  it("joins segments into the PATH when the base carries a query — segments never land inside it", async () => {
    const { fetchImpl, requested } = stub({
      ["https://host/tree/exhibits.json?g=gen"]: () => new Response('{"ok":true}'),
    });
    const fs = new HttpFilesystem("https://host/tree?g=gen", { fetch: fetchImpl });
    expect(await readText(fs, "exhibits.json")).toBe('{"ok":true}');
    expect(requested).toEqual(["https://host/tree/exhibits.json?g=gen"]);
  });

  it("keeps a fragment as a suffix after the path (client-side only — the server never sees it)", async () => {
    const { fetchImpl, requested } = stub({
      ["https://host/tree/a.json#frag"]: () => new Response("x"),
    });
    const fs = new HttpFilesystem("https://host/tree#frag", { fetch: fetchImpl });
    expect(await readText(fs, "a.json")).toBe("x");
    expect(requested).toEqual(["https://host/tree/a.json#frag"]);
  });

  it("keeps both query and hash, in order, after the joined path", async () => {
    const { fetchImpl, requested } = stub({
      ["https://host/tree/a.json?g=gen#frag"]: () => new Response("x"),
    });
    const fs = new HttpFilesystem("https://host/tree?g=gen#frag", { fetch: fetchImpl });
    expect(await readText(fs, "a.json")).toBe("x");
    expect(requested).toEqual(["https://host/tree/a.json?g=gen#frag"]);
  });
});

describe("HttpFilesystem absent vs failed (data-integrity contract #2)", () => {
  it("404 → the seam's canonical no-such-file error (absent, NOT a FailedReadError)", async () => {
    const { fetchImpl } = stub({});
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    const err = await readText(fs, "missing.json").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/no such file: missing\.json/);
    expect(err).not.toBeInstanceOf(FailedReadError);
  });

  it("composes with fsJsonSource: 404 → getOptional null (absent)", async () => {
    const { fetchImpl } = stub({});
    const src = fsJsonSource(new HttpFilesystem(BASE, { fetch: fetchImpl }));
    expect(await src.getOptional("gone/readings.json")).toBeNull();
  });

  it("500 → FailedReadError (failed, NEVER absent), through getOptional too", async () => {
    const { fetchImpl } = stub({ [`${BASE}/broken.json`]: () => new Response("oops", { status: 500 }) });
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    await expect(readText(fs, "broken.json")).rejects.toBeInstanceOf(FailedReadError);
    const src = fsJsonSource(fs);
    await expect(src.getOptional("broken.json")).rejects.toBeInstanceOf(FailedReadError);
  });

  it("a network throw → FailedReadError carrying the path and cause", async () => {
    const boom = new TypeError("fetch failed");
    const fetchImpl = (async () => {
      throw boom;
    }) as unknown as typeof fetch;
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    const err = await readText(fs, "net.json").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FailedReadError);
    expect((err as FailedReadError).path).toBe("net.json");
    expect((err as FailedReadError).cause).toBe(boom);
  });

  it("torn JSON (200, unparsable body) via fsJsonSource.getOptional → FailedReadError, not null", async () => {
    const { fetchImpl } = stub({ [`${BASE}/torn.json`]: () => new Response('{"truncat') });
    const src = fsJsonSource(new HttpFilesystem(BASE, { fetch: fetchImpl }));
    await expect(src.getOptional("torn.json")).rejects.toBeInstanceOf(FailedReadError);
  });

  it("a torn body (arrayBuffer() fails mid-transfer) → FailedReadError", async () => {
    const res = {
      ok: true,
      status: 200,
      headers: new Headers(),
      arrayBuffer: async () => {
        throw new Error("aborted");
      },
    } as unknown as Response;
    const fetchImpl = (async () => res) as unknown as typeof fetch;
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    await expect(readText(fs, "cut.json")).rejects.toBeInstanceOf(FailedReadError);
  });
});

describe("HttpFilesystem asks once more for a file that was lost on the way", () => {
  afterEach(() => vi.restoreAllMocks());
  /** Each answer in turn, then the last one again. */
  const inTurn = (...answers: (() => Response | Promise<Response>)[]) => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return answers[Math.min(signals.length, answers.length) - 1]!();
    }) as unknown as typeof fetch;
    return { fs: new HttpFilesystem(BASE, { fetch: fetchImpl }), signals };
  };
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));
  /** A real response whose body ends with an error, as a browser reports a connection that broke. */
  const cutShort = () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('{"a')); },
    pull(c) { c.error(new TypeError("network error")); },
  }));
  const failure = (fs: HttpFilesystem) => readText(fs, "a.json").then(() => null, (e: unknown) => e);

  it.each([["the request", lost], ["the rest of the file", cutShort]])("reads the file when %s was lost once", async (_what, first) => {
    const { fs, signals } = inTurn(first, () => new Response("whole"));
    expect(await readText(fs, "a.json")).toBe("whole");
    expect(signals).toHaveLength(2);
  });

  it("has one deadline for both tries", async () => {
    const { fs, signals } = inTurn(lost, () => new Response("whole"));
    await readText(fs, "a.json");
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).toBe(signals[0]);
  });

  it.each([["the request", lost], ["the rest of the file", cutShort]])("says that it failed when %s is lost twice, and asks no third time", async (_what, always) => {
    const { fs, signals } = inTurn(always);
    const error = await failure(fs);
    expect(error).toBeInstanceOf(FailedReadError);
    expect((error as FailedReadError).cause).toBeInstanceOf(TypeError);
    expect(signals).toHaveLength(2);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["404", () => new Response("", { status: 404 })],
    ["500", () => new Response("", { status: 500 })],
    ["a time-out", () => Promise.reject(new DOMException("too long", "TimeoutError"))],
    ["a refusal of the page itself", () => Promise.reject(new Error("offline"))],
  ])("does not ask again after %s", async (_what, answer) => {
    const { fs, signals } = inTurn(answer);
    expect(await failure(fs)).toBeInstanceOf(Error);
    expect(signals).toHaveLength(1);
  });

  it("says that the read failed in a browser that has no AbortSignal.timeout", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { throw new TypeError("not a function"); });
    const { fs, signals } = inTurn(() => new Response("whole"));
    expect(await failure(fs)).toBeInstanceOf(FailedReadError);
    expect(signals).toHaveLength(0);
  });
});

describe("HttpFilesystem capped reads (SRC_MAX_BYTES posture)", () => {
  it("rejects on a declared content-length over the cap BEFORE reading the body", async () => {
    let bodyRead = false;
    const res = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": "999999" }),
      arrayBuffer: async () => {
        bodyRead = true;
        return new ArrayBuffer(0);
      },
    } as unknown as Response;
    const fs = new HttpFilesystem(BASE, { fetch: (async () => res) as unknown as typeof fetch, maxBytes: 8 });
    await expect(readText(fs, "big.json")).rejects.toBeInstanceOf(FailedReadError);
    expect(bodyRead).toBe(false); // fail-fast on the header, same as fetchArchieLibraryBytes
  });

  it("rejects on actual bytes over the cap even when the header lies small", async () => {
    const { fetchImpl } = stub({
      [`${BASE}/liar.json`]: () =>
        new Response("0123456789", { headers: { "content-length": "2" } }),
    });
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl, maxBytes: 8 });
    await expect(readText(fs, "liar.json")).rejects.toBeInstanceOf(FailedReadError);
  });

  it("passes a body at/under the cap", async () => {
    const { fetchImpl } = stub({ [`${BASE}/fits.json`]: () => new Response("12345678") });
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl, maxBytes: 8 });
    expect(await readText(fs, "fits.json")).toBe("12345678");
  });
});

describe("HttpFilesystem relative base (the viewer's OWN_TREE — '/published', import.meta.env.BASE_URL + 'published')", () => {
  // The base-join hardening must NOT require an absolute base: the viewer's hosted read path passes a
  // ROOT-RELATIVE base with no origin to parse against in an env-agnostic core. new URL('/published')
  // throws in Node AND browsers (no base argument) — the string-join path keeps relative bases working
  // while still splicing segments before any ?/# suffix (regression caught by the composition gate:
  // probe-staleness + gallery-view went 9-red on the first absolute-only implementation).
  it("reads through a root-relative base — segments join the path, no origin required", async () => {
    const { fetchImpl, requested } = stub({ "/published/exhibits.json": () => new Response('{"ok":true}') });
    const fs = new HttpFilesystem("/published", { fetch: fetchImpl });
    expect(await readText(fs, "exhibits.json")).toBe('{"ok":true}');
    expect(requested).toEqual(["/published/exhibits.json"]);
  });

  it("keeps a query on a relative base as a suffix AFTER the joined path", async () => {
    const { fetchImpl, requested } = stub({ "/published/exhibits.json?g=gen": () => new Response('{"ok":true}') });
    const fs = new HttpFilesystem("/published?g=gen", { fetch: fetchImpl });
    expect(await readText(fs, "exhibits.json")).toBe('{"ok":true}');
    expect(requested).toEqual(["/published/exhibits.json?g=gen"]);
  });
});

describe("HttpFilesystem fetch timeout (AbortSignal — a hung server must not hang the read)", () => {
  it("aborts a hung read after timeoutMs → FailedReadError (never a forever-hang)", async () => {
    const hung = (async (_input: unknown, init?: RequestInit) => {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    }) as unknown as typeof fetch;
    const fs = new HttpFilesystem(BASE, { fetch: hung, timeoutMs: 50 });
    const err = await readText(fs, "hang.json").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FailedReadError);
    expect((err as FailedReadError).path).toBe("hang.json");
    expect((err as FailedReadError).cause).toBeInstanceOf(Error); // the abort reason, not a raw string
  });

  it("timeoutMs: 0 attaches no signal (the documented escape hatch — no deadline)", async () => {
    let seenInit: RequestInit | undefined;
    const spy = (async (_input: unknown, init?: RequestInit) => {
      seenInit = init;
      return new Response("ok");
    }) as unknown as typeof fetch;
    const fs = new HttpFilesystem(BASE, { fetch: spy, timeoutMs: 0 });
    expect(await readText(fs, "no-deadline.json")).toBe("ok");
    expect(seenInit?.signal).toBeUndefined();
  });
});

describe("HttpFilesystem name containment (URL-join trust boundary)", () => {
  it("rejects traversal and separator-bearing segments WITHOUT issuing a request", async () => {
    const { fetchImpl, requested } = stub({});
    const root = await new HttpFilesystem(BASE, { fetch: fetchImpl }).root();
    for (const bad of ["..", ".", "", "a/b", "a\\b", "..\\up", "nul\0byte"]) {
      await expect(root.getFile(bad)).rejects.toThrow(/unsafe path segment/);
      await expect(root.getDirectory(bad)).rejects.toThrow(/unsafe path segment/);
    }
    expect(requested).toEqual([]);
  });

  it("percent-encodes segments so an encoded-traversal name stays a literal filename", async () => {
    const { fetchImpl, requested } = stub({
      [`${BASE}/sub%20dir/..%252Fup.json`]: () => new Response("contained"),
    });
    const fs = new HttpFilesystem(BASE, { fetch: fetchImpl });
    // "..%2Fup.json" is a hostile LITERAL name (not "..") — it must reach the wire double-encoded,
    // never as a path-affecting "../" once the server decodes it.
    expect(await readText(fs, ["sub dir", "..%2Fup.json"])).toBe("contained");
    expect(requested).toEqual([`${BASE}/sub%20dir/..%252Fup.json`]);
  });
});

describe("HttpFilesystem is read-only", () => {
  it("throws ReadOnlyFilesystemError from every mutating operation", async () => {
    const { fetchImpl, requested } = stub({});
    const root = await new HttpFilesystem(BASE, { fetch: fetchImpl }).root();
    await expect((await root.getFile("f.json")).writable()).rejects.toBeInstanceOf(ReadOnlyFilesystemError);
    await expect(root.getFile("f.json", { create: true })).rejects.toBeInstanceOf(ReadOnlyFilesystemError);
    await expect(root.getDirectory("d", { create: true })).rejects.toBeInstanceOf(ReadOnlyFilesystemError);
    await expect(root.remove("f.json")).rejects.toBeInstanceOf(ReadOnlyFilesystemError);
    expect(requested).toEqual([]); // refusals are local — nothing hits the network
  });

  it("entries() throws (unsupported) instead of yielding an empty listing", async () => {
    const { fetchImpl } = stub({});
    const root = await new HttpFilesystem(BASE, { fetch: fetchImpl }).root();
    await expect(
      (async () => {
        for await (const e of root.entries()) void e;
      })(),
    ).rejects.toThrow(/no directory listing/);
  });
});

// ---------------------------------------------------------------------------------------------------
// Default-fetch binding (.claude/rules/bound-fetch-defaults.md). Browsers brand-check fetch's
// receiver; Node's fetch does not, so a bare `fetch` default that gets cfg-stored and method-called
// passes every Node test and throws "Illegal invocation" in every browser (shipped-bundle outage,
// caught only by recipes/smoke.mjs, 2026-07-20). This stub re-imposes the browser's check under
// vitest: any receiver other than `globalThis`/`undefined` (i.e. an object-stored, method-called
// copy) throws exactly as Chromium does.
function installBrandCheckedFetch(routes: Record<string, () => Response>): void {
  const strict = function (this: unknown, input: string | URL | Request): Promise<Response> {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation (test brand check)");
    }
    const make = routes[String(input)];
    return Promise.resolve(make ? make() : new Response("not found", { status: 404 }));
  } as unknown as typeof fetch;
  vi.stubGlobal("fetch", strict);
}

describe("default fetch binding (bound-fetch-defaults.md)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the default fetch survives being cfg-stored and method-called (browser receiver brand check)", async () => {
    installBrandCheckedFetch({ [`${BASE}/exhibits.json`]: () => new Response('{"ok":true}') });
    const fs = new HttpFilesystem(BASE); // no opts.fetch — the defaulting seam under test
    expect(await readText(fs, "exhibits.json")).toBe('{"ok":true}');
  });
});
