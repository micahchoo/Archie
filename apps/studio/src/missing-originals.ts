import type { MissingAsset } from "@render/core";

/** A file in a copy for others that may still say where it was taken, or whose camera it was. */
export type PlaceDoubt = Pick<MissingAsset, "exhibitSlug" | "name">;

/** The names the author knows: import puts the object's id in front of the file's own name. */
export const fileName = (stored: string) => stored.replace(/^[^-]+-/, "");

/** The rest of a sentence that says which original photos a copy lacks. */
export function missingOriginalsText(missing: readonly PlaceDoubt[]): string {
  const names = [...new Map(missing.map((m) => [`${m.exhibitSlug}/${m.name}`, fileName(m.name)])).values()];
  const [head, rest] = [names.slice(0, 3).join(", "), names.length - 3];
  return names.length === 1
    ? `Archie couldn't read the original photo ${head}. The picture you work on is saved. If you still have that photo, keep it.`
    : `Archie couldn't read ${names.length} original photos: ${head}${rest > 0 ? `, and ${rest} more` : ""}. The pictures you work on are saved. If you still have those photos, keep them.`;
}
