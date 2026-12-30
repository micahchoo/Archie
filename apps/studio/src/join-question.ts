// What a person reads before, and after, a colleague's library is added to theirs (docs/adr/0032). Pure, for JoinDialog.
import { LICENSES, stripMarkdown } from "@render/core";
import type { Deletion, Difference, JoinPlan, NewerNote, Part, Thing } from "./library-join.js";

/** One statement. `list`: what it is about, by name, in a list that is closed at first. `mark`: easy to miss, and it matters. */
export interface JoinLine {
  text: string;
  list?: string[];
  mark?: true;
  /** What the person can have in the other way. `keys`: of the line itself, or of each in `list`; undefined where the words are lost. */
  keep?: { act: "Keep it" | "Bring it back" | "Leave it out" | "Take their order"; all: string; keys: (string | undefined)[] };
}

const NAMED = 3;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const joined = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const nameOf = (t: Thing) => `“${t.title || (t.item ? "Untitled item" : "Untitled exhibit")}”`;
const some = (n: number, one: string) => (n > 0 ? [count(n, one)] : []);
/** A few are named in the line, and many in the list under it. */
const naming = (things: readonly Thing[], line: (names: string) => string, many: string): JoinLine =>
  things.length <= NAMED ? { text: line(joined(things.map(nameOf))) } : { text: many, list: things.map(nameOf) };
const ownerOf = (t: Thing) => (t.exhibit === undefined ? "The library" : nameOf(t));
const fieldsIn = (all: JoinPlan["filled"]): string[] => all.map((f) => `${ownerOf(f)}: ${f.fields.join(", ")}`);

const cameOf = ({ exhibits, media, notes, sections }: JoinPlan): string[] =>
  [...some(exhibits.length, "exhibit"), ...some(media.length, "item"), ...some(notes.came, "note"), ...some(sections, "section")];
const reviewOf = ({ review }: JoinPlan): string[] => [...some(review.notes, "note"), ...some(review.sections, "section")];
const waiting = ({ review }: JoinPlan): number => review.notes + review.sections;
const detailsIn = (all: JoinPlan["filled"]): number => all.reduce((n, f) => n + f.fields.length, 0);

/** The title of the exhibit at an address here. */
type TitleOf = (slug: string) => string;
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);
const by = (who: string | undefined) => (who === undefined ? "" : ` by ${who}`);
const partName = (p: Part & { wrote?: string }, titleOf: TitleOf): string => {
  const [what, said] = "note" in p ? ["note", short(p.note)] : ["section", p.title];
  return `${said ? `the ${what} “${said}”` : `a ${what} without ${what === "note" ? "text" : "a title"}`}${by(p.wrote)} in “${titleOf(p.exhibit!)}”`;
};
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** `does`: what happens to one, and to more than one. */
function parting(parts: readonly Part[], titleOf: TitleOf, [one, more]: [string, string]): JoinLine {
  const names = parts.map((p) => partName(p, titleOf)), notes = parts.filter((p) => "note" in p).length;
  const does = parts.length === 1 ? one : more;
  return names.length <= NAMED ? { text: `${upper(joined(names))} ${does}` } : { text: `${joined([...some(notes, "note"), ...some(parts.length - notes, "section")])} ${does}`, list: names.map(upper) };
}
const ALL = { "Keep it": "Keep all of them", "Bring it back": "Bring all of them back", "Leave it out": "Leave all of them out" };
/** What somebody deleted. A few have a line each, with the choice at its end. */
function deletions(parts: readonly Deletion[], titleOf: TitleOf, act: keyof typeof ALL, why: (p: Deletion) => string, whyAll: string): JoinLine[] {
  const lines = parts.map((p) => `${upper(partName(p, titleOf))} ${why(p)}`), keys = parts.map((p) => p.key);
  if (parts.length <= NAMED) return lines.map((text, i) => ({ text, ...(keys[i] ? { keep: { act, all: "", keys: [keys[i]] } } : {}) }));
  const notes = parts.filter((p) => "note" in p).length;
  return [{ text: `${joined([...some(notes, "note"), ...some(parts.length - notes, "section")])} ${whyAll}`, list: lines,
    ...(keys.some(Boolean) ? { keep: { act, all: ALL[act], keys } } : {}) }];
}
/** Where Review is: each exhibit has its own. */
const reviewIn = ({ review }: JoinPlan, titleOf: TitleOf): string => {
  const names = review.in.map((slug) => `“${titleOf(slug)}”`);
  return names.length > NAMED ? `in Review, in ${names.length} exhibits` : `in Review, in the exhibit${names.length === 1 ? "" : "s"} ${joined(names)}`;
};

