<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {dialog}
 * @composes {Spinner, ZipExportFields, publish-machine, modality helper}
 * @variants {start (PublishStart), choose (PublishSheet | SetupFlow), export (ExportMenu), zip-options/working/done-folder/done-object/done-download/done-html/done-deposit/error, wizard, preview}
 * @constraint {single-scrim invariant; surface is mounted for app lifetime, machine state survives close; in-surface "← Back" for nested flow}
 */
  // Publish & Share — the ONE merged surface (Archie-1921, decision Archie-7d9b) for every "Library → the
  // world" path. A single scrimmed surface with an in-surface step sequence:
  //   The first question (`menuPhase === "start"`, PublishStart) — on the web, to somebody, or to keep. A library
  //   that was published before starts at the site half, so that publishing again costs two presses.
  //   Step 1 (`menuPhase === "choose"`) — the SITE half, and which screen it draws depends on whether the
  //   library already has a home (Q-15): `PublishSheet` states the remembered destination and offers one
  //   button, `SetupFlow` asks where it should live when there is no home yet. `menuPhase === "export"` is
  //   the ARTIFACT half (`ExportMenu`) — reached from the header's "Export…" or from the first
  //   question. This file is the shell and the router; the three screens own their own copy.
  //   Choosing GitHub Pages enters the wizard (`menuPhase === "wizard"`) IN THE SAME surface —
  //   no second modal opens over/behind the first. In a browser, a library that was last published to GitHub
  //   opens there. The wizard's entry screens (intro-desktop / the token form) get
  //   an in-surface "← Back" that returns to step 1 — the modality contract's nested-flow rule (CONTEXT.md →
  //   Surfaces: "opening one from inside another replaces it — in-surface back affordance if the flow is
  //   nested"). The wizard state machine + all its copy live in publish-machine.svelte.ts (typechecked +
  //   headlessly testable — see that file's header + Publish.test.ts); this file is the thin view.
  //
  // Session-resumable auth (Archie-7d9b, requirement 2): Esc / scrim-click mid-device-code-auth is a clean,
  // non-destructive cancel — no warning (CONTEXT.md's no-close-confirmation rule: "autosave makes dismissal
  // lossless" — the same posture applies here: a pending device code is cheap state, not user work, but the
  // principle is the same — fix the cost of re-doing the flow, not the exit). The machine is constructed
  // exactly ONCE: this component is mounted for the app's lifetime once `ensurePub()` has resolved — App.svelte
  // only ever toggles `open`, it never remounts <Publish>. So the machine's `$state` — including a pending
  // device code and its expiry — lives OUTSIDE the `{#if open}` block that gates the visible surface, and
  // survives a close untouched. `open()` (called every time the surface opens) resumes into it instead of
  // recomputing the entry screen whenever real progress is pending; see `isResumableState` in
  // publish-machine.svelte.ts. Device-code polling and the GitHub push are plain async functions with no
  // cancellation wired to component lifecycle, so they keep running in the background across a close — a
  // publish that finishes while the surface is closed lands on success/manual-pages/error and is reflected
  // the moment the surface reopens (requirement 3).
  import { viewerShareLink, viewerEmbedSnippet } from "./share-link.js";
  import type { GitHubTarget, BrokenLink, IncompleteCanvas, LeftExhibit, MissingAsset, GitHubPublishResult, PublishProgress, RemovedEntry, UnscaledSelector } from "@render/core";
  // The export surface's option set (Archie-c367): ONE FLOW with the probe's recommendation
  // pre-selected, and an unavailable destination GREYED WITH ITS REASON rather than silently swapped.
  // The decision layer is `export-surface.ts` so it can be driven headlessly; this file draws it.
  import { humanBytes, type ArchiveProbe, type DestinationId, type QualityTier } from "./archive-probe.js";
  import { changedText, inTheWayText, leftExhibitsText, olderSiteText, takenFoldersText, unprovenText } from "./folder-texts.js";
  import { SINGLE_FILE_MAX_BYTES } from "./publish-flows.svelte.js";
  import {
    BUCKET_CORS_NOTE, DEPOSIT_HOLDS, singleFileTooLargeText, RCLONE_REMOTE_PLACEHOLDER,
    chooseInitial, isPublishable, rcloneCommands, rowsFor, SITE_DESTINATIONS,
  } from "./export-surface.js";
  import type { CorruptLogFinding } from "./publish-warnings.js";
  import { blocksPublish, REPO_SIZE_SOFT_LIMIT_BYTES, type PreflightFinding } from "@render/core";
  import type { DeploySession, DeployTarget, DeployProgress } from "./deploy/types.js";
  import type { DeployResult } from "./deploy/deploy-flows.svelte.js";
  import { tick, untrack, type Snippet } from "svelte";
  import { createPublishMachine } from "./publish-machine.svelte.js";
  import { cannotPlay } from "./cannot-play.js";
  import { keptFullSize, type TierFallbacks } from "./kept-full-size.js";
  import Spinner from "./Spinner.svelte";
  import ViewerPreview from "./ViewerPreview.svelte";
  import { isTauri } from "./tauri-fs.js";
  // Scrimmed surface via the shared helper (Archie-5968): scrim-click + Esc + focus trap/return, single-scrim
  // invariant.
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  // ?src= share path (contributor-broadening ④, Archie-fd32): the zero-GitHub publish — host the .archie.zip
  // anywhere public, share one link into the canonical Viewer instance (ADR-0009). ONE config source
  // (ADR-0013 amendment): archie.config.json — build-gh-pages.sh reads the same file via node -p.
  import archieConfig from "../../../archie.config.json";
  import ZipExportFields from "./ZipExportFields.svelte";
  import { allSelected, baseNameOf, canExport, exportOpts } from "./zip-export-opts.js";
  // The artifact half of the surface (Q-15): "give me a file of this shape", kept off the destination
  // rows so two verbs never share one column.
  import ExportMenu from "./ExportMenu.svelte";
  import { fileName, missingOriginalsText, type PlaceDoubt } from "./missing-originals.js";
  import PublishStart from "./PublishStart.svelte";
  import BeforePublish from "./BeforePublish.svelte";
  import SetupFlow from "./SetupFlow.svelte";
  import PublishSheet from "./PublishSheet.svelte";
  // The LIGHT home store — deliberately not read through `deployProps`, which is null until the lazy
  // deploy bundle loads. Routing on that would show an author who HAS a home the first-run setup for
  // as long as the import takes. `deploy/remembered.ts` exists to be readable without that bundle.
  import { rememberedTarget, forgetTarget, tokenRepo, lastDestination, rememberDestination } from "./deploy/remembered.js";
  import { newRepoUrl, newTokenUrl } from "./github-links.js";
  import PublishSteps from "./PublishSteps.svelte";
  import { folderSinkSupported } from "./folder-backend.js";

  let {
    open = false,
    onclose,
    onfolder,
    ondownload,
    onenterweb,
    previewtree,
    onexportselfcontained,
    ondeposit,
    probe = null,
    probing = false,
    building = null,
    videoTell = "",
    onprobe,
    tier = "archival",
    ontier,
    unscaledSelectors = [],
    exhibits = [],
    suggestedZipName = "",
    // --- desktop device-flow seams (App.svelte wires these from deploy-flows) ---
    library = { id: "", title: "" },
    askName = false,
    onname,
    deviceFlowAvailable = false,
    intent = "publish",
    initialSession = null,
    signIn,
    persistSession,
    signOut,
    deploy,
    checkRepoExists,
    listRepos,
    recheckPages,
    // --- advanced (token) form: the raw-token publish seam, wired into the machine ---
    onpublish,
    whatgoes,
    onsave,
    brokenLinks = [],
    incompleteCanvases = [],
    corruptLogs = [],
    missingAssets = [],
    leftExhibits = [], taken = [], inTheWay = [], changed = [], unproven = [], olderSite = null,
    missingOriginals = [],
    placeDoubts = [],
    tierFallbackReasons = {},
    unplayable = [],
    preflight = [],
  }: {
    open?: boolean;
    onclose: () => void;
    /** `leavingHome`: the folder takes the place of the site that the library has. */
    onfolder: (opts: { leavingHome: boolean }) => Promise<string | null>;
    /** Save the library as a portable .archie.zip — a copy to keep, re-open, or hand to someone.
     *  `opts` from the working-copy chooser: a custom file name and/or the exhibit subset to include.
     *  Resolves true only if a save actually happened (false = size-guard declined / picker cancelled). */
    ondownload: (opts?: { name?: string; slugs?: string[]; originals?: boolean }) => Promise<boolean>;
    /** Entering the GitHub wizard step: starts the site projection (publish-flows' openPublish). */
    onenterweb: () => void;
    /** Build the published tree in memory for the "as a reader sees it" preview (publish-flows'
     *  previewTree). Optional: absent ⇒ the preview affordance is not offered at all, which is how a
     *  host that cannot project a site (no library open) degrades — not a button that errors. */
    previewtree?: () => Promise<{ fs: import("@render/core").Filesystem }>;
    /** Write the self-contained single-file export (publish-flows' exportSelfContained). Optional for
     *  the same reason previewtree is: a host that can't build one offers no card, never a broken one.
     *  The surface chooses `name`, so the name on the result screen is the name of the file. */
    onexportselfcontained?: (name: string) => Promise<{ ok: true } | { ok: false; reason: "too-large"; mb: number; tier: QualityTier }>;
    /** Write the library as a BagIt deposit bag (publish-flows' `depositBag`, Archie-039e). Optional
     *  for the same reason the two above are: a host that cannot build one offers no action. */
    ondeposit?: () => Promise<{ saved: boolean; name?: string; oxum?: string; payloadFiles?: number }>;
    /** The archive probe (Archie-7280) — what the library weighs, which destinations it fits, and the
     *  (destination, tier) pair to pre-select. Null until the first probe lands. */
    probe?: ArchiveProbe | null;
    /** True while the inventory pass is walking the library's assets. */
    probing?: boolean;
    /** How far the copy that is being made has come, in media items. */
    building?: { done: number; total: number } | null;
    /** The honest video measure-and-tell for this platform (Archie-7e6f H4): non-empty when the
     *  library has video and no transcode is reachable — quoted under the destination list so the
     *  web-tier numbers on the rows are not mistaken for what this machine can actually produce. */
    videoTell?: string;
    /** Run a probe, reporting inventory progress. Called once per open; absent ⇒ no recommendation and
     *  the surface says so, which is a stated absence and never a silent swap. */
    onprobe?: (onProgress: (done: number, total: number) => void) => Promise<ArchiveProbe | null>;
    /** The quality tier the next publish will run at — read from the engine (`publish-flows.tier`), so
     *  the pre-checked control cannot disagree with the bytes that ship. */
    tier?: QualityTier;
    /** Move the tier. Archie-4b0a made this a publish-time choice and the projection cache is keyed on
     *  it, so switching re-projects by construction. */
    ontier?: (t: QualityTier) => void;
    /** Selectors the last projection could NOT rescale exactly — the residual correctness finding of a
     *  web-tier publish (Archie-4b0a). Shown when non-empty; empty is the normal case and says nothing. */
    unscaledSelectors?: UnscaledSelector[];
    /** The exportable (non-template) exhibits, for the working-copy chooser's include list. */
    exhibits?: { slug: string; title: string }[];
    /** The name the export starts from — the bound zip's name, else derived from the library title. */
    suggestedZipName?: string;
    library?: { id: string; title: string };
    /** The author has never given a name. A working copy asks for one, because its notes come back beside
     *  a colleague's. No other copy asks. */
    askName?: boolean;
    onname?: (name: string) => void;
    /** Give the library a title: it is the name of the site. */
    onnamelibrary?: (title: string) => void;
    deviceFlowAvailable?: boolean;
    /** Which half the entry point asked for (Q-15). Read on OPEN only — once the surface is up the
     *  author navigates it freely, so this must not keep forcing a phase. */
    intent?: import("./publish-flows.svelte.js").PublishIntent;
    initialSession?: DeploySession | null;
    signIn?: (onCode: (c: { userCode: string; verificationUri: string; expiresIn: number }) => void) => Promise<DeploySession>;
    persistSession?: (s: DeploySession) => Promise<boolean>;
    /** Forget the stored token (sign out) — the return-visit "Sign out" affordance. */
    signOut?: () => Promise<void>;
    deploy?: (session: DeploySession, target: DeployTarget, onProgress: (p: DeployProgress) => void) => Promise<DeployResult>;
    /** Pre-flight name check for a NEW site (never force-overwrites an existing repo). */
    checkRepoExists?: (session: DeploySession, target: DeployTarget) => Promise<boolean>;
    /** The author's repo names, for the "update an existing site" picker. */
    listRepos?: (session: DeploySession) => Promise<string[]>;
    /** Re-attempt the Pages enable for the manual-pages fallback ([recheck]). */
    recheckPages?: (session: DeploySession, target: DeployTarget) => Promise<boolean>;
    onpublish: (target: GitHubTarget, opts: { includeOriginals: boolean }, onProgress: (p: PublishProgress) => void) => Promise<GitHubPublishResult>;
    /** What a publish to this place takes away from it. It only reads. Absent: the general warning. */
    whatgoes?: (target: GitHubTarget) => Promise<RemovedEntry[]>;
    /** Studio's Save, for a backup that holds everything. */
    onsave?: () => void;
    /** Intra-Library links that won't resolve in the published site — they degrade to plain text. */
    brokenLinks?: BrokenLink[];
    /** Image objects publishing with no width/height (IIIF Pres 3 §5.3) — usually a failed ingest-time probe. */
    incompleteCanvases?: IncompleteCanvas[];
    /** Exhibits whose annotation/section history reads from a torn store — the readable subset (or, when
     *  all-corrupt, nothing) ships. Surfaced as a pre-publish advisory (Archie-a690). */
    corruptLogs?: CorruptLogFinding[];
    /** Pre-push findings over the BUILT tree + rights coverage (Archie-0cd6 / Archie-8772). The
     *  severity model is render-core's; this dialog only renders it and honours `block`. */
    preflight?: PreflightFinding[];
    /** Imported images whose bytes the library's storage couldn't produce — the publish references
     *  them but doesn't contain them (the round-trip loss, 2026-07-19). Post-save advisory. */
    missingAssets?: MissingAsset[];
    leftExhibits?: LeftExhibit[];
    /** Exhibits and files that are not in the folder, and files of Archie's directories that it cannot prove to be its own. */
    taken?: LeftExhibit[]; inTheWay?: string[]; changed?: string[]; unproven?: string[]; olderSite?: string | null;
    /** Original photos that the last working copy was asked to carry, and that could not be read. */
    missingOriginals?: MissingAsset[];
    /** Files of the last publish or export that may still hold private data. */
    placeDoubts?: PlaceDoubt[];
    /** Files the last publish could not shrink, by cause. Each result screen states them. */
    tierFallbackReasons?: TierFallbacks;
    /** The titles of films that went out as a kind that no browser plays. */
    unplayable?: string[];
  } = $props();

  const isTauriEnv = isTauri();
  const dead = $derived(cannotPlay(unplayable));
  const kept = $derived(keptFullSize(tierFallbackReasons, { desktop: isTauriEnv }));

  /** Open a URL in the system browser: opener plugin on desktop, a new tab on web. */
  async function defaultOpenUrl(url: string): Promise<void> {
    if (isTauriEnv) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } else if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener");
    }
  }
  async function defaultCopy(text: string): Promise<void> {
    if (typeof navigator !== "undefined" && navigator.clipboard) await navigator.clipboard.writeText(text);
  }

  /** Desktop click-intercept for the wizard's external anchors (Archie-2139): in the Tauri webview a
   *  plain `target="_blank"` anchor is unreliable (no window.open handler → a silently dead link), so
   *  route the click through the machine's openExternal seam — same opener path as "Open my site", same
   *  visible `openUrlFailed` note when the opener refuses. On web builds this is a no-op and the anchor
   *  opens a tab like any link (the openUrl path is desktop-only). */
  function externalAnchor(e: MouseEvent, url: string | undefined): void {
    if (!isTauriEnv || !url) return;
    e.preventDefault();
    void machine.openExternal(url);
  }

  // The machine is constructed ONCE (this component is mounted for the app's lifetime; App.svelte only
  // toggles `open`) — see the file header for why that's what makes auth session-resumable. Every data/seam
  // dep is read through a GETTER (a session restored after mount, a library switch) so it stays live on
  // every `machine.open()` call; capturing prop snapshots here would freeze first-render values.
  const machine = createPublishMachine({
    isTauriEnv,
    get deviceFlowAvailable() { return deviceFlowAvailable; },
    get library() { return library; },
    get remembered() { return home; },
    get tokenRepo() { return library.id ? tokenRepo(library.id) : null; },
    get initialSession() { return initialSession; },
    get signIn() { return signIn ?? (async () => { throw { kind: "device-flow-disabled", message: "GitHub sign-in isn't available in this build." }; }); },
    get persistSession() { return persistSession ?? (async () => false); },
    get signOut() { return signOut ?? (async () => {}); },
    get deploy() { return deploy ?? (async () => { throw { kind: "push", message: "Publishing to the web isn't available here." }; }); },
    get checkRepoExists() { return checkRepoExists; },
    get listRepos() { return listRepos; },
    get recheckPages() { return recheckPages; },
    get onpublish() { return onpublish; },
    get whatGoes() { return whatgoes; },
    // The advanced form's gate is the SAME single `block` definition the chooser uses (render-core's
    // blocksPublish) — the machine asks, the view answers with the predicate it already owns. The
    // closure re-reads `preflight` at call time: the machine invokes `publishBlocked?.()` fresh when
    // advCanPublish derives, so a block finding that lands AFTER open() still refuses the publish.
    get publishBlocked() { return () => blocksPublish(preflight); },
    get checking() { return checking; },
    get building() { return building; },
    openUrl: defaultOpenUrl,
    copy: defaultCopy,
  });

  // === step 1: the destination chooser ===================================
  // "preview" is a PHASE of this surface, not a second scrim — the modality contract's nested-flow
  // rule (see this file's header): opening one surface from inside another replaces it, with an
  // in-surface back affordance. A preview overlay on top of the dialog would break the single-scrim
  // invariant.
  type MenuPhase = "start" | "choose" | "export" | "zip-options" | "working" | "done-folder" | "done-object" | "done-download" | "done-html" | "done-deposit" | "error" | "wizard" | "preview";
  let menuPhase = $state<MenuPhase>("start");
  let folderName = $state("");
  let destErrorMsg = $state("");
  let htmlName = $state("");
  let depositName = $state("");
  let depositFiles = $state(0);

  // === the one-flow option set (Archie-c367) ===========================================================
  /** The destination the author has selected. Null until the probe lands and pre-selects one. */
  let destination = $state<DestinationId | null>(null);
  /** Inventory progress, so a big library shows a number rather than an indeterminate spinner. */
  let probeDone = $state(0);
  let probeTotal = $state(0);
  /** The author's `remote:bucket` for the rclone hand-off. Placeholder until they type their own. */
  let rcloneRemote = $state("");

  const rows = $derived(rowsFor(probe, tier, { desktop: isTauriEnv }));
  /** Publish is live only on an AVAILABLE destination. A refusal, never a redirect — the greyed row's
   *  own reason is already on screen saying why. */
  const canPublishHere = $derived(!!probe && !!destination && isPublishable(probe, destination, tier));

  /** Pre-select the probe's recommendation — the surface CONFIRMS a decision rather than posing a fresh
   *  one. Also pushes the tier into the ENGINE: a pre-checked control the engine cannot see would
   *  publish at a tier the surface never showed. */
  function applyRecommendation(p: ArchiveProbe): void {
    const initial = chooseInitial(p), last = lastDestination(library.id);
    if (!initial) { destination = null; return; }
    // The setup flow asks where the library LIVES, and a `.archie.zip` is not a place — it is an
    // artifact, and it lives in the export menu now (Q-15). The probe can still recommend it (its
    // verdict layer is destination-complete on purpose), so a zip recommendation must land on the
    // first SITE destination that actually fits rather than pre-selecting a row this screen does not
    // draw — an invisible selection is the greyed-row swap wearing a different hat.
    if (last && isPublishable(p, last, initial.tier)) {
      destination = last;
    } else if (!SITE_DESTINATIONS.includes(initial.destination)) {
      const fallback = SITE_DESTINATIONS.find((id) => isPublishable(p, id, initial.tier));
      destination = fallback ?? null;
    } else {
      destination = initial.destination;
    }
    if (initial.tier !== tier) ontier?.(initial.tier);
  }
  function selectDestination(id: DestinationId): void {
    destination = id;
    destErrorMsg = "";
  }
  /** Switching quality re-states every number on every row AND re-projects the next publish (the cache
   *  is keyed on the tier). A destination that stops fitting at the new tier is DESELECTED rather than
   *  silently carried — pressing Publish on a row whose own text says it does not fit is the swap in
   *  miniature. */
  function selectTier(t: QualityTier): void {
    ontier?.(t);
    if (probe && destination && !isPublishable(probe, destination, t)) destination = null;
  }
  /** The same line on the screen just above the button that sends. The findings below it are of the other
   *  quality now, so build again; a library that no longer fits goes back to the places, which say why. */
  function selectTierBeforePublish(t: QualityTier): void {
    selectTier(t);
    if (probe && !isPublishable(probe, "github-pages", t)) { changingHome = !!home; menuPhase = "choose"; return; }
    if (menuPhase === "wizard") onenterweb();
  }

  const rcloneLines = $derived(rcloneCommands(folderName || "./my-library", rcloneRemote));

  const CANONICAL_VIEWER = `${archieConfig.canonicalOrigin}${archieConfig.viewerPath}`;
  const CANONICAL_HOST = new URL(CANONICAL_VIEWER).host;
  let zipUrl = $state("");
  // Archie-4f7c: the grammar is `#/?src=` (INSIDE the hash), not `?src=`. Minted by share-link.ts so
  // it can be round-tripped against the viewer's own parseRoute in a test — a real query param is
  // invisible to the viewer, which reads only location.hash, so every link this emitted was dead.
  const shareLink = $derived(viewerShareLink(CANONICAL_VIEWER, zipUrl));
  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  // Embed snippet (contributor-broadening ⑩ slice A): TWO ways to embed, per the locked v1 contract
  // (ADR-0021) and the iframe floor (anvil ADR-0006).
  // @v1.4 is what every recipe pins. A release that is not on the CDN yet must not be named here: the copied
  // snippet would load nothing.
  const CDN_RUNTIME = "https://cdn.jsdelivr.net/gh/micahchoo/Archie@v1.4/dist/archie-viewer.js";
  // The closing script tag is split (`</scr" + "ipt>`) so the literal doesn't terminate THIS Svelte
  // <script> block — the snippet text is identical to recipes/README.md §1.
  const wcSnippet = $derived(zipUrl.trim() === "" ? "" :
`<script type="module" src="${CDN_RUNTIME}" crossorigin="anonymous"></scr` + `ipt>
<archie-viewer src="${zipUrl.trim()}"></archie-viewer>`);
  const embedSnippet = $derived(viewerEmbedSnippet(shareLink));

  // Whenever the surface (re)opens: reset the chooser's transient bits, then resume the wizard exactly
  // where it was left (a pending device code, an in-flight/finished publish) — or land fresh on step 1.
  //
  // MUST depend on `open` ONLY. `machine.open()` reads `machine.state` (its resumable-state guard), and
  // the menuPhase line reads it again directly — in Svelte 5 either read registers as an effect
  // dependency unless shielded, so every in-wizard transition (intro→advanced, a device-code poll landing
  // on name-site, a name-taken re-seed) would re-run this effect and call machine.open() again, which
  // recomputes/reseeds any non-resumable state right out from under the wizard. `untrack()` around
  // everything past the `open` check keeps those reads out of the dependency set, so this effect only
  // ever re-fires on an actual open/close of the surface — never on internal wizard transitions.
  // UNTESTABLE headlessly: vitest compiles runes for SSR here (no DOM/mount harness), so `$effect` never
  // runs in this suite — this class of bug (a self-resetting effect) only surfaces under a real Svelte
  // runtime. Verify in-browser post-merge; publish-machine.svelte.ts's own transition tests (Publish.test.ts)
  // are what stay headlessly testable.
  $effect(() => {
    if (!open) return;
    untrack(() => {
      destErrorMsg = ""; zipUrl = ""; copiedKey = null;
      // Re-read the home on every open: a deploy that landed since the last open wrote one.
      homeNonce += 1;
      if (!machine.resumable) changingHome = false;
      machine.open();
      // Resumable machine state wins over any intent: a device code pending or a publish in flight is
      // real progress, and dropping the author onto the export menu instead would discard it
      // (Archie-7d9b). Otherwise the entry point decides which half opens. A browser that last published
      // this library to GitHub goes on to the token form, and its ← Back leads to the destinations.
      // A library that was never published starts at the first question.
      const last = lastDestination(library.id);
      // The desktop app signs in, but a person there can have used a token too.
      const byToken = isTauriEnv ? !!tokenRepo(library.id) && !initialSession : last === "github-pages";
      const again = byToken && !machine.resumable && intent === "publish" && exhibits.length > 0 && !home;
      if (again) machine.openAdvanced();
      placeIsKnown = again;
      checking = again;
      copies = undefined;
      menuPhase = machine.resumable || again ? "wizard" : intent === "export" ? "export" : home || last ? "choose" : "start";
      // Probe the library on every open (Archie-c367). Not once-ever: the author edits between opens,
      // and a recommendation computed against a library three imports ago is worse than none. The pass
      // is chunked and yields (archive-inventory.ts), so this cannot wedge the surface while it opens.
      probeDone = 0; probeTotal = 0;
      void onprobe?.((done, total) => { probeDone = done; probeTotal = total; }).then((p) => { if (p) applyRecommendation(p); }).catch((e) => {
        // A failed probe degrades to "no recommendation". Logged rather than swallowed; a surface that
        // silently shows a menu where it promised a recommendation should say so somewhere.
        console.error("Publish: archive probe failed", e);
      }).then(() => {
        if (!checking) return;
        checking = false;
        if (menuPhase !== "wizard") return;
        // The library can have grown past what GitHub takes. The list says so, with the reason.
        if (probe && !isPublishable(probe, "github-pages", tier)) menuPhase = "choose";
        else onenterweb();
      });
    });
    // However the surface closes (its own Close, or the browser's Back, which App handles), the token is dropped
    // and a finished or failed token publish does not come back on the next visit.
    return () => machine.resetAdvanced();
  });
  // Tick the device-code countdown once a second while it's showing AND the surface is open — no point
  // ticking a countdown nobody can see, and it keeps this effect quiet while the surface is closed.
  $effect(() => {
    if (!open || machine.state !== "device-code") return;
    const id = setInterval(() => machine.tick(), 1000);
    return () => clearInterval(id);
  });

  /** The library is being measured while the token form is on screen already: see `again` above. */
  let checking = $state(false);
  /** The token form is for a site that this person published before: the steps that they do once are gone. */
  let placeIsKnown = $state(false);
  let dialogEl = $state<HTMLElement>();
  // Each screen starts at its top. The sheet is one element, so on a phone it kept the scroll of the last screen.
  $effect(() => {
    void menuPhase; void machine.state; void machine.advPhase;
    if (dialogEl) dialogEl.scrollTop = 0;
  });
  // The token form, its progress and its result replace each other, and the button that had the focus goes
  // with them. Go to the first field that is still empty, or to the dialog when there is none to fill. The
  // three steps of a first publish also start at the dialog: a field would scroll what is above it away.
  $effect(() => {
    const phase = machine.advPhase;
    if (!open || menuPhase !== "wizard" || machine.state !== "advanced") return;
    void tick().then(() => {
      const empty = placeIsKnown && (phase === "idle" || phase === "error") ? dialogEl?.querySelector<HTMLElement>("form input:placeholder-shown") : null;
      (empty ?? dialogEl)?.focus();
    });
  });
  const SIGN_UP = "https://github.com/signup";
  const newRepo = $derived(newRepoUrl(library.title));
  const newToken = $derived(newTokenUrl(machine.advOwner));
  // Name what goes as soon as the place is known. Half a second after the last key: a token is pasted, but it can
  // also be typed.
  $effect(() => {
    const place = machine.place;
    void machine.advToken;
    if (!open || !(menuPhase === "wizard" || (menuPhase === "choose" && home))) return;
    untrack(() => machine.forgetPlace());
    if (!place) return;
    const timer = setTimeout(() => void machine.lookAtPlace(), 500);
    return () => clearTimeout(timer);
  });

  /** The folder sink, shared by the `folder` and `object-storage` destinations — object storage IS a
   *  folder plus an upload command (Archie-c85f decided Archie never handles credentials), so there is
   *  one writer and two success panels. `then` says which panel. A cancelled picker returns to the
   *  chooser rather than to a folder-specific screen; there is no folder-specific screen any more.
   *  `to` is absent for an export, which says nothing about where the library lives. */
  async function chooseFolder(then: "done-folder" | "done-object", to?: DestinationId) {
    working("choose", "Writing your website…"); if (!to) workingFrom = "export";
    const libraryId = library.id;
    try {
      const name = await onfolder({ leavingHome: !!to && changingHome });
      if (name === null) { menuPhase = workingFrom; return; } // cancelled the picker
      folderName = name;
      if (to) publishedTo(to, libraryId);
      menuPhase = then;
    } catch (e) { destErrorMsg = e instanceof Error ? e.message : "Couldn't write to the folder."; menuPhase = "error"; }
  }
  /** The single Publish button's dispatch. Every branch here goes to the destination the author
   *  SELECTED — there is deliberately no `else` that falls back to another one. An unavailable
   *  destination cannot be selected (its radio is disabled and `canPublishHere` is false), so this is
   *  never reached with one. */
  function publishChosen() {
    if (!canPublishHere || !destination) return;
    if (destination === "github-pages") { enterWizard(); return; }
    if (destination === "folder") { void chooseFolder("done-folder", destination); return; }
    if (destination === "object-storage") void chooseFolder("done-object", destination);
  }
  /** "Deposit a copy" (Archie-039e) — an additional export action, not a destination row, exactly as
   *  this ticket's charting placed it. It answers a different question ("give me something a repository
   *  will accept") rather than a different where. */
  let depositing = $state(false);
  async function deposit() {
    if (!ondeposit) return;
    depositing = true; destErrorMsg = "";
    try {
      const r = await ondeposit();
      if (!r.saved) return; // guard declined / picker cancelled — say nothing, they already know
      depositName = r.name ?? "";
      depositFiles = r.payloadFiles ?? 0;
      menuPhase = "done-deposit";
    } catch (e) {
      destErrorMsg = e instanceof Error ? e.message : "Couldn't build the deposit copy."; workingFrom = "export";
      menuPhase = "error";
    } finally { depositing = false; }
  }
  /** Step 1 → the GitHub wizard. */
  function enterWizard() { placeIsKnown = !!home; onenterweb(); menuPhase = "wizard"; }
  /** From the home card, which said already what goes and where. A person who is signed in has nothing left to
   *  decide, so the publish starts. */
  function publishHome() {
    enterWizard();
    if (machine.state === "update-confirm") machine.updateExisting();
  }
  /** A publish that finished: the next one starts from there. */
  function publishedTo(to: DestinationId, libraryId: string): void {
    rememberDestination(libraryId, to);
    if (changingHome) forgetTarget(libraryId);
    changingHome = false;
  }
  async function publishWithToken() {
    const libraryId = library.id;
    await machine.publishAdvanced();
    if (machine.advPhase === "done") publishedTo("github-pages", libraryId);
  }
  /** In-surface "← Back" from the wizard's entry screens to step 1 (the modality contract's nested-flow
   *  rule) — NOT a close, so it never touches machine state. */
  function backToChooser() { menuPhase = "choose"; }
  function leaveTokenForm() {
    if (isTauriEnv) machine.backToIntro();
    // A person who is signed in has no sign-in screen to go back to, and neither has a browser.
    if (machine.state !== "intro-desktop") backToChooser();
  }

  // === the export menu (Q-15) =========================================================================
  // Lets the menu grey the folder row before the author enters a flow that cannot finish.
  const folderSupported = folderSinkSupported();
  /** The group of copies that the first question chose. "Export…" asks for all of them. */
  let copies = $state<"give" | "keep">();
  function openCopies(purpose: "give" | "keep") { destErrorMsg = ""; copies = purpose; menuPhase = "export"; }
  /** What is being made, and the screen to go back to when it fails or is cancelled. */
  let workingOn = $state("");
  let workingFrom = $state<"choose" | "export">("choose");
  function working(from: "choose" | "export", what: string) {
    workingFrom = from; workingOn = what; destErrorMsg = ""; menuPhase = "working";
  }

  // === the home (Q-15) ================================================================================
  /** Re-read on every open rather than derived once: a deploy that lands while the surface is open
   *  updates the store, and the next visit must see it. */
  let homeNonce = $state(0);
  /** The author looks for another place. The old one stays the home until a publish to a new one is done. */
  let changingHome = $state(false);
  const home = $derived.by(() => {
    homeNonce; // re-read trigger
    return library.id && !changingHome ? rememberedTarget(library.id) : null;
  });
  function changeHome() {
    changingHome = true;
    destErrorMsg = "";
    machine.open(); // it chose its first screen for the old home
    menuPhase = "choose";
  }
  /** From the places: to the home that the library still has, or to the first question. */
  function leavePlaces() {
    if (!changingHome) { menuPhase = "start"; return; }
    changingHome = false;
    machine.open();
  }
  // The single-file export reuses the working/error phases the other destinations use — same shape,
  // same recovery.
  async function exportSelfContained() {
    if (!onexportselfcontained) return;
    working("export", "Making your file…");
    try {
      htmlName = `${baseNameOf(suggestedZipName)}.html`;
      const r = await onexportselfcontained(htmlName);
      if (r.ok) { menuPhase = "done-html"; return; }
      // A refusal, not a failure. The error phase is the honest home for it (it has the Back
      // affordance), but the copy must STEER rather than apologise — the author has a working
      // route, it just isn't this one.
      destErrorMsg = singleFileTooLargeText(r.mb, r.tier, Math.round(SINGLE_FILE_MAX_BYTES / (1024 * 1024)));
      menuPhase = "error";
    } catch (e) { destErrorMsg = e instanceof Error ? e.message : "Couldn't build the single-file export."; menuPhase = "error"; }
  }

  // === the zip export fields (ZipExportFields): name the file, pick the exhibits =======================
  let exportBase = $state(""); // file name without the .archie.zip suffix (shown as a fixed adornment)
  let exportSel = $state<Record<string, boolean>>({});
  let exportOriginals = $state(false); // off at every opening: most people need only the pictures that are shown
  let ownName = $state("");
  let exporting = $state(false);
  const canExportNow = $derived(canExport(exportSel, exhibits));
  function openZipOptions() {
    exportBase = baseNameOf(suggestedZipName);
    exportSel = allSelected(exhibits);
    exportOriginals = false;
    destErrorMsg = "";
    menuPhase = "zip-options";
  }
  /** Save via the OS picker. Stay on the panel when nothing was saved (guard declined / picker
   *  cancelled) — done-download must never claim a save that didn't happen. */
  async function saveWorkingCopy() {
    exporting = true; destErrorMsg = "";
    try {
      if (!(await ondownload({ ...exportOpts(exportBase, exportSel, exhibits), originals: exportOriginals }))) return;
      menuPhase = "done-download";
      if (askName && ownName.trim()) onname?.(ownName.trim());
    } catch (e) {
      destErrorMsg = e instanceof Error ? e.message : "Couldn't save the file.";
    } finally { exporting = false; }
  }

  function close() {
    menuPhase = "start";
    destErrorMsg = "";
    zipUrl = ""; copiedKey = null;
    onclose();
  }
  /** Dismiss a FINISHED wizard attempt (Done on success / Cancel on error) — unlike `close()`, this
   *  acknowledges the result so the next open recomputes a fresh entry screen (e.g. the return-visit
   *  update-confirm) instead of showing the same stale success/error screen forever. A close mid-flight —
   *  Esc, scrim-click, "← Back", or manual-pages' "I'll do it later" — must NEVER call this; only an
   *  explicit, deliberate dismissal of a completed attempt does. */
  function finishWizard() { machine.dismissResult(); close(); }

  // === the GitHub wizard ==========================================================
  // The commit link on the success screen (the ▸ Details disclosure).
  const commitUrl = $derived(
    machine.result ? `https://github.com/${machine.owner.trim()}/${machine.repo.trim()}/commit/${machine.result.commitSha}` : "",
  );
  let showDetails = $state(false);
  let showDomain = $state(false); // success: the collapsed "Use your own domain" guidance (copy only)
  // The embed snippet for the LIVE SITE (Archie-c367 decided 2026-07-27: it moves onto the success
  // panel, because it is only meaningful once a URL exists). A published tree is self-contained and
  // served from its own origin, so the iframe points at the site itself — no `?src=` hop through the
  // canonical viewer, which is what the done-download panel's snippet is for (a zip has no address).
  let showEmbed = $state(false);
  const sitEmbedSnippet = $derived(viewerEmbedSnippet(machine.result?.url ?? ""));
  // ONE clipboard seam for every "Copy …" affordance on the surface.
  // The five destinations differ only in WHAT they copy, so the payloads are data keyed by destination
  // and the write + flash is a single function. The flash is per-key so two "Copied" labels can't light
  // at once; a clipboard denial is silent, because every payload stays selectable above its button.
  const copyPayloads = {
    shareLink: () => shareLink,
    wc: () => wcSnippet,
    embed: () => embedSnippet,
    rclone: () => rcloneLines.join("\n"),
    siteEmbed: () => sitEmbedSnippet,
    site: () => machine.advPagesUrl,
  };
  type CopyKey = keyof typeof copyPayloads;
  let copiedKey = $state<CopyKey | null>(null);
  function copyText(key: CopyKey) {
    navigator.clipboard.writeText(copyPayloads[key]())
      .then(() => { copiedKey = key; setTimeout(() => (copiedKey = null), 1500); })
      .catch(() => { copiedKey = null; });
  }
  // GitHub's own custom-domain walkthrough — we point at it rather than automating CNAME (PRFAQ item 5).
  const REMOVE_FROM_HISTORY_DOCS = "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository";
  const CUSTOM_DOMAIN_DOCS = "https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/about-custom-domains-and-github-pages";

  // Display-only derivations of the advisory props, rendered by the token form and the result screens.

  // What a broken link points at, below the exhibit. "" = the exhibit itself.
  const citedPart = ({ target: t }: BrokenLink) => (t.noteLogicalId !== undefined ? "a note" : t.objectId !== undefined ? "a media item" : t.rangeId !== undefined ? "a section" : "");

  // Preflight (Archie-0cd6 / Archie-8772), split by what the author can do about it. The severity
  // model is decided in render-core's preflight.ts and is NOT re-litigated here — this dialog groups
  // by it and honours `block`, which is the whole point of deciding it once.
  const blockers = $derived(preflight.filter((f) => f.severity === "block"));
  const preflightWarns = $derived(preflight.filter((f) => f.severity === "warn"));
  const rightsGap = $derived(preflight.find((f) => f.code === "rights-gap"));
  const gb = (bytes: number | undefined) => `${((bytes ?? 0) / 1e9).toFixed(2)} GB`;

  // Torn-store advisory (Archie-a690), split on the load-bearing distinction: an all-corrupt store
  // drops that content from the export entirely (reads as never-authored); a partial one still ships
  // its readable pages. Reader-facing family words.
  const lostLogs = $derived(corruptLogs.filter((c) => c.allCorrupt));
  const partialLogs = $derived(corruptLogs.filter((c) => !c.allCorrupt));
  const titleOf = (slug: string) => exhibits.find((e) => e.slug === slug)?.title ?? slug;
  const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
  /** "380 items, 60 exhibits and the library". */
  const levelsText = ({ library, exhibit, object }: NonNullable<PreflightFinding["levels"]>) => {
    const parts = [object && plural(object, "item"), exhibit && plural(exhibit, "exhibit"), library && "the library"].filter(Boolean);
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : String(parts[0]);
  };
  const familyWord = (f: CorruptLogFinding["family"]) => (f === "annotations" ? "annotations" : "section history");
