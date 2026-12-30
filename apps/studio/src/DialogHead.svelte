<script lang="ts">
/**
 * @surface chrome
 * @composes standalone
 * @variants with and without Back; with and without × (a dialog that only its own buttons can close)
 */
  // The one head of every dialog and drawer: Back, the title, ×. Its look is .head in atmosphere.css.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";

  let { title, id = "dialog-title", onback, onclose }: {
    title: string;
    /** For the dialog's aria-labelledby. One window is open at a time, so one id does for all. */
    id?: string;
    /** To the step before this one. */
    onback?: (() => void) | undefined;
    /** Gets the click, so that a dialog can leave out the second half of a double click. */
    onclose?: ((e: MouseEvent) => void) | undefined;
  } = $props();
</script>

<div class="head">
  {#if onback}<button type="button" class="back" onclick={onback} aria-label="Back" title="Back"><Icon of={icon.arrowLeft} /></button>{/if}
  <!-- It takes the focus when a step of the window ends and its buttons go (Publish). -->
  <h2 {id} tabindex="-1">{title}</h2>
  {#if onclose}<button type="button" class="close-x" data-one-press onclick={onclose} aria-label="Close" title="Close"><Icon of={icon.close} /></button>{/if}
</div>

<style>
  h2:focus { outline: none; }
</style>
