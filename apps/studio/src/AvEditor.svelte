<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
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
  import { tick, untrack, type Snippet } from "svelte";
  import { mediaFragmentOfAnnotation, activeNoteIndex, createMomentEnd, formatClock, parseMediaFragment, type Box, type MarkerPin, type W3CAnnotation, type TimeRange } from "@render/core";
  import { createOutlineHandles, inPixels, type OutlineHandles } from "@render/mount/outline-handles";
  import BoxNumber from "@render/svelte/BoxNumber.svelte";
  import AvTimeline from "./AvTimeline.svelte";
  import { inWord, matches, typingInField } from "./shortcuts.js";
  import { modality } from "./modality.svelte";
  import { isTauri, fetchRemoteAsBlobUrl } from "./tauri-fs.js";
  import { readPeaks, savePeaks } from "./store.js";
  import { LOCAL_TEXT_IMPORT_MAX_BYTES } from "./import-limits.js";
  import { recordingFailed } from "./recording-failed.js";
  import { waveSurfer } from "./reader-files.js";

  let {
    source,
    mediaType,
    slug,
    objectId,
    assetName,
    annotations = [],
    selected = $bindable(null),
    onopen,
    history,
    oncreate,
    oncreatewhole,
    onimport,
    onimporterror,
    ondownloadcaptions,
    ontime,
    onbox,
    redrawing = null,
    onredrawend,
    marks,
    section = null,
    destination,
    purpose = "notes",
    mayWrite = () => true,
  }: {
    source: string;
    mediaType?: "image" | "sound" | "video";
    /** Where the waveform is kept: the exhibit, and in it the name of the imported file, or the object's id
     *  for a recording that is only linked. Without them it is decoded on every open. */
    slug?: string;
    objectId?: string;
    /** Null when the recording is linked. */
    assetName?: string | null;
    annotations?: W3CAnnotation[];
    selected?: string | null;
    /** The author pressed a note on the timeline, to write in it. Stepping with the keys only selects. */
    onopen?: (id: string) => void;
    /** Undo and Redo. */
    history?: Snippet | undefined;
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
    /** Another start or end for the selected note. Absent when it cannot change. */
    ontime?: ((time: { start: number; end: number }) => void) | undefined;
    /** Another box for the selected note. Absent when it cannot change. */
    onbox?: ((box: Box) => void) | undefined;
    /** The name of the note that the next box is for. Null: it makes a new note. */
    redrawing?: string | null;
    onredrawend?: () => void;
    /** The colour of each note's reading, its number as in the list, and its text without markup. */
    marks: readonly { id: string; colour: string; label: string; pin?: MarkerPin | undefined }[];
    /** The open section of the story, when it shows this recording. `start` is its time fragment. */
    section?: { id: string; start?: string; title: string } | null;
    /** Says which reading a new note or caption goes to. Absent when the exhibit has no readings to choose from. */
    destination?: Snippet | undefined;
    /** What a mark on the recording makes: a note, or the moment that a section shows. "play" makes nothing. */
    purpose?: "notes" | "moment" | "play";
    /** Asked before a mark is made. No: the tab can only read, and has said so. `typing`: a key asks. */
    mayWrite?: (typing?: boolean) => boolean;
  } = $props();
  const marking = $derived(purpose !== "play");

  let mediaEl = $state<HTMLMediaElement | null>(null); // video only
  let waveformEl = $state<HTMLDivElement | null>(null); // audio waveform container
  let waveHeight = $state(0);
  let overlayEl = $state<HTMLDivElement | null>(null); // video frame-draw overlay
  let currentTime = $state(0);
  let markedIn = $state<number | null>(null); // pending in-point (visible + abandonable)
  let isPlaying = $state(false);
  let duration = $state(0); // 0 until it is known
  let status = $state<"loading" | "ready" | "failed">("loading");
  let drawing = $state<"none" | "drawing" | "drawn" | "failed">("none"); // the waveform: a drag needs it, playing does not
  let attempt = $state(0); // "Try again" loads the recording again

  const isVideo = $derived(mediaType === "video");

  // Resolve the media URL ONCE for both the waveform and the <video>. The webview's own media loader
  // (wavesurfer's fetch AND the <video> element) fails "Load failed" on remote hosts that cross-origin-
  // redirect (e.g. archive.org → a mirror). On desktop, pull the bytes via NATIVE Tauri http and serve
  // a same-origin blob: URL. Local / blob / data sources pass straight through (resolved === source).
  let resolved = $state("");
  // The address, and not each new object that has it: a section that is stored gives the same one again. The film would stay
  // on "Loading", because an element that keeps its address does not say again that it has loaded.
  const address = $derived(source);
  $effect(() => {
    const src = address;
    void attempt;
    let blob: string | null = null;
    let cancelled = false;
    status = "loading";
    drawing = "none";
    duration = 0;
    currentTime = 0;
    isPlaying = false;
    resolved = "";
    void (async () => {
      let url = src;
      if (isTauri() && /^https?:\/\//i.test(src)) {
        try {
          blob = await fetchRemoteAsBlobUrl(src);
          if (cancelled) { URL.revokeObjectURL(blob); return; }
          url = blob;
        } catch (e) { console.error("AV native media fetch failed:", e); } // the player tries the link itself, and says if it fails
      }
      if (!cancelled) resolved = url;
    })();
    return () => { cancelled = true; if (blob) URL.revokeObjectURL(blob); };
  });
  // Parse the (possibly spatiotemporal) selector — one source for both the time range and the frame box.
  const rangeOf = (a: W3CAnnotation): TimeRange | null => mediaFragmentOfAnnotation(a).time ?? null;

  const cues = $derived(annotations.map(rangeOf));
  const activeIdx = $derived(activeNoteIndex(cues, currentTime));
  const activeText = $derived.by(() => {
    const id = annotations[activeIdx]?.id;
    return marks.find((m) => m.id === id)?.label ?? "";
  });
  // The stretch between the start mark and `now`, on either side of it.
  const stretchTo = (now: number) => markedIn === null ? null : { start: Math.min(markedIn, now), end: Math.max(markedIn, now) };
  const isRange = (r: { start: number; end: number } | null) => r !== null && r.end - r.start >= 0.1; // else it is a moment
  const marked = $derived(stretchTo(currentTime));
  // Plain-language label for the create button — states exactly what the note will cover, no "playhead"/"5s"/"in"
  // jargon. "0:12 → 0:42" (a span you marked) or "at 0:42" (a moment here).
  const addLabel = $derived.by(() => {
    const span = marked && isRange(marked) ? `${formatClock(marked.start)} → ${formatClock(marked.end)}` : `at ${formatClock(currentTime)}`;
    return `${purpose === "moment" ? "Set the moment" : "Add note"} (${span})`;
  });

  // --- VIDEO frame-draw (donor: video-canvas.html). The overlay box is PERCENT of the frame (resolution-
  // independent). Saved boxes show only while currentTime ∈ their [start,end]; the draft box previews the next. ---
  // Draw-first: the frame overlay is ALWAYS the draw surface (no arm-toggle) — drag draws a box, a plain
  // click does nothing (play is the spacebar / transport button, not a frame click). isDragging lights the
  // "you're drawing" outline only while a drag is in flight.
  let isDragging = $state(false);
  let draftBox = $state<Box | null>(null); // while it is drawn
  let spatialDrag: { startX: number; startY: number; at: number } | null = null; // `at`: the box is about what the film showed then
  const frameBoxes = $derived.by(() => {
    const out: { id: string; box: Box; sel: boolean; mark: (typeof marks)[number] | undefined }[] = [];
    for (const a of annotations) {
      const f = mediaFragmentOfAnnotation(a);
      if (f.box && f.time && currentTime >= f.time.start && currentTime <= (f.time.end ?? f.time.start)) {
        out.push({ id: a.id, box: f.box, sel: a.id === selected, mark: marks.find((m) => m.id === a.id) });
      }
    }
    return out;
  });
  // The handles of the box that is open, the same as on an image. A picture of 100 by 100 has percents for its pixels.
  const PERCENT = { width: 100, height: 100 };
  let handlesEl = $state<HTMLDivElement | null>(null);
  let handles = $state.raw<OutlineHandles | null>(null);
  let pulledBox = $state<{ id: string; box: Box } | null>(null); // while it is in the hand
  $effect(() => {
    const el = handlesEl;
    if (!el) return;
    const size = new ResizeObserver(() => placed());
    let placed = () => {};
    const made = createOutlineHandles({
      element: el,
      toScreen: (x, y) => ({ x: (x / 100) * el.clientWidth, y: (y / 100) * el.clientHeight }),
      toImage: (x, y) => ({ x: (x / el.clientWidth) * 100, y: (y / el.clientHeight) * 100 }),
      size: () => PERCENT,
      onChange: (place) => { placed = place; return () => {}; },
    }, {
      move: (id, shape) => { if (shape.kind === "rect") pulledBox = { id, box: shape.box }; },
      change: (note) => {
        pulledBox = null;
        const { box } = mediaFragmentOfAnnotation(note as W3CAnnotation);
        if (box) onbox?.(box);
      },
    });
    size.observe(el);
    handles = made;
    return () => { size.disconnect(); handles = null; made.destroy(); };
  });
  const reshaped = $derived(onbox && redrawing === null && frameBoxes.some((b) => b.sel) ? annotations.find((a) => a.id === selected) : undefined);
  $effect(() => { handles?.show(reshaped ? inPixels(reshaped, PERCENT) : null); });
  /** Go to a time that has the selected note's box, and give it the keyboard. */
  export async function toBox(focus = true) {
    const t = timedNotes.find((n) => n.id === selected);
    if (t && (currentTime < t.start || currentTime > t.end)) seek(t.start);
    if (!focus) return;
    await tick();
    handlesEl?.querySelector<HTMLElement>(".archie-outline-handle")?.focus();
  }

  // The shape of the picture. A box is measured against the picture, not against the space around it.
  let ratio = $state(16 / 9);
  function readLength() { const d = mediaEl?.duration ?? 0; duration = Number.isFinite(d) ? d : 0; } // a live-recorded WebM has no length at first
  function onVideoReady() {
    const v = mediaEl as HTMLVideoElement | null;
    if (v?.videoWidth) ratio = v.videoWidth / v.videoHeight;
    readLength();
    status = "ready";
  }

  const timedNotes = $derived.by(() => {
    const markOf = new Map(marks.map((m) => [m.id, m]));
    const out: { id: string; start: number; end: number; label: string; colour: string; pin?: MarkerPin | undefined }[] = [];
    for (const a of annotations) {
      const t = rangeOf(a);
      const m = markOf.get(a.id ?? "");
      if (t && m) out.push({ ...m, start: t.start, end: t.end ?? t.start });
    }
    return out.sort((x, y) => x.start - y.start);
  });
  const sectionStretch = $derived.by(() => {
    const t = section?.start ? parseMediaFragment(section.start).time : null;
    return section && t ? { start: t.start, end: t.end ?? duration, title: section.title } : null;
  });
  function selectNote(n: { id: string; start: number }) { seek(n.start); selected = n.id; }
  // Arrow keys (←/→) step between annotations in time order — discoverability (videojs affordance).
  function stepMarker(dir: -1 | 1) {
    if (timedNotes.length === 0) return;
    const i = timedNotes.findIndex((n) => n.id === selected);
    const at = i < 0 ? (dir > 0 ? -1 : timedNotes.length) : i;
    const next = timedNotes[Math.max(0, Math.min(timedNotes.length - 1, at + dir))];
    if (next) selectNote(next);
  }
  // Pointer events and `touch-action`, as the picture has them: with mouse events alone the browser takes a finger for a
  // scroll. A second finger drops the box (drawing-gestures.ts of @render/mount).
  function overlayDown(e: PointerEvent) {
    if (!e.isPrimary) { dropBox(); return; }
    if (e.button !== 0 || !overlayEl || !marking) return; // draw-first: the overlay is always armed; a drag draws, a plain click is a no-op
    if (!mayWrite()) return;
    const r = overlayEl.getBoundingClientRect();
    spatialDrag = { startX: ((e.clientX - r.left) / r.width) * 100, startY: ((e.clientY - r.top) / r.height) * 100, at: playhead() };
    isDragging = true;
    overlayEl.setPointerCapture(e.pointerId); // the release comes here from anywhere
    e.preventDefault();
  }
  function overlayMove(e: PointerEvent) {
    if (!spatialDrag || !overlayEl || !e.isPrimary) return;
    const r = overlayEl.getBoundingClientRect();
    const clamp = (v: number) => Math.max(0, Math.min(100, v));
    const x = clamp(((e.clientX - r.left) / r.width) * 100);
    const y = clamp(((e.clientY - r.top) / r.height) * 100);
    draftBox = { x: Math.min(spatialDrag.startX, x), y: Math.min(spatialDrag.startY, y), w: Math.abs(x - spatialDrag.startX), h: Math.abs(y - spatialDrag.startY) };
  }
  function dropBox() {
    spatialDrag = draftBox = null;
    isDragging = false;
  }
  function overlayUp(e: PointerEvent) {
    if (!spatialDrag || !e.isPrimary) return;
    const box = draftBox, { at } = spatialDrag;
    dropBox();
    // A plain click leaves no box, or a sliver. A box opens its note at once, as on an image.
    if (box && box.w >= 1 && box.h >= 1) addNote(false, at, box);
  }

  // --- WaveSurfer (audio only): a drag on the waveform makes a note. AvTimeline draws the notes. ---
  // `any`: dynamically-imported browser lib (glue, not core)
  let ws: any = null;

  const playhead = (): number => (isVideo ? (mediaEl?.currentTime ?? currentTime) : (ws?.getCurrentTime?.() ?? currentTime));
  /** The length in seconds. 0 until it is known. */
  export const length = (): number => duration;
  /** What a note about one moment covers: five seconds, or what is left of the recording. At the very end that
   *  is its last second, because a note that covers no time never shows while the recording plays. */
  export function moment(at = playhead()): { start: number; end: number } {
    const last = duration || Infinity;
    const start = Math.min(at, Math.max(0, last - 1));
    return { start, end: Math.min(start + 5, last) };
  }
  /** Firefox gives up on a WAV file that is sent to exactly its end ("did not load"), so the player stops this many
   *  seconds before it. Nobody sees a difference: `shownTime` calls it the end. */
  const BEFORE_END = 0.05;
  const shownTime = (t: number): number => (duration > 0 && t >= duration - BEFORE_END - 0.001 ? duration : t);
  function seek(t: number) {
    const to = duration > 0 ? Math.max(0, Math.min(t, duration - BEFORE_END)) : t;
    if (isVideo) { if (mediaEl) mediaEl.currentTime = to; }
    else ws?.setTime?.(to);
    currentTime = t; // the player tells it later, and a second key counts from here
  }
  // In the story the player starts and stops as it does for a visitor (MediaStage.svelte of the reader).
  let audioEl: HTMLAudioElement | null = null;
  const ending = createMomentEnd(() => (isVideo ? mediaEl : audioEl));
  const playedPart = $derived(purpose === "play" && section ? `${section.id} ${section.start ?? ""}` : null); // not its title, which changes as the author types
  $effect(() => {
    void playedPart;
    ending.forget();
    if (playedPart === null || status !== "ready") return;
    untrack(() => {
      pausePlayer();
      const t = section?.start ? parseMediaFragment(section.start).time : undefined;
      const start = t?.start ?? 0;
      ending.goTo(duration > 0 ? Math.min(start, duration - BEFORE_END) : start, t?.end);
      currentTime = start;
    });
  });
  // Never two sounds: a window can have a player of its own, and the button that stops this one is behind it.
  $effect(() => { if (modality.hasScrim) pausePlayer(); });
  // Initialise WaveSurfer for an audio object (dynamic import — never runs for video or during SSR).
  $effect(() => {
    void attempt;
    if (isVideo || !waveformEl || !resolved) return;
    let disposed = false;
    let disableDrag: (() => void) | null = null;
    // Ours, because WaveSurfer revokes the address of its own element when it goes, and this address belongs to
    // App: the next player of the same recording gets the same one.
    const audio = audioEl = document.createElement("audio");
    audio.addEventListener("timeupdate", ending.tick);
    audio.addEventListener("seeking", ending.seeking);
    const loadUrl = resolved; // already native-resolved (blob: on desktop for remote media)
    const cacheSlug = slug;
    const linked = !assetName;
    const cacheName = assetName ?? objectId;
    const canCache = !!cacheSlug && !!cacheName;
    (async () => {
      const [WaveSurfer, { default: RegionsPlugin }] = await Promise.all([
        waveSurfer(),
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
        media: audio,
        url: loadUrl,
        ...(cached ? { peaks: cached.peaks, duration: cached.duration } : {}),
        height: waveHeight || 96,
        waveColor: "#6B7D6A",
        progressColor: "#3A8C5D",
        cursorWidth: 0, // AvTimeline draws one playhead for all its rows
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        normalize: true,
        plugins: [regions],
      });
      ws = instance;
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
      // The first drawing of an hour of sound takes seconds. The player knows the length long before that.
      if (!cached) {
        audio.addEventListener("loadedmetadata", () => {
          if (disposed || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
          duration = audio.duration;
          drawing = "drawing";
          status = "ready";
        }, { once: true });
      }
      instance.on("ready", () => {
        if (instance.getMediaElement().error) return; // the waveform was kept, but the recording cannot be played
        duration = instance.getDuration();
        status = "ready";
        drawing = "drawn";
        // Just decoded → bank its peaks (1024 pts/channel is ample: the ~768px
        // waveform only paints ~256 bars). Fire-and-forget: a cache-write failure never blocks editing.
        if (canCache && decoded) {
          try {
            void savePeaks(cacheSlug!, cacheName!, { v: 1, duration: instance.getDuration(), peaks: instance.exportPeaks({ maxLength: 1024 }) })
              .catch((e) => console.warn("AV peak-cache write failed:", e));
          } catch (e) { console.warn("AV peak export failed:", e); }
        }
        disableDrag?.(); // a second "ready" follows a second decode
        const enableDrag = () => regions.enableDragSelection({ color: "rgba(154, 123, 57, 0.28)" });
        disableDrag = $effect.root(() => { $effect(() => (marking ? enableDrag() : undefined)); });
      });
      instance.on("error", (err: unknown) => {
        console.error("AV wavesurfer load failed:", err);
        if (disposed) return;
        if (status === "ready" && !audio.error) drawing = "failed"; // the recording plays all the same
        else status = "failed";
      });
      instance.on("timeupdate", (t: number) => { currentTime = shownTime(t); });
      instance.on("play", () => (isPlaying = true));
      instance.on("pause", () => (isPlaying = false));
      instance.on("finish", () => (isPlaying = false));
      regions.on("region-created", (region: { start: number; end: number; remove: () => void }) => {
        const { start, end } = region;
        region.remove();
        oncreate(start, Math.max(end, start + 0.1));
      });
    })();
    return () => {
      disposed = true;
      disableDrag?.();
      ws?.destroy?.();
      ws = null;
      audio.pause();
      audioEl = null;
      if (audio.src.startsWith("blob:") && audio.src !== loadUrl) URL.revokeObjectURL(audio.src); // WaveSurfer's copy
      audio.removeAttribute("src");
      audio.load();
    };
  });

  // WaveSurfer follows the width of its box by itself, but not the height.
  $effect(() => { if (status === "ready" && waveHeight) ws?.setOptions?.({ height: waveHeight }); });

  // Seek the player when a note is selected from the shared sidebar list (audio WS + video).
  let prevSelected: string | null = null;
  $effect(() => {
    if (selected && selected !== prevSelected) {
      const r = (() => { const a = annotations.find((n) => n.id === selected); return a ? rangeOf(a) : null; })();
      if (r) seek(r.start);
    }
    prevSelected = selected;
  });

  let captionsEl = $state<HTMLInputElement>();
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
  function setIn(typing = false) { if (status === "ready" && mayWrite(typing)) markedIn = playhead(); }
  $effect(() => { if (!marking) markedIn = null; });
  // Create a note: time window (start mark → now, or this moment), and the box that was drawn (video → spatiotemporal).
  function addNote(typing = false, now = playhead(), box?: Box) {
    if (status !== "ready" || !mayWrite(typing)) return;
    const range = stretchTo(now);
    const { start, end } = range && isRange(range) ? range : { start: now, end: undefined };
    markedIn = null;
    oncreate(start, end, box);
  }
  function togglePlay() {
    if (status !== "ready") return;
    if (isVideo) { if (mediaEl) { if (mediaEl.paused) void mediaEl.play(); else mediaEl.pause(); } }
    else ws?.playPause?.();
  }
  function pausePlayer() { (isVideo ? mediaEl : audioEl)?.pause(); }
  // AV keyboard shortcuts (registry-driven). Active whenever this editor is mounted (an AV object is open).
  function onAvKey(e: KeyboardEvent) {
    // A scrimmed surface over the AV editor (ShortcutsHelp / Tutorial / Readings …) owns the keyboard —
    // don't let Space/←/→/I/N play media, step markers, or ADD a note behind the scrim (Archie-5968).
    if (modality.hasScrim) return;
    if (typingInField(e) || inWord(e)) return;
    // With nothing to play, Space stays with the button that has the focus, such as Try again.
    if (matches(e, "Space")) { if (status === "ready") { e.preventDefault(); togglePlay(); } }
    else if (matches(e, "←")) { e.preventDefault(); stepMarker(-1); }
    else if (matches(e, "→")) { e.preventDefault(); stepMarker(1); }
    else if (!marking) return;
    else if (matches(e, "I")) { e.preventDefault(); setIn(true); }
    else if (matches(e, "N")) { e.preventDefault(); addNote(true); }
  }
</script>

<svelte:window onkeydown={onAvKey} />

{#snippet mediaState()}
  {#if status === "loading"}
    <div class="media-state" role="status">Loading the recording…</div>
  {:else if status === "failed"}
    <div class="media-state" role="alert">
      <p class="title">This recording did not load.</p>
      {#if assetName}
        <p>{recordingFailed(isTauri(), source)}</p>
      {:else}
        <p>It comes from a link. The file may have moved, its website may not share it, or you may be offline. If you have the file, use Add media.</p>
        <button type="button" onclick={() => attempt++}>Try again</button>
      {/if}
    </div>
  {/if}
{/snippet}

<div class="av">
  {#if isVideo}
    <div class="picture" style:--ratio={ratio}>
      <div class="frame" class:capturing={isDragging}>
        {#key attempt}
          <!-- svelte-ignore a11y_media_has_caption -->
          <!-- No native `controls`: the frame is draw-first, so the overlay owns the whole frame. Playback is the
               spacebar / Play button below; seeking is the timeline. -->
          <video bind:this={mediaEl} src={resolved || undefined}
            onloadedmetadata={onVideoReady} ondurationchange={readLength} onerror={() => (status = "failed")}
            ontimeupdate={() => { currentTime = shownTime(mediaEl?.currentTime ?? 0); ending.tick(); }} onseeking={ending.seeking}
            onplay={() => (isPlaying = true)} onpause={() => (isPlaying = false)}></video>
        {/key}
        <!-- Frame-draw overlay: ALWAYS the draw surface (draw-first) — drag draws a box. Boxes are PERCENT of
             the frame; saved boxes show only during their time window (donor). -->
        <div class="frame-overlay" bind:this={overlayEl} role="presentation" class:draws={marking} onpointerdown={overlayDown} onpointermove={overlayMove} onpointerup={overlayUp} onpointercancel={dropBox}>
          {#each frameBoxes as fb}{@const box = pulledBox && fb.id === pulledBox.id ? pulledBox.box : fb.box}<div class="frame-box" class:sel={fb.sel} style={`left:${box.x}%;top:${box.y}%;width:${box.w}%;height:${box.h}%`}></div>{#if fb.mark?.pin}<BoxNumber {box} look={{ colour: fb.mark.colour, shape: fb.mark.pin.shape }} text={fb.mark.pin.text} />{/if}{/each}
          {#if draftBox}<div class="frame-box draft" style={`left:${draftBox.x}%;top:${draftBox.y}%;width:${draftBox.w}%;height:${draftBox.h}%`}></div>{/if}
          <div class="handles" bind:this={handlesEl}></div>
        </div>
      </div>
      {@render mediaState()}
    </div>
  {/if}

  {#snippet waveform()}
    <div class="wave-row"><div class="wave" class:draws={marking} bind:this={waveformEl} bind:clientHeight={waveHeight}></div>
      {#if drawing === "drawing" || drawing === "failed"}
        <p class="wave-note" role="status">{drawing === "drawing" ? "Drawing the waveform…" : "The waveform could not be drawn. You can still play the recording and add notes."}</p>
      {/if}
      {@render mediaState()}</div>
  {/snippet}
  <AvTimeline {duration} {currentTime} notes={timedNotes} {selected} {marked} section={sectionStretch}
    onselect={(n) => { selectNote(n); onopen?.(n.id); }} onseek={seek} {ontime} {...isVideo ? {} : { waveform }} />

  <!-- Where you are in the recording, and what the next note will cover. Copy is plain-language for a
       curator — no "in-point / playhead / frame" jargon. -->
  <div class="transport">
    <button class="play" disabled={status !== "ready"} onclick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}><Icon of={isPlaying ? icon.pause : icon.play} /> {isPlaying ? "Pause" : "Play"}</button>
    <span class="time"><span class="clock" title="Where you are in the recording">{formatClock(currentTime)}</span>{#if duration}{" / "}<span title="Length of the recording">{formatClock(duration)}</span>{/if}</span>
    {#if markedIn !== null}
      <span class="chip" title="The note will run from here to the current time">from {formatClock(markedIn)}<button class="x" title="Clear the start mark" aria-label="Clear the start mark" onclick={() => (markedIn = null)}><Icon of={icon.close} /></button></span>
    {/if}
    <!-- Here and not below: it comes with the first note, and must not move the button that the author is pressing. -->
    {#if ondownloadcaptions}
      <span class="download" role="group" aria-label="Download captions">
        <span aria-hidden="true">Download captions</span>
        <button type="button" onclick={() => ondownloadcaptions("vtt")} title="WebVTT, for web players">.vtt</button>
        <button type="button" onclick={() => ondownloadcaptions("srt")} title="SubRip, for video editors and YouTube">.srt</button>
      </span>
    {/if}
    {#if redrawing !== null}
      <span class="line" role="status">Draw a box on the video for “{redrawing}”.</span>
      <button type="button" class="play" onclick={onredrawend}>Cancel <kbd>Esc</kbd></button>
    {:else if status === "ready"}
      <span class="line" title={activeText}>{activeText || !marking || (!isVideo && drawing !== "drawn") ? activeText : (isVideo ? purpose === "moment" ? "Drag a box on the video to show that part." : "Drag a box on the video to write about that part." : purpose === "moment" ? "Drag on the waveform over what this section plays." : "Drag on the waveform to note a stretch of time.")}</span>
    {/if}
  </div>

  {#if marking}
  <div class="markbar">
    <button class="mark" disabled={status !== "ready"} onclick={() => setIn()} title="Marks the start of a time range — the note runs from here to where you are when you add it.">Mark start</button>
    <button class="add" disabled={status !== "ready"} onclick={() => addNote()} title={purpose === "moment" ? "This section plays from here" : "Create a note covering this moment"}>{addLabel}</button>
    {#if oncreatewhole}
      <!-- Whole-object Note (ADR-0018): the whole recording, no time range — the AV analogue of "Whole image". -->
      <button class="mark" onclick={() => oncreatewhole?.()} title="A note about the WHOLE recording — no time range"><Icon of={icon.scan} /> Whole recording</button>
    {/if}
    {#if onimport}
      <button type="button" class="import" onclick={() => { if (mayWrite()) captionsEl?.click(); }} title="From a .vtt or .srt file. Each line becomes a note at its time"><Icon of={icon.captions} /> Add captions</button>
      <input bind:this={captionsEl} type="file" accept=".vtt,.srt,text/vtt,application/x-subrip" hidden aria-label="Add captions from a file" onchange={loadTranscript} />
    {/if}
    {@render destination?.()}
    {#if history}<span class="history">{@render history()}</span>{/if}
  </div>
  {/if}
</div>

<style>
  .av { display: flex; flex-direction: column; height: 100%; overflow-y: auto; background: var(--surface-canvas-raised); }

  /* The frame has the shape of the video, so a box in PERCENT covers the same part of the picture here and
     in the published exhibit. */
  .picture { position: relative; flex: 1; min-height: 0; container-type: size; display: flex; align-items: center; justify-content: center; }
  .frame { position: relative; width: min(100cqw, 100cqh * var(--ratio)); aspect-ratio: var(--ratio); }
  .frame video { display: block; width: 100%; height: 100%; }
  /* On a phone the film comes first, as in the reader: over the full width, but never so high that its controls or the
     notes below have no room. The item's page gives a recording the height that it asks for, and what is more scrolls.
     The same screens as in App.svelte. */
  @media (max-width: 559.98px), (max-width: 767.98px) and (orientation: portrait) {
    :global(.canvas-plate) > .av > .picture { flex: none; height: min(100vw / var(--ratio), 0.35 * var(--seen-h, 100dvh)); }
    :global(.canvas-plate):has(> .av) { height: auto; min-height: calc(0.45 * var(--seen-h, 100dvh)); max-height: calc(0.7 * var(--seen-h, 100dvh)); display: flex; }
    :global(.canvas-plate) > .av { flex: 1; min-width: 0; height: auto; overflow-y: auto; }
  }
  @media (max-width: 559.98px) and (max-height: 560px) {
    :global(.canvas-plate):has(> .av) { max-height: calc(0.5 * var(--seen-h, 100dvh)); } /* the keyboard is there: the words need room */
  }
  /* A phone on its side: the controls below Play wait under the edge. */
  @media (min-width: 560px) and (max-height: 500px) and (orientation: landscape) {
    :global(.canvas-plate) > .av { overflow-y: auto; }
    :global(.canvas-plate) > .av > .picture { flex: 1 0 auto; height: 60%; }
  }
  /* Draw-first: the overlay is always the draw surface (no native controls underneath to protect). */
  .frame-overlay { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; }
  .frame-overlay.draws { touch-action: none; }
  .frame-box { position: absolute; box-sizing: border-box; border: 1.5px solid var(--accent); background: rgba(240, 99, 28, 0.10); border-radius: var(--radius-sm); pointer-events: none; }
  .handles { position: absolute; inset: 0; pointer-events: none; }
  .frame-box.sel { border-color: var(--accent); }
  .frame-box.draft { border-style: dashed; border-color: var(--accent-2); background: rgba(92, 107, 190, 0.08); }
  .frame.capturing { outline: 1.5px solid var(--accent); outline-offset: -2px; }
  /* Out of the flow: in it, the drawing would keep its own box from getting lower. */
  .wave-row { position: relative; flex: 1; min-height: 4rem; }
  .wave { position: absolute; inset: var(--space-2) 0; }

  /* Along the sound a finger draws, at once, as on a picture; up and down it scrolls. Without this the browser takes the
     drag, and WaveSurfer gets it only after a hold. Its parts are in a shadow root. */
  .wave.draws, .wave.draws :global(::part(scroll)), .wave.draws :global(::part(wrapper)) { touch-action: pan-y pinch-zoom; }
  .wave-note { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; text-align: center; pointer-events: none; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-secondary); }
  .media-state { position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-3); padding: var(--space-4); overflow: auto; text-align: center; text-wrap: balance; background: var(--surface-canvas-raised); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); }
  .media-state p { margin: 0; max-width: 32rem; }
  .media-state .title { font-size: var(--text-lede); color: var(--semantic-error); }

  .transport, .markbar { display: flex; align-items: center; gap: var(--space-2) var(--space-3); flex-wrap: wrap; padding: var(--space-1) var(--space-5); }
  .markbar { padding-bottom: var(--space-3); }
  .transport .play, .media-state button { cursor: pointer; font-family: var(--font-ui); font-weight: 500; font-size: var(--text-ui-sm); padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); }
  .transport .play:hover:not(:disabled), .media-state button:hover { background: var(--surface-canvas-overlay); }
  .transport .play { min-width: 5.75rem; }
  .time { font-family: var(--font-ui); font-size: var(--text-note); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  .clock { color: var(--ink-canvas-primary); }
  .line { flex: 1 1 12rem; min-width: 0; text-align: right; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .chip { display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; color: var(--accent-2); background: var(--accent-2-muted); border-radius: var(--radius-sm); padding: 0 0 0 var(--space-3); }
  .chip .x { background: none; border: none; cursor: pointer; color: var(--accent-2); font-size: 0.7rem; min-width: 24px; min-height: 24px; padding: 0; }
  .markbar button, .transport .download button { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease; }
  .markbar .mark { background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); font-family: var(--font-ui); border: 1px solid var(--border-canvas); }
  .markbar .mark:hover:not(:disabled) { background: var(--surface-canvas-overlay); border-color: var(--border-canvas-emphasis); }
  .markbar .add { background: var(--accent); color: var(--ink-on-accent); font-family: var(--font-ui); font-weight: 500; border: none; min-width: 14rem; font-variant-numeric: tabular-nums; }
  .markbar .add:hover:not(:disabled) { background: var(--accent-hover); }
  .markbar .import { display: inline-flex; align-items: center; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); color: var(--ink-canvas-secondary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); transition: border-color 0.18s ease, color 0.18s ease; }
  .markbar .import:hover { color: var(--accent-2); border-color: var(--accent-2); }
  .transport .download { display: inline-flex; align-items: center; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .transport .download button { color: var(--ink-canvas-secondary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); }
  .transport .download button:hover { color: var(--accent-2); border-color: var(--accent-2); }
  .history { margin-left: auto; }
</style>
