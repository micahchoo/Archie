// Films and recordings that no browser plays, whatever the visitor uses. By the ending of the file that goes out: a
// converted one has another. A kind that plays in some browsers (.mov, .mkv) is not here, because Archie cannot know.
import { someNames } from "./file-names.js";

const PLAYS_NOWHERE = /\.(mpe?g|mpe|m2v|mts|m2ts|vob|avi|wmv|asf|flv|rm|rmvb|wma|amr)$/i;
export const playsNowhere = (name: string): boolean => PLAYS_NOWHERE.test(name);

/** What the result screen says of them. Null when there are none. */
export function cannotPlay(titles: readonly string[]): { heading: string; what: string } | null {
  if (titles.length === 0) return null;
  const one = titles.length === 1;
  return {
    heading: `Visitors can't play ${someNames(titles)}`,
    what: `No browser plays ${one ? "this kind of file" : "these kinds of file"}. Make an MP4 of ${one ? "it" : "each"} (MP3 for sound) with a free program such as HandBrake or VLC. Then add ${one ? "that to your exhibit, and delete this one" : "those to your exhibit, and delete these"}.`,
  };
}
