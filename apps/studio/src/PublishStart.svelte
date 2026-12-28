<script lang="ts">
  // The one question before every other: what is this for? A person knows this answer without knowing a word of
  // how websites work, and it takes away two thirds of what follows.
  //
  // Prior art: excalidraw's export dialog puts "Save to disk" beside "Shareable link", each with one sentence
  // that says what you get (locales/en.json, exportDialog). Archie adds that nothing has been sent yet, because a
  // first-time author could not tell if "Publish library" sends at once.
  let { onweb, ongive, onkeep, oncancel }: { onweb: () => void; ongive: () => void; onkeep: () => void; oncancel: () => void } = $props();
</script>

<header>
  <p class="eyebrow">Publish</p>
  <h2>What do you want to do?</h2>
  <p class="lede">Nothing is sent yet. You see what goes, and where, before you send it.</p>
</header>

<div class="ways">
  <button type="button" data-way="web" onclick={onweb}>
    <span class="name">Put it on the web</span>
    <span class="blurb">A website with an address of its own. Everybody who has the address can read it. When you change something, you publish again.</span>
  </button>
  <button type="button" data-way="give" onclick={ongive}>
    <span class="name">Give it to somebody</span>
    <span class="blurb">A file that you send or put on a USB stick. They read it, or work on it with you.</span>
  </button>
  <button type="button" data-way="keep" onclick={onkeep}>
    <span class="name">Keep a copy</span>
    <span class="blurb">A backup for you, or a copy for an archive that keeps things for many years.</span>
  </button>
</div>

<div class="actions"><button type="button" class="btn btn-ghost" onclick={oncancel}>Cancel</button></div>

<style>
  .ways { display: flex; flex-direction: column; gap: var(--space-3); }
  .ways button { display: flex; flex-direction: column; gap: var(--space-1); text-align: left; cursor: pointer; padding: var(--space-4); background: var(--surface-paper-card); border: 1px solid var(--border-paper); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-low); transition: background 160ms ease; }
  .ways button:hover { background: var(--surface-paper-hover); }
  .name { font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); color: var(--ink-paper-primary); }
  .blurb { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); }
</style>
