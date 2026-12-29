<script lang="ts">
  // A recording and where its notes fall in it: the picture or the wave, the browser's own controls, and a strip with
  // a mark for each note. The words are beside it, in the host's panel, and the two share one clock. The notes carry
  // `t=start,end`, and a note on a video can carry a box too (ADR-0006).
  import { isCaptionLine, whyNotLoaded, mediaFragmentOfAnnotation, parseTimeFragment, activeNoteIndex, clampSeekStart, formatClock, noteRows, stripMarkdown, type W3CAnnotation, type TimeRange } from "@render/core";
  import { useReader } from "../reader.svelte.js";
  import { isRemoteSource, releaseWithView } from "../resource-policy.js";
  import { recordingFailed } from "../product-copy.js";
  import { OFFLINE_ITEM } from "../status-copy.js";
  import type { NoteMarks } from "../note-list.js";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import BoxNumber from "@render/svelte/BoxNumber.svelte";
  import Status from "@render/svelte/Status.svelte";

  let { object, annotations = [], marks, surface, initialSelected = null, initialSeek, now = $bindable(null), onlocus }: {
    object: { source: string; label: string; mediaType?: "image" | "sound" | "video"; duration?: number };
    annotations?: W3CAnnotation[];
    marks: NoteMarks;
    surface: NoteSurface;
    /** The note that a link or the finder leads to. The recording waits, unplayed, at its moment. */
    initialSelected?: string | null | undefined;
    /** The time in a link, or a section's start. The recording waits there: it must not start by itself. */
    initialSeek?: string | undefined;
    /** The note that the recording is at. */
    now?: string | null;
    /** The same note, for the address, with its start: a link lands where the moment begins, and the address does not
     *  change with every frame. */
    onlocus?: ((l: { noteId: string | null; t: string | null }) => void) | undefined;
  } = $props();
  const reader = useReader();

  const blocked = $derived(reader.resources.offline && isRemoteSource(object));

  let mediaEl = $state<HTMLMediaElement | null>(null);
  let currentTime = $state(0);
  let mediaDuration = $state(0); // actual length from `loadedmetadata`; the marker strip's denominator
  let mediaError = $state(false); // the recording's file failed to load (missing / unsupported codec)
  let mediaReady = $state(false); // metadata arrived — until then a heavy recording is a dead box (#10)
  // The recording's length for positioning marks: the loaded media's own duration, else the published
  // value (voynich.ts o12 = 296s) so the strip can lay out before the file's metadata arrives.
  const dur = $derived(mediaDuration || object.duration || 0);


  interface Cue { id: string; preview: string; range: TimeRange; until: number | undefined; box?: { x: number; y: number; w: number; h: number } }
  // Notes carrying a temporal selector, sorted by start — the transcript spine. A video note may also carry
  // a spatial box (`t=…&xywh=percent:…`, ADR-0006) read via parseMediaFragment.
  const cues = $derived.by<Cue[]>(() => {
    const out: Cue[] = [];
    for (const a of annotations) {
      const f = mediaFragmentOfAnnotation(a);
      if (f.time) {
        out.push({ id: a.id, preview: stripMarkdown(surface.textOf(a)), range: f.time, until: isCaptionLine(a) ? undefined : f.time.end, ...(f.box ? { box: f.box } : {}) });
      }
    }
    return out.sort((x, y) => x.range.start - y.range.start);
  });
  // V51 — nothing is "being spoken" until the recording has actually started.
  //
  // `activeNoteIndex` answers a pure question: which range contains time t. At t=0, paused, never
  // played, a cue starting at 0:00 legitimately contains 0 — so the first transcript line rendered
  // already lit, claiming to be the line currently being spoken while nothing was playing. The
  // predicate was right and the question was wrong.
  //
  // `started` is the missing precondition: the playhead has moved, or playback has begun. It is
  // deliberately NOT `!paused` — a deep-link landing (`t=`) sets currentTime while staying paused,
  // and there the reader WAS sent to that moment, so lighting the line is correct. Only the untouched
  // head is silent.
  let playing = $state(false);
  const started = $derived(playing || currentTime > 0);
  const activeIdx = $derived(started ? activeNoteIndex(cues.map((c) => c.range), currentTime) : -1);
  $effect(() => {
    const c = activeIdx >= 0 ? cues[activeIdx] : undefined;
    now = c?.id ?? null;
    onlocus?.({ noteId: c?.id ?? null, t: c ? String(c.range.start) : null });
  });

  // Spatiotemporal regions visible at the current moment — each box shows while currentTime ∈ its window;
  // the active cue's box is emphasised. The read-side mirror of the Studio's frame-draw (ADR-0006).
  const videoBoxes = $derived.by(() =>
    cues
      .filter((c) => c.box && currentTime >= c.range.start && currentTime <= (c.range.end ?? c.range.start))
      .map((c) => ({ id: c.id, box: c.box!, active: cues[activeIdx]?.id === c.id })),
  );

  const isVideo = $derived(object.mediaType === "video");
  const mapped = $derived(cues.length > 0 && !mediaError && dur > 0);
  let mapHeight = $state(0);

  // Notes at one time stand below each other, as in Studio: each can be pressed, and each number can be read. A bar is
  // 24 px both ways (WCAG 2.5.8), also for a mouse: atmosphere.css makes no button smaller. More rows than leave the
  // recording its room scroll, and the edge where they go on fades, so that a row there does not look cut.
  const BAR = 24, ROW = 26;
  let trackWidth = $state(0), rowsShown = $state(0), rowsAbove = $state(0);
  const rows = $derived(noteRows(cues.map((c) => ({ start: c.range.start, end: c.range.end ?? c.range.start })), trackWidth ? (BAR * dur) / trackWidth : 0, dur || undefined));
  const rowsHeight = $derived(Math.max(1, ...rows.map((r) => r + 1)) * ROW);
  const mostHeight = $derived((isVideo ? 2 : 4.5) * ROW);

  // V50 (Archie-7b86): the audio object used to be an empty cream field with a browser-default
  // scrubber. WaveSurfer draws the recording's shape and makes it click-to-seek.
  //
  // ATTACHED, NOT OWNING: `media: mediaEl` binds it to the <audio> element that is already here, so
  // there is ONE media element and ONE clock — the existing `ontimeupdate`/`onplay` wiring, the
  // transcript's `currentTime`, and the temporal map all keep working untouched. Letting WaveSurfer
  // create its own element would have given the surface two clocks to disagree about.
  //
  // The import is dynamic on purpose: this component is already lazy, and a reader who never opens
  // an AUDIO object should not pay for a waveform library. (It is still declared in the viewer's
  // optimizeDeps.include — a lazy import is exactly the case that rule covers.)
  //
  // Failure is silent by design. A waveform is an enhancement over a working native player; if the
  // decode fails or the library will not load, the reader still has the recording and its controls.
  let waveformEl = $state<HTMLDivElement | null>(null);
  let waveReady = $state(false);
  // WaveSurfer decodes the whole file to draw it: 2.6 GB of memory for one hour, before the visitor presses play. Ten
  // minutes take about 0.3 GB. The player says how long the recording really is; the published length can be absent or
  // wrong, and counts only while, or when, the player cannot tell.
  const LONGEST_DRAWN = 600;
  const tooLong = $derived((mediaReady && Number.isFinite(mediaDuration) ? mediaDuration : object.duration ?? (mediaReady ? Infinity : 0)) > LONGEST_DRAWN);
  const draws = $derived(mediaReady && !tooLong);
  $effect(() => {
    if (isVideo || !draws || !waveformEl || !mediaEl || mediaError) return;
    const container = waveformEl;
    const token = (name: string) => getComputedStyle(container).getPropertyValue(name).trim();
    const media = mediaEl;
    let ws: { destroy: () => void } | null = null;
    let disposed = false;
    void (async () => {
      try {
        const { default: WaveSurfer } = await import("wavesurfer.js");
        if (disposed) return;
        const instance = WaveSurfer.create({
          container,
          media,
          height: 96,
          waveColor: token("--mist-blue"),
          progressColor: token("--accent"),
          cursorColor: token("--accent-2"),
          cursorWidth: 2,
          barWidth: 2,
          barGap: 1,
          barRadius: 2,
          normalize: true,
        });
        ws = instance;
        // It writes its styles into its markup. A page that forbids that (`style-src 'self'`) allows the same words as a sheet.
        const drawn = instance.getWrapper().getRootNode() as ShadowRoot;
        const style = drawn.querySelector("style");
        if (style && !style.sheet) {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(style.textContent ?? "");
          drawn.adoptedStyleSheets = [sheet];
        }
        instance.on("ready", () => { if (!disposed) waveReady = true; });
        instance.on("error", () => { if (!disposed) waveReady = false; });
      } catch (e) {
        console.warn("archie: the waveform could not be drawn; the player is unaffected", e);
      }
    })();
    return () => { disposed = true; waveReady = false; try { ws?.destroy(); } catch { /* teardown races a failed init */ } };
  });


  // Who goes to a moment hears the moment: the recording pauses at its end, once (W3C Media Fragments, 6.1). Play goes on
  // from there. Who moves the time is somewhere else, so nothing stops them. A line of captions is where to listen from, as
  // in the transcripts of YouTube and Able Player, so it has no `until`.
  let stopAt: number | undefined, sentTo = -1, soon: ReturnType<typeof setTimeout> | undefined;
  function goTo(t: number, end?: number) {
    mediaEl!.currentTime = currentTime = sentTo = t;
    stopAt = end !== undefined && end > t ? end : undefined;
  }
  function onTime() {
    if (!mediaEl) return;
    currentTime = mediaEl.currentTime;
    clearTimeout(soon);
    if (stopAt === undefined || mediaEl.paused) return;
    const left = stopAt - currentTime;
    if (left <= 0) { stopAt = undefined; mediaEl.pause(); }
    else if (left < 0.5) soon = setTimeout(onTime, (left * 1000) / mediaEl.playbackRate); // the player tells the time 4 times in a second
  }
  function onSeeking() { if (Math.abs(mediaEl!.currentTime - sentTo) > 0.05) stopAt = undefined; }
  // Travel the recording to a moment and play from there — the one motion both read surfaces share
  // (a transcript line, or a mark on the strip). Clamped so a stray click on the track can't overrun.
  function seekTo(t: number, end?: number) {
    if (!mediaEl) return;
    goTo(Math.max(0, dur ? Math.min(dur, t) : t), end);
    void mediaEl.play();
  }
  /** Go to a note's moment, and play. A note about the whole recording has none. */
  export function playNote(id: string) {
    const c = cues.find((x) => x.id === id);
    if (c) seekTo(c.range.start, c.until);
  }
  const arrival = $derived.by(() => {
    if (initialSeek) return initialSeek;
    const cue = cues.find((c) => c.id === initialSelected);
    return cue && `t=${cue.range.start}${cue.until === undefined ? "" : `,${cue.until}`}`;
  });
  let appliedInitialSeek: string | undefined;
  // Deep-link landing (4.7) and later narrative-section starts on the same mounted player: seek once
  // metadata is in, clamped to the real duration, and LEAVE IT PAUSED. Do not call `seekTo`, which
  // auto-plays.
  $effect(() => {
    if (!arrival && appliedInitialSeek) appliedInitialSeek = stopAt = undefined;
    if (!mediaEl || !mediaReady || !arrival || arrival === appliedInitialSeek) return;
    goTo(clampSeekStart(arrival, mediaDuration), parseTimeFragment(arrival)?.end);
    appliedInitialSeek = arrival;
  });
  // V29 — a video that loads fine and shows nothing.
  //
  // `<video onerror>` is the only guard this plate had, and for this failure it CANNOT fire: the
  // resource loads, metadata arrives, no `error` event is raised — there simply is no decodable
  // video track (an audio-only file served into a <video>, or a container whose video codec this
  // browser won't render). The reader gets a black rectangle with working controls and no
  // explanation, which is the one outcome worse than an honest failure.
  //
  // `videoWidth` is the signal `error` can't give: 0 before metadata, the true width after it for
  // any real video track, and still 0 afterwards for a file that has none. Checked only once
  // metadata is in, so it can't false-positive on the loading state.
  let noVideoTrack = $state(false);
  let film = $state<{ width: number; height: number } | null>(null);
  function onMeta() {
    mediaDuration = mediaEl?.duration ?? 0;
    mediaReady = true;
    if (!isVideo) return;
    const { videoWidth: width, videoHeight: height } = mediaEl as HTMLVideoElement;
    noVideoTrack = width === 0;
    film = width && height ? { width, height } : null;
  }
  // Click the bare strip (not a mark) → travel to that point in the recording (scrub the time axis).
  function trackSeek(e: MouseEvent, el: HTMLElement) {
    if (!dur) return;
    const r = el.getBoundingClientRect();
    seekTo(((e.clientX - r.left) / r.width) * dur);
  }
