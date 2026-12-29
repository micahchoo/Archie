// Issue 22 / docs/state/TABS.md — cross-tab single-writer. The Web Locks path is exercised against the REAL
// navigator.locks (Node implements it, process-scoped — so two createWriterLock instances on the same id
// contend exactly like two tabs). The BroadcastChannel fallback is exercised with an in-memory bus.
import { describe, it, expect, beforeEach } from "vitest";
import { createWriterLock } from "./writer-lock.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));

// Archie-198c: the display-name payload reads `archie.displayName.v1` from `localStorage` lazily at
// send time. `localStorage` isn't a Node global (vitest environment: "node"), so stub it.
const identityStore = stubLocalStorage();
const DISPLAY_NAME_KEY = "archie.displayName.v1";
beforeEach(() => { identityStore.clear(); });

/** An in-memory BroadcastChannel bus so two fallback "tabs" can talk without a browser. */
function makeBus() {
  const chans = new Set<{ onmessage: ((e: { data: unknown }) => void) | null }>();
  return (_name: string) => {
    const c = {
      onmessage: null as ((e: { data: unknown }) => void) | null,
      postMessage(msg: unknown) { for (const o of chans) if (o !== c && o.onmessage) o.onmessage({ data: msg }); },
      close() { chans.delete(c); },
    };
    chans.add(c);
    return c;
  };
}

describe("writer-lock — Web Locks path (real navigator.locks)", () => {
  it("first tab is the writer, a second tab is read-only", async () => {
    const id = `lib-${Math.random()}`;
    const a = createWriterLock(id);
    const b = createWriterLock(id);
    try {
      a.claim(); await settle();
      expect(a.canWrite).toBe(true);
      expect(a.otherTabActive).toBe(false);

      b.claim(); await settle();
      expect(b.canWrite).toBe(false); // read-only — a holds the lock
      expect(b.otherTabActive).toBe(true);
    } finally { a.release(); b.release(); await settle(); }
  });

  it("a tab that is alone with its store writes, whatever other tabs hold", async () => {
    const id = `lib-${Math.random()}`;
    const a = createWriterLock(id), b = createWriterLock(id);
    try {
      await a.claim();
      await b.claim({ steal: true, alone: true });
      expect([a.canWrite, b.canWrite, a.otherTabActive, b.otherTabActive]).toEqual([true, true, false, false]);
    } finally { a.release(); b.release(); await settle(); }
  });

  it("claiming with steal takes the role, and tells the tab that had it once", async () => {
    const id = `lib-${Math.random()}`;
    let demoted = 0;
    const a = createWriterLock(id, { onDemoted: () => { demoted += 1; } });
    const b = createWriterLock(id);
    try {
      await a.claim();
      await b.claim({ steal: true }); await settle();
      expect([b.canWrite, a.canWrite, a.otherTabActive]).toEqual([true, false, true]);
      expect(demoted).toBe(1);
    } finally { a.release(); b.release(); await settle(); }
  });

  it("when the writer closes, one reader is promoted: it holds the role and still may not write", async () => {
    const id = `lib-${Math.random()}`;
    const promoted: string[] = [];
    const a = createWriterLock(id);
    const b = createWriterLock(id, { onPromoted: () => promoted.push("b") });
    const c = createWriterLock(id, { onPromoted: () => promoted.push("c") });
    const next = createWriterLock(id);
    try {
      await a.claim(); await b.claim(); await c.claim(); await settle();
      a.release(); await settle();
      expect(promoted).toEqual(["b"]);
      expect([b.promoted, b.canWrite, b.otherTabActive]).toEqual([true, false, true]); // its copy is old
      // The other reader takes over instead, so the role is not on offer in b any more.
      await next.claim({ steal: true }); await settle();
      expect([b.promoted, b.canWrite, next.canWrite]).toEqual([false, false, true]);
    } finally { for (const t of [a, b, c, next]) t.release(); await settle(); }
  });
});

