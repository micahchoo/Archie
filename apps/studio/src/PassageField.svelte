<script lang="ts">
/**
 * @surface paper
 * @composes passage-text
 * @variants empty (placeholder), written, disabled
 * @constraint looks like the text it is, not like a field; stores markdown, on `change`, like every other field (typed-text.ts)
 */
  import { onMount } from "svelte";
  import { markdownOfHtml } from "./pasted-text.js";
  import { citedWords, linkHref, linkOn, markdownIn, passageMarkdown, passageNodes } from "./passage-text.js";

  let { draft, value, label, placeholder, disabled = false, onchange, onrequestcite }: {
    /** Where its words go back to after a crash (typing-draft.svelte.ts). */
    draft: string;
    value: string;
    label: string;
    placeholder: string;
    disabled?: boolean;
    onchange: (markdown: string) => void;
    /** Open the palette of notes and items, with the closure that puts the chosen link here. */
    onrequestcite: (insert: (markdown: string) => void) => void;
  } = $props();

  let el: HTMLElement;
  let empty = $state(true);
  let caret: Range | null = null; // where it was when the field lost the focus

  let known = ""; // the text as it came in or went out last. Not `value`: that is of another section as soon as the cursor moves

  // Written by hand and not by the template: the browser edits these nodes, and a template would fight it.
  function show(markdown: string) {
    known = markdown.trimEnd();
    if (passageMarkdown(el) !== known) el.replaceChildren(...passageNodes(markdown));
    empty = passageMarkdown(el) === "";
  }
  onMount(() => {
    show(value);
    Object.defineProperty(el, "value", { get: () => passageMarkdown(el) }); // as every other field has it (typing-draft.svelte.ts)
  });
  $effect(() => show(value));

  function store() {
    const now = passageMarkdown(el);
    if (now === known) return;
    known = now;
    onchange(now);
  }
  function onBlur() {
    endRename();
    const selection = getSelection();
    caret = selection?.rangeCount && el.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    // An editable element sends no `change` of its own. Chromium also sends blur while it takes the field off the
    // page. That is over in the microtask, and then there is no author who leaves the field.
    queueMicrotask(() => { if (el?.isConnected) el.dispatchEvent(new Event("change", { bubbles: true })); });
  }

  const linkAt = (node: Node | null | undefined): HTMLElement | null => ((node instanceof Element ? node : node?.parentElement)?.closest("a[data-ref]") as HTMLElement | null) ?? null;
  function caretAfter(node: Node) { getSelection()!.collapse(node.parentNode, [...node.parentNode!.childNodes].indexOf(node as ChildNode) + 1); }

  /** Through the browser's own command, so that its undo takes the insertion back. */
  function insert(markdown: string) {
    const holder = document.createElement("div");
    holder.append(...passageNodes(markdown));
    const around = linkAt(getSelection()!.anchorNode) ?? linkAt(getSelection()!.focusNode);
    if (around && holder.querySelector("a")) { // a link has no place in the name of another
      if (!getSelection()!.isCollapsed) document.execCommand("delete");
      leaveLink();
    } else if (around) holder.textContent = holder.textContent!.replace(/\s*\n\s*/g, " "); // a name is one line
    document.execCommand("insertHTML", false, holder.innerHTML);
  }

  /** A caret in the name of a link goes to the nearest place outside it, where a line break or another link can be. */
  function leaveLink() {
    const selection = getSelection()!, link = linkAt(selection.anchorNode);
    if (!link) return;
    const before = document.createRange();
    before.setStart(link, 0);
    before.setEnd(selection.anchorNode!, selection.anchorOffset);
    const atStart = !before.toString();
    const beside = (atStart ? link.previousSibling : link.nextSibling);
    // A caret at the edge of a link counts as in it, so it needs a text of its own to stand in.
    const text = beside instanceof Text ? beside : document.createTextNode("");
    if (text !== beside) link[atStart ? "before" : "after"](text);
    selection.collapse(text, atStart ? text.length : 0);
  }
  // A browser writes on after a link, and not in it. So the first letter typed over a whole name would be the new
  // name, and the rest would stand after it. Until the caret leaves, the name is no link to the browser.
  function startRename() {
    const selection = getSelection()!, link = linkAt(selection.anchorNode) ?? linkAt(selection.focusNode);
    if (!link || selection.isCollapsed || selection.toString() !== link.textContent) return;
    selection.selectAllChildren(link);
    link.removeAttribute("href");
  }
  function endRename() {
    const at = document.activeElement === el ? getSelection()!.anchorNode : null;
    for (const link of el.querySelectorAll<HTMLElement>("a[data-ref]:not([href])")) { // Safari puts a new element in place of the one above
      if (!link.contains(at)) link.setAttribute("href", linkHref(link.dataset.ref!));
    }
  }

  let ours = false;
  function onBeforeInput(e: InputEvent) {
    if (e.inputType === "insertText" || e.inputType === "insertCompositionText") startRename();
    // Bold and the like would be lost: a passage is markdown.
    if (e.inputType.startsWith("format")) e.preventDefault();
    // One line break alone is a space in markdown, so Enter makes the empty line that a visitor sees as a new
    // paragraph. A name is one line, so a break in it goes beside the link.
    const breaks = { insertParagraph: 2, insertLineBreak: 1 }[e.inputType];
    if (!breaks || ours) return;
    e.preventDefault();
    ours = true; // some browsers ask again for a command
    if (!getSelection()!.isCollapsed) document.execCommand("delete");
    leaveLink();
    for (let i = 0; i < breaks; i++) document.execCommand("insertLineBreak");
    ours = false;
  }
  /** The clipboard gets markdown, as every field of Archie takes it. The browser's own plain text has no links. */
  function onCopy(e: ClipboardEvent) {
    const selection = getSelection()!;
    if (selection.isCollapsed || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) return;
    const range = selection.getRangeAt(0).cloneRange(), link = linkAt(range.commonAncestorContainer);
    if (link && range.toString() === link.textContent) range.selectNode(link); // a whole name is the link, a part of it is words
    const holder = document.createElement("div");
    holder.append(range.cloneContents()); // a link that is cut through is a link in it too
    e.preventDefault();
    e.clipboardData?.setData("text/plain", markdownIn(holder));
    if (e.type === "cut" && !disabled) document.execCommand("delete");
  }
  function onPaste(e: ClipboardEvent) {
    e.preventDefault();
    const text = markdownOfHtml(e.clipboardData?.getData("text/html") ?? "") || e.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n");
    if (text) insert(text); // an image alone has none, and must not delete what is selected
  }

  /** The range without the spaces at its ends, and with the whole of each link that it touches. */
  function wordsOf(range: Range): Range {
    const words = range.cloneRange();
    const first = linkAt(words.startContainer), last = linkAt(words.endContainer);
    const { startContainer: a, endContainer: b } = words;
    if (first) words.setStartBefore(first);
    else if (a instanceof Text) while (words.startOffset < a.length && !words.collapsed && /\s/.test(a.data[words.startOffset]!)) words.setStart(a, words.startOffset + 1);
    if (last) words.setEndAfter(last);
    else if (b instanceof Text) while (words.endOffset > 0 && !words.collapsed && /\s/.test(b.data[words.endOffset - 1]!)) words.setEnd(b, words.endOffset - 1);
    return words;
  }

  /** Cite at the caret, or at the end when the author has not been here yet. Selected words become the words of the
   *  link, as with a note (note-links.ts, withLink). */
  export function cite() {
    if (disabled) return;
    onrequestcite((markdown) => requestAnimationFrame(() => { // after the palette has given the focus back
      const at = caret;
      el.focus();
      const selection = getSelection()!;
      selection.removeAllRanges();
      if (at) selection.addRange(at);
      else selection.selectAllChildren(el), selection.collapseToEnd();
      if (at && !at.collapsed) {
        const range = wordsOf(at), holder = document.createElement("div");
        holder.append(range.cloneContents());
        const words = citedWords(markdownIn(holder));
        selection.removeAllRanges();
        selection.addRange(range);
        if (words) markdown = linkOn(words, markdown);
        else selection.collapseToEnd(), markdown = ` ${markdown}`; // over more lines: after them
      }
      insert(markdown);
    }));
  }
