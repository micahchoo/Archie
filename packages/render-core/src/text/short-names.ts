// The names under the small pictures beside an open item, in Studio and in the reader. There is room for about 14 letters.
const ROOM = 14, SAME = 4;
const separates = (letter: string | undefined) => letter !== undefined && /[\s_.,:;-]/.test(letter);

/** How many letters all of them begin with, up to a separator, so that no word and no number is cut. None is left empty. */
function sameStart(names: readonly string[][]): number {
  const [first = []] = names, most = Math.min(...names.map((n) => n.length)) - 1;
  let same = 0;
  while (same < most && names.every((n) => n[same] === first[same])) same += 1;
  while (same > 0 && !separates(first[same - 1])) same -= 1;
  return same < SAME ? 0 : same;
}
/** In two parts: the first part can be cut short and the second stays, because look-alikes ("…_104_recto", "…_104_verso")
 *  often differ at the end only. The second part starts at a word. */
function inTwo(letters: readonly string[]): [start: string, end: string] {
  if (letters.length <= ROOM) return [letters.join(""), ""];
  let at = letters.length - 10;
  while (at < letters.length - 6 && !separates(letters[at - 1])) at += 1;
  if (at === letters.length - 6) at = letters.length - 8;
  return [letters.slice(0, at).join(""), letters.slice(at).join("")];
}

/** The short form of each of these names. What all of them begin with goes ("Letter 12, Anna…" is "…12, Anna…"), and what
 *  all of them end with, because it does not tell one from another. Then a name that begins like no other can lose its
 *  end; the others keep it. Names that have room stay whole. */
export function shortNames(names: readonly string[]): (name: string) => [start: string, end: string] {
  let all = [...new Set(names)].map((n) => [...n]);
  const long = () => all.length > 1 && all.some((n) => n.length > ROOM);
  const start = long() ? sameStart(all) : 0;
  if (start) all = all.map((n) => n.slice(start));
  const end = long() ? sameStart(all.map((n) => [...n].reverse())) : 0;
  const HEAD = ROOM - 2 - (start ? 1 : 0), heads = new Map<string, number>();
  const headOf = (letters: readonly string[]) => letters.slice(0, HEAD).join("");
  for (const letters of all) heads.set(headOf(letters), (heads.get(headOf(letters)) ?? 0) + 1);
  return (name) => {
    const letters = [...name], own = letters.slice(start, letters.length - end);
    const short = [...(start ? ["…"] : []), ...own, ...(end ? ["…"] : [])];
    return heads.get(headOf(letters.slice(start))) === 1 ? [short.join(""), ""] : inTwo(short);
  };
}
