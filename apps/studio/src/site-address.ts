// The address where a website from Export will stand. Other viewers know an exhibit, its pictures and its notes only by their
// whole addresses (IIIF Presentation 3, section 3.2, "id"), and Archie cannot know them before the files are there.

/** What a person typed, as the address that all others begin with. "" is no address; null cannot be one. */
export function asSiteAddress(typed: string): string | null {
  const text = typed.trim();
  if (text === "") return "";
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/[.:]|^localhost$/.test(url.hostname)) return null;
  const path = url.pathname.replace(/\/(?:index|viewer)\.html$/, "/");
  return `${url.origin}${path.endsWith("/") ? path : `${path}/`}`;
}
