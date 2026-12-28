// The layout of the notes timeline under a recording: which row each note goes in, and where the scale has marks.

/** The row of each note, in the order given, so that no two notes in one row overlap. `minSpan` (seconds) is
 *  the time that the narrowest bar covers on screen: two short notes close together overlap too. */
export function noteRows(notes: readonly { start: number; end: number }[], minSpan = 0): number[] {
  const rowEnds: number[] = [];
  const rows = new Array<number>(notes.length);
  const byStart = notes.map((_, i) => i).sort((a, b) => notes[a]!.start - notes[b]!.start);
  for (const i of byStart) {
    const { start, end } = notes[i]!;
    let row = rowEnds.findIndex((e) => e <= start);
    if (row < 0) row = rowEnds.length;
    rowEnds[row] = Math.max(end, start + minSpan);
    rows[i] = row;
  }
  return rows;
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** The times on the scale: round steps, at most `most` of them, from 0 up to the length of the recording. */
export function scaleTimes(duration: number, most: number): number[] {
  if (!(duration > 0) || !Number.isFinite(duration) || most < 1) return [];
  const fits = (s: number) => duration / s <= most;
  const step = STEPS.find(fits) ?? 3600 * Math.ceil(duration / 3600 / most);
  return Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step);
}
