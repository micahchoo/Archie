<script lang="ts">
/**
 * @surface chrome
 * @composes standalone
 * @variants with and without Back; with and without × (a dialog that only its own buttons can close)
 */
  // The one head of every dialog and drawer: Back, the title, ×. Its look is .head in atmosphere.css.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";

  let { title, id, onback, onclose }: {
    title: string;
    /** For the dialog's aria-labelledby. */
    id?: string;
    /** To the step before this one. */
    onback?: (() => void) | undefined;
    /** Gets the click, so that a dialog can leave out the second half of a double click. */
    onclose?: ((e: MouseEvent) => void) | undefined;
  } = $props();
</script>

<div class="head">
  {#if onback}<button type="button" class="back" onclick={onback} aria-label="Back" title="Back"><Icon of={icon.arrowLeft} /></button>{/if}
  <h2 {id}>{title}</h2>
  {#if onclose}<button type="button" class="close-x" onclick={onclose} aria-label="Close" title="Close"><Icon of={icon.close} /></button>{/if}
</div>
