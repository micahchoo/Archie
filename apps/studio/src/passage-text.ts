// A passage is stored as markdown and written in place. Only a link is drawn as what it is, because its address
// is long and says nothing to an author; every other mark stays as typed. One link = one <a data-ref>.

const LINK = /(!?)\[([^[\]\n]+)\]\(([^()\s]+)\)/g;

/** The markdown as nodes for an editable element that keeps white space (white-space: pre-wrap). */
export function passageNodes(markdown: string): Node[] {
  const nodes: Node[] = [];
  let from = 0;
  for (const m of markdown.matchAll(LINK)) {
    if (m[1]) continue; // an image
    if (m.index > from) nodes.push(document.createTextNode(markdown.slice(from, m.index)));
    const link = document.createElement("a");
    link.dataset.ref = m[3]!;
    link.href = m[3]!; // a browser writes on after a link only when it is one; without this the next words join it
    link.textContent = m[2]!;
    nodes.push(link);
    from = m.index + m[0].length;
  }
  if (from < markdown.length) nodes.push(document.createTextNode(markdown.slice(from)));
  return nodes;
}

/** What the author sees, as markdown again. Without the line breaks at the end: a browser keeps one there to
 *  give the caret a line, and they mean nothing in markdown. */
export function passageMarkdown(root: Node): string {
  const read = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
    if (node.nodeName === "BR") return "\n";
    const inside = [...node.childNodes].map(read).join("");
    const ref = (node as HTMLElement).dataset?.ref;
    if (ref) return inside.trim() ? `[${inside.replace(/[[\]\n]/g, " ")}](${ref})` : "";
    return (node.nodeName === "DIV" || node.nodeName === "P") && node.previousSibling ? `\n${inside}` : inside;
  };
  return [...root.childNodes].map(read).join("").trimEnd();
}
