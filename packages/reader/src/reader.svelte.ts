// What belongs to one reader and not to the page. A page can hold several readers, each with its own library,
// address and size; every component below ViewerShell takes them from here, never from `window` or a module.
import { getContext, setContext } from "svelte";
import { watchPagePolicy } from "@render/core";
import { createOpenLibrary, type HomeLibrary, type OpenLibrary } from "./published.js";
import { ResourcePolicy } from "./resource-policy.js";
import { leavesScroll } from "./page-scroll.js";
import { createThumbWidths } from "./thumb-widths.js";
import { watchHeight } from "./view-height.js";
import type { ReaderHost } from "./reader-host.js";
import { viewerAddress } from "./viewer-address.js";

export interface Reader {
  readonly host: ReaderHost;
  readonly library: OpenLibrary;
  /** The `?src=` of the open library. Undefined for the site's own, and for a file. */
  source: string | undefined;
  /** The address of a place in this reader, for a link. */
  readonly address: ReturnType<typeof viewerAddress>;
  /** `#/{slug}…` for a link in a text of this library that leads to a place in it. Null: it leads somewhere else. */
  placeOf(href: string, slugs: ReadonlySet<string>): string | null;
  /** Names an exhibit in what the browser remembers for this visit: two libraries can hold the same slug. */
  exhibitKey(slug: string): string;
  readonly thumbWidths: ReturnType<typeof createThumbWidths>;
  /** For a message about code or a library that did not arrive. A browser that failed to load a file of code
   *  answers the same until the page is new. */
  readonly reload: { label: string; run: () => void };
  /** The element around the reader, once it is on the page. */
  readonly root: HTMLElement | undefined;
  /** A panel cannot stand beside the picture without starving it: the readers then put it below. A short wide
   *  reader, like a phone on its side, keeps the two columns until 560 px, because there the height is what
   *  is scarce. */
  readonly stacked: boolean;
  /** There is room for a column of items beside the picture and its panel. */
  readonly wide: boolean;
  /** Over a picture, the wheel and one finger move the page around the reader. */
  readonly pageScroll: boolean;
  /** Measure now. A reader that was hidden has no size until the next frame tells it. */
  measure(): void;
  /** For `<svelte:window onkeydown>`: the handler, called only for the keys that are meant for this reader. */
  keys(handler: (e: KeyboardEvent) => void): (e: KeyboardEvent) => void;
  /** What may load here. Every address that goes to an `<img>`, a player or the canvas is asked about first. */
  readonly resources: ResourcePolicy;
  /** For `aria-modal`: a dialog closes off the page only where the reader is the page. */
  readonly modal: "true" | undefined;
  /** `use:` this on a view that is as tall as what is in it, for a page that gives the reader no height. */
  readonly natural: (view: HTMLElement) => { destroy(): void };
  /** `use:` this on the element around the reader. */
  frame(root: HTMLElement): { destroy(): void };
}

/** How many readers are on the page. This one fact is the page's: a reader that is the page, and is alone, hears every key. */
let onPage = 0;

export function createReader(host: ReaderHost, home?: HomeLibrary): Reader {
  let source = $state<string | undefined>();
  let root = $state<HTMLElement | undefined>();
  let width = $state(Infinity);
  let height = $state(0);
  let pageScroll = $state(false);
  // The visitor's last click or focus was in this reader. Kept, and not read from `document.activeElement`,
  // because the focus falls to the page when a button that was used goes away.
  let here = false;

  const resources = $derived(new ResourcePolicy(host.offline));

  function measure() {
    const box = root?.getBoundingClientRect();
    if (!box?.width) return; // hidden: it keeps the size that it had
    width = box.width;
    height = box.height;
    pageScroll = leavesScroll(root!, host.whole, host.gestureHandling);
  }

  const library = createOpenLibrary(home, (url) => resources.allows(url));
  return {
    host,
    library,
    placeOf: (href, slugs) => library.placeOf(href, slugs, host.whole ? location.origin + location.pathname.replace(/[^/]*$/, "") : undefined),
    get resources() { return resources; },
    modal: host.whole ? "true" : undefined,
    natural: (view) => watchHeight(view, () => root!, (height) => host.size?.(height)),
    get source() { return source; },
    set source(next) { source = next; },
    address: viewerAddress(() => source),
    exhibitKey: (slug) => (source ? `${slug} ${source}` : slug),
    thumbWidths: createThumbWidths((url) => resources.allows(url)),
    reload: { label: "Reload", run: host.restart },
    get root() { return root; },
    get stacked() { return width < 560 || (width < 768 && height >= width); },
    get wide() { return width >= 1000; },
    get pageScroll() { return pageScroll; },
    measure,
    keys: (handler) => (e) => { if (here || (host.whole && onPage === 1)) handler(e); },
    frame(element) {
      root = element;
      watchPagePolicy(document);
      onPage++;
      measure();
      const size = new ResizeObserver(measure);
      size.observe(element);
      size.observe(document.body); // words that come later make a page scroll
      document.addEventListener("fullscreenchange", measure);
      element.addEventListener("pointerenter", measure);
      const asked = $effect.root(() => { $effect(() => { void host.gestureHandling; measure(); }); });
      const arrive = (e: Event) => { here = e.composedPath().includes(element); };
      document.addEventListener("focusin", arrive, true);
      document.addEventListener("pointerdown", arrive, true);
      return {
        destroy() {
          root = undefined;
          onPage--;
          size.disconnect();
          asked();
          document.removeEventListener("fullscreenchange", measure);
          element.removeEventListener("pointerenter", measure);
          document.removeEventListener("focusin", arrive, true);
          document.removeEventListener("pointerdown", arrive, true);
        },
      };
    },
  };
}

const READER = Symbol("reader");
export const provideReader = (reader: Reader): Reader => setContext(READER, reader);
export const useReader = (): Reader => getContext(READER);
