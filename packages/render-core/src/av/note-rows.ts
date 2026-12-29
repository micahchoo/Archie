// Where the notes of a recording stand on its strip, in Studio and for the visitor.

/** How wide the bar of a note is at least, in px: its number has room in it. */
export const NUMBERED_BAR = 20;
/** Without a number: a moment, or a short caption in a long recording. */
export const PLAIN_BAR = 6;

/** The row of each note, in the order given, so that no two notes in one row overlap. `minSpan` (seconds) is
 *  the time that the narrowest bar covers on screen: two short notes close together overlap too. A bar stays on the strip,
 *  so one at the end of the recording (`length`) begins before its note does. */
export function noteRows(notes: readonly { start: number; end: number }[], minSpan = 0, length = Infinity): number[] {
  const rowEnds: number[] = [];
  const rows = new Array<number>(notes.length);
  const byStart = notes.map((_, i) => i).sort((a, b) => notes[a]!.start - notes[b]!.start);
  for (const i of byStart) {
    const { end } = notes[i]!, start = Math.min(notes[i]!.start, length - minSpan);
    let row = rowEnds.findIndex((e) => e <= start);
    if (row < 0) row = rowEnds.length;
    rowEnds[row] = Math.max(end, start + minSpan);
    rows[i] = row;
  }
  return rows;
}
