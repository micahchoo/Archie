// The picture of a section of a story, for paper: the part that the section shows, by itself. On the screen one canvas shows
// all sections one after another, and a sheet of paper cannot do that.
import { dziPyramid, iiifServiceBase, parseMediaFragment, resolveTileSource, smallPicture, tilePath, tileRect, type AObject, type Box, type DziTileSource } from "@render/core";

const AROUND = 1.15; // the room that the camera gives around a part (FIT_MARGIN in render-mount's fitbounds.ts)
const SHARP = 1200; // pixels over the width of a sheet of A4: 170 for each inch
// Studio cuts a picture with a longer edge than this into tiles (TILE_MIN_EDGE). One that is larger and has none is from
// elsewhere: a print of 20 such pictures is a file of more than 100 MB.
const HEAVY = 4096;
const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };

/** An image, and where it goes in the frame, in parts of the frame. */
export interface Placed { url: string; at: Box }
export interface StoryPicture {
  /** Width / height of the frame. Undefined: the size of the picture is not known, and it is shown whole. */
  shape: number | undefined;
  /** The thumbnail: it comes first, and the browser can have it already. */
  small: Placed | undefined;
  /** What lies on it when the browser has the time. */
  sharp: Placed[];
}

/** Null: there is no picture to print, so the name of the item stands there. */
export function storyPicture(object: AObject, start: string | null | undefined, width: number, allows: (url: string) => boolean): StoryPicture | null {
  const { mediaType, thumbnail, width: W, height: H } = object;
  if (mediaType === "video") return thumbnail && allows(thumbnail) ? { shape: W && H ? W / H : undefined, small: { url: thumbnail, at: WHOLE }, sharp: [] } : null;
  if (mediaType === "sound" || object.tileSource?.kind === "xyz") return null;
  const tiles = resolveTileSource(object.tileSource ?? object.source);
  const may = (all: Placed[]) => all.filter(({ url }) => allows(url));
  if (!W || !H) {
    const url = tiles.kind === "iiif" ? `${iiifServiceBase(tiles.infoUrl)}/full/${SHARP},/0/default.jpg` : object.source;
    const small = thumbnail && allows(thumbnail) ? { url: thumbnail, at: WHOLE } : undefined, sharp = may([{ url, at: WHOLE }]);
    return small || sharp.length > 0 ? { shape: undefined, small, sharp } : null;
  }
  const seen = partOf(start, W, H), whole: Box = { x: (0 - seen.x) / seen.w, y: (0 - seen.y) / seen.h, w: W / seen.w, h: H / seen.h };
  const little = smallPicture(object, width);
  const small = little && allows(little.url) ? { url: little.url, at: whole } : undefined;
  const sharp = may(tiles.kind === "iiif" ? [{ url: `${iiifServiceBase(tiles.infoUrl)}/${[seen.x, seen.y, seen.w, seen.h].map(Math.round).join()}/${Math.min(SHARP, Math.round(seen.w))},/0/default.jpg`, at: WHOLE }]
    : tiles.kind === "dzi" ? tilesOf(tiles, seen, W) : small && Math.max(W, H) > HEAVY ? [] : [{ url: object.source, at: whole }]);
  return small || sharp.length > 0 ? { shape: seen.w / seen.h, small, sharp } : null;
}

/** The part that a section shows, in pixels, with room around it as far as the picture goes. */
function partOf(start: string | null | undefined, W: number, H: number): Box {
  const { box, unit } = parseMediaFragment(start ?? "");
  if (!box) return { x: 0, y: 0, w: W, h: H };
  const [sx, sy] = unit === "percent" ? [W / 100, H / 100] : [1, 1];
  const w = box.w * sx, h = box.h * sy, dx = (w * (AROUND - 1)) / 2, dy = (h * (AROUND - 1)) / 2;
  const x = Math.max(0, box.x * sx - dx), y = Math.max(0, box.y * sy - dy);
  const part = { x, y, w: Math.min(W, box.x * sx + w + dx) - x, h: Math.min(H, box.y * sy + h + dy) - y };
  return part.w >= 1 && part.h >= 1 ? part : { x: 0, y: 0, w: W, h: H };
}

/** A picture that was cut into tiles is too large to print whole. These are the tiles of the part, from the level that is
 *  as sharp as the sheet needs. */
function tilesOf(d: DziTileSource, seen: Box, W: number): Placed[] {
  const { levels, maxLevel } = dziPyramid(d.width, d.height, d.tileSize, d.overlap);
  const part = d.width / W; // the pyramid and the item can have been measured apart
  const down = Math.max(0, Math.round(Math.log2((Math.max(seen.w, seen.h) * part) / SHARP)));
  const lvl = levels[Math.max(0, maxLevel - down)]!, k = lvl.scaledW / W, base = d.filesPath.replace(/\/$/, "");
  const from = (n: number) => Math.max(0, Math.floor((n * k) / d.tileSize)), to = (n: number, all: number) => Math.min(all - 1, Math.floor((n * k) / d.tileSize));
  const out: Placed[] = [];
  for (let row = from(seen.y); row <= to(seen.y + seen.h, lvl.rows); row++) for (let col = from(seen.x); col <= to(seen.x + seen.w, lvl.cols); col++) {
    const { sx, sy, sw, sh } = tileRect(lvl, col, row, d.tileSize, d.overlap);
    out.push({ url: `${base}/${tilePath(lvl.level, col, row, d.format)}`, at: { x: (sx / k - seen.x) / seen.w, y: (sy / k - seen.y) / seen.h, w: sw / k / seen.w, h: sh / k / seen.h } });
  }
  return out;
}
