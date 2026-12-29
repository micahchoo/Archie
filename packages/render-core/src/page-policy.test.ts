import { beforeEach, describe, expect, it } from "vitest";
import { refusedByPage, watchPagePolicy, whyNotLoaded } from "./page-policy.js";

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
