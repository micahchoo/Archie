<script lang="ts">
/**
 * @surface {paper}
 * @composes {Narrative spine editor}
 * @variants {empty (recessed), populated, framing, conflicted (plural rev-log heads)}
 * @constraint {paper surface: warm tokens (--surface-paper, --ink-paper-*); section is bound to its object at creation}
 */
  // The narrative SPINE, authored in the EDITOR sidebar beside the object-local notes — NOT a separate
  // overview screen (placement correction 2026-05-25: a section's camera must be framed on the object's
  // canvas, and the rail already gives multi-object movement, so the spine belongs where the canvas is).
  // A Section is a self-contained reading beat (ADR-0005 / archie-narrative Q-1): { objectId, start, prose },
  // independent of Notes; note cross-refs are ⌘K links in the prose, not a structural ref. Its camera
  // (`start`) is FRAMED on the canvas (a drawn box → xywh / AV in-out → t=), the same gesture as a note's
  // geometry — so this panel asks App to enter "framing" mode (onframe) rather than taking a typed fragment.
  //
  // SURFACE THE SCALE (the IA the rework exists for): this is the EXHIBIT-level spine — it PERSISTS as you
  // switch objects on the rail, while the object-local notes SWAP. Each card NAMES its target object; the
  // card(s) targeting the object you're viewing are lit, the rest dimmed — teaching that sections reach
  // across the whole exhibit. The card is ALSO the navigation control (onnavigate): clicking its "Go to [object]"
  // line jumps the rail to that section's object and FOCUSES its framed region on the canvas — the editor
  // counterpart of the viewer's focus={activeSection.start} (NarrativeReader.svelte). A section is bound to
  // its object at creation (add() uses currentObjectId); the spine is WALKED between objects, never rebound.
  import { formatClock, parseTimeFragment } from "@render/core";
  import type { Section } from "@render/core";
  import { matches } from "./shortcuts.js";

  let {
    sections,
    objects,
    currentObjectId,
    conflictedIds = new Set<string>(),
    activeSectionId = null,
    framingId = null,
    onchange,
    onremove,
    onframe,
    oncancelframe,
    onnavigate,
    onrequestcite,
  }: {
    sections: Section[];
    objects: ReadonlyArray<{ id: string; label: string; mediaType?: "image" | "sound" | "video" }>;
    /** The object the editor canvas is currently showing — sections targeting it are lit, the rest dimmed. */
    currentObjectId: string;
    /** Section ids with UNRESOLVED concurrent edits (plural rev-log heads; archie.structureRevlog ON —
     *  Archie-42f3). Their cards gate every edit affordance until resolved (merge contract C4); the
     *  resolve flow itself is Studio-UX territory (Archie-d71c/90f1), not built here. Default empty
     *  (flag off / no conflicts) ⇒ nothing changes. */
    conflictedIds?: ReadonlySet<string>;
    /** The section whose framed region is CURRENTLY shown on the canvas (App's focusSectionId) — this card is
     *  lit "active", distinguishing the navigated-to section from its object-siblings (which also light via .here). */
    activeSectionId?: string | null;
    /** The section whose camera is being framed right now (null = not framing). */
    framingId?: string | null;
    onchange: (sections: Section[]) => void;
    /** Remove a section. Not an `onchange`, because the host offers Undo for it. */
    onremove: (sectionId: string) => void;
    /** Ask App to frame this section's camera: rail-jumps to its object, then arms the canvas draw. */
    onframe: (sectionId: string) => void;
    /** Exit framing without capturing (the visible counterpart to Esc). */
    oncancelframe: () => void;
    /** Navigate to a section: jump the rail to its object and focus its framed region on the canvas
     *  (mirrors the viewer's NarrativeReader.activate — the card is how you move between the exhibit's objects). */
    onnavigate: (sectionId: string) => void;
    /** Open App's cite palette (⌘K) with an insert closure that splices the chosen link into a prose field
     *  — the SAME palette notes use; a Section's only structural link to a Note is this prose link (ADR-0005). */
    onrequestcite: (insert: (md: string) => void) => void;
  } = $props();

  // Per-section prose <textarea> refs, so the ⌘K palette / ¶Cite button can splice a link at the caret of
  // the right card's prose (the spine→note bridge — a Section references a Note via a prose link, never a
  // structural ref; ADR-0005).
  let proseEls = $state<Record<string, HTMLTextAreaElement | null>>({});
  // Per-section card refs (Archie-696d): when activeSectionId lands on THIS card — whether from the overview
  // spine deep link (App.openBeat) or the in-editor "Go to" control (onnavigate) — scroll it into view and
  // move focus there, so a screen reader announces the section it landed on (tabindex="-1" — a one-shot
  // focus target, not normally in the tab order). `pulseId` layers a TRANSIENT highlight on top of the
  // already-persistent `.active` border: a fading outline ring, never persisted/restored on refresh (ADR-0024
  // #1/#6 — this is screen state, not a place). Paired with the outline geometry (not just color) per the
  // spec's "must not rely on color alone".
  let cardEls = $state<Record<string, HTMLLIElement | null>>({});
  let pulseId = $state<string | null>(null);
  // Checked once (not reactive to a live OS-setting flip mid-session — matches how the rest of the app
  // treats this preference). The CSS `.card.pulse` media query is the belt to this suspenders: it alone
  // is enough to kill the animation, this just also keeps the scroll itself from being a moving jump.
  const prefersReducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  $effect(() => {
    const id = activeSectionId;
    if (!id) return;
    const el = cardEls[id];
    el?.scrollIntoView({ block: "center", behavior: prefersReducedMotion ? "auto" : "smooth" });
    el?.focus();
    pulseId = id;
    const t = setTimeout(() => { pulseId = null; }, 1200);
    return () => clearTimeout(t);
  });
  function citeInto(i: number, id: string) {
    const el = proseEls[id];
    if (!el) return;
    onrequestcite((md) => {
      const full = el.value;
      const start = el.selectionStart ?? full.length;
      const end = el.selectionEnd ?? full.length;
      update(i, { prose: full.slice(0, start) + md + full.slice(end) });
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + md.length, start + md.length); });
    });
  }

  const objectLabel = (id: string) => objects.find((o) => o.id === id)?.label ?? "a removed item";
  // AV-bound section → its camera is a MOMENT (`t=`), not a spatial region (`xywh=`).
  const avBound = (id: string) => { const m = objects.find((o) => o.id === id)?.mediaType; return m === "sound" || m === "video"; };
  // A human label for a section's framed camera. Empty string = not yet framed.
  function cameraLabel(s: Section): string {
    if (!s.start) return "";
    if (avBound(s.objectId)) { const t = parseTimeFragment(s.start); return t ? `${formatClock(t.start)}–${formatClock(t.end ?? t.start)}` : "moment"; }
    return "area set";
  }

  function update(i: number, patch: Partial<Section>) { onchange(sections.map((s, j) => (j === i ? { ...s, ...patch } : s))); }
  /** Give a section whose item was removed the item in view. The old framed view belonged to the old item. */
  function showCurrent(i: number) {
    onchange(sections.map((s, j) => { if (j !== i) return s; const { start: _, ...rest } = s; return { ...rest, objectId: currentObjectId }; }));
  }
  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= sections.length) return;
    const next = sections.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    onchange(next);
  }

  // Empty (0-beat) spine → render RECESSED: a quiet strip subordinate to the object Notes list below, so the
  // not-yet-started narrative never buries the notes the author is actually working in (staging spec §2).
  // Non-empty → full card weight.
  const isEmpty = $derived(sections.length === 0 && objects.length > 0);
  // Item-switch cue (staging spec §5): the author is on an object with NO beats of its own, while the spine
  // DOES hold beats (anchored to OTHER objects). All its cards are dimmed — teach that those beats belong to
  // other items and stay in the spine, and how to bring one here. Only meaningful when the spine is non-empty.
  const onBeatlessObject = $derived(
    !sections.some((s) => s.objectId === currentObjectId) && sections.some((s) => objects.some((o) => o.id === s.objectId)),
  );
  // Reorder path preview (staging spec §6): with ≥2 beats, name the walked path so the author grasps that
  // reorder = the visitor's route. "Section 1 → 2 → 3" is the ordinals; "[A] → [B]" the DISTINCT objects in
  // spine order (consecutive dupes collapsed — two beats on the same item are one stop on the walk).
  const canReorder = $derived(sections.length >= 2);
  const sectionPath = $derived(sections.map((_, i) => i + 1).join(" → "));
  const objectPath = $derived(
    sections
      .map((s) => objectLabel(s.objectId))
      .filter((lbl, i, arr) => i === 0 || lbl !== arr[i - 1])
      .join(" → "),
  );
