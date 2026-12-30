<script lang="ts">
  // The share panel (V102/V106, Archie-3ea1): how to send somebody to what is open. The link comes first, because most
  // who press Share want it. Below it, under their own names: the reference, for who writes a paper, the same as BibTeX, and the IIIF
  // Content State, for who feeds another viewer. All are on the page: none hides behind the first.
  //
  // A DIALOG, NOT A FLOATING PANEL. Archie-40fe spent a whole ticket getting floating chrome OFF the
  // canvas (V22/V48/V71/V87); a cite panel parked over the image is V48 again under a new name. So
  // this takes the NoteLightbox shape exactly: scrim + sheet as siblings, `use:dialog` for the focus
  // trap / initial focus / focus return, Escape delegated to the caller.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { dialog } from "../lib/dialog-a11y.js";
  import { useReader } from "../reader.svelte.js";
  import { referenceOf, type Cited, type CitedExhibit } from "../reference.js";

  const reader = useReader();

  let { label, kind, page, link, noLink, unsure = false, cited, exhibit, manifest, contentState, onclose }: {
    /** What is being shared, in words — the dialog's accessible name and its heading. */
    label: string;
    /** "note", "image", "recording", "section" or "exhibit". */
    kind: string;
    /** The page of the exhibit that is open, where that is not its first. */
    page?: string | undefined;
    /** The address for the current rung. READ from the host by the caller, never re-derived
     *  here: two derivations of "where am I" drift, and then one of them is wrong. */
    link: string | null;
    /** What to do where there is no link. */
    noLink?: string | undefined;
    /** Whether the link works is not known. */
    unsure?: boolean | undefined;
    cited: Cited;
    exhibit: CitedExhibit;
    /** The address of the exhibit's IIIF manifest. Null for a library without an address: another viewer could not fetch it. */
    manifest: string | null;
    /** IIIF Content State (ADR-0022), or null when the current rung has no annotation to encode —
     *  Content State names an annotation on a canvas, so an exhibit-level cite genuinely has none.
     *  Absent beats a fabricated payload that decodes to nothing. */
    contentState: string | null;
    onclose: () => void;
  } = $props();

  // Which grain was copied last — a per-grain confirmation, because with three buttons a single
  // shared "Copied!" leaves you unsure which one fired.
  let copied = $state<string | null>(null);
  let copyFailed = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy(key: string, text: string) {
    clearTimeout(timer);
    try {
      // The clipboard API is permission-gated and absent on insecure origins. A silent no-op would be
      // the worst outcome here — the reader walks away believing they have the citation.
      await navigator.clipboard.writeText(text);
      copied = key;
      copyFailed = false;
    } catch {
      copied = null;
      copyFailed = true;
    }
    timer = setTimeout(() => { copied = null; copyFailed = false; }, 2500);
  }

  /** As high as its words: a box that hides a part of what it copies cannot be checked. `field-sizing: content` does the
   *  same in CSS, and Firefox does not have it. */
  function whole(field: HTMLTextAreaElement, _value: string) {
    let width = 0;
    const fit = () => { field.style.height = "0"; field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`; };
    const sized = new ResizeObserver(() => { if (field.offsetWidth !== width) { width = field.offsetWidth; fit(); } });
    sized.observe(field);
    return { update: fit, destroy: () => sized.disconnect() };
  }

  /** What the link does not keep is said here: the sender sees it, and the other person will not. */
  const opens = $derived(kind === "image" ? "It opens the whole picture, not the part that you zoomed to." : kind === "recording" ? "It opens at the start of the recording." : page ? `It opens the page ${page} of this exhibit.` : `It opens this ${kind}.`);
  const reference = $derived(referenceOf(cited, exhibit, link));
  const grains = $derived([
    ...(link ? [{ key: "link", title: "Link", hint: unsure ? "Open it once before you send it. This page could not check that it works." : `Send it to anyone. ${opens}`, value: link }] : []),
    { key: "citation", title: "Citation", hint: "A reference for a text, with the credit and the licence.", value: reference.text },
    { key: "bibtex", title: "BibTeX", hint: "The same for a program that keeps references, such as Zotero.", value: reference.bibtex },
    ...(manifest ? [{ key: "manifest", title: "IIIF manifest", hint: "The whole exhibit, for other IIIF viewers.", value: manifest }] : []),
    ...(contentState
      ? [{ key: "state", title: "IIIF Content State", hint: "For other IIIF viewers.", value: contentState }]
      : []),
  ]);
</script>

<!-- Scrim + sheet as SIBLINGS (NoteLightbox pattern): clicks inside the sheet don't
     reach the scrim, so no stopPropagation is needed. -->
<div class="cite-scrim" role="presentation" onclick={onclose}></div>
<div class="cite" role="dialog" aria-modal={reader.modal} aria-label={`Share ${label}`} use:dialog={{ onclose }}>
  <header>
    <p class="eyebrow">Share</p>
    <h2 dir="auto">{label}</h2>
    <button class="close" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
  </header>

  {#if noLink}<p class="no-link">{noLink}</p>{/if}
  <ul class="grains">
    {#each grains as g (g.key)}
      <li>
        <div class="head">
          <span class="name">{g.title}</span>
          <span class="hint">{g.hint}</span>
        </div>
        <!-- readonly, not disabled: a disabled field is unreadable to a screen reader and unselectable
             by someone who prefers to select-and-copy by hand. -->
        <textarea readonly rows="1" value={g.value} use:whole={g.value} aria-label={`${g.title} for ${label}`}></textarea>
        <button class="copy" class:main={g.key === "link"} onclick={() => copy(g.key, g.value)} aria-label={`Copy ${g.title.toLowerCase()}`}>
          {copied === g.key ? "Copied" : "Copy"}
        </button>
      </li>
    {/each}
  </ul>

  {#if copyFailed}
    <!-- aria-live so it is announced: a failed copy that only changes a colour is a silent failure. -->
    <p class="failed" role="status">Couldn't reach the clipboard — select the text and copy it by hand.</p>
  {/if}
</div>

<style>
  .cite-scrim { position: fixed; inset: 0; background: var(--scrim-dim); z-index: 60; }
  .cite {
    position: fixed; z-index: 61; left: 50%; top: 50%; transform: translate(-50%, -50%);
    width: min(44rem, calc(100cqw - 2rem)); max-height: calc(100cqh - 4rem); overflow: auto;
    display: flex; flex-direction: column; gap: var(--space-4);
    padding: var(--space-5); border-radius: var(--radius-lg);
    background: var(--surface-paper-card); color: var(--ink-paper-primary); box-shadow: var(--shadow-lift-mid);
  }
  header { position: relative; }
  .eyebrow { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; color: var(--ink-paper-muted); }
  h2 { margin: 0.25rem 0 0; font-weight: 400; font-size: 1.4rem; }
  .close { position: absolute; top: -0.25rem; right: -0.25rem; border: none; background: transparent; cursor: pointer; font-size: 1.4rem; line-height: 1; padding: 6px; color: var(--ink-paper-muted); }
  .close:hover { color: var(--accent); }
  .grains { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
  .grains li:first-child:not(:only-child) { padding-bottom: var(--space-4); border-bottom: 1px solid var(--border-paper); }
  .grains li { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
  .head { display: flex; flex-direction: column; gap: 2px; }
  .name { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; }
  .hint { font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .no-link { margin: 0; font-size: var(--text-ui-sm); }
  textarea {
    width: 100%; box-sizing: border-box; resize: none; overflow: hidden; font-family: var(--font-ui);
    font-size: var(--text-ui-xs); line-height: 1.5; padding: var(--space-2);
    border: 1px solid var(--border-control); border-radius: var(--radius-sm);
    background: var(--surface-paper); color: var(--ink-paper-primary);
  }
  .copy { font: inherit; font-size: var(--text-ui-xs); padding: 0.35rem 0.9rem; border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); background: transparent; color: inherit; cursor: pointer; align-self: start; }
  .copy.main { background: var(--accent); border-color: var(--accent); color: var(--ink-on-accent); font-weight: 600; }
  .copy.main:hover { background: var(--accent-hover); color: var(--ink-on-accent); }
  .copy:hover { border-color: var(--accent); color: var(--accent); }
  .failed { margin: 0; font-size: var(--text-ui-xs); color: var(--accent-2); }
</style>