/** Who wrote the notes that come, when somebody gave a name. */
function writers({ cameBy, notes }: JoinPlan): string {
  const named = Object.entries(cameBy).filter(([who]) => who !== "").sort(([, a], [, b]) => b - a);
  if (named.length === 0) return "";
  if (named.length === 1 && named[0]![1] === notes.came) return ` ${notes.came === 1 ? "The note is" : "The notes are"} by ${named[0]![0]}.`;
  return ` Of the notes, ${joined([...named.map(([who, n]) => `${n} ${n === 1 ? "is" : "are"} by ${who}`), ...(cameBy[""] ? [`${cameBy[""]} ${cameBy[""] === 1 ? "has" : "have"} no name`] : [])])}.`;
}
function newerLine(n: NewerNote): string {
  const [was, next] = partsThatDiffer(n.note, n.next), item = n.title ? `${nameOf(n)}: ` : "";
  return n.note === n.next ? `${item}“${short(n.note)}”${by(n.wrote)} keeps its words. Its tags, its place or its reading changed.` : `${item}“${was}”${by(n.wrote)} becomes “${next}”${by(n.by)}.`;
}

const theirOrder = (things: JoinPlan["reordered"]) => ({ keep: { act: "Take their order" as const, all: things.length > 1 ? "Take their order for all of them" : "", keys: things.map((t) => t.key) } });

