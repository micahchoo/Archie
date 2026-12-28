<script lang="ts">
/**
 * @surface paper
 * @composes passage-text
 * @variants empty (placeholder), written, disabled
 * @constraint looks like the text it is, not like a field; stores markdown, on `change`, like every other field (typed-text.ts)
 */
  import { onMount } from "svelte";
  import { passageMarkdown, passageNodes } from "./passage-text.js";

  let { value, label, placeholder, disabled = false, onchange, onrequestcite }: {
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

  // Written by hand and not by the template: the browser edits these nodes, and a template would fight it.
  function show(markdown: string) {
    if (passageMarkdown(el) !== markdown.trimEnd()) el.replaceChildren(...passageNodes(markdown));
    empty = passageMarkdown(el) === "";
  }
  onMount(() => show(value));
  $effect(() => show(value));

  function store() {
    const now = passageMarkdown(el);
    if (now !== value.trimEnd()) onchange(now);
  }
  function onBlur() {
    const selection = getSelection();
    caret = selection?.rangeCount && el.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    el.dispatchEvent(new Event("change", { bubbles: true })); // an editable element sends none of its own
  }

  /** Through the browser's own command, so that its undo takes the insertion back. */
  function insert(markdown: string) {
    const holder = document.createElement("div");
    holder.append(...passageNodes(markdown));
    document.execCommand("insertHTML", false, holder.innerHTML);
  }
  function onBeforeInput(e: InputEvent) {
    // Bold and the like would be lost: a passage is markdown.
    if (e.inputType.startsWith("format")) e.preventDefault();
    // One line break alone is a space in markdown, so Enter makes the empty line that a visitor sees as a new paragraph.
    if (e.inputType === "insertParagraph") {
      e.preventDefault();
      document.execCommand("insertLineBreak");
      document.execCommand("insertLineBreak");
    }
  }
  function onPaste(e: ClipboardEvent) {
    e.preventDefault();
    insert((e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n"));
  }

  /** Cite at the caret, or at the end when the author has not been here yet. */
  export function cite() {
    if (disabled) return;
    onrequestcite((markdown) => requestAnimationFrame(() => { // after the palette has given the focus back
      const at = caret;
      el.focus();
      const selection = getSelection()!;
      selection.removeAllRanges();
      if (at) selection.addRange(at);
      else selection.selectAllChildren(el), selection.collapseToEnd();
      insert(markdown);
    }));
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (only stops a link from leaving Studio when the text is read-only) -->
<div bind:this={el} class="passage" class:empty data-placeholder={placeholder} data-field
  contenteditable={!disabled} role="textbox" tabindex={disabled ? -1 : 0} aria-multiline="true" aria-label={label} aria-placeholder={placeholder}
  aria-readonly={disabled || undefined} spellcheck="true"
  oninput={() => (empty = passageMarkdown(el) === "")} onbeforeinput={onBeforeInput} onpaste={onPaste} ondrop={(e) => e.preventDefault()}
  onclick={(e) => { if ((e.target as HTMLElement).closest("a")) e.preventDefault(); }}
  onblur={onBlur} onchange={store}></div>

<style>
  .passage { position: relative; min-height: 1.6em; outline: none; white-space: pre-wrap; overflow-wrap: break-word; cursor: text; font-family: var(--font-body); font-size: 1.125rem; line-height: 1.6; }
  .empty::before { content: attr(data-placeholder); position: absolute; pointer-events: none; color: var(--ink-paper-secondary); }
  .passage :global(a) { color: var(--accent-2); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.15em; }
</style>