</script>

<section class="spine" class:recessed={isEmpty}>
  {#if isEmpty}
    <!-- Recessed empty state (staging spec §2): eyebrow + ONE teaching line (the add CTA now lives in App's
         always-visible .panel-create, outside this collapsing body). Quiet, low weight, hairline frame. -->
    <p class="eyebrow">Exhibit narrative</p>
    <p class="empty">A section is one passage in this exhibit's narrative, shown with one media item. Your first will be shown with {objectLabel(currentObjectId)}.</p>
  {:else}
  <header>
    <p class="eyebrow">Exhibit narrative</p>
    <!-- Once the narrative is started the definition has been read — fold the lede behind a quiet
         disclosure so section cards start higher (usability pass 2026-07-18). Empty state keeps the
         full teaching line (that's where it's needed). -->
    <details class="about">
      <summary>What's a section?</summary>
      <p class="lede">A section is one passage in this exhibit's narrative, shown with one media item. Sections flow in order, carrying the reader from one to the next — and stay put as you switch between media items.</p>
    </details>
  </header>

  {#if objects.length === 0}
    <p class="empty">Add a media item to the exhibit first — every section is shown with one.</p>
  {:else if onBeatlessObject}
    <!-- Item-switch cue (staging spec §5): every card below is dimmed because none belong to the item now in
         view. Teach that the spine reaches across items, and how to bring a beat here. -->
    <p class="item-switch-cue">These sections belong to other media items — click one to jump to it, or add a new one here.</p>
  {/if}

  <ol class="cards">
    {#each sections as s, i (s.id)}
      {@const here = s.objectId === currentObjectId}
      {@const conflicted = conflictedIds.has(s.id)}
      {@const gone = !objects.some((o) => o.id === s.objectId)}
      {@const cam = cameraLabel(s)}
      {@const goLabel = here ? "Center the canvas on this section's framed view" : `Go to ${objectLabel(s.objectId)} and show this section's framed view`}
      <!-- tabindex="-1" + bind:this: a one-shot focus TARGET for the deep-link jump (Archie-696d) — not
           normally tabbable, but reachable via .focus() so a screen reader announces "Section N: title"
           on arrival. aria-label carries that name since the <li> has no other accessible name. -->
      <li class="card" class:here class:gone class:active={activeSectionId === s.id} class:framing={framingId === s.id}
        class:pulse={pulseId === s.id} bind:this={cardEls[s.id]} data-section-id={s.id} tabindex="-1"
        aria-label={`Section ${i + 1}${s.title ? `: ${s.title}` : ""}`}>
        <div class="ord">
          <span class="n">{i + 1}</span>
          <!-- Reorder arrows are HIDDEN (not shown-disabled) until ≥2 beats — a single beat has no order to set
               (staging spec §6). -->
          {#if canReorder}
            <div class="mv">
              <button onclick={() => move(i, -1)} disabled={i === 0 || conflicted} aria-label="Move up" title="Move up">▲</button>
              <button onclick={() => move(i, 1)} disabled={i === sections.length - 1 || conflicted} aria-label="Move down" title="Move down">▼</button>
            </div>
          {/if}
        </div>
        <div class="fields">
          {#if conflicted}
            <!-- Plural-head gate (Archie-42f3): this section was edited in two places at once — every edit
                 affordance below is disabled until the versions are reconciled (the resolve flow is the
                 Studio-UX map's Archie-d71c/90f1; this is data-honesty only, not conflict UI). -->
            <p class="conflict-note" role="status">Edited in two places at once — editing is paused until the versions are reconciled.</p>
          {/if}
          <input class="title" value={s.title} placeholder="Section title" aria-label="Section title" disabled={conflicted}
            onchange={(e) => update(i, { title: (e.currentTarget as HTMLInputElement).value })} />
          <!-- The card's NAVIGATION control: clicking the "Go to [object]" / "Showing [object]" line jumps the rail to that
               section's object and focuses its framed region on the canvas (onnavigate) — the editor
               counterpart of the viewer's focus={activeSection.start}.
               aria-current marks the section whose frame is currently shown; the action verb lives in the
               accessible name (aria-label), not just the title (which screen readers announce unreliably). -->
          {#if gone && objects.length > 0}
            <p class="gone-note">Its media item was removed.</p>
            <button type="button" class="go-to" onclick={() => showCurrent(i)} disabled={conflicted}>
              <span class="on-obj">Show {objectLabel(currentObjectId)} instead</span>
            </button>
          {:else}
          <button type="button" class="go-to" class:here onclick={() => onnavigate(s.id)}
            aria-current={activeSectionId === s.id ? "true" : undefined}
            title={goLabel} aria-label={goLabel}>
            <span class="go-glyph" aria-hidden="true">{here ? "◎" : "↗"}</span>
            <span class="on-obj">{here ? "Showing" : "Go to"} {objectLabel(s.objectId)}</span>
          </button>
          {/if}
          <div class="prose-wrap">
            <button type="button" class="cite" onclick={() => citeInto(i, s.id)} disabled={conflicted} title="Cite a note or exhibit (⌘K)"><span aria-hidden="true">¶</span> Cite <kbd>⌘K</kbd></button>
            <textarea class="prose" rows="2" bind:this={proseEls[s.id]} value={s.prose ?? ""} placeholder="Write this section…" aria-label="Section prose" disabled={conflicted}
              onkeydown={(e) => { if (matches(e, "⌘K")) { e.preventDefault(); citeInto(i, s.id); } }}
              onchange={(e) => update(i, { prose: (e.currentTarget as HTMLTextAreaElement).value })}></textarea>
          </div>
          <div class="camera">
            {#if framingId === s.id}
              <span class="framing-now">{avBound(s.objectId) ? "Set the moment on the recording" : "Set the area on the image"}</span>
              <button class="cancel" onclick={oncancelframe}>Cancel</button>
            {:else}
              <span class="cam" class:set={!!cam}>{cam ? (avBound(s.objectId) ? `⏱ ${cam}` : `▭ ${cam}`) : "Whole item shown"}</span>
              <button class="set-cam" onclick={() => onframe(s.id)} disabled={conflicted || gone}>{cam ? "Change view" : avBound(s.objectId) ? "Set moment" : "Set area"}</button>
            {/if}
          </div>
        </div>
        <button class="del" onclick={() => onremove(s.id)} disabled={conflicted} aria-label="Remove section" title="Remove section">✕</button>
      </li>
    {/each}
  </ol>

  {#if canReorder}
    <!-- Path preview (staging spec §6): the reorder defines the visitor's WALKED route. Naming it teaches
         that ▲/▼ aren't cosmetic ordering but the path through the exhibit. -->
    <p class="path-preview">Reading order: Section {sectionPath}{#if objectPath}, across {objectPath}{/if}. This is the path visitors walk.</p>
  {/if}

  {/if}
</section>

<style>
  /* The spine reads as an EXHIBIT-level region inside the object-local paper notebook: a warm paper card
     distinct from the per-object note list below it (Soft Static paper side). */
  .spine { display: flex; flex-direction: column; gap: var(--space-3); margin: 0 0 var(--space-4); padding: var(--space-3); background: var(--surface-canvas-raised); border: none; border-radius: var(--radius-lg); }
  /* Recessed (empty) spine: a quiet hairline strip with tighter padding,
     so a not-yet-started narrative stays subordinate to the object Notes list below (staging spec §2). */
  .spine.recessed { background: transparent; border: 1px solid var(--border-paper); padding: var(--space-2) var(--space-3); gap: var(--space-2); }
  .spine.recessed .eyebrow { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; opacity: 0.55; color: var(--ink-paper-secondary); }
  .spine.recessed .empty { font-size: 0.82rem; line-height: 1.55; opacity: 0.9; }
  .spine > header .eyebrow { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; opacity: 0.6; color: var(--ink-paper-secondary); }
  .spine > header .lede { margin: var(--space-1) 0 0; font-family: var(--font-body); font-size: 0.85rem; line-height: 1.6; color: var(--ink-paper-secondary); }
  /* The folded lede's disclosure (usability pass 2026-07-18) — quiet, eyebrow-adjacent dress. */
  .about { margin: var(--space-1) 0 0; }
  .about > summary { cursor: pointer; list-style: none; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); letter-spacing: 0.06em; color: var(--ink-paper-muted); transition: color 120ms ease; }
  .about > summary:hover { color: var(--accent-2); }
  .about > summary::-webkit-details-marker { display: none; }
  .about > summary::before { content: "▸ "; font-size: 0.7rem; }
  .about[open] > summary::before { content: "▾ "; }
  .empty { font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; color: var(--ink-paper-secondary); margin: 0; }
  /* Item-switch cue — a quiet teaching line above the (all-dimmed) cards; reads as guidance, not an error.
     The accent left-rule ties it to the spine without shouting. */
  .item-switch-cue { margin: 0; padding: var(--space-2) var(--space-3); font-family: var(--font-body); font-size: 0.82rem; line-height: 1.55; color: var(--ink-paper-secondary); background: var(--surface-paper); border-left: 2px solid var(--accent-2); border-radius: var(--radius-sm); }
  /* Path preview — a quiet caption under the cards naming the walked route; mono ordinals read as a sequence. */
  .path-preview { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); line-height: 1.6; letter-spacing: 0.03em; color: var(--ink-paper-muted); }

  /* The spine scrolls inside the panel (max 50vh) so a long narrative never pushes the notes + WADM form
     below the fold of the sidebar. */
  .cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); max-height: 50vh; overflow-y: auto; }
  /* A beat dims when it targets another object; lights when it targets the one you're viewing (scale cue).
     The lit state is a quiet signal: a subtle accent left-rule + full opacity, not a loud fill. */
  .card { display: flex; gap: var(--space-2); padding: var(--space-2); background: var(--surface-paper); border: none; border-left: 2px solid transparent; border-radius: var(--radius-md); opacity: 0.55; transition: opacity 160ms ease, border-color 160ms ease; }
  .card.gone { opacity: 1; } /* it asks for something */
  .card.here { opacity: 1; border-left-color: var(--accent); }
  /* Active = the card whose frame is CURRENTLY shown on the canvas (App.focusSectionId). The amber (--accent-2)
     rule (matching the nav glyph) marks the ONE navigated-to section apart from its object-siblings, which
     also light via .here (emerald). Source-ordered after .here so it wins the left-rule colour when both apply. */
  .card.active { opacity: 1; border-left-color: var(--accent-2); }
  .card.framing { opacity: 1; border-left-color: var(--accent); }
  /* A one-shot arrival pulse (Archie-696d): an expanding-then-fading outline RING on top of the persistent
     .active left-rule — geometry (offset growing, width shrinking), not just color, per the "not color
     alone" requirement. Never persisted; cleared 1.2s after landing (see NarrativeEditor's pulseId effect). */
  .card.pulse { animation: section-pulse 1.2s ease-out; }
  @keyframes section-pulse {
    0% { outline: 3px solid var(--accent-2); outline-offset: 1px; }
    100% { outline: 3px solid transparent; outline-offset: 8px; }
  }
  /* The pulse is decorative motion — kill it under prefers-reduced-motion. The card's
     .active border-left + the focus-driven scroll/aria-label still land the reader on the right section. */
  @media (prefers-reduced-motion: reduce) {
    .card.pulse { animation: none; }
  }

  .ord { display: flex; flex-direction: column; align-items: center; gap: var(--space-1); }
  .ord .n { font-family: var(--font-display-2); font-weight: 700; font-size: 1.05rem; color: var(--accent-2); }
  .mv { display: flex; flex-direction: column; gap: 2px; }
  .mv button { cursor: pointer; font-size: 0.55rem; line-height: 1; padding: 2px 5px; background: none; border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); color: var(--ink-paper-secondary); transition: color 120ms ease, border-color 120ms ease; }
  .mv button:disabled { opacity: 0.3; cursor: default; }
  .mv button:hover:not(:disabled) { color: var(--accent-2); border-color: var(--accent-2); }

  .fields { flex: 1; display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
  .title { font-family: var(--font-display); font-size: 1.1rem; font-weight: 400; line-height: 1.3; padding: var(--space-1) var(--space-2); background: var(--surface-canvas-raised); color: var(--ink-paper-primary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); }
  /* The "Go to / Showing [object]" line is the card's NAVIGATION control: click → jump the rail to that section's
     object and focus its framed region (onnavigate). A quiet full-width soft button — link-scent on hover
     (amber, --accent-2), never the rationed emerald. The ◎/↗ glyph signals "show me this section's view / go there". */
  .go-to { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-width: 0; margin: 0; padding: var(--space-1) var(--space-2); cursor: pointer; text-align: left; background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); transition: color 120ms ease, border-color 120ms ease, background 120ms ease; }
  .go-to:hover { border-color: var(--accent-2); background: var(--surface-paper-hover); }
  .go-to .go-glyph { font-size: 0.8rem; line-height: 1; color: var(--accent-2); opacity: 0.85; }
  .go-to:hover .on-obj { color: var(--accent-2); opacity: 1; }
  /* The object NAME is the descriptive content now (it leads the label), so render it natural-case — not the
     shouting uppercase eyebrow treatment; a proper item name like "Folio 1r" must read as a name. The "Go to" /
     "Showing" verb is sentence-case before it. Stays visually subordinate to the section Title above it. */
  .on-obj { font-family: var(--font-ui); font-size: 0.78rem; font-weight: 500; letter-spacing: 0.01em; min-width: 0; overflow-wrap: anywhere; opacity: 0.7; color: var(--ink-paper-secondary); transition: color 120ms ease, opacity 120ms ease; }
  .gone-note { margin: 0; font-family: var(--font-body); font-size: 0.85rem; color: var(--ink-paper-primary); }
  .prose-wrap { display: flex; flex-direction: column; gap: var(--space-1); }
  /* ¶ Cite — the SAME affordance the note Comment has; cites a note/exhibit into the prose (ADR-0005 bridge). */
  .prose-wrap .cite { align-self: flex-end; display: inline-flex; align-items: center; gap: var(--space-1); cursor: pointer; background: none; border: none; padding: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.7; color: var(--accent-2); transition: opacity 120ms ease, color 120ms ease; }
  .prose-wrap .cite:hover { opacity: 1; color: var(--accent-2); }
  .prose-wrap .cite kbd { font-family: var(--font-mono); font-size: 0.6rem; color: var(--ink-paper-muted); background: var(--surface-paper-hover); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); padding: 0 var(--space-1); }
  .prose { font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; padding: var(--space-2); background: var(--surface-canvas-raised); color: var(--ink-paper-primary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); resize: vertical; }
  .title:focus, .prose:focus { outline: none; border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-2-muted); }

  .camera { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .cam { font-family: var(--font-mono); font-size: 0.7rem; letter-spacing: 0.06em; opacity: 0.62; color: var(--ink-paper-muted); }
  .cam.set { opacity: 1; color: var(--ink-paper-secondary); }
  .framing-now { font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; color: var(--accent-2); }
  /* Frame / Cancel — both quiet secondary controls (the rationed emerald is reserved for Add). */
  .set-cam, .cancel { cursor: pointer; font-family: var(--font-ui); font-size: 0.7rem; letter-spacing: 0.1em; text-transform: uppercase; padding: 3px var(--space-2); border-radius: var(--radius-sm); transition: color 120ms ease, border-color 120ms ease; }
  .set-cam { background: var(--surface-canvas-raised); color: var(--accent-2); border: 1px solid var(--border-canvas); }
  .set-cam:hover { border-color: var(--accent-2); color: var(--accent-2); }
  .cancel { background: var(--surface-canvas-raised); color: var(--ink-paper-secondary); border: 1px solid var(--border-canvas); }
  .cancel:hover { color: var(--ink-paper-primary); border-color: var(--ink-paper-secondary); }

  .del { align-self: flex-start; cursor: pointer; font-size: 0.8rem; padding: 2px var(--space-1); background: none; border: none; border-radius: var(--radius-sm); color: var(--ink-paper-muted); transition: color 120ms ease; }
  .del:hover { color: var(--semantic-error); }
  .del:disabled { opacity: 0.3; cursor: default; }
  .del:disabled:hover { color: var(--ink-paper-muted); }

  /* Plural-head gate (Archie-42f3): a quiet warning line above the disabled fields — reads as a
     pause, not an error (the semantic-error red is reserved for destructive/failed states). */
  .conflict-note { margin: 0; padding: var(--space-1) var(--space-2); font-family: var(--font-body); font-size: 0.8rem; line-height: 1.5; color: var(--ink-paper-secondary); background: var(--surface-paper-hover); border-left: 2px solid var(--ink-paper-muted); border-radius: var(--radius-sm); }

</style>
