// Viewer product copy: the wording that must be the same where it is seen and where it is heard. Pure strings, so it
// is unit-testable. The index math stays in `exhibit-nav.ts`.
import { positionLabel } from "./exhibit-nav.js";

/** What a stepper steps, in the word a reader sees: items, or only the ones that a search found, the sections
 *  of a narrative, and the notes of an item. */
export type NavUnit = "item" | "result" | "section" | "note";

/** Title-case noun for a unit, as it leads a position label ("Item 2 of 12"). */
const NOUN_CAP: Record<NavUnit, string> = { item: "Item", result: "Result", section: "Section", note: "Note" };

/** The stepper's VISIBLE position — "Item 2 of 12", "Section 3 of 6". Speaks the noun on purpose:
 *  a bare "2 / 12" beside a filmstrip, a breadcrumb and a spine tells the reader a number and leaves
 *  them to guess which of the four things in view it counts (V23/V65). `index` is 0-based. */
export function navPosition(index: number, total: number, unit: NavUnit): string {
  return positionLabel(index, total, NOUN_CAP[unit]);
}

/** What a step has led to. The button that was pressed keeps the focus, and its name is by then that of the one after. */
export function navTold(index: number, total: number, unit: NavUnit, label: string): string {
  return `${navPosition(index, total, unit)}: ${label}`;
}

const REGION: Record<NavUnit, string> = { item: "Items in this exhibit", result: "Items that your search found", section: "Sections in this narrative", note: "Notes on this item" };

/** The nav landmark's accessible name — "Items in this exhibit" / "Sections in this narrative". */
export function navRegionName(unit: NavUnit): string {
  return REGION[unit];
}

/** Prev/next button name. `label` = the destination's own title; absent ⇒ this end is the end, and the
 *  control says so rather than going silent (a disabled button with no name is unexplained). */
export function navStepName(unit: NavUnit, direction: "prev" | "next", label?: string): string {
  const word = direction === "prev" ? "Previous" : "Next";
  if (label) return `${word} ${unit}: ${label}`;
  return direction === "prev" ? `This is the first ${unit}` : `This is the last ${unit}`;
}

/** The accessible name of an open note's region. `eyebrow` is the host-built orientation string (object, or section·object). */
export function noteSurfaceName(eyebrow: string): string {
  return eyebrow ? `Note — ${eyebrow}` : "Note";
}

/** A name in a text, with what is before and after it. Only the whole name counts: "CC BY 3.0" is not in "CC BY 3.0 NL",
 *  which is another licence. The last one counts, because a credit ends with its licence. */
export function wordsAround(text: string, name: string): [before: string, name: string, after: string] | null {
  const at = text.toLowerCase().lastIndexOf(name.toLowerCase());
  if (at < 0) return null;
  const before = text.slice(0, at), after = text.slice(at + name.length);
  if (/[\p{L}\p{N}/-]$/u.test(before) || /^(?:[\p{L}\p{N}-]|\.\d| [A-Z]{2}\b)/u.test(after)) return null;
  return [before, text.slice(at, at + name.length), after];
}