</script>

<svelte:document onselectionchange={endRename} />

<!-- svelte-ignore a11y_click_events_have_key_events (only stops a link from leaving Studio when the text is read-only) -->
<div dir="auto" bind:this={el} class="passage" class:empty data-placeholder={placeholder} data-field data-draft={draft}
  contenteditable={!disabled} role="textbox" tabindex={disabled ? -1 : 0} aria-multiline="true" aria-label={label} aria-placeholder={placeholder}
  aria-readonly={disabled || undefined} spellcheck="true"
  oninput={() => (empty = passageMarkdown(el) === "")} onbeforeinput={onBeforeInput} oncopy={onCopy} oncut={onCopy} onpaste={onPaste} ondrop={(e) => e.preventDefault()}
  onclick={(e) => { if ((e.target as HTMLElement).closest("a")) e.preventDefault(); }}
  onblur={onBlur} onchange={store}></div>

<style>
  .passage { position: relative; min-height: 1.6em; outline: none; white-space: pre-wrap; overflow-wrap: break-word; cursor: text; font-family: var(--font-reading); font-size: var(--text-lede); line-height: 1.6; }
  .empty::before { content: attr(data-placeholder); position: absolute; pointer-events: none; color: var(--ink-paper-secondary); }
  .passage :global(a) { color: var(--accent-2); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.15em; }
</style>
