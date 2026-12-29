/** The name of each exhibit where a person chooses between them: its title, and the address too when another one in `all` has
 *  that title. A join can bring one with the title of one's own. */
export function exhibitNames(all: readonly { title: string }[]): (exhibit: { slug: string; title: string }) => string {
  const times = new Map<string, number>();
  for (const e of all) times.set(e.title.trim(), (times.get(e.title.trim()) ?? 0) + 1);
  return ({ slug, title }) => `${title.trim() || "Untitled exhibit"}${times.get(title.trim())! > 1 ? ` (${slug})` : ""}`;
}
