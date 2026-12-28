// What comes from Word, a mail or a web page, as the markdown that a passage is stored in.
import { isHttpUrl } from "@render/core";

const BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|TR|TABLE|BLOCKQUOTE|SECTION|ARTICLE|BR)$/;

/** Paragraphs, headings, bold, links and list items. "" when the page has none of them: then its plain text says as much. */
export function markdownOfHtml(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  if (!body.querySelector("p, h1, h2, h3, h4, h5, h6, b, strong, li, a[href]")) return "";
  const blocks = [""];
  const say = (text: string) => { blocks[blocks.length - 1] += text; };
  const filled = () => /[^\s#-]/.test(blocks.at(-1)!); // more than its own mark
  /** `bold`: null in a heading, which is bold by itself. */
  function read(node: Node, bold: boolean | null) {
    if (node.nodeType === Node.TEXT_NODE) {
      const [, before, words, after] = /^(\s*)(.*?)(\s*)$/.exec(node.nodeValue!.replace(/\s+/g, " "))!;
      say(bold && words ? `${before}**${words}**${after}` : before! + words + after);
    }
    if (node.nodeType !== Node.ELEMENT_NODE || /^(STYLE|SCRIPT)$/.test(node.nodeName)) return;
    const el = node as HTMLElement, name = el.nodeName, mark = /^H[1-6]$/.test(name) ? "### " : name === "LI" ? "- " : "";
    const href = name === "A" ? el.getAttribute("href")! : null, words = el.textContent!.replace(/[[\]\s]+/g, " ").trim();
    if (href && words && words !== href && isHttpUrl(href)) return say(`[${words}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
    const block = BLOCK.test(name), weight = el.style.fontWeight; // Google Docs puts all of a text in a <b> that is not bold
    if (block && filled()) blocks.push(mark);
    else if (mark) blocks[blocks.length - 1] = mark; // the <p> in an <li> keeps the mark of the list
    if (mark === "### ") bold = null;
    else if (bold !== null) bold = weight ? weight === "bold" || Number(weight) >= 600 : bold || name === "B" || name === "STRONG";
    for (const child of el.childNodes) read(child, bold);
    if (block) { if (filled()) blocks.push(""); else if (name !== "BR") blocks[blocks.length - 1] = ""; }
  }
  for (const child of body.childNodes) read(child, false);
  return blocks.map((b) => b.replace(/\*\*(\s*)\*\*/g, "$1").replace(/ {2,}/g, " ").trim()).filter(Boolean).join("\n\n").replace(/^(- .*)\n\n(?=- )/gm, "$1\n");
}
