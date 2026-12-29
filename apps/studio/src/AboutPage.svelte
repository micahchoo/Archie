<script lang="ts">
/**
 * @surface paper
 * @composes ExhibitHeader, AddressField, DetailsEditor (the form that an item and the library have too), with App's Undo line and the example's banner as snippets
 * @variants own exhibit; read-only (an example, or another tab writes)
 * @constraint the facts of the exhibit in place, and not in a dialog; those of an item stay with the item
 */
  import { untrack, type Snippet } from "svelte";
  import type { RightsFields } from "@render/core";
  import type { Wait } from "./copy-wait.js";
  import type { DetailsPatch } from "./details-edits.js";
  import ExhibitHeader from "./ExhibitHeader.svelte";
  import AddressField from "./AddressField.svelte";
  import DetailsEditor from "./DetailsEditor.svelte";

  let { slug, title, summary, rights, unlisted, itemCount, noteCount, sectionCount, readonly, readonlyWhy, edit, onremove, onback, safety, actions, banner, status, base = "", onaddress }: {
    slug: string;
    title: string;
    summary: string;
    rights: RightsFields;
    unlisted: boolean;
    itemCount: number;
    noteCount: number;
    sectionCount: number;
    readonly: boolean;
    /** Not given when the banner says it. */
    readonlyWhy?: string | undefined;
    /** Store what changed, and only that. */
    edit: (patch: DetailsPatch) => void;
    onremove: () => void;
    onback: () => void;
    safety: Snippet;
    actions: Snippet;
    banner?: Snippet | undefined;
    status?: Snippet | undefined;
    /** Where the library is on the web, and the act of the field "Address": see AddressField. Without `onaddress` there is no field. */
    base?: string;
    onaddress?: ((slug: string, wait: Wait) => Promise<string | null>) | undefined;
  } = $props();

  // The one of this exhibit: when another is opened, the props are of that one before the fields here are gone.
  const own = untrack(() => edit);
</script>

<div class="page">
  <ExhibitHeader page="about" {slug} {title} {itemCount} {noteCount} {sectionCount} {onback} {safety} {actions} />
  {@render banner?.()}
  <main>
    <DetailsEditor inPlace scope="exhibit" {title} {summary} {rights} {unlisted} {readonly} {readonlyWhy}
      ontitle={(title) => own({ title })} onsummary={(summary) => own({ summary })} onmetadata={(metadata) => own({ metadata })} onunlisted={(unlisted) => own({ unlisted })}
      onrights={(next) => own({ rights: next.rights, requiredStatement: next.requiredStatement })}
      onremove={readonly ? undefined : onremove}>
      {#if onaddress}<AddressField {slug} {title} {base} {onaddress} />{/if}
    </DetailsEditor>
  </main>
  <!-- At the foot, so that a line that comes does not move the field under the pointer. -->
  {#if status}<div class="status" role="status">{@render status()}</div>{/if}
</div>

<style>
  .page { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--surface-canvas); }
  main { flex: 1; min-height: 0; overflow-y: auto; padding: var(--space-6) var(--space-6) var(--space-12); background: var(--surface-paper); color: var(--ink-paper-primary); }
  .status { flex: none; position: sticky; bottom: 0; z-index: 2; padding: var(--space-2) var(--space-6); background: var(--surface-canvas-raised); border-top: 1px solid var(--border-canvas); }
  @media (max-width: 760px) {
    .page { flex: none; min-height: 100vh; }
    main { overflow: visible; padding: var(--space-4) var(--space-4) var(--space-12); }
    .status { padding-inline: var(--space-4); }
  }
</style>
