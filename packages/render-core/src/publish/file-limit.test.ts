import { describe, it, expect } from "vitest";
import { assertGitHubAcceptsFiles, GITHUB_MAX_FILE_BYTES, GitHubPublishError } from "./ghpages.js";

describe("assertGitHubAcceptsFiles", () => {
  // Four base64 characters carry three bytes.
  const media = (bytes: number) => ({ base64: "A".repeat(Math.ceil(bytes / 3) * 4) });

  it("accepts a file at the limit", () => {
    const limit = 30;
    expect(() => assertGitHubAcceptsFiles({ "x/assets/a.mp4": media(30), "i.json": { text: "{}" } }, limit)).not.toThrow();
  });

  it("names the file GitHub would reject, before anything is uploaded", () => {
    expect(() => assertGitHubAcceptsFiles({ "x/assets/a.mp4": media(33) }, 30)).toThrow(GitHubPublishError);
    expect(() => assertGitHubAcceptsFiles({ "x/assets/a.mp4": media(33) }, 30)).toThrow(/a\.mp4/);
  });

  it("defaults to GitHub's documented 100 MiB", () => {
    expect(GITHUB_MAX_FILE_BYTES).toBe(100 * 1024 * 1024);
  });
});
