// The scale of the notes timeline under a recording.

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** The times on the scale: round steps, at most `most` of them, from 0 up to the length of the recording. */
export function scaleTimes(duration: number, most: number): number[] {
  if (!(duration > 0) || !Number.isFinite(duration) || most < 1) return [];
  const fits = (s: number) => duration / s <= most;
  const step = STEPS.find(fits) ?? 3600 * Math.ceil(duration / 3600 / most);
  return Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step);
}
