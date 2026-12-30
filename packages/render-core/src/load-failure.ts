// Why a file of the reader did not load, where the browser knows it. An `<img>`, a player and `fetch` give the same error for
// a file that is gone and for one that the page keeps out. The page's Content-Security-Policy tells the difference in an
// event: `securitypolicyviolation` (CSP 3, 5.3), with the directive and what it refused.

export type Directive = "connect-src" | "img-src" | "media-src";

/** `img-src blob:`, `connect-src https://files.example`. By site and not by file: the picture of an item is many files. */
const refused = new Set<string>();

/** A `blob:` address has the site of the page in it, and a policy names only its scheme. */
function sourceOf(url: string): string {
  try {
    const { protocol, origin } = new URL(url, globalThis.location?.href);
    return /^https?:$/.test(protocol) ? origin : protocol;
  } catch {
    return "";
  }
}

const note = (e: Event): void => {
  const { effectiveDirective, blockedURI, disposition } = e as SecurityPolicyViolationEvent;
  // The event has the bare scheme for a file without a site: "blob".
  if (disposition !== "report") refused.add(`${effectiveDirective} ${/^[a-z]+$/.test(blockedURI) ? `${blockedURI}:` : sourceOf(blockedURI)}`);
};

/** Listen from now on. The event comes to the document, also from a shadow root. A second call changes nothing. */
export const watchPagePolicy = (page: EventTarget): void => page.addEventListener("securitypolicyviolation", note);

/** What the page's policy lacks for this address, if it has refused one like it. */
export function refusedByPage(url: string, ...directives: Directive[]): { directive: Directive; source: string } | null {
  const source = sourceOf(url), directive = directives.find((d) => refused.has(`${d} ${source}`));
  return directive ? { directive, source } : null;
}

/** This address comes over a network, and the browser is sure that there is none. That it believes in one says little:
 *  `onLine` is true on a network that leads nowhere (HTML, 8.9.1.4). */
function withoutNetwork(url: string): boolean {
  if (globalThis.navigator?.onLine !== false) return false;
  try {
    const { protocol, hostname } = new URL(url, globalThis.location?.href);
    return /^https?:$/.test(protocol) && !/^(127\.|\[::1\]$)|(^|\.)localhost$/.test(hostname);
  } catch {
    return false;
  }
}

/** For a visitor, and for whoever made the page. Null: nobody knows, or the file itself is at fault. */
export function whyNotLoaded(what: string, url: string, ...directives: Directive[]): string | null {
  if (withoutNetwork(url)) return `You are not connected to the internet, so this ${what} can’t be loaded. Connect, and try again.`;
  const lacks = refusedByPage(url, ...directives);
  return lacks && `The rules of this page don’t let this ${what} load. Whoever runs the page can allow it: its Content-Security-Policy needs ${lacks.directive} ${lacks.source}`;
}

/**
 * Whether the other host answers and keeps the file to itself, for a file that was asked for with `fetch`. Null: it does not,
 * or nobody answers there.
 *
 * `fetch` says the same for a host that is gone and for one that lets no other page read its files. A request that does
 * not ask to read the answer (`no-cors`) tells them apart: it fails only when nobody answers (Fetch, "opaque filtered
 * response").
 */
export async function keptByHost(what: string, url: string, ask: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<string | null> {
  let file: URL;
  try { file = new URL(url, location.href); } catch { return null; }
  if (!/^https?:$/.test(file.protocol) || file.origin === location.origin) return null;
  const answers = (mode: RequestMode) => ask(file, { method: "HEAD", mode, signal: AbortSignal.timeout(5000) }).then(() => true, () => false);
  const [answered, readable] = await Promise.all([answers("no-cors"), answers("cors")]);
  return answered && !readable ? `${file.host} does not let other pages read this ${what}. Whoever put it there can allow that. Web hosts call it CORS.` : null;
}
