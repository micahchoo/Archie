<script lang="ts">
/**
 * @surface popover
 * @composes standalone
 * @variants open, closed; from the left or the right edge of its button
 * @constraint a list of acts and nothing else; not a modal: a click elsewhere closes it, and the focus goes back to the button
 */
  // Keys as in the menu button pattern of the ARIA guide: it opens on its first act, arrows go round, Tab leaves.
  import { tick, type Snippet } from "svelte";
  import { floating } from "./modality.svelte";

  export interface MenuAct {
    label: string;
    run: () => void;
    disabled?: boolean;
    kbd?: string;
  }
  let { label, title = label, acts, from = "right", class: look = "", children, ...rest }: {
    /** What the button is called. */
    label: string;
    title?: string;
    acts: readonly MenuAct[];
    /** The edge of the button that the menu lines up with. It takes the other one when the window is too narrow. */
    from?: "left" | "right";
    class?: string;
    /** What the button shows. */
    children: Snippet;
    [data: `data-${string}`]: unknown;
  } = $props();

  let open = $state(false);
  let button: HTMLButtonElement;
  function close() { open = false; button?.focus({ preventScroll: true }); }
  function pick(act: MenuAct) { close(); act.run(); } // the act can move the focus on
  function place(menu: HTMLElement) {
    const { left, right, bottom } = menu.getBoundingClientRect();
    if (left < 0) { menu.style.right = "auto"; menu.style.left = "0"; }
    if (right > document.documentElement.clientWidth) { menu.style.left = "auto"; menu.style.right = "0"; }
    if (bottom > innerHeight && button.getBoundingClientRect().top > menu.offsetHeight) { menu.style.top = "auto"; menu.style.bottom = "calc(100% + 0.4rem)"; }
    void tick().then(() => menu.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true }));
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Tab") { open = false; return; }
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    all.at(to % all.length)?.focus();
  }
</script>

<div class="wrap">
  <button {...rest} bind:this={button} type="button" class={look} onclick={() => (open = !open)} {title} aria-label={label} aria-haspopup="menu" aria-expanded={open}>{@render children()}</button>
  {#if open}
    <div class="backdrop" role="presentation" onclick={close}></div>
    <div class="menu {from}" role="menu" tabindex="-1" aria-label={label} onkeydown={onKey} use:place use:floating={{ onClose: close }}>
      {#each acts as act (act.label)}
        <button type="button" role="menuitem" tabindex="-1" disabled={act.disabled} onclick={() => pick(act)}>{act.label}{#if act.kbd}<kbd>{act.kbd}</kbd>{/if}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .wrap { position: relative; display: inline-flex; }
  .backdrop { position: fixed; inset: 0; z-index: 90; }
  .menu {
    position: absolute; top: calc(100% + 0.4rem); z-index: 91;
    display: flex; flex-direction: column; min-width: 13rem; padding: var(--space-1);
    background: var(--surface-canvas-raised); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid);
  }
  .right { right: 0; }
  .left { left: 0; }
  .menu button {
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
    width: 100%; min-height: 36px; text-align: left; background: none; border: none; cursor: pointer;
    padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm);
    font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-primary);
  }
  .menu button:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  .menu button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  .menu button:disabled { opacity: 0.45; cursor: default; }
  kbd { font-family: var(--font-mono); font-size: 0.75rem; color: var(--ink-canvas-secondary); }
  @media (pointer: coarse) { .menu button { min-height: 44px; } }
</style>