</script>

{#snippet cappedList<T>(items: T[], row: Snippet<[T]>)}
  <ul>
    {#each items.slice(0, 5) as item}
      <li>{@render row(item)}</li>
    {/each}
    {#if items.length > 5}<li class="more">…and {items.length - 5} more</li>{/if}
  </ul>
{/snippet}
{#snippet keptNotice()}
  {#if dead}
    <div class="broken report" role="status">
      <p class="b-head">{dead.heading}</p>
      <p class="b-sub">{dead.what}</p>
    </div>
  {/if}
  {#if kept}
    <div class="broken report" role="status">
      <p class="b-head">{kept.heading}</p>
      <p class="b-sub">{kept.effect}</p>
      <ul>{#each kept.lines as line}<li>{line}</li>{/each}</ul>
    </div>
  {/if}
{/snippet}
<!-- The round-trip-loss advisory (2026-07-19): a folder or file that refers to images it doesn't contain
     must say so on the screen that reports it written. The console alone let an incomplete copy pass for a
     complete one. -->
{#snippet missingNotice(where: string, effect: string)}
  {#if missingAssets.length > 0}
    <div class="broken" role="status">
      <p class="b-head">{missingAssets.length} {missingAssets.length === 1 ? "image isn't" : "images aren't"} in {where}</p>
      <p class="b-sub">{effect}</p>
      {@render cappedList(missingAssets, missingAssetRow)}
    </div>
  {/if}
{/snippet}
<!-- What Archie could not take all private data out of. The token form shows it before the publish and the result
     screens show it after, so the words must be true at either time. -->
{#snippet placeNotice()}
  {#if placeDoubts.length > 0}
    <div class="broken" role="status">
      <p class="b-head">{placeDoubts.length} {placeDoubts.length === 1 ? "file" : "files"} may still hold private data</p>
      <p class="b-sub">Archie takes out where a file was made and whose camera it was before the file leaves your library, but couldn't be sure here. If it matters, clean the {placeDoubts.length === 1 ? "file" : "files"} in another app and add {placeDoubts.length === 1 ? "it" : "them"} again.</p>
      {@render cappedList(placeDoubts, placeDoubtRow)}
    </div>
  {/if}
{/snippet}
<!-- The sentence above it names three. Who has to do something with the rest must see their names. -->
{#snippet allNames(names: readonly string[])}
  {#if names.length > 3}<details class="tip"><summary>Show all {names.length}</summary><ul>{#each names as name}<li>{name}</li>{/each}</ul></details>{/if}
{/snippet}
{#snippet leftNotice(before: string)}
  {#if leftExhibits.length > 0}<div class="broken" role="status" data-left><p class="b-sub">{leftExhibitsText(leftExhibits, before)}</p>{@render allNames(leftExhibits.map((e) => `${e.title} (folder ${e.slug})`))}</div>{/if}
  {#if taken.length > 0}<div class="broken" role="status" data-taken><p class="b-sub">{takenFoldersText(taken, "make the site again")}</p>{@render allNames(taken.map((e) => `${e.title} (folder ${e.slug})`))}</div>{/if}
  {#if inTheWay.length > 0}<div class="broken" role="status" data-in-the-way><p class="b-sub">{inTheWayText(inTheWay, "make the site again")}</p>{@render allNames(inTheWay)}</div>{/if}
  {#if unproven.length > 0}<div class="broken" role="status" data-unproven><p class="b-sub">{unprovenText(unproven, before)}</p>{@render allNames(unproven)}</div>{/if}
  {#if changed.length > 0}<div class="broken" role="status" data-changed><p class="b-sub">{changedText(changed)}</p>{@render allNames(changed)}</div>{/if}
  {#if olderSite}<div class="broken" role="status" data-older-site><p class="b-sub">{olderSiteText(olderSite)}</p></div>{/if}
{/snippet}
<!-- Archie does not change the Git history of a person's repository (ADR-0028), so it says what stays there. -->
{#snippet historyNotice()}
  {#if machine.historyGone}
    <div class="broken" role="status" data-history-gone>
      <p class="b-sub">Earlier versions and deleted notes are gone from your site. They are still in the repository's history on GitHub, where anyone can read them if the repository is public. <a href={REMOVE_FROM_HISTORY_DOCS} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, REMOVE_FROM_HISTORY_DOCS)}>How to remove them</a></p>
    </div>
  {:else if machine.olderFiles}
    <p class="line muted" data-older-files>GitHub keeps the older version of what you changed in the repository's history. <a href={REMOVE_FROM_HISTORY_DOCS} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, REMOVE_FROM_HISTORY_DOCS)}>How to remove it</a></p>
  {/if}
{/snippet}
<!-- One text for both places that offer the originals. -->
{#snippet originalsText()}
  <span class="cb-text">Include your original photos <span class="cb-sub">— the files from before Archie turned them upright. Archie takes the private data out of these too, so they are not exact copies. The name in “Creator” stays.</span></span>
{/snippet}
{#snippet brokenLinkRow(b: BrokenLink)}in {titleOf(b.exhibitSlug)}, to {titleOf(b.target.exhibitSlug)}{#if citedPart(b)} · {citedPart(b)}{/if}{/snippet}
{#snippet placeDoubtRow(d: PlaceDoubt)}{titleOf(d.exhibitSlug)} · {fileName(d.name)}{/snippet}
{#snippet missingAssetRow(m: MissingAsset)}{titleOf(m.exhibitSlug)} · {fileName(m.name)}{/snippet}
{#snippet incompleteCanvasRow(c: IncompleteCanvas)}{c.label}{/snippet}
{#snippet lostLogRow(c: CorruptLogFinding)}{titleOf(c.slug)} · {familyWord(c.family)}{/snippet}
{#snippet partialLogRow(c: CorruptLogFinding)}{titleOf(c.slug)} · {familyWord(c.family)} · {c.corruptCount} unreadable {c.corruptCount === 1 ? "page" : "pages"}{/snippet}
<!-- PREFLIGHT (Archie-0cd6 / Archie-8772). The three severities read differently on purpose: a blocker
     states what is wrong and that Publish is off; a warn states the degradation and lets you through; the
     rights report states a fact and asks nothing. -->
{#snippet blockerCards()}
  {#each blockers as b}
    <div class="broken blocker" role="alert">
      {#if b.code === "lfs-pointer"}
        <p class="b-head">{b.count} {b.count === 1 ? "file is" : "files are"} a Git LFS placeholder, not the real image</p>
        <p class="b-sub">Such a file only says where the image is stored, so visitors would see a broken picture. This happens when a library comes from a Git copy that left its large files out. Download them there, then add the images again.</p>
      {/if}
      <ul>
        {#each b.examples as e}<li>{e}</li>{/each}
        {#if b.count > b.examples.length}<li class="more">…and {b.count - b.examples.length} more</li>{/if}
      </ul>
    </div>
  {/each}
{/snippet}
<!-- Worth knowing, but nobody has to act on it before a publish: one line each, with the rest behind it.
     A blocker and lost work stay open above, so that they are not one more line among these. -->
{#snippet linksNotice()}
  {#if brokenLinks.length > 0}
    <details class="tip">
      <summary>{brokenLinks.length} cited {brokenLinks.length === 1 ? "link has" : "links have"} nowhere to go</summary>
      <p>They point to something that was deleted, or that isn't included here. Readers see the words without the link. Your own library keeps the links.</p>
      {@render cappedList(brokenLinks, brokenLinkRow)}
    </details>
  {/if}
{/snippet}
<!-- What a published site lacks. The token form shows this before the publish, and the result screens of
     both ways to publish show it after, so the words must be true at either time. -->
{#snippet publishLosses()}
  {@render placeNotice()}
  {#if missingAssets.length > 0}
    <div class="broken" role="status">
      <p class="b-head">{missingAssets.length} {missingAssets.length === 1 ? "image isn't" : "images aren't"} in this library's storage</p>
      <p class="b-sub">The published site refers to these images but can't show them. This usually means the library was opened from a copy that didn't carry its image files — to fix it, re-add the originals and publish.</p>
      {@render cappedList(missingAssets, missingAssetRow)}
    </div>
  {/if}
  {#if lostLogs.length > 0}
    <div class="broken" role="status">
      <p class="b-head">Some saved work isn't in the published site</p>
      <p class="b-sub">These histories can't be read at all, so the site looks as if that content was never made. The rest publishes without them. Your local copy is untouched, so you can repair it and publish again.</p>
      {@render cappedList(lostLogs, lostLogRow)}
    </div>
  {/if}
  {#if partialLogs.length > 0}
    <div class="broken" role="status">
      <p class="b-head">Some saved work is partly unreadable — the readable part still publishes</p>
      <p class="b-sub">A few history pages couldn't be read and are skipped; everything readable publishes as usual. Your local copy is untouched.</p>
      {@render cappedList(partialLogs, partialLogRow)}
    </div>
  {/if}
{/snippet}
{#snippet publishTips()}
  {@render linksNotice()}
  {#if incompleteCanvases.length > 0}
    <details class="tip">
      <summary>{incompleteCanvases.length} {incompleteCanvases.length === 1 ? "image has" : "images have"} no known width or height</summary>
      <p>Some IIIF viewers need an image's pixel dimensions to display it — these still publish, but may not render correctly outside Archie. This usually means the image couldn't be loaded when added; try re-adding it.</p>
      {@render cappedList(incompleteCanvases, incompleteCanvasRow)}
    </details>
  {/if}
  {#each preflightWarns as w}
    <details class="tip">
      {#if w.code === "tree-size"}
        <summary>This library is {gb(w.bytes)} — over GitHub's {gb(REPO_SIZE_SOFT_LIMIT_BYTES)} guideline</summary>
        <p>Publishing still works. GitHub asks repositories to stay under this size and may email you about it; if that becomes a problem, publishing fewer exhibits at a time is the usual answer.</p>
      {:else if w.code === "no-404"}
        <summary>No “page not found” page</summary>
        <p>Your site works without one. A reader who mistypes a link will see your host's default error page instead of yours.</p>
      {/if}
    </details>
  {/each}
  {#if rightsGap?.levels}
    <!-- REPORT, never a gate: which items carry a licence is a curatorial decision, and a
         tool that blocked on it would be asserting an editorial policy it has no standing
         to assert. It says what is missing and gets out of the way. -->
    <details class="tip">
      <summary>No credit or licence for {levelsText(rightsGap.levels)}</summary>
      <p>Visitors see nothing there about who made it or how they may use it. You can add both on the About page of an exhibit, or in the details of an item or the library.</p>
      <ul>
        {#each rightsGap.examples as e}<li>{e}</li>{/each}
        {#if rightsGap.count > rightsGap.examples.length}<li class="more">…and {rightsGap.count - rightsGap.examples.length} more</li>{/if}
      </ul>
    </details>
  {/if}
{/snippet}
{#snippet publishFindings()}
  {@render publishLosses()}
  {@render publishTips()}
{/snippet}

<!-- One status line for every browser-open in the wizard (Archie-2139): they all go through the machine's
     openExternal. Not fatal: the link stays on screen to copy. Rendered above the action row, which must
     be last in the dialog and would cover it. -->
{#snippet openFailedNote()}
  {#if machine.openUrlFailed}
    <p class="note warn" role="status">We couldn't open your browser — copy the link and go there yourself.</p>
  {/if}
{/snippet}

<!-- After a publish: the site is not there at once, and a first-time author reads a 404 as a failure.
     The ten minutes are GitHub's own number (docs.github.com, "Creating a GitHub Pages site"). -->
{#snippet notThereYet(settings: string, branch: string)}
  <details class="tip">
    <summary>The address says “404”, or still shows the old version?</summary>
    <p>Wait, then load the page again. GitHub needs a few minutes to build a site, and it can take 10.</p>
    <p>If it is still not there, open <a href={settings} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, settings)}>the Pages settings on GitHub</a>. Source must be <strong>Deploy from a branch</strong>, with <code>{branch}</code> and <code>/ (root)</code>.</p>
  </details>
{/snippet}
{#snippet aboutToken()}
  <p class="line">An <strong>access token</strong> is a long code that GitHub makes for you. It works like the key to one room: with it Archie can put your site in this repository, and you never give Archie your GitHub password.</p>
{/snippet}
{#snippet beforePublish(url: string, isNew: boolean, branch = "gh-pages")}
  <BeforePublish {url} {isNew} {branch} {probe} {tier} exhibitCount={exhibits.length} going={machine.going} {unscaledSelectors} onselecttier={selectTierBeforePublish} />
{/snippet}

{#if open}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Publish" data-scratch tabindex="-1" bind:this={dialogEl}
    use:scrimmed={{ onClose: close }} onkeydown={trapFocus}>

    {#if (menuPhase === "start" || menuPhase === "choose") && exhibits.length === 0}
      <!-- Refuse-and-explain on a library with nothing publishable in it. `exhibits` IS the publishable
           set — App passes `exportableExhibits`, the same `!isTemplate(slug)` filter `buildFullLibrary`
           applies via `workingToLibrary` — so this cannot drift from what a publish would actually ship;
           one predicate, read twice, rather than a second count that could disagree.
           Before this, every destination happily built a site with zero exhibits and said nothing: a
           fresh install (examples only) published an empty gallery and reported success. The working-copy
           panel was already unreachable here (its export button disables on an empty selection) but gave
           no reason, so this screen is also that missing explanation. -->
      <header>
        <p class="eyebrow">Publish</p>
        <h2>There's nothing to publish yet</h2>
        <p class="lede">The examples Archie ships with are a playground, not your content — publishing leaves them out. Right now that would build an empty site, so Archie won't build one.</p>
      </header>
      <p class="empty-note">Two ways on: start an exhibit of your own, or open an example and press <strong>Keep a copy</strong>. A copy belongs to you, and it publishes.</p>
      <div class="actions">
        <button type="button" class="ghost" onclick={close}>Close</button>
      </div>

    {:else if menuPhase === "start"}
      <PublishStart onweb={() => (menuPhase = "choose")} ongive={() => openCopies("give")} onkeep={() => openCopies("keep")} oncancel={close} />

    {:else if menuPhase === "choose" && home}
      <!-- THE RETURN VISIT (Q-15): the destination was decided once and remembered, so this states
           where the library lives and offers one button. The ≤2-click publish. -->
      {#snippet before()}{@render beforePublish(home.url, false)}{@render openFailedNote()}{/snippet}
      <PublishSheet
        {home}
        {before}
        login={machine.session?.login ?? ""}
        onsignout={() => void machine.signOut()}
        onpublish={publishHome}
        onviewsite={home.url ? () => void machine.openExternal(home.url) : undefined}
        onchangehome={changeHome}
        onpreview={previewtree ? () => (menuPhase = "preview") : undefined}
        onback={() => (menuPhase = "start")}
      />

    {:else if menuPhase === "choose"}
      <!-- FIRST RUN (Q-15): one question per screen. The quality is one line that states the choice made. -->
      <SetupFlow
        {probe}
        {probing}
        {videoTell}
        {probeDone}
        {probeTotal}
        {rows}
        exhibitCount={exhibits.length}
        {destination}
        {tier}
        {canPublishHere}
        {unscaledSelectors}
        onselectdestination={selectDestination}
        onselecttier={selectTier}
        onconfirm={publishChosen}
        onpreview={previewtree ? () => (menuPhase = "preview") : undefined}
        onback={leavePlaces}
      />

    {:else if menuPhase === "export"}
      <!-- `onfolderviewer` is always passed: `onfolder` is a required prop, so the folder row's
           availability is decided by `canFolder` (can this browser write a folder at all), never by a
           missing handler — an unavailable row still renders, carrying its own reason. -->
      <ExportMenu
        {probe}
        {tier}
        purpose={copies}
        onselecttier={selectTier}
        canFolder={folderSupported}
        {depositing}
        onzip={openZipOptions}
        onsinglefile={onexportselfcontained ? exportSelfContained : undefined}
        onfolderviewer={() => void chooseFolder("done-folder")}
        ondeposit={ondeposit ? deposit : undefined}
        onsave={onsave ? () => { close(); onsave(); } : undefined}
        onback={() => (menuPhase = "start")}
      />

    {:else if menuPhase === "preview" && previewtree}
      <ViewerPreview {previewtree} onback={backToChooser} />

    {:else if menuPhase === "zip-options"}
      <header>
        <p class="eyebrow">Export</p>
        <h2>Share a working copy</h2>
        <p class="lede">Name the file and choose what goes in it. The copy is at full quality{#if probe}: about {humanBytes(probe.tiers.archival.zipBytes)} for the whole library, without your original photos{/if}.</p>
      </header>
      <div class="body">
        <ZipExportFields {exhibits} bind:name={exportBase} bind:selected={exportSel}
          subsetWarning="Notes that link to an exhibit you've left out will show as plain text in the copy.">
          {#if askName}
            <label class="own-name"><span class="field-head">Your name (optional)</span>
              <input bind:value={ownName} placeholder="e.g. Ada Lovelace" autocomplete="off" />
              <span class="cb-sub">Shown next to the notes you write from now on, so a colleague can tell them from their own. Anyone who gets your work can see it.</span>
            </label>
          {/if}
          <label class="cb"><input type="checkbox" bind:checked={exportOriginals} />{@render originalsText()}</label>
          {#snippet actions()}
            {#if destErrorMsg}<p class="err"><Icon of={icon.alert} /> {destErrorMsg}</p>{/if}
            <div class="actions">
              <button type="button" class="ghost" onclick={() => (menuPhase = "export")}><Icon of={icon.arrowLeft} /> Back</button>
              <!-- Stay here until the save actually happens (the OS picker is modal anyway) — done-download
                   must never claim a save the user cancelled. -->
              <button class="primary" disabled={exporting || !canExportNow} onclick={saveWorkingCopy}>{exporting ? "Saving…" : "Save copy"}</button>
            </div>
          {/snippet}
        </ZipExportFields>
      </div>

    {:else if menuPhase === "done-download"}
      <header>
        <p class="eyebrow">Export</p>
        <h2>Share a working copy</h2>
        <p class="lede">A copy of your library, ready to hand off — someone else can open it, add their own notes, and send it back to you.</p>
      </header>
      <div class="result">
        <p class="ok">Downloaded your <code>.archie.zip</code>.</p>
        {@render placeNotice()}
        {@render missingNotice("the saved file", "Their files weren't in this library's storage, so anyone opening the copy will see broken images there. This usually means the library was opened from a copy that didn't carry its image files — re-add the originals, then save again.")}
        {@render linksNotice()}
        <p class="line"><strong>Working with someone?</strong> Send them the file — they open it in their own Archie, add their notes, and send it back. When you open their copy here, it takes the place of your library, so do not change yours in the meantime.</p>
        {#if missingOriginals.length > 0}<div class="broken" role="status"><p class="b-sub">{missingOriginalsText(missingOriginals)}</p></div>{/if}
        {#if exportOriginals}
          <p class="line">For your own backup, use Save. It keeps your photos exactly as you added them, with the private data that this copy leaves out.</p>
        {:else}
          <p class="line">For your own backup, use Save. It also holds your original photos, with the private data that this copy leaves out.</p>
        {/if}
        <p class="line"><strong>Share it as a link (no install for the reader):</strong> upload the zip anywhere public — your site, a GitHub release, the Internet Archive — then paste its URL below. Anyone with the link can also get the earlier versions and deleted notes in the file.</p>
        <input class="share-url" type="url" placeholder="https://…/my-library.archie.zip" bind:value={zipUrl} aria-label="Public URL of the uploaded .archie.zip" />
        {#if shareLink}
          <pre class="cmd"><code>{shareLink}</code></pre>
          <p class="line">Or embed the exhibit in a blog, LMS page, or site. Two ways:</p>
          <p class="line"><strong>Web Component</strong> <span class="muted">— the recommended embed: a one-time script tag plus an <code>&lt;archie-viewer&gt;</code> element. Paste both into an HTML/code block.</span></p>
          <pre class="cmd"><code>{wcSnippet}</code></pre>
          <p class="line"><strong>iframe</strong> <span class="muted">— the fallback for hosts that strip scripts / custom elements (Notion, Substack, Squarespace, locked-down WordPress).</span></p>
          <pre class="cmd"><code>{embedSnippet}</code></pre>
          {#if canCopy}
            <div class="share-actions">
              <button type="button" class="ghost" onclick={() => copyText("shareLink")}>{copiedKey === "shareLink" ? "Copied" : "Copy link"}</button>
              <button type="button" class="ghost" onclick={() => copyText("wc")}>{copiedKey === "wc" ? "Copied" : "Copy Web Component"}</button>
              <button type="button" class="ghost" onclick={() => copyText("embed")}>{copiedKey === "embed" ? "Copied" : "Copy iframe"}</button>
            </div>
          {:else}
            <p class="line muted">Select the link or embed code above to copy it.</p>
          {/if}
        {/if}
        <p class="line muted">This link depends on two things staying online: the place you uploaded the zip, and the Archie viewer at <code>{CANONICAL_HOST}</code>. If either moves or goes away, the link stops working — so it's best for sharing a draft, not for a permanent citation. To publish something that stands on its own, use “Put it on the web” in Publish.</p>
        <div class="actions"><button class="primary" onclick={close}>Done</button></div>
      </div>

    {:else if menuPhase === "done-html"}
      <header>
        <p class="eyebrow">Export</p>
        <h2>Share one file to read</h2>
        <p class="lede">Your library and a reader together. It opens by double-click.</p>
      </header>
      <div class="result">
        <p class="ok">Downloaded your library as one <code>.html</code> file.</p>
        {#if !isTauriEnv}<p class="line">Your browser saved it as <code>{htmlName}</code>, or a similar name if you already had one.</p>{/if}
        {@render keptNotice()}
        {@render placeNotice()}
        {@render missingNotice("the saved file", "Their files weren't in this library's storage, so anyone opening the file will see broken images there. This usually means the library was opened from a copy that didn't carry its image files — re-add the originals, then export again.")}
        {@render linksNotice()}
        <p class="line">It is for reading only. To let someone add notes and send them back, export a working copy instead. For a backup, use Save.</p>
        <div class="actions"><button class="primary" onclick={close}>Done</button></div>
      </div>

    {:else if menuPhase === "done-folder"}
      <header>
        <p class="eyebrow">Publish</p>
        <h2>Your site is in <code>{folderName}</code>.</h2>
        <p class="lede">A finished website, with no server needed to build it.</p>
      </header>
      <div class="result">
        <p class="ok">Written.</p>
        {@render leftNotice("put the site online")}
        {@render missingNotice("the folder", "Their files weren't in this library's storage, so those images will be broken for anyone reading the site. Re-add the originals, then publish again.")}
        {@render linksNotice()}
        {@render keptNotice()}
        {@render placeNotice()}
        <p class="line"><strong>It is not online yet.</strong> To put it online, upload the whole folder to a web host: a company or a person that keeps websites. If somebody helps you with a website, give them this folder.</p>
        <p class="line">Re-publish here any time — Archie rewrites the site in place.</p>
        <details class="tip">
          <summary>Look at the folder on this computer first</summary>
          <p>Preview shows the same site without this. To open the folder itself, serve it with any static file server. For example, from inside the folder:</p>
          <pre class="cmd"><code>python3 -m http.server 8000</code></pre>
          <p>Then open <code>http://localhost:8000</code>.</p>
        </details>
        <div class="actions"><button class="primary" onclick={close}>Done</button></div>
      </div>

    {:else if menuPhase === "done-object"}
      <!-- OBJECT STORAGE (Archie-c85f): Archie writes the folder and hands over the command. It never
           holds a credential on any platform — no S3 client, no keyring, not even on desktop where
           Tauri's native HTTP would have made it easy. That was decided, and this panel is the whole
           of what Archie does about it. -->
      <header>
        <p class="eyebrow">Publish</p>
        <h2>Your site is ready to upload.</h2>
        <p class="lede">Archie wrote it into <code>{folderName}</code>. Two commands send it to your bucket — Archie never sees your keys.</p>
      </header>
      <div class="result">
        {@render leftNotice("run the commands")}
        {@render missingNotice("the folder", "Their files weren't in this library's storage, so those images will be broken for anyone reading the site. Re-add the originals, then publish again.")}
        {@render linksNotice()}
        {@render keptNotice()}
        {@render placeNotice()}
        <label class="field-head">Your bucket
          <input class="filter" bind:value={rcloneRemote} placeholder={RCLONE_REMOTE_PLACEHOLDER}
            autocomplete="off" spellcheck="false" aria-label="Your rclone remote and bucket" />
        </label>
        <p class="line">That's the remote name you set up in rclone, then a colon, then your bucket.</p>
        <!-- TWO passes, and the order is the point: `archie.json` is the marker that says the tree is
             complete, so it must land LAST. A plain `rclone sync` transfers concurrently with no
             ordering guarantee and was measured putting the marker FIRST — a reader mid-sync then sees
             a valid-looking marker over half a library. -->
        <pre class="cmd"><code>{rcloneLines[0]}
{rcloneLines[1]}</code></pre>
        <p class="line muted">The second line is not optional. It sends the one small file that tells a reader the library is complete, and it has to arrive after everything else.</p>
        {#if canCopy}
          <div class="share-actions">
            <button type="button" class="ghost" onclick={() => copyText("rclone")}>{copiedKey === "rclone" ? "Copied" : "Copy both commands"}</button>
          </div>
        {/if}
        <p class="line"><strong>One setting on the bucket.</strong> {BUCKET_CORS_NOTE}</p>
        <p class="line muted">Changed something later? Publish into the same folder and run the two commands again — rclone works out what actually moved and sends only that.</p>
        <p class="line muted">New to rclone? It's a free command-line tool for copying files to storage buckets. Its own docs walk through connecting a bucket once, after which these two lines are all you ever run.</p>
        <div class="actions"><button class="primary" onclick={close}>Done</button></div>
      </div>

    {:else if menuPhase === "done-deposit"}
      <header>
        <p class="eyebrow">Publish</p>
        <h2>Your deposit copy is saved.</h2>
        <p class="lede">Your library, with a checksum recorded for every file in the copy.</p>
      </header>
      <div class="result">
        <p class="ok">Saved {depositName || "the deposit copy"}.</p>
        {@render missingNotice("the deposit copy", "Their files weren't in this library's storage, so the copy is incomplete: it names those images but does not hold them. Re-add the originals, then make the copy again.")}
        {@render linksNotice()}
        {@render placeNotice()}
        <p class="line">{DEPOSIT_HOLDS}</p>
        {#if depositFiles > 0}<p class="line">{depositFiles.toLocaleString()} files, each with its own SHA-256.</p>{/if}
        <p class="line">It's a <strong>BagIt bag</strong> — the layout most repositories ask for. Whoever receives it can check every file against its checksum and prove nothing changed on the way, years later.</p>
        <p class="line muted">Your files are under <code>data/</code>. <code>manifest-sha256.txt</code> holds the checksums and <code>bag-info.txt</code> says where it came from.</p>
        <div class="actions"><button class="primary" onclick={close}>Done</button></div>
      </div>

    {:else if menuPhase === "wizard"}
      {#if machine.state === "intro-desktop"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Sign in to GitHub</h2>
          <p class="lede">GitHub is a company that keeps files for people, and it makes free websites from them. Your site gets an address there. Signing in sends nothing: you see what goes, and where, before you send it.</p>
        </header>
        <div class="stack">
          {#if machine.canContinueWithGitHub}
            <button class="primary big" onclick={() => machine.continueWithGitHub()}>Continue with GitHub</button>
          {/if}
          <div class="quiet-links">
            <button type="button" class="text-link linkish" onclick={() => defaultOpenUrl(SIGN_UP)}>No GitHub account? Make one free</button>
            <button type="button" class="text-link linkish" onclick={() => machine.openAdvanced()}>Use an access token instead</button>
          </div>
        </div>
        <div class="actions"><button type="button" class="ghost" onclick={backToChooser}><Icon of={icon.arrowLeft} /> Back</button></div>

      {:else if machine.state === "device-code"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>One quick step to connect.</h2>
        </header>
        <div class="stack">
          <div class="code-row">
            <span class="code" aria-label="Your one-time code">{machine.code?.userCode}</span>
            <button type="button" class="ghost" onclick={() => machine.copyCode()}>Copy code</button>
          </div>
          <button class="primary" onclick={() => machine.openDevicePage()}>Open GitHub to enter it</button>
          <p class="note">Paste the code there and select Authorize. This lets Archie put your site in your GitHub account; Archie never sees your password. Then come back here: Archie goes on by itself.</p>
          <p class="waiting" role="status">
            <Spinner size={16} />
            Waiting for you to authorize… <span class="muted">(expires {machine.countdownLabel})</span>
          </p>
          {@render openFailedNote()}
        </div>
        <!-- ‹Back› (SHOULD-FIX 1): the parked device code is otherwise a dead end for the rest of the
             session — reopening always resumes straight back here (isResumableState), so without an
             in-surface escape the local/zip destinations become unreachable until the code is abandoned
             or expires. Back only swaps the visible phase — the machine (and the pending code) is
             untouched, matching Cancel's resumability. Cancel itself is a CLEAN, session-resumable cancel
             (Archie-7d9b): the machine keeps this pending code, and reopening lands right back on this
             screen with the same code — no warning needed. -->
        <div class="actions">
          <button type="button" class="ghost" onclick={backToChooser}><Icon of={icon.arrowLeft} /> Back</button>
          <button type="button" class="ghost" onclick={close}>Cancel</button>
        </div>

      {:else if machine.state === "auth-expired"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>That sign-in code expired.</h2>
          <p class="lede">Start again to get a new one.</p>
        </header>
        <div class="actions">
          <button type="button" class="ghost" onclick={backToChooser}><Icon of={icon.arrowLeft} /> Back</button>
          <!-- The code is dead — nothing left here to resume, so Cancel ACKNOWLEDGES (finishWizard) rather
               than just closing, so the next open computes a fresh entry screen instead of re-showing this
               same dead-end sentinel forever. -->
          <button type="button" class="ghost" onclick={finishWizard}>Cancel</button>
          <button class="primary" onclick={() => machine.retryAuth()}>Start again</button>
        </div>

      {:else if machine.state === "auth-cancelled"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Sign-in was cancelled.</h2>
          <p class="lede">No problem — try again when you're ready.</p>
        </header>
        <div class="actions">
          <button type="button" class="ghost" onclick={close}>Cancel</button>
          <button class="primary" onclick={() => machine.retryAuth()}>Try again</button>
        </div>

      {:else if machine.state === "auth-config-error"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>GitHub sign-in isn't set up.</h2>
          <p class="lede">{machine.errorCopy.message}</p>
        </header>
        <div class="actions">
          <button type="button" class="ghost" onclick={close}>Cancel</button>
          <button class="primary" onclick={() => machine.openAdvanced()}>Use an access token instead</button>
        </div>

      {:else if machine.state === "name-site"}
        <header>
          <p class="eyebrow">Publish{#if machine.session}<span class="handle"> · @{machine.session.login}</span>{/if}</p>
          <h2>Name your site.</h2>
        </header>
        <div class="stack">
          <label class="field-head">Site name<input bind:value={machine.repo} autocomplete="off" spellcheck="false" /></label>
          {#if machine.nameError}
            <p class="err">{machine.nameError}</p>
          {:else}
            <p class="note">Letters, numbers and dashes. This becomes part of your web address.</p>
          {/if}
          {#if machine.sitePreview}
            <div class="preview">
              <span class="preview-label">Your site will live at</span>
              <span class="preview-url">{machine.sitePreview.url}{#if machine.sitePreview.isUserSite} <span class="muted">(your main site)</span>{/if}</span>
              {#if !machine.sitePreview.isUserSite}
                <span class="preview-tip">Name it <code>{machine.sitePreview.userSiteName}</code> to publish to your top-level address.</span>
              {/if}
            </div>
          {/if}
          <label class="cb"><input type="checkbox" bind:checked={machine.staySignedIn} /><span class="cb-text">Stay signed in on this computer <span class="cb-sub">— this computer keeps your GitHub key in its own store for passwords</span></span></label>
          {#if listRepos}
            <button type="button" class="text-link linkish" onclick={() => machine.openPicker()}>Update an existing site instead…</button>
          {/if}
          {#if machine.sitePreview}{@render beforePublish(machine.sitePreview.url, machine.intent === "new")}{/if}
        </div>
        <div class="actions">
          <button type="button" class="ghost" onclick={close}>Cancel</button>
          <button class="primary" disabled={!machine.canPublish} onclick={() => machine.publish()}>Publish</button>
        </div>

      {:else if machine.state === "name-taken"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>You already have a site called {machine.repo}.</h2>
          <p class="lede">Pick another name, or update the site that's already there with your latest changes.</p>
        </header>
        {#if machine.sitePreview}{@render beforePublish(machine.sitePreview.url, false)}{/if}
        <div class="actions">
          <button type="button" class="ghost" onclick={() => machine.useNewName()}>Use a new name</button>
          <button class="primary" onclick={() => machine.updateExisting()}>Update the existing site</button>
        </div>

      {:else if machine.state === "repo-picker"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Update an existing site.</h2>
          <p class="lede">Pick one of your GitHub repositories to publish this library into.</p>
        </header>
        <div class="stack">
          <input class="filter" placeholder="Search your repositories…" bind:value={machine.repoFilter} autocomplete="off" />
          <ul class="repo-list">
            {#each machine.filteredRepos as name}
              <li><button type="button" class="repo-item" onclick={() => machine.chooseRepo(name)}>{name}</button></li>
            {:else}
              <li class="repo-empty">No repositories match.</li>
            {/each}
          </ul>
        </div>
        <div class="actions"><button type="button" class="ghost" onclick={() => machine.useNewName()}><Icon of={icon.arrowLeft} /> Back</button></div>

      {:else if machine.state === "publishing"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Publishing…</h2>
        </header>
        <PublishSteps steps={machine.steps} back="Publish library" />
        <div class="actions"><button type="button" class="ghost" onclick={close}>Close</button></div>

      {:else if machine.state === "success"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Your site is live.</h2>
        </header>
        <div class="stack">
          <a class="text-link hero-url" href={machine.result?.url} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.result?.url)}>{machine.result?.url}</a>
          <div class="hero-actions">
            <button class="primary" onclick={() => machine.openSite()}>Open my site</button>
            <button type="button" class="ghost" onclick={() => machine.copyLink()}>Copy link</button>
          </div>
          {@render notThereYet(machine.pagesSettingsUrl, "gh-pages")}
          {@render historyNotice()}
          {@render publishFindings()}
          {@render keptNotice()}
          <p class="note">Everybody who has the address can read it. When you change something, select <strong>Publish library</strong> again: it goes to the same address.</p>
          <!-- THE EMBED SNIPPET LIVES HERE (Archie-c367, decided 2026-07-27), and only here: it is
               meaningless until a URL exists, so the chooser was the wrong home for it. The site's own
               address is what goes in the iframe, so this is the first moment it can be written. -->
          {#if machine.result?.url}
            <div class="details">
              <button type="button" class="text-link linkish" onclick={() => (showEmbed = !showEmbed)}><Icon of={showEmbed ? icon.chevronDown : icon.chevronRight} /> Put an exhibit inside another page</button>
              {#if showEmbed}
                <p class="note">Paste this into a blog post, a course page, or your own site — readers get the exhibit without leaving the page.</p>
                <pre class="cmd"><code>{sitEmbedSnippet}</code></pre>
                {#if canCopy}
                  <div class="share-actions">
                    <button type="button" class="ghost" onclick={() => copyText("siteEmbed")}>{copiedKey === "siteEmbed" ? "Copied" : "Copy embed code"}</button>
                  </div>
                {:else}
                  <p class="note muted">Select the code above to copy it.</p>
                {/if}
              {/if}
            </div>
          {/if}
          {#if machine.persistFailed}
            <p class="note muted">We couldn't keep you signed in on this computer — you'll sign in again next time.</p>
          {/if}
          <div class="details">
            <button type="button" class="text-link linkish" onclick={() => (showDomain = !showDomain)}><Icon of={showDomain ? icon.chevronDown : icon.chevronRight} /> Use your own domain</button>
            {#if showDomain}
              <p class="note">Want <code>library.yoursite.com</code> instead? GitHub Pages lets you point your own domain at this site — you add the domain in the repository's Pages settings and a matching record at your domain host. <a href={CUSTOM_DOMAIN_DOCS} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, CUSTOM_DOMAIN_DOCS)}>GitHub's guide walks through it.</a></p>
            {/if}
          </div>
          <div class="details">
            <button type="button" class="text-link linkish" onclick={() => (showDetails = !showDetails)}><Icon of={showDetails ? icon.chevronDown : icon.chevronRight} /> Details</button>
            {#if showDetails}
              <p class="note"><a href={commitUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, commitUrl)}>Commit {machine.result?.commitSha.slice(0, 7)}</a></p>
            {/if}
          </div>
          {@render openFailedNote()}
        </div>
        <!-- Done ACKNOWLEDGES this result (finishWizard, not close) — the next open recomputes the normal
             entry screen (a return-visit lands on update-confirm) instead of re-showing this success screen. -->
        <div class="actions"><button type="button" class="ghost" onclick={finishWizard}>Done</button></div>

      {:else if machine.state === "manual-pages"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Almost done — one quick switch on GitHub.</h2>
          <p class="lede">Your library is uploaded. GitHub couldn't turn the site on automatically for this repository, so flip it on yourself — it takes about thirty seconds.</p>
        </header>
        <div class="stack">
          <ol class="steps">
            <li>Open <a href={machine.pagesSettingsUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.pagesSettingsUrl)}>your repository's Settings › Pages</a>.</li>
            <li>Under <strong>Build and deployment</strong>, set <em>Source</em> to <strong>Deploy from a branch</strong>.</li>
            <li>Choose the <code>gh-pages</code> branch and the <code>/ (root)</code> folder, then <strong>Save</strong>.</li>
          </ol>
          {#if machine.recheckSaysOff}
            <p class="note warn">GitHub still shows the site as off. Give it a moment after saving, then check again.</p>
          {/if}
          {@render historyNotice()}
          {@render publishFindings()}
          {@render keptNotice()}
          <p class="note">Once you've saved, your site will live at <a href={machine.result?.url} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.result?.url)}>{machine.result?.url}</a>.</p>
          {@render openFailedNote()}
        </div>
        <div class="actions">
          <!-- "Later" is a plain close (stays resumable) — the site IS live, but Pages isn't flipped on
               yet, so reopening should remind the author, not silently drop them into a fresh entry. -->
          <button type="button" class="ghost" onclick={close}>I'll do it later</button>
          {#if machine.canRecheck}
            <button class="primary" disabled={machine.recheckPending} onclick={() => machine.recheck()}>{machine.recheckPending ? "Checking…" : "I did it — recheck"}</button>
          {/if}
        </div>

      {:else if machine.state === "error"}
        <header>
          <p class="eyebrow">Publish</p>
          <h2>Something went wrong.</h2>
          <p class="lede">{machine.errorCopy.message}</p>
        </header>
        {@render blockerCards()}
        <div class="actions">
          <button type="button" class="ghost" onclick={finishWizard}>Cancel</button>
          {#if machine.errorCopy.offerSignInAgain}
            <button class="primary" onclick={() => machine.signInAgain()}>Sign in again</button>
          {:else}
            <button class="primary" onclick={() => machine.retryPublish()}>Try again</button>
          {/if}
        </div>

      {:else if machine.state === "advanced"}
        {#if machine.advPhase === "publishing"}
          <header>
            <p class="eyebrow">Publish</p>
            <h2>Publishing…</h2>
            <p class="lede">To {machine.advSiteUrl}</p>
          </header>
          <PublishSteps steps={machine.advSteps} back="Publish library" />
          <div class="actions"><button type="button" class="ghost" onclick={close}>Close</button></div>
        {:else if machine.advPhase === "done"}
          <header>
            <p class="eyebrow">Publish</p>
            <h2>Published to GitHub Pages.</h2>
          </header>
          <div class="result">
            {#if machine.advPagesEnabled}
              <a class="text-link hero-url" href={machine.advPagesUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.advPagesUrl)}>{machine.advPagesUrl}</a>
              {#if canCopy}<div class="share-actions"><button type="button" class="ghost" onclick={() => copyText("site")}>{copiedKey === "site" ? "Copied" : "Copy the address"}</button></div>{/if}
              <p class="line">Send this address to anybody. They can read the site, but not change it. When you change something here, publish again: it goes to the same address.</p>
              {@render notThereYet(machine.advPagesSettingsUrl, machine.advBranch)}
            {:else}
              <p class="line">Your files are on GitHub, on the <code>{machine.advBranch}</code> branch. One step is left: tell GitHub to show them as a website.</p>
              <p class="line">Open <a href={machine.advPagesSettingsUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.advPagesSettingsUrl)}>Settings, then Pages</a>, choose <em>Deploy from a branch</em>, pick the <code>{machine.advBranch}</code> branch and <code>/ (root)</code>, then <strong>Save</strong>. In a few minutes your site is at <a href={machine.advPagesUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.advPagesUrl)}>{machine.advPagesUrl}</a>.</p>
            {/if}
            {@render historyNotice()}
            {@render publishFindings()}
            {@render keptNotice()}
            <p class="line muted"><a href={machine.advCommitUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.advCommitUrl)}>See what changed, on GitHub</a></p>
            {@render openFailedNote()}
            <div class="actions"><button class="primary" onclick={close}>Done</button></div>
          </div>
        {:else}
          <header>
            <p class="eyebrow">Publish</p>
            {#if placeIsKnown}
              <h2>Publish your changes</h2>
              <p class="lede">Your site is at <a class="text-link" href={machine.advSiteUrl} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, machine.advSiteUrl)}>{machine.advSiteUrl}</a>. <button type="button" class="text-link linkish inline" onclick={() => (placeIsKnown = false)}>Publish to another place…</button></p>
            {:else}
              <h2>Put your site on GitHub</h2>
              <p class="lede">You need three things, and you do the first two only once. Nothing is sent until you press Publish at the end.</p>
            {/if}
          </header>
          <form onsubmit={(e) => { e.preventDefault(); if (machine.advCanPublish) void publishWithToken(); }}>
            {#if machine.advPhase === "error"}<p class="err" role="alert">{machine.advErrorMsg}</p>{/if}
            {#if blockers.length > 0}{@render blockerCards()}{:else if !checking}{@render publishLosses()}{/if}
            {#if !placeIsKnown}
              <section class="step">
                <h3>1. A GitHub account</h3>
                <p class="line">GitHub is a company that keeps files for people, and it makes free websites from them. An account needs an email address and a password. <a href={SIGN_UP} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, SIGN_UP)}>Make an account on GitHub</a>, or go on if you have one.</p>
                <p class="line">You don't want an account? <button type="button" class="text-link linkish inline" onclick={() => (menuPhase = "start")}>Choose another way</button>.</p>
              </section>
              <section class="step">
                <h3>2. A place for the site</h3>
                <p class="line">GitHub calls it a <strong>repository</strong>: a folder with a name, on GitHub's computers. Its name becomes the end of your web address.</p>
                <p class="line"><a href={newRepo} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, newRepo)}>Create a repository on GitHub</a>. The page there is filled in, so press <strong>Create repository</strong>. Then copy the address from the top of your browser, and paste it here.</p>
                <label class="field-head">Address of the repository<input type="text" bind:value={machine.advAddress} placeholder="https://github.com/your-name/my-library" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby={machine.advAddressError ? "address-error" : undefined} aria-invalid={!!machine.advAddressError} /></label>
                {#if machine.advAddressError}<p class="err" id="address-error">{machine.advAddressError}</p>{/if}
              </section>
            {/if}
            <section class="step">
              {#if !placeIsKnown}
                <h3>3. A key for Archie</h3>
                {@render aboutToken()}
                <ol class="steps">
                  <li><a href={newToken} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, newToken)}>Create a token on GitHub</a>. What the token may do is filled in.</li>
                  <li>Under Repository access, choose <strong>Only select repositories</strong> and pick {machine.advRepo || "the one from step 2"}. The token then opens nothing else.</li>
                  <li>Press <strong>Generate token</strong>, and copy the code. GitHub shows it only once.</li>
                </ol>
              {/if}
              <label class="field-head">Access token
                <input type="password" bind:value={machine.advToken} placeholder="github_pat_…" autocomplete="off" aria-describedby="token-note" />
              </label>
              <p class="note" id="token-note">{#if placeIsKnown}Paste the token that you used last time. It works until its last day, which is 30 days after you made it if you did not choose another. If you don't have it, <a href={newToken} target="_blank" rel="noopener" onclick={(e) => externalAnchor(e, newToken)}>create a token on GitHub</a>, only for {machine.advRepo}.{:else}The token stops after 30 days, if you don't choose another time on GitHub. To use it again until then, keep it where you keep your passwords.{/if} Archie sends the token only to GitHub, to look at this place and to publish. Archie never stores it, so it asks each time.</p>
              {#if placeIsKnown}<details class="tip"><summary>What is an access token?</summary>{@render aboutToken()}</details>{/if}
            </section>
            {#if machine.advSiteUrl}{@render beforePublish(machine.advSiteUrl, false, machine.advBranch.trim() || "gh-pages")}{/if}
            {#if blockers.length === 0 && !checking}{@render publishTips()}{/if}
            <details class="tip">
              <summary>Branch and original photos</summary>
              <p>A branch is a named version of the files in a repository. Archie keeps the website on one of its own, so your other files stay apart.</p>
              <label class="field-head">Branch<input bind:value={machine.advBranch} placeholder="gh-pages" autocomplete="off" autocapitalize="none" spellcheck="false" /></label>
              <label class="cb"><input type="checkbox" bind:checked={machine.advIncludeOriginals} />{@render originalsText()}</label>
            </details>
            <div class="actions">
              <!-- The account above can be scrolled out of view when the button turns on. -->
              <p class="why-not" id="why-not">{#if machine.advWhyNot}{machine.advWhyNot}{:else}Goes to {machine.advSiteUrl}{#if machine.going?.length}. <strong>{machine.going.length} {machine.going.length === 1 ? "thing" : "things"} there will go away</strong>: see “What it replaces”{/if}.{/if}</p>
              <button type="button" class="ghost" onclick={leaveTokenForm}><Icon of={icon.arrowLeft} /> Back</button>
              <button type="submit" class="primary" disabled={!machine.advCanPublish} aria-describedby="why-not">Publish</button>
            </div>
          </form>
        {/if}
      {/if}

    {:else}
      <!-- menuPhase: working | error. -->
      <header>
        <p class="eyebrow">Publish</p>
        <h2>{menuPhase === "working" ? workingOn : "That didn't work."}</h2>
      </header>
      <div class="body">
        {#if menuPhase === "working"}
          <PublishSteps steps={[{ label: "Writing the files", status: "active", ...(building ? { count: { ...building, of: "items" } } : {}) }]} />
        {:else}
          <p class="err"><Icon of={icon.alert} /> {destErrorMsg}</p>
          <div class="actions">
            <button type="button" class="ghost" onclick={() => (menuPhase = workingFrom)}><Icon of={icon.arrowLeft} /> Back</button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* Soft Static: warm paper modal floating on a warm-charcoal scrim, soft lift shadow, generous rounded
     corners, no hard border. The single publish action carries the rationed signal-orange; everything
     else stays quiet. */
  .dialog { width: min(34rem, calc(100vw - var(--space-8))); }
  .eyebrow { color: var(--ink-paper-muted); }
  .handle { color: var(--ink-paper-secondary); }

  /* The nothing-to-publish screen's one paragraph: the way FORWARD, held apart from the lede (which
     says why there's nothing) so the reader's next action isn't buried in the explanation. */
  .empty-note {
    font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.6; margin: 0;
    color: var(--ink-paper-primary);
    padding: var(--space-4) var(--space-5);
    border: 1px solid var(--border-paper); border-radius: var(--radius-lg);
    background: var(--surface-paper-hover);
  }

  .body, .result { display: flex; flex-direction: column; gap: var(--space-3); }
  .result a { color: var(--accent-2); }
  .share-url {
    width: 100%; box-sizing: border-box; font-family: var(--font-mono); font-size: var(--text-ui-xs);
  }
  .share-actions { display: flex; flex-wrap: wrap; gap: var(--space-3); }
  .line { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); margin: 0; overflow-wrap: anywhere; }
  .line.muted { color: var(--ink-paper-muted); font-size: var(--text-ui-xs); }
  code { font-family: var(--font-mono); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
  .cmd { margin: 0; padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); white-space: pre-wrap; word-break: break-all; }
  .ok { font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.5rem; font-weight: 400; color: var(--semantic-success); margin: 0; }
  .err { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--semantic-error); margin: 0; }

  /* Vertical stack used by the wizard states (intro / device-code / name-site / success / web). */
  .stack { display: flex; flex-direction: column; gap: var(--space-3); }
  .quiet-links { display: flex; flex-direction: column; gap: var(--space-2); align-items: flex-start; }
  /* Chrome comes from .text-link; only the body font + left alignment are local. */
  .linkish { text-align: left; font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .linkish.inline { display: inline; font-size: inherit; }

  /* manual-pages fallback — the three numbered switches on GitHub. */
  .steps { margin: 0; padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
  .steps li { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); }
  .steps a { color: var(--accent-2); }

  /* name-site live preview — the calm "your site will live at ___" address. */
  .preview { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); }
  .preview-label { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; color: var(--ink-paper-muted); }
  .preview-url { font-family: var(--font-mono); font-size: var(--text-note); color: var(--accent-2); word-break: break-all; }
  .preview-tip { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-muted); }

  /* repo picker — a filterable list of the author's existing sites. */
  .filter {
    width: 100%; box-sizing: border-box; font-family: var(--font-ui); font-size: var(--text-note);
  }
  .repo-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); max-height: 16rem; overflow-y: auto; }
  .repo-item {
    width: 100%; text-align: left; cursor: pointer; font-family: var(--font-mono); font-size: var(--text-ui-sm);
    padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm);
    background: var(--surface-paper-card); color: var(--ink-paper-primary); border: 1px solid transparent;
    transition: background 120ms ease, border-color 120ms ease;
  }
  .repo-item:hover { background: var(--surface-paper-hover); border-color: var(--border-canvas); }
  .repo-empty { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-muted); padding: var(--space-2) var(--space-3); }

  /* Device-code screen — a large, calm monospace code the user copies to GitHub. */
  .code-row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  .code {
    font-family: var(--font-mono); font-size: 2rem; font-weight: 600; letter-spacing: 0.2em;
    padding: var(--space-3) var(--space-4); color: var(--ink-paper-primary);
    background: var(--surface-canvas-overlay); border-radius: var(--radius-sm);
  }
  .waiting { display: flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); margin: 0; }

  /* Success hero — the live URL is the focal element. */
  /* Chrome comes from .text-link; the mono face + wrapping are local. It no longer suppresses its
     underline at rest — this is the published URL, the one thing on the panel meant to be clicked. */
  .hero-url { display: block; font-family: var(--font-mono); font-size: var(--text-lede); word-break: break-all; }
  .hero-actions { display: flex; gap: var(--space-3); }
  .details { margin-top: var(--space-1); }

  .note { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.6; color: var(--ink-paper-muted); margin: 0; }
  .note.warn { color: var(--ink-paper-secondary); }
  .note a { color: var(--accent-2); }
  /* Checkbox rows (stay-signed-in + citation opt-in). */
  .cb { flex-direction: row; align-items: flex-start; gap: var(--space-2); }
  .cb input { margin-top: 2px; accent-color: var(--accent-2); }
  .cb-text { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
  .cb-sub { color: var(--ink-paper-secondary); }
  .own-name { margin-bottom: var(--space-4); }
  .own-name .cb-sub { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; }


  /* --- advanced (token) form --- */
  .step { display: flex; flex-direction: column; gap: var(--space-2); }
  .step + .step { padding-top: var(--space-3); border-top: 1px solid var(--border-paper); }
  .step h3 { margin: 0; font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; color: var(--ink-paper-primary); }
  .step .line a { color: var(--accent-2); }
  form { display: flex; flex-direction: column; gap: var(--space-3); }
  label { display: flex; flex-direction: column; gap: var(--space-1); }
  input {
    font-family: var(--font-ui); font-size: var(--text-note); padding: var(--space-2) var(--space-3);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: 1px solid var(--border-control); border-radius: var(--radius-sm);
  }
  input:focus { outline: none; border-color: var(--accent-2); }

  /* A finding that needs no action: one line until it is opened. */
  .tip { border-top: 1px solid var(--border-paper); padding-top: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); }
  .tip + .tip { margin-top: calc(-1 * var(--space-1)); }
  .tip summary { cursor: pointer; color: var(--ink-paper-primary); border-radius: var(--radius-sm); }
  .tip summary:hover { text-decoration: underline; text-underline-offset: 3px; }
  .tip p { margin: var(--space-1) 0; }
  .tip ul { margin: 0; padding-left: var(--space-4); }
  .tip .more { list-style: none; color: var(--ink-paper-muted); }
  .tip label { margin-top: var(--space-3); }
  form .actions { flex-wrap: wrap; } /* on a phone the reason is a line of its own */
  @media (max-width: 30rem) { form .actions .why-not { flex-basis: 100%; } }
  .why-not { overflow-wrap: anywhere; flex: 1 1 12rem; align-self: center; margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); }

  /* Broken-link warning — quiet warm tint (degradation is recoverable, not an error). */
  .broken { padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-left: 3px solid var(--semantic-warning); border-radius: var(--radius-sm); }
  .broken .b-head { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-secondary); }
  .broken .b-sub { margin: var(--space-1) 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.6; color: var(--ink-paper-secondary); }
  .broken ul { margin: 0; padding-left: var(--space-4); }
  .broken li { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.6; color: var(--ink-paper-secondary); }
  .broken .more { list-style: none; color: var(--ink-paper-muted); }
  /* The severity model, in three weights of the SAME block — a blocker must not look like a fourth
     kind of thing. Warning tint is the middle case above; a blocker escalates the stripe to danger,
     a report drops it to a neutral rule since nothing is wrong. */
  .broken.blocker { border-left-color: var(--semantic-error); }
  .broken.blocker .b-head { font-size: var(--text-note); color: var(--ink-paper-primary); }
  .broken.report { border-left-color: var(--ink-paper-muted); }

  /* The ONE focal action → rationed signal-orange, soft rounded, signal glow. */
  .primary {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600;
    padding: var(--space-2) var(--space-5); border-radius: var(--radius-sm); cursor: pointer;
    background: var(--accent); color: var(--ink-on-accent); border: none;
    transition: background 160ms ease, box-shadow 160ms ease;
  }
  .primary.big { padding: var(--space-3) var(--space-5); font-size: var(--text-note); }
  .primary:hover { background: var(--accent-hover); }
  .primary:disabled { background: var(--accent-muted); color: var(--ink-paper-muted); box-shadow: none; cursor: default; }
  /* Quiet secondary → warm paper, soft border, ink text (the .soft-btn shape). */
  .ghost {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500;
    padding: var(--space-2) var(--space-5); border-radius: var(--radius-sm); cursor: pointer;
    background: var(--surface-paper-card); color: var(--ink-paper-primary); border: 1px solid var(--border-canvas);
    transition: background 160ms ease, border-color 160ms ease;
  }
  .ghost:hover { background: var(--surface-paper-hover); border-color: var(--border-canvas-emphasis); }

  .muted { color: var(--ink-paper-muted); }
</style>
