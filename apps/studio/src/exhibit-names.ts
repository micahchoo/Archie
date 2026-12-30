/** The name of each exhibit where a person chooses between them: its title, and the address too when another one in `all` has
 *  that title. A join can bring one with the title of one's own. */
export function exhibitNames(all: readonly { title: string }[]): (exhibit: { slug: string; title: string }) => string {
  const times = new Map<string, number>();
  for (const e of all) times.set(e.title.trim(), (times.get(e.title.trim()) ?? 0) + 1);
  return ({ slug, title }) => `${title.trim() || "Untitled exhibit"}${times.get(title.trim())! > 1 ? ` (${slug})` : ""}`;
}

/** How many exhibits go, and which: also one that is not finished goes, and the author sees it here. */
export function namedExhibits(names: readonly string[]): string {
  const SHOWN = 6, more = names.length - SHOWN;
  const quoted = names.slice(0, SHOWN).map((name) => `“${name}”`), last = more > 0 ? `${more} more` : quoted.length > 1 ? quoted.pop() : undefined;
  return `${names.length} ${names.length === 1 ? "exhibit" : "exhibits"}: ${quoted.join(", ")}${last ? ` and ${last}` : ""}`;
}
