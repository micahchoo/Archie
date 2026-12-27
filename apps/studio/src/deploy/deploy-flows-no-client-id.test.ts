import { expect, it, vi } from "vitest";

// A fork builds without an OAuth client id. deploy-flows reads the id when it loads, so this build has its own file.
vi.mock("../../../../archie.config.json", () => ({ default: { githubOAuthClientId: "", deployToPages: true } }));

const { deviceFlowAvailable, signInWithGitHub } = await import("./deploy-flows.svelte.js");

it("a build with no client id offers no device flow, and signInWithGitHub refuses", async () => {
  expect(deviceFlowAvailable).toBe(false);
  await expect(signInWithGitHub(() => {})).rejects.toMatchObject({ kind: "device-flow-disabled" });
});
