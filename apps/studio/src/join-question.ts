// What a person reads before, and after, a colleague's library is added to theirs (docs/adr/0032). Pure, for JoinDialog.
import type { JoinPlan, Thing } from "./library-join.js";

/** One statement. `list`: what it is about, by name, in a list that is closed at first. `mark`: easy to miss, and it matters. */
export interface JoinLine { text: string; list?: string[]; mark?: true }

const NAMED = 3;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const joined = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const nameOf = (t: Thing) => `“${t.title || (t.item ? "Untitled item" : "Untitled exhibit")}”`;
const some = (n: number, one: string) => (n > 0 ? [count(n, one)] : []);
/** A few are named in the line, and many in the list under it. */
const naming = (things: readonly Thing[], line: (names: string) => string, many: string): JoinLine =>
  things.length <= NAMED ? { text: line(joined(things.map(nameOf))) } : { text: many, list: things.map(nameOf) };
const fieldsIn = (all: JoinPlan["filled"]): string[] => all.map((f) => `${f.exhibit === undefined ? "The library" : nameOf(f)}: ${f.fields.join(", ")}`);

const cameOf = ({ exhibits, media, notes, sections }: JoinPlan): string[] =>
  [...some(exhibits.length, "exhibit"), ...some(media.length, "item"), ...some(notes.came, "note"), ...some(sections, "section")];
const reviewOf = ({ review }: JoinPlan): string[] => [...some(review.notes, "note"), ...some(review.sections, "section")];
const waiting = ({ review }: JoinPlan): number => review.notes + review.sections;
const filledOf = (plan: JoinPlan): number => plan.filled.reduce((n, f) => n + f.fields.length, 0);

/** `titleOf`: of the exhibit at an address here. */
export function joinLines(plan: JoinPlan, titleOf: (slug: string) => string): JoinLine[] {
  const lines: JoinLine[] = [], { notes, items } = plan, came = cameOf(plan);
  if (came.length > 0) lines.push({ text: `New in your library: ${joined(came)}.`, ...(plan.exhibits.length > 0 ? { list: plan.exhibits.map((e) => `Exhibit ${nameOf(e)}`) } : {}) });
  if (items.length > 0) {
    const them = items.length === 1 ? "it" : "them";
    lines.push({ ...naming(items, (names) => `${names} ${items.length === 1 ? "comes" : "come"} into an exhibit that you have. If you removed ${them} on purpose, remove ${them} again after this.`,
      `${items.length} items come into exhibits that you have. If you removed some on purpose, remove them again after this.`), mark: true });
  }
  if (notes.changed > 0) lines.push({ text: `${count(notes.changed, "note")} ${notes.changed === 1 ? "gets" : "get"} the newer version from there.` });
  if (notes.deleted > 0) lines.push({ text: `${count(notes.deleted, "note")} ${notes.deleted === 1 ? "goes, because it was" : "go, because they were"} deleted there.` });
  if (notes.back > 0) lines.push({ text: `${count(notes.back, "note")} ${notes.back === 1 ? "is" : "are"} kept, although one of you removed ${notes.back === 1 ? "its item" : "their items"}: the item is in your library after this.` });
  if (waiting(plan) > 0) lines.push({ text: `You both changed ${joined(reviewOf(plan))}. ${waiting(plan) === 1 ? "It waits" : "They wait"} in Review, where you choose.` });
  if (plan.filled.length > 0) lines.push({ text: filledOf(plan) === 1 ? "1 empty detail is filled in." : `${filledOf(plan)} empty details are filled in.`, list: fieldsIn(plan.filled) });
  if (plan.differs.length > 0) lines.push({ text: `Details that are not the same in the two libraries: yours stay.`, list: fieldsIn(plan.differs) });
  if (plan.hidden.length > 0) lines.push(naming(plan.hidden, (names) => `Hidden from visitors after this: ${names}.`, `${plan.hidden.length} items are hidden from visitors after this.`));
  for (const e of plan.leftOut) lines.push({ text: e.why === "items are here" ? `The exhibit ${nameOf(e)} does not come: all its items are in other exhibits here.` : `The exhibit ${nameOf(e)} does not come: Archie can't tell its items from others that you have.`, mark: true });
  if (plan.waits.length > 0) {
    const one = plan.waits.length === 1;
    lines.push({ text: `${one ? "1 note or section does" : `${plan.waits.length} notes or sections do`} not come: ${one ? "its picture was turned, and its place" : "their pictures were turned, and their places"} can't be turned with it.`,
      list: plan.waits.map((w) => `${nameOf(w)} in “${titleOf(w.exhibit!)}”: ${w.text || "no text"}`), mark: true });
  }
  return lines;
}

/** The line with the Undo. */
export function joinedMessage(plan: JoinPlan, name: string): string {
  const n = filledOf(plan), came = [...cameOf(plan), ...some(n, "filled detail")];
  return `Added “${name}”${came.length > 0 ? `: ${joined(came)}` : ""}.${waiting(plan) > 0 ? ` ${joined(reviewOf(plan))} ${waiting(plan) === 1 ? "waits" : "wait"} in Review.` : ""}`;
}
/** Instead of that line, when its Undo is over. `copy`: the file that the library was saved in before. */
export const overMessage = (name: string, copy: string | null): string =>
  `You changed something after you added “${name}”, so Archie can't undo that any more.${copy === null ? "" : ` Your library from before is in the file “${copy}”.`}`;