export function joinLines(plan: JoinPlan, titleOf: TitleOf): JoinLine[] {
  const lines: JoinLine[] = [], { notes, items } = plan, came = cameOf(plan);
  if (came.length > 0) lines.push({ text: `New in your library: ${joined(came)}.${writers(plan)}`, ...(plan.exhibits.length > 0 ? { list: plan.exhibits.map((e) => `Exhibit ${nameOf(e)}`) } : {}) });
  // Neither an exhibit nor an item keeps a sign that it was removed here.
  if (plan.isSameWork && plan.exhibits.length > 0) {
    const n = plan.exhibits.length;
    lines.push({ ...naming(plan.exhibits, (names) => `The exhibit${n === 1 ? "" : "s"} ${names} ${n === 1 ? "comes" : "come"} into your library. If you removed ${n === 1 ? "it" : "them"} on purpose, remove ${n === 1 ? "it" : "them"} again after this.`,
      `${n} exhibits come into your library. If you removed some on purpose, remove them again after this.`), mark: true });
  }
  if (items.length > 0) {
    const them = items.length === 1 ? "it" : "them";
    lines.push({ ...naming(items, (names) => `${names} ${items.length === 1 ? "comes" : "come"} into an exhibit that you have. If you removed ${them} on purpose, remove ${them} again after this.`,
      `${items.length} items come into exhibits that you have. If you removed some on purpose, remove them again after this.`), mark: true });
  }
  const marked = (all: JoinLine[]) => all.map((l) => ({ ...l, mark: true as const }));
  lines.push(...marked(deletions(plan.gone, titleOf, "Keep it", (p) => `goes, because ${p.by === undefined ? "it was deleted" : `${p.by} deleted it`} there.`, "go, because they were deleted there.")));
  lines.push(...marked(deletions(plan.returns, titleOf, "Leave it out", (p) => `comes back: ${p.by === undefined ? "it was deleted here" : `${p.by} deleted it`}, and it was kept there.`, "come back: they were deleted here, and kept there.")));
  const isMine = (p: Deletion) => p.by === "you", why = (p: Deletion) => `does not come, because ${p.by === undefined ? "it was deleted" : `${p.by} deleted it`}.`;
  lines.push(...marked(deletions(plan.deleted.filter((p) => !isMine(p)), titleOf, "Bring it back", why, "do not come, because they were deleted.")));
  lines.push(...deletions(plan.deleted.filter(isMine), titleOf, "Bring it back", why, "do not come, because you deleted them."));
  if (plan.newer.length > 0) lines.push({ text: `${count(plan.newer.length, "note")} ${plan.newer.length === 1 ? "gets" : "get"} the newer version from there.`, list: plan.newer.map(newerLine) });
  if (plan.changed.length > 0) lines.push(parting(plan.changed, titleOf, ["gets the newer version from there.", "get the newer versions from there."]));
  if (notes.back > 0) lines.push({ text: `${count(notes.back, "note")} ${notes.back === 1 ? "is" : "are"} kept, although one of you removed ${notes.back === 1 ? "its item" : "their items"}: the item is in your library after this.` });
  if (waiting(plan) > 0) lines.push({ text: `You both changed ${joined(reviewOf(plan))}. ${waiting(plan) === 1 ? "It waits" : "They wait"} ${reviewIn(plan, titleOf)}, where you choose.`, ...(plan.review.in.length > NAMED ? { list: plan.review.in.map((slug) => `“${titleOf(slug)}”`) } : {}) });
  if (plan.filled.length > 0) lines.push({ text: detailsIn(plan.filled) === 1 ? "1 empty detail is filled in." : `${detailsIn(plan.filled)} empty details are filled in.`, list: fieldsIn(plan.filled) });
  if (plan.readings.length > 0) lines.push(plan.readings.length === 1 ? { text: `The reading “${plan.readings[0]!.title}” comes. If you removed it on purpose, remove it again after this.` }
    : { text: `${plan.readings.length} readings come. If you removed some on purpose, remove them again after this.`, list: plan.readings.map((r) => `“${r.title}” in “${titleOf(r.exhibit!)}”`) });
  if (plan.differs.length > 0) lines.push({ text: plan.differs.length === 1 ? "1 detail is not the same in the two libraries. Yours stays, unless you take the other one below." : `${plan.differs.length} details are not the same in the two libraries. Yours stay, unless you take the other ones below.` });
  const inOrder = plan.reordered.filter((t) => t.exhibit !== undefined);
  if (inOrder.length > 0) {
    if (inOrder.length <= NAMED) lines.push(...inOrder.map((t) => ({ text: `The items of ${nameOf(t)} are in another order there. Yours stays.`, ...theirOrder([t]) })));
    else lines.push({ text: `The items of ${inOrder.length} exhibits are in another order there. Yours stay.`, list: inOrder.map(nameOf), ...theirOrder(inOrder) });
  }
  const all = plan.reordered.filter((t) => t.exhibit === undefined);
  if (all.length > 0) lines.push({ text: "The exhibits are in another order there. Yours stays.", ...theirOrder(all) });
  if (plan.addresses.length > 0) {
    const says = plan.addresses.map((a) => `The address of ${nameOf(a)} is “${a.theirs}” there, and “${a.exhibit}” here.`), both = "When both of you publish";
    lines.push(plan.addresses.length === 1 ? { text: `${says[0]} Yours stays. ${both} it, each website has it at another address.` }
      : { text: `${plan.addresses.length} exhibits have another address there. Yours stay. ${both} them, each website has them at other addresses.`, list: says });
  }
  if (plan.turned.length > 0) {
    const [stays, on] = plan.turned.length === 1 ? ["It stays as it is", "it"] : ["They stay as they are", "them"], how = `turned another way there. ${stays} here, and notes and sections that come are put in the right place on ${on}.`;
    lines.push(naming(plan.turned, (names) => `${names} ${plan.turned.length === 1 ? "is" : "are"} ${how}`, `${plan.turned.length} items are ${how}`));
  }
  if (plan.replaced.length > 0) {
    const one = plan.replaced.length === 1, how = `another file there. ${one ? "The one" : "Those"} here ${one ? "stays" : "stay"}, and notes and sections that come are put in the right place on ${one ? "it" : "them"}.`;
    lines.push(naming(plan.replaced, (names) => `${names} ${one ? "has" : "have"} ${how}`, `${plan.replaced.length} items have ${how}`));
  }
  if (plan.hidden.length > 0) lines.push(naming(plan.hidden, (names) => `Hidden from visitors after this: ${names}.`, `${plan.hidden.length} items are hidden from visitors after this.`));
  if (plan.unlisted.length > 0) lines.push({ ...naming(plan.unlisted, (names) => `Not in the public gallery after this, as it is there: ${names}.`, `${plan.unlisted.length} exhibits are not in the public gallery after this, as it is there.`), mark: true });
  if (plan.lacks.length > 0) {
    const one = plan.lacks.length === 1, how = `${one ? "comes without its picture or recording: it is" : "come without their pictures or recordings: these are"} missing there.`;
    lines.push({ ...naming(plan.lacks, (names) => `${names} ${how}`, `${plan.lacks.length} items ${how}`), mark: true });
  }
  for (const e of plan.leftOut) lines.push({ text: e.why === "items are here" ? `The exhibit ${nameOf(e)} does not come: all its items are in other exhibits here.` : `The exhibit ${nameOf(e)} does not come: Archie can't tell its items from others that you have.`, mark: true });
  if (plan.waits.length > 0) {
    const one = plan.waits.length === 1, isOther = plan.waits.some((w) => plan.replaced.some((r) => r.item === w.item));
    const why = isOther ? `${one ? "its picture is another one there, and its place" : "their pictures are not the same there, and their places"} can't be brought over.` : `${one ? "its picture was turned, and its place" : "their pictures were turned, and their places"} can't be turned with it.`;
    lines.push({ text: `${one ? "1 note or section does" : `${plan.waits.length} notes or sections do`} not come: ${why}`,
      list: plan.waits.map((w) => `${nameOf(w)} in “${titleOf(w.exhibit!)}”: ${w.text || "no text"}`), mark: true });
  }
  const { history } = plan, older = [...some(history.notes, "note"), ...some(history.sections, "section")];
  if (older.length > 0) lines.push({ text: `Earlier versions of ${joined(older)} come into ${history.notes + history.sections === 1 ? "its" : "their"} history. Nothing that you see changes.` });
  return lines;
}

