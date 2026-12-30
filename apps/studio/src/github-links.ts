// GitHub's own pages, opened with the form already filled in, and the address that a person copies back.
// Both addresses are documented by GitHub: "Creating a repository from a URL query" and "Pre-filling
// fine-grained personal access token details using URL parameters".
import { plainName } from "./slug.js";

/** Public, because GitHub's free plan makes a website only from a public repository. */
export const newRepoUrl = (libraryTitle: string): string =>
  `https://github.com/new?${new URLSearchParams({ name: plainName(libraryTitle, "my-library"), visibility: "public" })}`;

/** The two permissions that a publish uses. GitHub has no parameter for WHICH repository, so the form says it. */
export const newTokenUrl = (owner: string): string =>
  `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
    name: "Archie", contents: "write", pages: "write", ...(owner.trim() ? { target_name: owner.trim() } : {}),
  })}`;

const OWNER = "[A-Za-z0-9-]+"; // no dots, so "github.com/ada" is not a repository of github.com
const NAME = "[A-Za-z0-9._-]+?";
const REPO_ADDRESS = new RegExp(`^(?:(?:https?://)?(?:www\\.)?github\\.com/|git@github\\.com:)?(${OWNER})/(${NAME})(?:\\.git)?/?(?:[?#].*)?$`, "i");

/** The repository that a whole pasted text names, or null when it is anything else. */
export function parseRepoAddress(text: string): { owner: string; repo: string } | null {
  const [, owner, repo] = REPO_ADDRESS.exec(text.trim()) ?? [];
  return owner && repo ? { owner, repo } : null;
}

/** Does the address show a site of Archie? It asks for the file that a publish writes last. A page of another branch can be
 *  at the same address, so an answer alone says nothing. GitHub Pages lets any page read its files (CORS `*`). */
export const siteAnswers = (url: string): Promise<boolean> =>
  fetch(new URL("archie.json", url), { cache: "no-store", signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
