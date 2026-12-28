/** Read a time that a person typed: `90`, `1:30`, `1:30.5` or `1:02:30`. Null for anything else. */
export function parseClock(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3 || !parts.every((p, i) => (i === parts.length - 1 ? /^\d+(\.\d+)?$/ : /^\d+$/).test(p))) return null;
  const [first, ...rest] = parts.map(Number);
  return rest.some((n) => n >= 60) ? null : rest.reduce((total, n) => total * 60 + n, first!);
}
