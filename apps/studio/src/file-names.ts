/** The names of files in a sentence: the first three, and how many more there are. */
export function someNames(names: readonly string[]): string {
  const quoted = names.map((n) => `“${n}”`), more = quoted.length - 3;
  if (more > 0) return `${quoted.slice(0, 3).join(", ")} and ${more} more`;
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}
