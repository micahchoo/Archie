/** A long name in two parts, for a place that has room for one line: the first part can be cut short and the second
 *  stays, because look-alikes ("…_104_recto", "…_104_verso") often differ at the end only. The second part starts at a word. */
export function cutName(name: string): [start: string, end: string] {
  const letters = [...name];
  if (letters.length <= 14) return [name, ""];
  let at = letters.length - 10;
  while (at < letters.length - 6 && !/[\s_.-]/.test(letters[at - 1]!)) at += 1;
  if (at === letters.length - 6) at = letters.length - 8;
  return [letters.slice(0, at).join(""), letters.slice(at).join("")];
}
