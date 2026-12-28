// WebM and MKV. An element that goes becomes a Void element of the same length, which every reader steps over, so
// the positions that the film keeps of its own parts stay right.
import { cleanPieces, fromLatin1, latin1, lookForSigns, part, view, type Findings, type Source, type Walk } from "./bytes.js";
import { staysByName } from "./what-stays.js";

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, CLUSTER = 0x1f43b675, INFO = 0x1549a966, TAGS = 0x1254c367, ATTACHMENTS = 0x1941a469;
const TAG = 0x7373, SIMPLE_TAG = 0x67c8, TAG_NAME = 0x45a3, ATTACHED_FILE = 0x61a7, FILE_NAME = 0x466e, FILE_DATA = 0x465c, FILE_KIND = 0x4660;
const CHECKSUM = 0xbf, VOID = 0xec;
/** The names of this file and of the ones before and after it, and the ids that tie them together. */
const INFO_PRIVATE = new Set([0x7384, 0x3c83ab, 0x3e83bb, 0x73a4, 0x3cb923, 0x3eb923, 0x4444]);
const MAX_TAGS = 16 * 1024 * 1024;

interface Element { id: number; at: number; data: number; /** Infinity = not known: a live recording. */ end: number }

async function elementAt(src: Source, at: number): Promise<Element> {
  const b = await src.read(at, 12);
  const idLength = Math.clz32(b[0] ?? 0) - 23;
  const sizeLength = Math.clz32(b[idLength] ?? 0) - 23;
  if (idLength > 4 || sizeLength > 8 || b.length < idLength + sizeLength) throw new RangeError("not an element");
  let id = 0, size = b[idLength]! & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let i = 0; i < idLength; i++) id = id * 256 + b[i]!;
  for (let i = 1; i < sizeLength; i++) { size = size * 256 + b[idLength + i]!; unknown &&= b[idLength + i] === 0xff; }
  const data = at + idLength + sizeLength;
  return { id, at, data, end: unknown ? Infinity : data + size };
}

async function children(src: Source, parent: Element): Promise<Element[]> {
  if (parent.end > src.size || parent.end - parent.data > MAX_TAGS) throw new RangeError("a list that is cut short");
  const list: Element[] = [];
  for (let at = parent.data; at < parent.end; at = list.at(-1)!.end) {
    const e = await elementAt(src, at);
    if (e.end > parent.end) throw new RangeError("an element past the end of its list");
    list.push(e);
  }
  return list;
}

function toVoid(src: Source, e: Element, find: Findings): void {
  const length = e.end - e.at;
  const out = new Uint8Array(length);
  out[0] = VOID;
  if (length < 129) out[1] = 0x80 | (length - 2);
  else { out[1] = 0x01; view(out).setUint32(5, length - 9); }
  find.replace(src, e.at, out);
}

export const matroska = (picture: Walk): Walk => async (src, find) => {
  let at = 0;
  while (at < src.size) {
    const e = await elementAt(src, at);
    // Their parts come one after the other, also when the length is not known.
    if (e.id === SEGMENT || (e.id === CLUSTER && e.end === Infinity)) { at = e.data; continue; }
    if (e.end === Infinity) { find.unsure = true; return; }
    if (e.end > src.size) {
      // A film that is cut short in the picture has nothing after it.
      if (e.id === INFO || e.id === TAGS || e.id === ATTACHMENTS) find.unsure = true;
      return;
    }
    const clean = e.id === INFO ? info : e.id === TAGS ? tags : e.id === ATTACHMENTS ? attachments : null;
    if (clean) {
      await find.attempt(async () => {
        const list = await children(src, e);
        // The list has a checksum. A reader takes one without it.
        if (await clean(list)) for (const c of list) if (c.id === CHECKSUM) toVoid(src, c, find);
      });
    } else if (e.id !== EBML && e.id !== CLUSTER && e.id !== VOID && e.end - e.data < 65536) await lookForSigns(part(src, e.data, e.end - e.data), find);
    at = e.end;
  }

  async function info(list: Element[]): Promise<boolean> {
    const gone = list.filter((e) => INFO_PRIVATE.has(e.id));
    for (const e of gone) toVoid(src, e, find);
    return gone.length > 0;
  }

  async function tags(list: Element[]): Promise<boolean> {
    let changed = false;
    async function simpleTags(parent: Element): Promise<void> {
      for (const e of await children(src, parent)) {
        if (e.id !== SIMPLE_TAG) continue;
        const name = (await children(src, e)).find((c) => c.id === TAG_NAME);
        if (name && staysByName(latin1(await src.read(name.data, name.end - name.data)).replace(/\0+$/, ""))) await simpleTags(e); // a tag can hold more tags
        else { toVoid(src, e, find); changed = true; }
      }
    }
    for (const tag of list) if (tag.id === TAG) await simpleTags(tag);
    return changed;
  }

  /** Covers, and fonts for the captions. */
  async function attachments(list: Element[]): Promise<boolean> {
    const before = find.count;
    for (const file of list) {
      if (file.id !== ATTACHED_FILE) continue;
      const parts = await children(src, file);
      const words = async (id: number) => { const e = parts.find((p) => p.id === id); return e ? latin1(await src.read(e.data, e.end - e.data)) : ""; };
      const data = parts.find((p) => p.id === FILE_DATA);
      if (!data) continue;
      if (/^image\//.test(await words(FILE_KIND))) {
        const name = parts.find((p) => p.id === FILE_NAME), said = await words(FILE_NAME);
        // Players know the cover by its name. Any other name is the author's own.
        if (name && !/^(?:small_)?cover/.test(said)) find.replace(src, name.data, fromLatin1(said.replace(/[^.](?=.*\.)/g, "x")));
        await cleanPieces(src, [{ at: data.data, length: data.end - data.data }], picture, find);
      } else if (!/\.(?:ttf|otf|ttc|woff2?)$/i.test(await words(FILE_NAME))) toVoid(src, file, find);
    }
    return find.count > before;
  }
};
