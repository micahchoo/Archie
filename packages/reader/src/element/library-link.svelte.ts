// The address that opens a place of a library for somebody else: the viewer of the library's own site, or Archie's own.

/** Archie's own reader: it can open a library from a link, which a file on a server cannot do by itself. */
declare const ARCHIE_VIEWER_URL: string;

/** The page that can open a library's places from an address, and the library's own address if that page needs it. */
interface Viewer { viewer: string; src?: string }

export interface LibraryLink {
  /** The address of a place. Null when nobody else can open the library. */
  to(hash: string): string | null;
  /** Nobody has found out yet that the address works. */
  readonly unsure: boolean;
  /** Find it out. A visitor who only reads needs no such request, so the first touch of the reader asks for it. */
  check(): Promise<void>;
}

/** A site that Studio made brings its viewer; a tree that somebody put together by hand can be without one. */
export function libraryLink(src: string | null): LibraryLink {
  const zip = !!src && /\.zip(\?|#|$)/i.test(src);
  const own = src && /^(https?|file):/i.test(src) && !zip ? `${src.replace(/[?#].*$/, "").replace(/\/?$/, "/")}viewer.html` : null;
  const archies: Viewer | null = src && /^https?:/i.test(src) ? { viewer: ARCHIE_VIEWER_URL, src } : null; // not `blob:` and `data:`, which only this page has
  let at = $state.raw<Viewer | null>(own ? { viewer: own } : archies);
  let unsure = $state(at !== null);
  let asking = false;
  const ask = (url: string) => fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
  /** Another site can read a file of the library, and the browser lets a page that came by https do so. */
  const openToAll = async () => {
    if (!/^https:/i.test(src!)) return false;
    const answer = await ask(zip ? src! : new URL("exhibits.json", own!).href);
    return answer.ok && (answer.type === "cors" || answer.headers.get("access-control-allow-origin") === "*");
  };
  return {
    to: (hash) => at && (at.src ? withSource(at.viewer + hash, at.src) : at.viewer + hash),
    get unsure() { return unsure; },
    async check() {
      if (!unsure || asking) return;
      asking = true;
      try {
        if (own) {
          const { ok, status } = await ask(own);
          if (!ok && status !== 404 && status !== 410) return; // some servers do not answer this question
          if (!ok) at = await openToAll() ? archies : null;
        } else if (!await openToAll()) at = null;
        unsure = false;
      } catch { /* no network: the next touch asks again */ } finally { asking = false; }
    },
  };
}

/** Archie's reader opens the library that a link names. */
function withSource(link: string, src: string): string {
  const [page, hash = ""] = link.split("#", 2);
  const place = hash || "/";
  return `${page}#${place}${place.includes("?") ? "&" : "?"}src=${encodeURIComponent(src)}`;
}
