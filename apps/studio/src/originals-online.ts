// The original photos that a site on GitHub still has. Until December 2026 the token form could add them, though no page
// led to them. The next publish takes them off, and says so before the press: they are somebody's own photos.
import type { GitHubTarget, Library, RemovedEntry } from "@render/core";

/** What the next publish takes away. `originalsOf`: the title of the exhibit whose original photos these are. */
export type Going = RemovedEntry & { originalsOf?: string };

const AT_ONCE = 6;

/** One request for each exhibit that has originals here, so most libraries ask nothing. GitHub finds a folder by
 *  `branch:folder`, as git does. A 404 is a folder that is not there; any other failure throws, as in
 *  `whatPublishRemoves`, so that the caller does not say "nothing goes" when nobody looked. */
export async function originalsOnline({ owner, repo, branch = "gh-pages", token }: GitHubTarget, { exhibits }: Library): Promise<Going[]> {
  const asks = exhibits.filter((e) => e.objects.some((o) => o.originalName !== undefined)), found: Going[] = [];
  for (let i = 0; i < asks.length; i += AT_ONCE) {
    found.push(...(await Promise.all(asks.slice(i, i + AT_ONCE).map(async ({ slug, title }): Promise<Going[]> => {
      const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(`${branch}:${slug}`)}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, cache: "no-store" });
      if (res.status === 404 || res.status === 409) return [];
      if (!res.ok) throw new Error(`GitHub did not list the folder of an exhibit (${res.status})`);
      const { tree } = await res.json() as { tree?: { path?: string }[] };
      return tree?.some((t) => t.path === "assets-original") ? [{ name: `${slug}/assets-original`, folder: true, originalsOf: title }] : [];
    }))).flat());
  }
  return found;
}
