/** "1 note and 2 sections need a look." Apart from the cases, which load with the Review window. */
export function reviewLine(notes: number, sections: number): string {
  const parts = ([["note", notes], ["section", sections]] as const).filter(([, n]) => n > 0).map(([kind, n]) => `${n} ${kind}${n === 1 ? "" : "s"}`);
  return `${parts.join(" and ")} ${notes + sections === 1 ? "needs" : "need"} a look.`;
}
