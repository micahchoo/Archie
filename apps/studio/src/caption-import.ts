// Captions come in from one .vtt or .srt file, each as a note on its stretch of the recording. Append-only: no caption
// changes a note that is here. What does not come in is told, for in a file of 300 lines nobody would see it.
import { cuesToNotes, notesToCues, readCues, type AnnotationRecord, type TranscriptNote, type VttCue } from "@render/core";

const LINES_NAMED = 5;
const sameCue = ({ start, end, text }: VttCue): string => `${Math.round(start * 1000)} ${Math.round(end * 1000)} ${text.trim()}`;

/** `here`: the notes on screen. `to`: ` to “Reading”`, when the notes go to one. `said` is null for a file without captions. */
export function captionsToAdd(file: string, here: readonly AnnotationRecord[], source: string, to = ""): { notes: TranscriptNote[]; said: string | null } {
  const { cues, unread } = readCues(file);
  if (cues.length === 0) return { notes: [], said: null };
  const known = new Set(notesToCues(here, source).map(sameCue));
  const fresh = cues.filter((c) => !known.has(sameCue(c)));
  const old = cues.length - fresh.length;
  const said = fresh.length === 0
    ? [`${old === 1 ? "This caption is" : `These ${old} captions are`} here already. Nothing was added.`]
    : [`Added ${fresh.length} note${fresh.length === 1 ? "" : "s"} from your captions${to}.`, ...(old ? [`${old} ${old === 1 ? "was" : "were"} here already.`] : [])];
  if (unread.length === 1) said.push(`1 caption was left out, because its time is not right: line ${unread[0]}.`);
  else if (unread.length > 1) {
    const named = unread.slice(0, LINES_NAMED).map(String), last = unread.length > LINES_NAMED ? `${unread.length - LINES_NAMED} more` : named.pop()!;
    said.push(`${unread.length} captions were left out, because their times are not right: lines ${named.join(", ")} and ${last}.`);
  }
  return { notes: cuesToNotes(fresh, source), said: said.join(" ") };
}
