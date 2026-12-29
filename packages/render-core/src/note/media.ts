// Split a note body's MEDIA (image / audio / video) from its prose — for the Viewer's note media
// strip + lightbox. Note media render as sized-down clickable tiles
// (image thumbnail · audio waveform · video poster) that open a modal carousel of ALL the note's
// media with the prose beside it. Pure: classifies by URL extension across markdown image syntax
// `![](url)`, markdown links `[label](url)`, and inline `<img|audio|video src>`. Non-media links
// (web pages) stay in the prose.

import { SOUND_EXT, VIDEO_EXT } from "../model/model.js";

export type NoteMediaKind = "image" | "audio" | "video";
export interface NoteMediaItem {
  kind: NoteMediaKind;
  url: string;
  /**
   * The author's own description — markdown `![alt](url)`, a media link's `[label](url)`, or an HTML
   * `alt=` attribute. ABSENT when the author wrote none; never `""` (audit V66).
   *
   * The distinction is load-bearing: `alt=""` is a positive claim that an image is decorative and should
   * be skipped by assistive tech, which is the opposite of "we don't know". Absence lets each consumer
   * choose its own fallback. This is the only accessible name a note's media can ever have — the tile is
   * a button wrapping a decorative-by-default `<img>` — so dropping it here is unrecoverable downstream.
   */
  alt?: string;
}
export interface NoteContent {
  /** Media items in document order. */
  media: NoteMediaItem[];
  /** The note's prose: the body without its media, but with the names that its sentences give them. */
  text: string;
  /** The same, in the author's order: some lines, and the media that stand in the last of them or after it. */
  parts: NotePart[];
}
export interface NotePart {
  text: string;
  media: NoteMediaItem[];
  /** The place of its first medium in the `media` of the note. */
  from: number;
}

const EXT: Record<NoteMediaKind, RegExp> = {
  image: /\.(?:jpe?g|png|gif|webp|avif|svg|bmp)(?:[?#]|$)/i,
  audio: SOUND_EXT,
  video: VIDEO_EXT,
};

/** Classify a URL by its file extension; null if it isn't a known media file (e.g. a web page). */
function kindOf(url: string): NoteMediaKind | null {
  if (EXT.image.test(url)) return "image";
  if (EXT.audio.test(url)) return "audio";
  if (EXT.video.test(url)) return "video";
  return null;
}

/** Only safe schemes may become a live media `src` (security S3): http(s)/blob, a TYPED
 *  data:image|audio|video URL, or a relative path. Any other explicit scheme (javascript:, vbscript:,
 *  file:, data:text/html, …) is rejected so a crafted note body can't turn into a live element src.
 *  Rejected URLs stay in the prose (then sanitized by DOMPurify on render) rather than becoming a tile. */
function isSafeMediaUrl(url: string): boolean {
  const u = url.trim();
  if (/^(?:https?:|blob:)/i.test(u)) return true;
  if (/^data:(?:image|audio|video)\//i.test(u)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return false; // any other explicit scheme
  return true; // relative path / fragment / bare filename
}

const HTML_MEDIA = /<(?:img|audio|video|source)\b[^>]*?\ssrc=["']([^"']+)["'][^>]*>/gi;
// Group 1 = the author's description, group 2 = the url. The description used to be matched and thrown
// away (`!\[[^\]]*\]`), which is the whole of V66 — capture it instead.
const MD_IMAGE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const MD_LINK = /\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
/** An HTML `alt=` attribute, read off the whole matched tag so attribute ORDER doesn't matter. */
const HTML_ALT = /\salt=["']([^"']*)["']/i;

/**
 * `{ alt }` when the author wrote something, `{}` when they didn't — spread into the item so the key is
 * absent rather than empty. Whitespace-only counts as nothing written.
 */
function altOf(raw: string | undefined): { alt?: string } {
  const a = (raw ?? "").trim();
  return a ? { alt: a } : {};
}

const SPOT = /\uE000(\d+)\uE001/g; // where a medium stood; private-use characters, so no author's text has them
const tidy = (text: string): string => text.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

export function splitNoteMedia(markdown: string): NoteContent {
  const found: NoteMediaItem[] = [];
  const lift = (kind: NoteMediaKind, url: string, name: string | undefined) => `\uE000${found.push({ kind, url, ...altOf(name) }) - 1}\uE001`;

  // HTML media tags first (they'd otherwise be left as raw text).
  const lifted = markdown.replace(SPOT, "").replace(HTML_MEDIA, (m: string, url: string) => {
    const k = kindOf(url);
    return k && isSafeMediaUrl(url) ? lift(k, url, HTML_ALT.exec(m)?.[1]) : m;
  })
  // Markdown image embeds — media (default to image when the extension is unknown), unless an unsafe scheme.
    .replace(MD_IMAGE, (m, alt: string, url: string) => (isSafeMediaUrl(url) ? lift(kindOf(url) ?? "image", url, alt) : m));

  const media: NoteMediaItem[] = [], parts: NotePart[] = [], lines: string[] = [];
  let open: { lines: string[]; from: number } | null = null; // the part whose media have not come yet
  const end = () => {
    if (!open) return;
    const text = tidy(open.lines.join("\n")), own = media.slice(open.from), last = parts.at(-1);
    if (!text && last) last.media.push(...own); // pictures that follow each other are one row
    else if (text || own.length > 0) parts.push({ text, media: own, from: open.from });
    open = null;
  };
  for (const line of lifted.split("\n")) {
    const before = media.length;
    // Markdown links — only those pointing at a (safe) media file (others, e.g. web pages, stay as prose).
    // A media link's LABEL is the author describing it, same as an image's alt. It is also a word of the sentence that
    // it stands in, so it stays there; on a line of nothing but media it would only repeat the tile.
    const marked = line.replace(MD_LINK, (m, label: string, url: string) => {
      const k = kindOf(url);
      return k && isSafeMediaUrl(url) ? lift(k, url, label) : m;
    });
    for (const [, i] of marked.matchAll(SPOT)) media.push(found[Number(i)]!);
    const text = marked.replace(SPOT, "").trim()
      ? line.replace(MD_LINK, (m, label: string, url: string) => (kindOf(url) && isSafeMediaUrl(url) ? label : m)).replace(SPOT, "") : "";
    lines.push(text);
    open ??= { lines: [], from: before };
    open.lines.push(text);
    if (media.length > before) end();
  }
  end();
  return { media, text: tidy(lines.join("\n")), parts };
}