describe("writer-lock — BroadcastChannel fallback (no Web Locks)", () => {
  it("first tab writes after the claim window, a second becomes read-only, take-over flips them", async () => {
    const makeChannel = makeBus();
    const a = createWriterLock("x", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    let b = createWriterLock("x", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    try {
      a.claim();
      await settle(25); // nobody answered "who" → a becomes writer + heartbeats
      expect(a.usingFallback).toBe(true);
      expect(a.canWrite).toBe(true);

      b.claim();
      await settle(5); // a answers "held" synchronously on the bus → b is a reader
      expect(b.canWrite).toBe(false);
      expect(b.otherTabActive).toBe(true);

      b.release(); // the page reloads
      b = createWriterLock("x", { locks: null, makeChannel, fallbackIntervalMs: 10 });
      await b.claim({ steal: true });
      expect(b.canWrite).toBe(true);
      expect(a.canWrite).toBe(false); // a saw the takeover broadcast
    } finally { a.release(); b.release(); await settle(); }
  });
});

it("without Web Locks, a writer that answers too late still wins, and only the tab that asked steps back", async () => {
  const sent: { t: string; from: string }[] = [];
  const channel = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: (m: unknown) => { sent.push(m as { t: string; from: string }); }, close: () => {} };
  const tab = createWriterLock("x", { locks: null, makeChannel: () => channel, fallbackIntervalMs: 5 });
  try {
    await tab.claim(); // nobody answered in time
    expect(tab.canWrite).toBe(true);
    channel.onmessage!({ data: { t: "held", from: "other", to: "a third tab" } });
    expect(tab.canWrite).toBe(true);
    channel.onmessage!({ data: { t: "held", from: "other", to: sent[0]!.from } });
    expect([tab.canWrite, tab.otherTabActive]).toEqual([false, true]);
  } finally { tab.release(); }
});

describe("writer-lock — display name in the payload (Archie-198c)", () => {
  it("Web Locks path: a reader learns the writer's name via the presence channel", async () => {
    const id = `lib-${Math.random()}`;
    identityStore.set(DISPLAY_NAME_KEY, "Meera");
    const a = createWriterLock(id, { fallbackIntervalMs: 10 });
    const b = createWriterLock(id, { fallbackIntervalMs: 10 });
    try {
      a.claim(); await settle();
      b.claim(); await settle(30);
      expect(b.otherTabActive).toBe(true);
      expect(b.otherName).toBe("Meera");
    } finally { a.release(); b.release(); await settle(); }
  });

  it("Web Locks path: blank/absent name → otherName is null (impersonal-copy fallback)", async () => {
    const id = `lib-${Math.random()}`;
    identityStore.set(DISPLAY_NAME_KEY, "   "); // blank after trim, same as "never named" semantics
    const a = createWriterLock(id, { fallbackIntervalMs: 10 });
    const b = createWriterLock(id, { fallbackIntervalMs: 10 });
    try {
      a.claim(); await settle();
      b.claim(); await settle(30);
      expect(b.otherTabActive).toBe(true);
      expect(b.otherName).toBeNull();
    } finally { a.release(); b.release(); await settle(); }
  });

  it("Web Locks path: a rename reaches the reader on the next heartbeat, no reload needed", async () => {
    const id = `lib-${Math.random()}`;
    identityStore.set(DISPLAY_NAME_KEY, "Alex");
    const a = createWriterLock(id, { fallbackIntervalMs: 10 });
    const b = createWriterLock(id, { fallbackIntervalMs: 10 });
    try {
      a.claim(); await settle();
      b.claim(); await settle(30);
      expect(b.otherName).toBe("Alex");

      identityStore.set(DISPLAY_NAME_KEY, "Alexandra"); // simulates a Library Details edit, same tab `a`
      await settle(30); // next presence heartbeat picks it up — proves the read is lazy, not captured once
      expect(b.otherName).toBe("Alexandra");
    } finally { a.release(); b.release(); await settle(); }
  });

  it("BroadcastChannel fallback: heartbeats carry the writer's name", async () => {
    const makeChannel = makeBus();
    identityStore.set(DISPLAY_NAME_KEY, "Sam");
    const a = createWriterLock("fallback-name-1", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    const b = createWriterLock("fallback-name-1", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    try {
      a.claim();
      await settle(25);
      b.claim();
      await settle(5);
      expect(b.otherTabActive).toBe(true);
      expect(b.otherName).toBe("Sam");
    } finally { a.release(); b.release(); await settle(); }
  });

  it("BroadcastChannel fallback: absent name → otherName is null", async () => {
    const makeChannel = makeBus();
    const a = createWriterLock("fallback-name-2", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    const b = createWriterLock("fallback-name-2", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    try {
      a.claim();
      await settle(25);
      b.claim();
      await settle(5);
      expect(b.otherTabActive).toBe(true);
      expect(b.otherName).toBeNull();
    } finally { a.release(); b.release(); await settle(); }
  });

  it("BroadcastChannel fallback: take-over carries the taker's name to the former writer", async () => {
    const makeChannel = makeBus();
    identityStore.set(DISPLAY_NAME_KEY, "Sam");
    const a = createWriterLock("fallback-name-3", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    const b = createWriterLock("fallback-name-3", { locks: null, makeChannel, fallbackIntervalMs: 10 });
    try {
      a.claim(); await settle(25); // a writes as "Sam"
      identityStore.set(DISPLAY_NAME_KEY, "Priya"); // b names itself before taking over
      await b.claim({ steal: true });
      expect(a.canWrite).toBe(false);
      expect(a.otherTabActive).toBe(true);
      expect(a.otherName).toBe("Priya"); // the former writer now sees the taker's name
    } finally { a.release(); b.release(); await settle(); }
  });

  it("name is capped defensively at 60 chars", async () => {
    const id = `lib-${Math.random()}`;
    identityStore.set(DISPLAY_NAME_KEY, "x".repeat(500));
    const a = createWriterLock(id, { fallbackIntervalMs: 10 });
    const b = createWriterLock(id, { fallbackIntervalMs: 10 });
    try {
      a.claim(); await settle();
      b.claim(); await settle(30);
      expect(b.otherName).not.toBeNull();
      expect(b.otherName?.length).toBe(60);
    } finally { a.release(); b.release(); await settle(); }
  });
});
