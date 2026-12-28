<script lang="ts">
/**
 * @surface canvas
 * @composes av-annotation
 * @variants audio, video
 * @constraint canvas surface: dark tokens (--surface-canvas, --ink-canvas-*); Wavesurfer waveform for audio, <video> + frame-draw overlay for video
 */
  // Studio AV authoring surface (archie-av Q-1; ADR-0006). Annotate audio/video BY HAND — the
  // temporal analogue of the OSD draw tool. AUDIO: a WaveSurfer WAVEFORM (drag = a `t=` cue; donor field-studio).
  // VIDEO: a plain <video> + a frame-draw OVERLAY — draw a box on a frame (the `xywh`, in PERCENT, donor
  // osd-audio-video/video-canvas.html) combined with the markbar's time window into a SPATIOTEMPORAL selector
  // `t=…&xywh=percent:…` via core `mediaFragmentValue`. Notes edit in the marker popover (App); browser-only.
  import type { Snippet } from "svelte";
  import { mediaFragmentOfAnnotation, activeNoteIndex, formatClock, transcriptTextOf, type Box, type W3CAnnotation, type TimeRange } from "@render/core";
  import { matches, typingInField } from "./shortcuts.js";
  import { modality } from "./modality.svelte";
  import { isTauri, fetchRemoteAsBlobUrl } from "./tauri-fs.js";
  import { readPeaks, savePeaks } from "./store.js";
  import { LOCAL_TEXT_IMPORT_MAX_BYTES } from "./ingest-flows.js";

  let {
    source,
    label,
    mediaType,
    slug,
    objectId,
    assetName,
    annotations = [],
    selected = $bindable(null),
    oncreate,
    oncreatewhole,
    onimport,
    onimporterror,
    ondownloadcaptions,
    destination,
    onmarkerrect,
  }: {
    source: string;
    label: string;
    mediaType?: "image" | "sound" | "video";
    /** Where the waveform is kept: the exhibit, and in it the name of the imported file, or the object's id
     *  for a recording that is only linked. Without them it is decoded on every open. */
    slug?: string;
    objectId?: string;
    /** Null when the recording is linked. */
    assetName?: string | null;
    annotations?: W3CAnnotation[];
    selected?: string | null;
    /** Create a time note (audio/video), optionally with a spatial frame region (video → spatiotemporal). */
    oncreate: (start: number, end?: number, box?: Box) => void;
    /** Create a whole-object Note on this recording — no time range (bare canvas IRI, ADR-0018). */
    oncreatewhole?: () => void;
    onimport?: (text: string) => void;
    /** A captions file was rejected before reading it — too
     *  large to be a real .vtt/.srt. Distinct from `onimport` so the caller can tell "nothing to import"
     *  apart from "refused to try". */
    onimporterror?: (msg: string) => void;
    /** Save this item's captions as a file. Absent when it has none, so no control offers an empty file. */
    ondownloadcaptions?: ((format: "vtt" | "srt") => void) | undefined;
    /** Says which reading a new note or caption goes to. Absent when the exhibit has no readings to choose from. */
    destination?: Snippet | undefined;
    /** Screen-rect (VIEWPORT coords; host popover is position:fixed) of the selected cue's locus — an audio
     *  waveform region, or a video frame box. Null when nothing's selected / not resolvable (ADR-0006). */
    onmarkerrect?: (rect: { left: number; top: number; right: number; bottom: number } | null) => void;
  } = $props();

  let mediaEl = $state<HTMLMediaElement | null>(null); // video only
  let waveformEl = $state<HTMLDivElement | null>(null); // audio waveform container
  let overlayEl = $state<HTMLDivElement | null>(null); // video frame-draw overlay
  let currentTime = $state(0);
  let markedIn = $state<number | null>(null); // pending in-point (visible + abandonable)
  let isPlaying = $state(false);
  let wsReady = $state(false);
  let wsError = $state<string | null>(null); // decode/CORS failure (external URLs may block; local files don't)

  const isVideo = $derived(mediaType === "video");

  // Resolve the media URL ONCE for both the waveform and the <video>. The webview's own media loader
  // (wavesurfer's fetch AND the <video> element) fails "Load failed" on remote hosts that cross-origin-
  // redirect (e.g. archive.org → a mirror). On desktop, pull the bytes via NATIVE Tauri http and serve
  // a same-origin blob: URL. Local / blob / data sources pass straight through (resolved === source).
  let resolved = $state("");
  let mediaError = $state<string | null>(null); // native-fetch failure (desktop remote media)
  $effect(() => {
    const src = source;
    let blob: string | null = null;
    let cancelled = false;
    mediaError = null;
    resolved = "";
    void (async () => {
      let url = src;
      if (isTauri() && /^https?:\/\//i.test(src)) {
        try {
          blob = await fetchRemoteAsBlobUrl(src);
          if (cancelled) { URL.revokeObjectURL(blob); return; }
          url = blob;
        } catch (e) { mediaError = e instanceof Error ? e.message : String(e); console.error("AV native media fetch failed:", e); }
      }
      if (!cancelled) resolved = url;
    })();
    return () => { cancelled = true; if (blob) URL.revokeObjectURL(blob); };
  });
  // Parse the (possibly spatiotemporal) selector — one source for both the time range and the frame box.
  const rangeOf = (a: W3CAnnotation): TimeRange | null => mediaFragmentOfAnnotation(a).time ?? null;
  const boxOf = (a: W3CAnnotation): Box | null => mediaFragmentOfAnnotation(a).box ?? null;

  const cues = $derived(annotations.map(rangeOf));
  const activeIdx = $derived(activeNoteIndex(cues, currentTime));
  const activeText = $derived.by(() => {
    const a = annotations[activeIdx];
    return a ? noteLead(a) : "";
  });
  // Plain-language label for the create button — states exactly what the note will cover, no "playhead"/"5s"/"in"
  // jargon. "0:12 → 0:42" (a span you marked) or "at 0:42" (a moment here); "box · " prefix when a video region is set.
  const addLabel = $derived.by(() => {
    const span = markedIn !== null ? `${formatClock(markedIn)} → ${formatClock(currentTime)}` : `at ${formatClock(currentTime)}`;
    return `Add note (${isVideo && draftBox ? "box · " : ""}${span})`;
  });

  // --- VIDEO frame-draw (donor: video-canvas.html). The overlay box is PERCENT of the frame (resolution-
  // independent). Saved boxes show only while currentTime ∈ their [start,end]; the draft box previews the next. ---
  // Draw-first: the frame overlay is ALWAYS the draw surface (no arm-toggle) — drag draws a box, a plain
  // click does nothing (play is the spacebar / transport button, not a frame click). isDragging lights the
  // "you're drawing" outline only while a drag is in flight.
  let isDragging = $state(false);
  let draftBox = $state<Box | null>(null); // the pending region for the next note
  let spatialDrag: { startX: number; startY: number } | null = null;
  const frameBoxes = $derived.by(() => {
    const out: { box: Box; sel: boolean }[] = [];
    for (const a of annotations) {
      const f = mediaFragmentOfAnnotation(a);
      if (f.box && f.time && currentTime >= f.time.start && currentTime <= (f.time.end ?? f.time.start)) {
        out.push({ box: f.box, sel: a.id === selected });
      }
    }
    return out;
  });
  // Video annotation TIMELINE (videojs-annotation affordance): each timed note is a range BAR on a strip
  // under the video — click to seek+select, the active one (currentTime ∈ range) lit, a playhead shows
  // position, hover shows the note text. Gives video the temporal map audio gets from its waveform.
  let duration = $state(0);
  const noteLead = (a: W3CAnnotation): string => transcriptTextOf(a).trim();
  const videoMarkers = $derived.by(() => {
    const out: { id: string; start: number; end: number; lead: string; sel: boolean; active: boolean }[] = [];
    for (const a of annotations) {
      const t = rangeOf(a);
      if (!t || a.id == null) continue;
      const end = t.end ?? t.start;
      out.push({ id: a.id, start: t.start, end, lead: noteLead(a) || "No text yet", sel: a.id === selected, active: currentTime >= t.start && currentTime <= end });
    }
    return out.sort((x, y) => x.start - y.start);
  });
  function selectMarker(id: string, start: number) { seek(start); selected = id; }
  // Arrow keys (←/→) step between annotations in time order — discoverability (videojs affordance).
  function stepMarker(dir: -1 | 1) {
    if (videoMarkers.length === 0) return;
    const i = videoMarkers.findIndex((m) => m.id === selected);
    const at = i < 0 ? (dir > 0 ? -1 : videoMarkers.length) : i;
    const next = videoMarkers[Math.max(0, Math.min(videoMarkers.length - 1, at + dir))];
    if (next) selectMarker(next.id, next.start);
  }
  // Click the timeline background → seek to that time (scrub the strip).
  function timelineSeek(e: MouseEvent, el: HTMLElement) {
    if (!duration) return;
    const r = el.getBoundingClientRect();
    seek(Math.max(0, Math.min(duration, ((e.clientX - r.left) / r.width) * duration)));
  }
  function overlayDown(e: MouseEvent) {
    if (!overlayEl) return; // draw-first: the overlay is always armed; a drag draws, a plain click is a no-op
    const r = overlayEl.getBoundingClientRect();
    spatialDrag = { startX: ((e.clientX - r.left) / r.width) * 100, startY: ((e.clientY - r.top) / r.height) * 100 };
    isDragging = true;
    e.preventDefault();
  }
  function overlayMove(e: MouseEvent) {
    if (!spatialDrag || !overlayEl) return;
    const r = overlayEl.getBoundingClientRect();
    const clamp = (v: number) => Math.max(0, Math.min(100, v));
    const x = clamp(((e.clientX - r.left) / r.width) * 100);
    const y = clamp(((e.clientY - r.top) / r.height) * 100);
    draftBox = { x: Math.min(spatialDrag.startX, x), y: Math.min(spatialDrag.startY, y), w: Math.abs(x - spatialDrag.startX), h: Math.abs(y - spatialDrag.startY) };
  }
  function onWindowMouseUp() {
    if (!spatialDrag) return;
    spatialDrag = null;
    isDragging = false;
    // A plain click (no real drag) leaves a zero/sliver box — discard it so a stray click never sets a region.
    if (draftBox && (draftBox.w < 1 || draftBox.h < 1)) draftBox = null;
  }

  // --- WaveSurfer (audio only): the waveform IS the temporal draw surface. Regions = the `t=` cues. ---
  // `any`: dynamically-imported browser lib (glue, not core)
  let ws: any = null;
  let wsRegions: any = null;
  let addingRegions = false; // guard: ignore `region-created` while we add EXISTING cues programmatically

  export const playhead = (): number => (isVideo ? (mediaEl?.currentTime ?? currentTime) : (ws?.getCurrentTime?.() ?? currentTime));
  function seek(t: number) {
    if (isVideo) { if (mediaEl) mediaEl.currentTime = t; }
    else ws?.setTime?.(t);
  }
  function renderRegions() {
    if (!wsRegions || !wsReady) return;
    addingRegions = true;
    wsRegions.clearRegions();
    for (const a of annotations) {
      const r = rangeOf(a);
      if (r) wsRegions.addRegion({ id: a.id, start: r.start, end: r.end ?? r.start + 0.1, drag: false, resize: false, color: "rgba(240,99,28,0.14)" });
    }
    addingRegions = false;
  }
  // The selected cue's screen rect for the popover anchor (VIEWPORT coords). Audio → from the cue's time
  // fraction across the waveform container; Video → from the note's frame box across the <video> rect (the
  // box position is fixed in the frame, independent of playback time). Never strands at the page corner.
  function emitRegionRect() {
    if (!onmarkerrect) return;
    if (isVideo) {
      if (!mediaEl || selected == null) { onmarkerrect(null); return; }
      const vr = mediaEl.getBoundingClientRect();
      const box = (() => { const a = annotations.find((n) => n.id === selected); return a ? boxOf(a) : null; })();
      if (box) onmarkerrect({ left: vr.left + (box.x / 100) * vr.width, top: vr.top + (box.y / 100) * vr.height, right: vr.left + ((box.x + box.w) / 100) * vr.width, bottom: vr.top + ((box.y + box.h) / 100) * vr.height });
      else onmarkerrect({ left: vr.left, top: vr.top, right: vr.left + 8, bottom: vr.top + 8 }); // time-only note → top-left of the frame
      return;
    }
    if (!waveformEl || selected == null) { onmarkerrect(null); return; }
    const wf = waveformEl.getBoundingClientRect();
    if (wf.width === 0) { onmarkerrect(null); return; }
    const a = annotations.find((n) => n.id === selected);
    const r = a ? rangeOf(a) : null;
    const dur = ws?.getDuration?.() ?? 0;
    if (!r || !dur) { onmarkerrect({ left: wf.left, top: wf.top, right: wf.left + 8, bottom: wf.bottom }); return; }
    const sf = Math.max(0, Math.min(1, r.start / dur));
    const ef = Math.max(sf, Math.min(1, (r.end ?? r.start) / dur));
    onmarkerrect({ left: wf.left + sf * wf.width, top: wf.top, right: wf.left + ef * wf.width, bottom: wf.bottom });
  }

  // Initialise WaveSurfer for an audio object (dynamic import — never runs for video or during SSR).
  $effect(() => {
    if (isVideo || !waveformEl || !resolved) return;
    wsReady = false;
    wsError = null;
    let disposed = false;
    let disableDrag: (() => void) | null = null;
    const loadUrl = resolved; // already native-resolved (blob: on desktop for remote media)
    const cacheSlug = slug;
    const linked = !assetName;
    const cacheName = assetName ?? objectId;
    const canCache = !!cacheSlug && !!cacheName;
    (async () => {
      const [{ default: WaveSurfer }, { default: RegionsPlugin }] = await Promise.all([
        import("wavesurfer.js"),
        import("wavesurfer.js/dist/plugins/regions.js"),
      ]);
      if (disposed || !waveformEl) return;
      // Cached peaks → render the waveform INSTANTLY: WaveSurfer draws from `peaks` + `duration` and
      // never fetches or decodes the audio (the <audio> element still streams it for playback). On a
      // miss, WaveSurfer decodes once as before and we bank the peaks on `ready` so the NEXT open skips
      // the decode.
      const cached = canCache ? await readPeaks(cacheSlug!, cacheName!).catch(() => null) : null;
      if (disposed || !waveformEl) return;
      const regions = RegionsPlugin.create();
      const instance = WaveSurfer.create({
        container: waveformEl,
        url: loadUrl,
        ...(cached ? { peaks: cached.peaks, duration: cached.duration } : {}),
        height: 96,
        waveColor: "#6B7D6A",
        progressColor: "#3A8C5D",
        cursorColor: "#9A7B39",
        cursorWidth: 2,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        normalize: true,
        plugins: [regions],
      });
      ws = instance;
      wsRegions = regions;
      let decoded = !cached;
      // The owner of a linked file can replace it. Another length shows that; the media element reads the
      // length by itself. In the same player: destroying it would revoke the desktop's blob: URL.
      if (cached && linked) {
        instance.getMediaElement().addEventListener("loadedmetadata", () => {
          if (disposed || Math.abs(instance.getDuration() - cached.duration) <= 1) return;
          decoded = true;
          void instance.load(loadUrl).catch(() => {}); // the "error" handler below tells the author
        }, { once: true });
      }
      instance.on("ready", () => {
        wsReady = true;
        // Just decoded → bank its peaks (1024 pts/channel is ample: the ~768px
        // waveform only paints ~256 bars). Fire-and-forget: a cache-write failure never blocks editing.
        if (canCache && decoded) {
          try {
            void savePeaks(cacheSlug!, cacheName!, { v: 1, duration: instance.getDuration(), peaks: instance.exportPeaks({ maxLength: 1024 }) })
              .catch((e) => console.warn("AV peak-cache write failed:", e));
          } catch (e) { console.warn("AV peak export failed:", e); }
        }
        renderRegions();
        disableDrag?.(); // a second "ready" follows a second decode
        disableDrag = regions.enableDragSelection({ color: "rgba(240,99,28,0.20)" });
        emitRegionRect();
      });
      instance.on("error", (err: unknown) => { console.error("AV wavesurfer load failed:", err); wsError = err instanceof Error ? err.message : String(err); });
      instance.on("timeupdate", (t: number) => { currentTime = t; });
      instance.on("play", () => (isPlaying = true));
      instance.on("pause", () => (isPlaying = false));
      instance.on("finish", () => (isPlaying = false));
      regions.on("region-created", (region: { start: number; end: number; remove: () => void }) => {
        if (addingRegions) return;
        const { start, end } = region;
        region.remove();
        oncreate(start, Math.max(end, start + 0.1));
      });
      regions.on("region-clicked", (region: { id: string; start: number }, e: MouseEvent) => {
        e.stopPropagation();
        instance.setTime(region.start);
        selected = region.id;
      });
    })();
    return () => {
      disposed = true;
      disableDrag?.();
      ws?.destroy?.();
      ws = null;
      wsRegions = null;
      wsReady = false;
    };
  });

  // Re-render audio regions on cue-set change; re-anchor the popover on selection / readiness / time.
  $effect(() => { void annotations; if (wsReady) { renderRegions(); emitRegionRect(); } });
  $effect(() => { void selected; void wsReady; void currentTime; emitRegionRect(); });

  // Seek the player when a note is selected from the shared sidebar list (audio WS + video).
  let prevSelected: string | null = null;
  $effect(() => {
    if (selected && selected !== prevSelected) {
      const r = (() => { const a = annotations.find((n) => n.id === selected); return a ? rangeOf(a) : null; })();
      if (r) seek(r.start);
    }
    prevSelected = selected;
  });

  async function loadTranscript(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      if (file.size > LOCAL_TEXT_IMPORT_MAX_BYTES) {
        onimporterror?.(`“${file.name}” is too large (${Math.round(file.size / (1024 * 1024))} MB) to import as captions — check it's really a .vtt or .srt file.`);
      } else if (onimport) {
        onimport(await file.text());
      }
    }
    input.value = "";
  }
  function setIn() { markedIn = playhead(); }
  // Create a note: time window (marked in → here, or this moment) + the draft frame box (video → spatiotemporal).
  function addNote() {
    const now = playhead();
    const start = markedIn ?? now;
    const end = markedIn !== null ? Math.max(now, markedIn + 0.1) : undefined;
    markedIn = null;
    const box = isVideo && draftBox ? draftBox : undefined;
    draftBox = null;
    oncreate(start, end, box);
  }
  function togglePlay() {
    if (isVideo) { if (mediaEl) { if (mediaEl.paused) void mediaEl.play(); else mediaEl.pause(); } }
    else ws?.playPause?.();
  }
  // AV keyboard shortcuts (registry-driven). Active whenever this editor is mounted (an AV object is open).
  function onAvKey(e: KeyboardEvent) {
    // A scrimmed surface over the AV editor (ShortcutsHelp / Tutorial / Readings …) owns the keyboard —
    // don't let Space/←/→/I/N play media, step markers, or ADD a note behind the scrim (Archie-5968).
    if (modality.hasScrim) return;
    if (typingInField(e)) return;
    if (matches(e, "Space")) { e.preventDefault(); togglePlay(); }
    else if (matches(e, "←")) { e.preventDefault(); stepMarker(-1); }
    else if (matches(e, "→")) { e.preventDefault(); stepMarker(1); }
    else if (matches(e, "I")) { e.preventDefault(); setIn(); }
    else if (matches(e, "N")) { e.preventDefault(); addNote(); }
    else if (matches(e, "B") && isVideo && draftBox) { e.preventDefault(); draftBox = null; } // clear the pending frame box
  }
