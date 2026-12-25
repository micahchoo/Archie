<script lang="ts">
  // The two modal surfaces an open note can move to: the reading sheet and the lightbox. Every reading
  // host mounts this once, beside its layout. The docked card stays in each host, because its slot
  // differs.
  import type { NoteSurface } from "../note-surface.svelte.js";
  import NoteLightbox from "./NoteLightbox.svelte";
  import ReadingSheet from "./ReadingSheet.svelte";

  let { surface }: { surface: NoteSurface } = $props();
</script>

{#if surface.lightbox}
  <NoteLightbox media={surface.lightbox.media} text={surface.lightbox.text} index={surface.lightbox.index} onclose={surface.closeLightbox} />
{/if}

{#if surface.readingSheet && surface.current}
  <!-- The sheet is the SAME note at reading size: it takes the card's props, not a text snapshot. That
       is what makes the sheet's header identical to the card's by construction (V64) and what stops
       media/tags/geo vanishing on expand.

       Closing the sheet is "read less", not "dismiss the note": it collapses back to the card and
       deliberately leaves `selected` alone. Only the card's × clears selection (see its `onclose`
       in each host; anvil ADR-0007 F5, "on close … clear the canvas's selected state"). This is the one
       place the two dismissals diverge, and the divergence is the point.

       ONE MODAL AT A TIME. Giving the sheet the card's whole prop set closed a real gap (tags, media
       and geo used to vanish on expand) and opened a new one: the sheet is `aria-modal="true"`, and
       both of the things its chips and tiles can open — the finder (SearchOverlay) and the lightbox
       (NoteLightbox) — are `aria-modal="true"` too. Clicking a tag chip inside the sheet stacked two
       modals, each asserting to assistive tech that everything outside it is hidden, and one of them
       necessarily lying. So both routes CLOSE the sheet first: the new surface REPLACES it rather
       than covering it. This is the same one-at-a-time posture the whole slice rests on, applied to
       the surfaces the note can reach.

       The alternative with precedent was to not forward these at sheet size at all — NotePopup
       already withholds ⤢ there (see its header block), so "drop an affordance the sheet can't
       honour" is an established pattern in this component. It is not the same case. ⤢ at sheet size
       is MEANINGLESS — it offers to expand what is already expanded, so withholding it costs the
       reader nothing. A tag chip and a media tile are meaningful at any size: the chip is how you
       find the other notes sharing a tag, the tile is how you see the image. Withholding them would
       make the sheet show LESS than the card it came from — which is V64's exact shape, reintroduced
       in miniature by the fix for it. Replace keeps the sheet a full peer of the card; and unlike
       "render them inert", it leaves no control that looks clickable and isn't. -->
  <ReadingSheet
    eyebrow={surface.eyebrow}
    text={surface.noteParts.text}
    media={surface.noteParts.media}
    tags={surface.tags}
    geoCoord={surface.geoCoord}
    onclose={surface.sheetClose}
    onopenfinder={surface.sheetFinder}
    onmedia={surface.sheetMedia}
  />
{/if}
