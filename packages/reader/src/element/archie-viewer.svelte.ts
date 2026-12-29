/// <reference path="./css-text.d.ts" />
// <archie-viewer>: the reader as an element for any page (ADR-0019). It keeps the attributes, methods and address
// grammar of the first element of that name, which releases up to v1.2 have.
import { mount, unmount } from "svelte";
import { encodeContentState, parseRoute, type Filesystem, type ViewerRoute } from "@render/core";
import tokens from "@render/core/tokens.css?text";
import atmosphere from "../atmosphere.css?text";
import stacked from "../stacked.css?text";
import frameCss from "./frame.css?text";
import ViewerShell from "../components/ViewerShell.svelte";
import { resolveContentState } from "../content-state.js";
import { embedHeightMessage, heightToPost, isFramed } from "../embed-autogrow.js";
import type { GivenLibrary } from "../given-library.js";
import { hashHost } from "../hash-host.js";
import { memoryHost } from "../memory-host.js";
import type { OpenLibrary } from "../published.js";
import type { GestureHandling } from "../page-scroll.js";
import type { ReaderHost } from "../reader-host.js";
import { adoptStyles, dropStyles, setPageStyles } from "./styles.js";

setPageStyles(tokens + frameCss, atmosphere + stacked);

/** Archie's own reader: it can open a library from a link, which a file on a server cannot do by itself. */
declare const ARCHIE_VIEWER_URL: string;

/** How far from the window a library with `loading="lazy"` opens: about one screen before the visitor sees it. */
const NEAR = "800px";

interface Shell {
  arrive(place: ViewerRoute | null): void;
  openCanvas(): string | null;
}

/** One library on the screen. Another library is another one of these, so nothing of the old one stays. */
interface Session {
  shell: Shell;
  library?: OpenLibrary;
  /** `library` holds something: the page's library, or the visitor's file. */
  opened: boolean;
  /** The library is on the screen, or the words that say why not. */
  shown: Promise<void>;
  /** Show the same library again. */
  again(): Promise<void>;
}

export class ArchieViewerElement extends HTMLElement {
  static readonly observedAttributes = ["src", "target", "iiif-content", "offline", "show-unlisted", "gesture-handling"];

  #root = this.attachShadow({ mode: "open" });
  #states = this.attachInternals().states as CustomStateSet | undefined; // absent in a browser before 2024
  #frame = document.createElement("div");
  #fill = document.createElement("div");
  #session: Session | undefined;
  /** Counts the addresses that the page has asked for: one from another program takes time to match. */
  #asked = 0;
  #offline = $state(false);
  #showUnlisted = $state(false);
  #gestures = $state<GestureHandling>(null);

  /** How tall the view on the screen is by itself. Null for a picture, which fills what it gets. */
  #natural: number | null = null;
  #size: ResizeObserver | undefined;
  #posted: number | null = null;
  /** Stops the wait of `loading="lazy"`. Set only while the element waits, so nothing of the library is there then. */
  #stopWaiting: (() => void) | undefined;