</script>

<svelte:window onmouseup={onWindowMouseUp} onkeydown={onAvKey} />

<div class="av" class:video={isVideo}>
  {#if isVideo}
    <div class="video-wrap" class:capturing={isDragging || draftBox}>
      <!-- svelte-ignore a11y_media_has_caption -->
      <!-- No native `controls`: the frame is draw-first, so the overlay owns the whole frame. Playback is the
           spacebar / transport button below; seeking is the notes timeline. -->
      <video bind:this={mediaEl} src={resolved}
        onloadedmetadata={() => (duration = mediaEl?.duration ?? 0)}
        ontimeupdate={() => (currentTime = mediaEl?.currentTime ?? 0)}
        onplay={() => (isPlaying = true)} onpause={() => (isPlaying = false)}></video>
      <!-- Frame-draw overlay: ALWAYS the draw surface (draw-first) — drag draws a box. Boxes are PERCENT of
           the frame; saved boxes show only during their time window (donor). -->
      <div class="frame-overlay" bind:this={overlayEl} role="presentation" onmousedown={overlayDown} onmousemove={overlayMove}>
        {#each frameBoxes as fb}<div class="frame-box" class:sel={fb.sel} style={`left:${fb.box.x}%;top:${fb.box.y}%;width:${fb.box.w}%;height:${fb.box.h}%`}></div>{/each}
        {#if draftBox}<div class="frame-box draft" style={`left:${draftBox.x}%;top:${draftBox.y}%;width:${draftBox.w}%;height:${draftBox.h}%`}></div>{/if}
      </div>
      {#if isDragging}<div class="capture-hint" aria-hidden="true">Drawing a box on the video</div>{/if}
      {#if mediaError}<div class="capture-hint" role="status">Couldn't load this video. [fetch:{mediaError}]</div>{/if}
    </div>
    <!-- Video transport (frame is draw-first, so play lives here, not on the frame). -->
    <div class="transport video-transport">
      <button class="play" onclick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>{isPlaying ? "⏸ Pause" : "▶ Play"}</button>
      <span class="wave-hint">Drag on the video to draw a box · <kbd>Space</kbd> plays · the timeline below seeks · <kbd>←</kbd> <kbd>→</kbd> step notes</span>
    </div>
    <!-- Annotation timeline (videojs affordance): notes as range bars; click to seek+select, hover for the
         text, ← → to step between them, playhead shows where you are. -->
    <div class="vtimeline" role="group" aria-label="Notes timeline — use ← → to step between notes">
      <div class="vt-track" role="presentation" onclick={(e) => timelineSeek(e, e.currentTarget as HTMLElement)}>
        {#each videoMarkers as m (m.id)}
          <button type="button" class="vt-bar" class:sel={m.sel} class:active={m.active}
            style={`left:${(m.start / (duration || 1)) * 100}%; width:${Math.max(0.8, ((m.end - m.start) / (duration || 1)) * 100)}%`}
            title={`${formatClock(m.start)}–${formatClock(m.end)} · ${m.lead}`}
            onclick={(e) => { e.stopPropagation(); selectMarker(m.id, m.start); }}>{m.lead}</button>
        {/each}
        {#if duration}<div class="vt-playhead" style={`left:${(currentTime / duration) * 100}%`} aria-hidden="true"></div>{/if}
      </div>
      {#if videoMarkers.length === 0}<span class="vt-empty">No notes yet. Mark a moment, then add a note — it appears here as a bar.</span>{/if}
    </div>
  {:else}
    <div class="stage">
      <span class="now">Adding notes to</span>
      <h1>{label}</h1>
      <div class="wave" bind:this={waveformEl}></div>
      <div class="transport">
        <button class="play" disabled={!wsReady && !wsError} onclick={() => ws?.playPause?.()} aria-label={isPlaying ? "Pause" : "Play"}>{isPlaying ? "⏸ Pause" : "▶ Play"}</button>
        <span class="wave-hint">{(wsError || mediaError) ? `Couldn't load this audio. A file hosted elsewhere may block playback — try adding a local copy. [${mediaError ? "fetch:" + mediaError + " " : ""}${wsError ?? ""}]` : wsReady ? "The waveform is the audio timeline · drag to mark a moment for a note · click a marked stretch to edit it" : "Loading waveform…"}</span>
      </div>
    </div>
  {/if}

  <!-- Annotate bar: where you are in the recording, optionally a start mark + (video) a box, then Add note.
       Copy is plain-language for a curator — no "in-point / playhead / frame" jargon. -->
  <div class="markbar">
    <span class="now-lbl">Now at</span><span class="clock" title="Where you are in the recording">{formatClock(currentTime)}</span>
    {#if markedIn !== null}
      <span class="chip" title="The note will run from here to the current time">from {formatClock(markedIn)}<button class="x" title="Clear the start mark" aria-label="Clear the start mark" onclick={() => (markedIn = null)}>✕</button></span>
    {/if}
    {#if isVideo && draftBox}
      <span class="chip" title="The note will cover this spot on the frame. Drag again to redraw."><span aria-hidden="true">▭</span> box set<button class="x" title="Clear the frame box" aria-label="Clear the frame box" onclick={() => (draftBox = null)}>✕</button></span>
    {/if}
    <button class="mark" onclick={setIn} title="Marks the start of a time range — the note runs from here to where you are when you add it.">Mark start</button>
    <button class="add" onclick={addNote} title="Create a note covering this moment">{addLabel}</button>
    {#if oncreatewhole}
      <!-- Whole-object Note (ADR-0018): the whole recording, no time range — the AV analogue of "Whole image". -->
      <button class="mark" onclick={() => oncreatewhole?.()} title="A note about the WHOLE recording — no time range"><span aria-hidden="true">▣</span> Whole recording</button>
    {/if}
    {#if onimport}
      <label class="import" title="Add captions (.vtt or .srt) — each line becomes a note at its time"><span aria-hidden="true">⊕</span> Add captions<input type="file" accept=".vtt,.srt,text/vtt,application/x-subrip" onchange={loadTranscript} /></label>
    {/if}
    {#if ondownloadcaptions}
      <span class="download" role="group" aria-label="Download captions">
        <span aria-hidden="true">Download captions</span>
        <button type="button" onclick={() => ondownloadcaptions("vtt")} title="WebVTT, for web players">.vtt</button>
        <button type="button" onclick={() => ondownloadcaptions("srt")} title="SubRip, for video editors and YouTube">.srt</button>
      </span>
    {/if}
    {@render destination?.()}
    {#if activeText}<span class="active" title={activeText}><span aria-hidden="true">▸</span> {activeText}</span>{/if}
  </div>
</div>

<style>
  /* Listening-and-transcribing desk: the recording on the warm paper light-table, a quiet marking bar. */
  .av { display: flex; flex-direction: column; height: 100%; background: var(--surface-canvas); }
  .stage, .video-wrap { flex: 1; min-height: 0; }
  .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding: var(--space-8); text-align: center; }
  .stage .now { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .stage h1 { font-family: var(--font-display); font-weight: 300; font-size: 2.4rem; line-height: 1.15; margin: 0; color: var(--ink-canvas-primary); text-shadow: var(--shadow-text-haze); }

  /* Video + its frame-draw overlay (the overlay sits exactly over the video box). */
  .video-wrap { position: relative; display: flex; align-items: center; justify-content: center; }
  .video-wrap video { width: 100%; height: 100%; object-fit: contain; background: var(--moss-shadow); border-radius: var(--radius-md); }
  /* Draw-first: the overlay is always the draw surface (no native controls underneath to protect). */
  .frame-overlay { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; }
  .frame-box { position: absolute; box-sizing: border-box; border: 1.5px solid var(--accent); background: rgba(240, 99, 28, 0.10); border-radius: var(--radius-sm); pointer-events: none; }
  .frame-box.sel { border-color: var(--accent); box-shadow: var(--shadow-signal-glow); }
  .frame-box.draft { border-style: dashed; border-color: var(--accent-2); background: rgba(92, 107, 190, 0.08); }
  /* Capture-mode signal (videojs affordance): a clear "you're marking now" state on the video. */
  .video-wrap.capturing { outline: 1.5px solid var(--accent); outline-offset: -3px; border-radius: var(--radius-md); }
  .capture-hint { position: absolute; top: var(--space-3); left: 50%; transform: translateX(-50%); pointer-events: none; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-on-accent); background: var(--accent); padding: var(--space-1) var(--space-3); border-radius: var(--radius-sm); box-shadow: var(--shadow-signal-glow); }

  /* Annotation timeline — each timed note is a range bar (videojs affordance); the video's temporal map. */
  .vtimeline { position: relative; padding: var(--space-2) var(--space-5); background: var(--surface-canvas-raised); }
  .vt-track { position: relative; height: 1.5rem; background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); cursor: pointer; overflow: hidden; box-shadow: var(--shadow-inset-fog); }
  .vt-bar { position: absolute; top: 2px; bottom: 2px; min-width: 3px; box-sizing: border-box; padding: 0 var(--space-2); cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-ui); font-size: 0.6rem; letter-spacing: 0.04em; line-height: calc(1.5rem - 4px); text-align: left; color: var(--ink-canvas-primary); background: var(--accent-2-muted); border-radius: var(--radius-sm); transition: background 0.18s ease, color 0.18s ease; }
  .vt-bar:hover { background: var(--accent-2); color: var(--ink-on-accent); }
  .vt-bar.active { background: var(--accent); color: var(--ink-on-accent); }
  .vt-bar.sel { box-shadow: inset 0 -2px 0 var(--accent); z-index: 2; }
  .vt-playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--accent); pointer-events: none; }
  .vt-empty { display: block; margin-top: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-xs); letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-canvas-muted); }

  .wave { width: min(48rem, 92%); margin-top: var(--space-2); min-height: 96px; padding: var(--space-2); background: var(--surface-canvas-raised); border-radius: var(--radius-md); }
  .transport { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; justify-content: center; }
  .transport .play { cursor: pointer; font-family: var(--font-ui); font-weight: 500; font-size: var(--text-ui-sm); letter-spacing: 0.02em; padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); transition: background 0.18s ease, border-color 0.18s ease; }
  .transport .play:disabled { cursor: default; opacity: 0.55; }
  .transport .play:hover:not(:disabled) { background: var(--surface-canvas-overlay); border-color: var(--border-canvas-emphasis); }
  .transport .wave-hint { font-family: var(--font-ui); font-size: var(--text-ui-xs); letter-spacing: 0.04em; color: var(--ink-canvas-secondary); }

  .markbar {
    display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap;
    padding: var(--space-3) var(--space-5);
    background: var(--surface-canvas-raised);
  }
  .now-lbl { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .clock { font-family: var(--font-mono); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); min-width: 3.5rem; }
  .chip { display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-mono); font-size: var(--text-ui-xs); text-transform: uppercase; letter-spacing: 0.1em; color: var(--accent-2); background: var(--accent-2-muted); border-radius: var(--radius-sm); padding: 2px var(--space-2) 2px var(--space-3); }
  .chip .x { background: none; border: none; cursor: pointer; color: var(--accent-2); font-size: 0.7rem; padding: 0; }
  .markbar button { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease; }
  .markbar .mark { background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); font-family: var(--font-ui); letter-spacing: 0.02em; border: 1px solid var(--border-canvas); }
  .markbar .mark:hover { background: var(--surface-canvas-overlay); border-color: var(--border-canvas-emphasis); }
  .markbar .add { background: var(--accent); color: var(--ink-on-accent); font-family: var(--font-ui); font-weight: 500; letter-spacing: 0.02em; border: none; box-shadow: var(--shadow-signal-glow); }
  .markbar .add:hover { background: var(--accent-hover); }
  .markbar .import { display: inline-flex; align-items: center; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.02em; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); color: var(--ink-canvas-secondary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); transition: border-color 0.18s ease, color 0.18s ease; }
  .markbar .import:hover { color: var(--accent-2); border-color: var(--accent-2); }
  .markbar .import input { display: none; }
  .markbar .download { display: inline-flex; align-items: center; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.02em; color: var(--ink-canvas-secondary); }
  .markbar .download button { color: var(--ink-canvas-secondary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); }
  .markbar .download button:hover { color: var(--accent-2); border-color: var(--accent-2); }
  .markbar .active { font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; color: var(--ink-canvas-secondary); margin-left: auto; max-width: 40%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