/** One detail with its two values, as a person reads them. `short`: of a long text, the part where the two begin to differ. */
export interface Choice { key: string; field: string; of: string; mine: string; theirs: string; short?: { mine: string; theirs: string } }
const LONG = 240;
/** Two texts. Of long ones, the part where they begin to differ. */
function partsThatDiffer(mine: string, theirs: string): [string, string] {
  if (Math.max(mine.length, theirs.length) <= LONG) return [mine, theirs];
  let at = 0;
  while (at < mine.length && mine[at] === theirs[at]) at++;
  // Some words before it, from the start of one.
  const near = at - LONG / 4, space = mine.indexOf(" ", near), from = at < LONG / 2 ? 0 : space >= 0 && space < at ? space + 1 : near;
  const part = (v: string) => `${from > 0 ? "…" : ""}${v.slice(from, from + LONG)}${v.length > from + LONG ? "…" : ""}`;
  return [part(mine), part(theirs)];
}
export function choicesOf(differs: readonly Difference[]): Choice[] {
  return differs.map((d) => {
    const { key, field } = d;
    let read = (v: string) => (field === "licence" ? LICENSES.find((l) => l.uri === v)?.label ?? v : stripMarkdown(v));
    if (read(d.mine) === read(d.theirs)) read = (v) => v; // only a mark or a link is different
    const mine = read(d.mine), theirs = read(d.theirs), of = `${ownerOf(d)}: ${field}`;
    if (Math.max(mine.length, theirs.length) <= LONG) return { key, field, of, mine, theirs };
    const [a, b] = partsThatDiffer(mine, theirs);
    return { key, field, of, mine, theirs, short: { mine: a, theirs: b } };
  });
}

/** The line with the Undo. */
export function joinedMessage(plan: JoinPlan, name: string, titleOf: TitleOf): string {
  const n = detailsIn(plan.taken), parts = (all: readonly Part[]) => [...some(all.filter((p) => "note" in p).length, "note"), ...some(all.filter((p) => !("note" in p)).length, "section")];
  const out = [...some(plan.out.notes, "note"), ...some(plan.out.sections, "section")], sentence = (what: string[], does: string) => (what.length > 0 ? ` ${joined(what)} ${does}.` : "");
  const came = [...cameOf(plan), ...some(plan.newer.length, "newer note"), ...some(plan.changed.length, "newer section"), ...some(detailsIn(plan.filled), "filled detail"), ...some(plan.kept.notes, "kept note"), ...some(plan.kept.sections, "kept section"), ...(n > 0 ? [`${n} of its details in place of yours`] : [])];
  return `Added “${name}”${came.length > 0 ? `: ${joined(came)}` : ""}.${sentence(parts(plan.returns), "came back")}${sentence(parts(plan.gone), "went")}${sentence(out, plan.out.notes + plan.out.sections === 1 ? "is left out" : "are left out")}${waiting(plan) > 0 ? ` ${joined(reviewOf(plan))} ${waiting(plan) === 1 ? "waits" : "wait"} ${reviewIn(plan, titleOf)}.` : ""}`;
}
/** Instead of that line, when its Undo is over. `copy`: the file that the library was saved in before. */
export const overMessage = (name: string, copy: string | null): string =>
  `You changed something after you added “${name}”, so Archie can't undo that any more.${copy === null ? "" : ` Your library from before is in the file “${copy}”.`}`;