  constructor() {
    super();
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    this.#frame.className = "frame";
    this.#fill.className = "fill";
    this.#frame.append(this.#fill);
    wrap.append(this.#frame);
    this.#root.append(wrap);
  }

  get src(): string | null { return this.getAttribute("src"); }
  set src(value: string | null) { this.#reflect("src", value); }
  get target(): string | null { return this.getAttribute("target"); }
  set target(value: string | null) { this.#reflect("target", value); }
  /** An IIIF Content State (ADR-0022). `target` goes before it. */
  get iiifContent(): string | null { return this.getAttribute("iiif-content"); }
  set iiifContent(value: string | null) { this.#reflect("iiif-content", value); }
  /** Nothing loads from the network but what is in the library itself. */
  get offline(): boolean { return this.hasAttribute("offline"); }
  set offline(value: boolean) { this.toggleAttribute("offline", value); }
  /** The gallery also shows the exhibits that are not listed. A link opens those in any case. */
  get showUnlisted(): boolean { return this.hasAttribute("show-unlisted"); }
  set showUnlisted(value: boolean) { this.toggleAttribute("show-unlisted", value); }

  /** What the wheel and one finger over a picture move. `cooperative`: the page. `greedy`: the picture. Without it the
   *  reader asks whether the page around it can scroll. The words are those of Google Maps. */
  get gestureHandling(): GestureHandling {
    const asked = this.getAttribute("gesture-handling")?.toLowerCase();
    return asked === "cooperative" || asked === "greedy" ? asked : null;
  }
  set gestureHandling(value: string | null) { this.#reflect("gesture-handling", value); }

  /** The page is there for this reader alone, as `viewer.html` of a published site is. So the page's address, its
   *  title and the browser's Back are the reader's. Read when a library opens. */
  get wholePage(): boolean { return this.hasAttribute("whole-page"); }
  set wholePage(value: boolean) { this.toggleAttribute("whole-page", value); }

  /** `lazy`: the library opens when the visitor comes near the element. Else at once, as for `<img>` and `<iframe>`. */
  get loading(): "lazy" | "eager" { return this.getAttribute("loading")?.toLowerCase() === "lazy" ? "lazy" : "eager"; }
  set loading(value: string) { this.#reflect("loading", value); }

  #reflect(name: string, value: string | null): void {
    if (value === null || value === undefined) this.removeAttribute(name);
    else this.setAttribute(name, value);
  }

  connectedCallback(): void {
    adoptStyles(this.#root);
    const wrap = this.#frame.parentElement!;
    // What the visitor chose as the size of text. `1rem` is what the page chose.
    wrap.style.setProperty("--rem", getComputedStyle(wrap).fontSize);
    if (isFramed(window)) {
      this.#size = new ResizeObserver(() => this.#postHeight());
      this.#size.observe(this);
    }
    this.#start();
  }

  /** Open what the attributes name, now or when the visitor comes near. */
  #start(): void {
    this.#close();
    if (this.loading === "lazy" && this.src && !this.wholePage && "IntersectionObserver" in window) this.#wait();
    else void this.#openSrc();
  }

  #wait(): void {
    const near = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) void this.#openSrc(); },
      // `rootMargin` does not count in a box of the page that scrolls. A browser without `scrollMargin` leaves it out.
      { rootMargin: NEAR, scrollMargin: NEAR } as IntersectionObserverInit);
    // Not in `observedAttributes`: `loading` and `whole-page` count only until the library opens.
    const changed = new MutationObserver(() => this.#start());
    // Without this, the Tab key and a screen reader would go past the element, and paper would show an empty box.
    const box = document.createElement("div"), button = document.createElement("button"), paper = document.createElement("p");
    box.className = "waiting";
    button.type = "button";
    button.textContent = "Open this library";
    button.onclick = () => void this.#openSrc();
    const link = viewerOf(this.#address()!);
    paper.textContent = `This library was not open when the page was printed.${link ? ` It is at ${linkTo(link, this.target ?? "")}` : ""}`;
    box.append(button, paper);
    this.#fill.append(box);
    this.#stopWaiting = () => {
      near.disconnect();
      changed.disconnect();
      // The button goes away under the visitor's keyboard. From here, Tab leads into the reader.
      if (this.#root.activeElement === button) {
        this.#fill.tabIndex = -1;
        this.#fill.addEventListener("blur", () => this.#fill.removeAttribute("tabindex"), { once: true });
        this.#fill.focus({ preventScroll: true });
      }
      box.remove();
    };
    near.observe(this);
    changed.observe(this, { attributeFilter: ["src", "target", "loading", "whole-page"] });
  }

  disconnectedCallback(): void {
    this.#close();
    this.#size?.disconnect();
    this.#size = undefined;
    dropStyles(this.#root);
  }

  attributeChangedCallback(name: string, before: string | null, now: string | null): void {
    if (before === now || !this.#session) return;
    if (name === "gesture-handling") this.#gestures = this.gestureHandling;
    else if (name === "src") void this.#openSrc();
    else if (name === "show-unlisted") this.#showUnlisted = now !== null;
    else if (name === "offline") this.#setOffline(now !== null);
    else void this.#follow();
  }

  /** Open a `.archie.zip` that the page has. */
  openFile(file: Blob): Promise<void> {
    return this.#open((library) => library.openLibraryFromFile(file), false, null);
  }

  /** Open a published tree that the page has in memory: Studio's preview, before anything is published. */
  openLibraryFs(fs: Filesystem): Promise<void> {
    return this.#open((library) => library.openLibraryFs(fs), false, null);
  }

  /** The open item as an IIIF Content State, for another viewer. Null while no item is open. A library that waits for
   *  the visitor begins to open. */
  currentContentState(): string | null {
    if (this.#stopWaiting) void this.#openSrc();
    const canvas = this.#session?.shell.openCanvas();
    return canvas ? encodeContentState(canvas, canvas, { type: "FragmentSelector" }) : null;
  }

  #openSrc(): Promise<void> {
    const src = this.#address();
    if (!src) return this.#open(undefined, false, null);
    return this.#open((library) => library.openLibraryFromSrc(src), true, viewerOf(src));
  }

  /** `src` as a whole address. What is no address stays as it is: the library then says that it cannot be opened. */
  #address(): string | null {
    try { return this.src && new URL(this.src, this.ownerDocument.baseURI).href; } catch { return this.src; }
  }

  #close(): void {
    this.#stopWaiting?.();
    this.#stopWaiting = undefined;
    this.#asked++;
    if (this.#session) void unmount(this.#session.shell);
    this.#session = undefined;
  }

  #open(open: GivenLibrary["open"], fixed: boolean, link: Viewer | null): Promise<void> {
    this.#close();
    this.#offline = this.offline;
    this.#showUnlisted = this.showUnlisted;
    this.#gestures = this.gestureHandling;
    const element = this;
    const places = memoryHost("", () => { void this.#session?.again(); }, link?.viewer ?? "");
    const elsewhere = (hash: string) => link && linkTo(link, hash);
    const around: ReaderHost = this.wholePage ? pageHost() : {
      ...places,
      link: () => elsewhere(places.read().hash),
      elsewhere,
    };
    const host: ReaderHost = {
      ...around,
      get offline() { return element.#offline; },
      get showUnlisted() { return element.#showUnlisted; },
      get gestureHandling() { return element.#gestures; },
      size: (natural) => this.#setNatural(natural),
    };
    let done!: () => void;
    const session = { opened: false, shown: new Promise<void>((shown) => { done = shown; }), again: () => this.#open(open, fixed, link) } as Session;
    const asked = this.#asks();
    const given: GivenLibrary = {
      ...(open ? { open: (library) => { session.library = library; return open(library); } } : {}),
      start: (library) => {
        session.library = library;
        session.opened = true;
        return this.#place(library);
      },
      fixed,
      src: fixed ? this.#address() ?? undefined : undefined,
      likely: open && asked ? parseRoute(asked) : undefined, // with no library, there is nothing that needs the code
    };
    this.#session = session;
    session.shell = mount(ViewerShell, { target: this.#fill, props: { host, given, onready: done } }) as unknown as Shell;
    return session.shown;
  }

  /** The address that the page's own address or `target` gives. */
  #asks(): string | null {
    const here = this.wholePage ? pageHost().read().hash : "";
    return here.length > 1 ? here : this.target;
  }

  /** The place that the page asks for. Null when its link leads past what the library holds. */
  async #place(library: OpenLibrary): Promise<ViewerRoute | null> {
    const asked = this.#asks();
    if (asked) {
      const { src: _another, ...place } = parseRoute(asked);
      return place;
    }
    if (!this.iiifContent) return { view: "gallery" };
    try {
      return await resolveContentState(this.iiifContent, await library.loadGallery(), library.loadPublishedExhibit);
    } catch (e) {
      console.warn("archie-viewer: couldn't resolve the IIIF Content State address", e);
      return null;
    }
  }

  async #follow(): Promise<void> {
    const asked = ++this.#asked;
    const session = this.#session!;
    await session.shown;
    if (!session.library || !session.opened || asked !== this.#asked) return;
    const place = await this.#place(session.library);
    if (asked === this.#asked) session.shell.arrive(place);
  }

  #setOffline(offline: boolean): void {
    this.#offline = offline;
    if (offline) this.#session!.library?.stopRequests();
    // Nothing was open to become visible: the library itself waited for the network.
    else if (this.src && !this.#session!.opened) void this.#session!.again();
  }

  #setNatural(natural: number | null): void {
    this.#natural = natural;
    this.#frame.classList.toggle("list", natural !== null);
    this.#states?.[natural === null ? "delete" : "add"]("list");
    if (natural === null) this.#frame.style.removeProperty("--own");
    else this.#frame.style.setProperty("--own", `${natural}px`);
    if (this.#size) this.#postHeight();
  }

  /** In an `<iframe>` the page around cannot see how tall the reader is, so the reader tells it (recipes/EMBED.md). */
  #postHeight(): void {
    const height = heightToPost({ viewKind: this.#natural === null ? "reader" : "gallery", height: this.offsetHeight, lastPosted: this.#posted });
    if (height === null) return;
    this.#posted = height;
    // To any origin: a height is no secret, and a framed page cannot know who frames it.
    window.parent.postMessage(embedHeightMessage(height, this.id), "*");
  }
}

/** The page's own address. A `?src=` in it is left out: a site or a file shows its own library, and not one that a link names. */
function pageHost(): ReaderHost {
  const host = hashHost();
  return {
    ...host,
    // A file on a disk opens for nobody else, and its address says where the owner keeps it.
    link: () => (/^https?:$/.test(location.protocol) ? location.href : null),
    read() {
      const { hash, state } = host.read();
      return { hash: hash.replace(/([?&])src=[^&]*(&|$)/, (_all, before: string, after: string) => (after ? before : "")), state };
    },
  };
}

/** The page that can open a library's places from an address, and the library's own address if that page needs it. */
interface Viewer { viewer: string; src?: string }

/** A published tree brings its viewer. Null for bytes that only this page has (`blob:`, `data:`). */
function viewerOf(src: string): Viewer | null {
  if (!/^(https?|file):/i.test(src)) return null;
  if (/\.zip(\?|#|$)/i.test(src)) return { viewer: ARCHIE_VIEWER_URL, src };
  return { viewer: `${src.replace(/[?#].*$/, "").replace(/\/?$/, "/")}viewer.html` };
}

/** The address of a place in the library. */
const linkTo = ({ viewer, src }: Viewer, hash: string): string => (src ? withSource(viewer + hash, src) : viewer + hash);

/** Archie's reader opens the library that a link names. */
function withSource(link: string, src: string): string {
  const [page, hash = ""] = link.split("#", 2);
  const place = hash || "/";
  return `${page}#${place}${place.includes("?") ? "&" : "?"}src=${encodeURIComponent(src)}`;
}

/** Register the element. A second time, or a second copy of this code, changes nothing. */
export function defineArchieViewer(tag = "archie-viewer"): void {
  if (!customElements.get(tag)) customElements.define(tag, ArchieViewerElement);
}
