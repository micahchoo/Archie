// A passage is stored as markdown and written in place. Only a link is drawn as what it is, because its address
// is long and says nothing to an author; every other mark stays as typed. One link = one <a data-ref>.
import { isHttpUrl } from "@render/core";

/** The address of a link in the field. The text can be a stranger's, so an address that could run there is left out. */
export const linkHref = (ref: string): string => (isHttpUrl(ref) || ref.startsWith("archie:") ? ref : "#");

export const LINK = /(!?)\[([^[\]\n]+)\]\(([^()\s]+)\)/g;

/** The markdown as nodes for an editable element that keeps white space (white-space: pre-wrap). */
export function passageNodes(markdown: string): Node[] {
  const nodes: Node[] = [];
  let from = 0;
  for (const m of markdown.matchAll(LINK)) {
    if (m[1]) continue; // an image
    if (m.index > from) nodes.push(document.createTextNode(markdown.slice(from, m.index)));
    const link = document.createElement("a");
    link.dataset.ref = m[3]!;
    link.href = linkHref(m[3]!); // a browser writes on after a link only when it is one; without this the next words join it
    link.textContent = m[2]!;
    nodes.push(link);
    from = m.index + m[0].length;
  }
  if (from < markdown.length) nodes.push(document.createTextNode(markdown.slice(from)));
  return nodes;
}

/** What stands in the element, as markdown. A line is what a visitor sees as one, whichever elements a browser made
 *  for it: a block starts on a new line, and a break at the end of a line is that line's own end. */
export function markdownIn(root: Node): string {
  let text = "", line = 0; // where the content of the open block starts
  let due = false; // a block has ended, and something can still follow
  const add = (more: string) => { if (more) { text += due ? `\n${more}` : more; due = false; } };
  const edge = () => { if (text.length > line && !text.endsWith("\n")) due = true; line = text.length; };
  function read(node: Node) {
    const ref = (node as HTMLElement).dataset?.ref;
    if (node.nodeType === Node.TEXT_NODE) add(node.nodeValue ?? "");
    else if (node.nodeName === "BR") add("\n");
    else if (ref) { const name = markdownIn(node).replace(/[[\]\n]/g, " "); if (name.trim()) add(`[${name}](${ref})`); }
    else {
      const block = node.nodeName === "DIV" || node.nodeName === "P";
      if (block) edge();
      node.childNodes.forEach(read);
      if (block) edge();
    }
  }
  root.childNodes.forEach(read);
  return text;
}

/** The passage to store. Without the line breaks at the end: a browser keeps one there to give the caret a line, and
 *  they mean nothing in markdown. */
export const passageMarkdown = (root: Node): string => markdownIn(root).trimEnd();

/** The selected markdown as the words of one link. Empty: it has no words, or more lines than one. */
export const citedWords = (markdown: string): string => {
  const words = namesOnly(markdown).replace(/[[\]]/g, " ").trim();
  return words.includes("\n") ? "" : words;
};
/** The link `[name](address)` with other words. */
export const linkOn = (words: string, link: string): string => `[${words}]${link.slice(link.lastIndexOf("](") + 1)}`;

/** A passage as plain words, for a field that has no links. */
export const namesOnly = (markdown: string): string => markdown.replace(LINK, (all, image, name) => (image ? all : name));