</script>

<div class="media-stage" class:video={isVideo} class:plays={!blocked && !mediaError} style:--map-height={`${mapped ? mapHeight : 0}px`}>
    <div class="media-region">
      <!-- Loading veil (#10): until metadata arrives a heavy recording is an indistinguishable-from-broken
           dead box — say so, so that it reads as "loading", not "failed". -->
      {#if !blocked && !mediaError && !mediaReady}
        <div class="media-loading"><Status text="Loading the recording…" /></div>
      {/if}
      <!-- The media on --surface-canvas, the same surface as the image canvas, so sound/image read
           as one kind of object. Controls are the native scrubber (read-only consumer). -->
      {#if blocked}
        <Status text={OFFLINE_ITEM} />
      {:else if mediaError}
        <Status error text={whyNotLoaded("recording", object.source, "media-src") ?? recordingFailed(object.source)} action={{ label: "Try again", run: () => { mediaReady = mediaError = false; } }} />
      {:else if isVideo}
        <div class="video-wrap" class:film style:--film-width={film?.width} style:--film-height={film?.height}>
          <!-- V29: the recording plays but has no picture — say so, instead of leaving a black plate
               that is indistinguishable from a broken one. The audio still works, so this is a notice
               beside the media, not the `media-failed` replacement. -->
          {#if noVideoTrack}
            <p class="media-notice">This recording has no picture — only sound. The controls below still play it.</p>
          {/if}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video bind:this={mediaEl} aria-label={object.label} use:releaseWithView src={object.source} controls onerror={() => (mediaError = true)} onloadedmetadata={onMeta} onplay={() => (playing = true)} onpause={() => (playing = false)} ontimeupdate={onTime} onseeking={onSeeking}></video>
          <!-- Spatiotemporal note regions (ADR-0006): the box appears on the frame during its time window. -->
          <div class="box-overlay" aria-hidden="true">
            {#each videoBoxes as b (b.id)}<div class="rbox" class:active={b.active} style={`left:${b.box.x}%;top:${b.box.y}%;width:${b.box.w}%;height:${b.box.h}%`}></div>{@const mark = marks.get(b.id)}{#if mark?.text}<BoxNumber box={b.box} {...mark} />{/if}{/each}
          </div>
        </div>
      {:else}
        <div class="audio-stage">
          <!-- V50: the waveform. It ATTACHES to the <audio> below (WaveSurfer's `media` option) rather
               than owning playback — one media element, one clock, and the native controls keep their
               keyboard and assistive-tech behaviour. Purely additive: if it never loads, the stage is
               exactly what it was. aria-hidden because it duplicates the scrubber's information in a
               form a screen reader cannot use; the <audio> element remains the accessible control. -->
          {#if !tooLong}<div class="waveform" bind:this={waveformEl} aria-hidden="true" class:pending={!waveReady}></div>{/if}
          <audio bind:this={mediaEl} aria-label={object.label} use:releaseWithView src={object.source} controls onerror={() => (mediaError = true)} onloadedmetadata={onMeta} onplay={() => (playing = true)} onpause={() => (playing = false)} ontimeupdate={onTime} onseeking={onSeeking}></audio>
        </div>
      {/if}

    </div>

    <!-- Temporal MAP: where each transcript note falls across the recording's length — a read-only
         mirror of the Studio annotation timeline (HANDOFF "AV affordance pareto-hybrid"). The native
         scrubber can't be marked (shadow DOM), so this sibling strip carries the marks. Click a mark to
         travel there; the note now playing is inked (shared `activeIdx`); a quiet line tracks position. -->
    {#if mapped}
      <div class="timeline" bind:offsetHeight={mapHeight}>
        <span class="tl-label">Where the notes fall in the recording</span>
        <div class="all-rows" class:more={rowsHeight - rowsShown - rowsAbove > 2} style:max-height={`${rowsHeight > mostHeight ? mostHeight : rowsHeight}px`} bind:clientHeight={rowsShown} onscroll={(e) => (rowsAbove = e.currentTarget.scrollTop)}>
        <div class="tl-track" role="presentation" bind:clientWidth={trackWidth} style:height={`${rowsHeight}px`} onclick={(e) => trackSeek(e, e.currentTarget)}>
          {#each cues as c, i (c.id)}
            <button type="button" class="tl-mark" class:active={i === activeIdx}
              style={`left:min(${(c.range.start / dur) * 100}%, 100% - ${BAR}px); width:max(${BAR}px, ${(((c.range.end ?? c.range.start) - c.range.start) / dur) * 100}%); top:${rows[i]! * ROW + 1}px; height:${BAR}px`}
              title={`${formatClock(c.range.start)} · ${c.preview}`}
              aria-label={`Note at ${formatClock(c.range.start)}: ${c.preview}`}
              onclick={(e) => { e.stopPropagation(); surface.open(c.id); }}>{marks.get(c.id)?.text}</button>
          {/each}
          <div class="tl-cursor" style={`left:${(currentTime / dur) * 100}%`} aria-hidden="true"></div>
        </div>
        </div>
      </div>
    {/if}
</div>

<style>
  .media-stage { flex: 1 1 auto; min-width: 0; min-height: 0; height: 100%; display: flex; flex-direction: column; background: var(--surface-canvas); }
  /* The player and the map of its notes stand together: a sound at the top, under its name, and a film in the middle. */
  .plays > .media-region { flex: 0 1 auto; }
  .plays:not(.video) { max-width: 62rem; }
  /* The box that a film is measured by: what the bar, the name and a phone's panel leave. */
  .plays.video { justify-content: safe center; container-type: size; }
  /* In a short window the media scrolls in its own row, so it cannot run under the rows below it. */
  .media-region { position: relative; flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; align-items: safe center; justify-content: center; padding: var(--space-4); }
  .video > .media-region { padding-block: var(--space-2); }
  /* Loading veil (#10) — over the stage until metadata arrives. */
  .media-loading { position: absolute; inset: 0; z-index: 1; }

  /* Temporal map: the recording's full length as a soft strip, each note a mark at its moment. A time
     axis, not a scrubber overlay: its width is the media column, not the rendered frame, so a
     letterboxed video still maps marks honestly. The note now playing is the one rationed signal. */
  .timeline { flex: 0 1000 auto; display: flex; flex-direction: column; padding: 0 var(--space-4) var(--space-4); }
  .tl-label { display: block; margin-bottom: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .all-rows { flex: 0 1 auto; min-height: 26px; overflow: hidden auto; }
  .more { mask: linear-gradient(#000 calc(100% - 13px), rgb(0 0 0 / 0.2)); }
  @media print { .all-rows { max-height: none !important; mask: none; } }
  .tl-track { position: relative; background: var(--surface-canvas-overlay); border: none; border-radius: var(--radius-sm); cursor: pointer; overflow: hidden; }
  .tl-mark { position: absolute; box-sizing: border-box; padding: 0 3px; overflow: hidden; text-align: left; font-family: var(--font-ui); font-size: 11px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; color: #fff; box-shadow: 0 0 0 1px var(--surface-canvas-overlay); cursor: pointer; background: color-mix(in srgb, var(--mist-blue) 80%, #000); border: none; border-radius: var(--radius); transition: background 160ms ease; }
  .tl-mark:hover { background: var(--accent-3); }
  .tl-mark.active { background: var(--accent); }
  .tl-mark:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; z-index: 2; }
  .tl-cursor { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--ink-canvas-secondary); pointer-events: none; }

  .audio-stage { width: 100%; max-width: 60rem; }
  .audio-stage audio { width: 100%; margin-top: var(--space-2); }
  /* Reserved height from the start, so the stage does not jump when the waveform arrives, and a failed load leaves a
     calm gap rather than a collapse. A recording that is too long to draw has no such element. */
  .waveform { width: 100%; min-height: 96px; }
  .waveform.pending { opacity: 0; }
  /* V29: a notice, not a failure — the recording still plays, it just has no picture. Sits above the
     plate rather than replacing it, so the controls stay exactly where the reader expects them. */
  .media-notice { margin: 0 0 var(--space-3); max-width: 32rem; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); text-align: center; }
  /* The wrap hugs the rendered video so the overlay aligns with the frame (boxes are % of the frame). */
  .video-wrap { position: relative; display: inline-block; max-width: 100%; max-height: 100%; line-height: 0; }
  .video-wrap video { display: block; max-width: 100%; max-height: 78cqh; }
  /* The whole film with its controls, above the map of its notes. A small one grows to twice its size: more than that
     shows its pixels. */
  .film { width: min(100%, 2px * var(--film-width), (100cqh - 2 * var(--space-2) - var(--map-height)) * var(--film-width) / var(--film-height)); }
  .film video { width: 100%; max-height: none; }
  .box-overlay { position: absolute; inset: 0; pointer-events: none; }
  /* Lines only, as on a picture: a fill hides what the note is about. The light and the dark line beside the colour keep
     it visible on any film. The open note's have the widths of selection-halo.ts. */
  .rbox { position: absolute; box-sizing: border-box; border: 1.5px solid var(--accent-3); border-radius: var(--radius-sm); --edge: 1px; --light: rgb(255 255 255 / 0.8); --dark: transparent; box-shadow: 0 0 0 var(--edge) var(--light), 0 0 0 calc(2 * var(--edge)) var(--dark), inset 0 0 0 var(--edge) var(--light), inset 0 0 0 calc(2 * var(--edge)) var(--dark); }
  .rbox.active { border: 2px solid var(--accent); --edge: 1.25px; --light: #fff; --dark: rgb(0 0 0 / 0.55); }

</style>
