import { afterEach, describe, expect, it, vi } from "vitest";
import { refusedByPage, watchPagePolicy, whyNotLoaded } from "./load-failure.js";

const page = new EventTarget();
watchPagePolicy(page);
const refuse = (effectiveDirective: string, blockedURI: string, disposition = "enforce") =>
  page.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective, blockedURI, disposition }));

describe("what the page's own policy keeps out", () => {
  it("is known for the files of a site, and for those of the library that is open", () => {
    refuse("connect-src", "https://files.test/a/lib.archie.zip");
    refuse("img-src", "blob");
    expect(refusedByPage("https://files.test/other.json", "connect-src")).toEqual({ directive: "connect-src", source: "https://files.test" });
    expect(refusedByPage("blob:https://page.test/1-2", "connect-src", "img-src")).toEqual({ directive: "img-src", source: "blob:" });
    expect(refusedByPage("blob:https://page.test/1-2", "media-src")).toBeNull();
    expect(refusedByPage("https://files.test/a.jpg", "img-src")).toBeNull();
    expect(refusedByPage("not an address", "img-src")).toBeNull();
  });
  it("is not what a policy only reports", () => {
    refuse("media-src", "https://sounds.test/a.mp3", "report");
    expect(refusedByPage("https://sounds.test/a.mp3", "media-src")).toBeNull();
  });
  it("is said with the line that allows it", () => {
    expect(whyNotLoaded("image", "blob:https://page.test/1-2", "img-src")).toMatch(/^The rules of this page don’t let this image load\..*Content-Security-Policy needs img-src blob:/);
    expect(whyNotLoaded("image", "https://other.test/a.jpg", "img-src")).toBeNull();
  });
});

describe("no network", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const network = (onLine: boolean) => vi.stubGlobal("navigator", { onLine });
  it("is said for what comes over it, before any other reason", () => {
    network(false);
    expect(whyNotLoaded("map", "https://tiles.test/1/2/3.png", "img-src")).toBe("You are not connected to the internet, so this map can’t be loaded. Connect, and try again.");
    expect(whyNotLoaded("image", "blob:https://page.test/1-2", "media-src")).toBeNull();
    expect(whyNotLoaded("image", "data:image/png;base64,AA")).toBeNull();
    for (const here of ["http://localhost:5173/a.png", "http://127.0.0.1/a.png", "http://tauri.localhost/a.png"]) expect(whyNotLoaded("image", here)).toBeNull();
  });
  it("is no reason when the browser believes that there is one: it knows only of the cable", () => {
    network(true);
    expect(whyNotLoaded("map", "https://tiles.test/1/2/3.png", "img-src")).toBeNull();
  });
});
