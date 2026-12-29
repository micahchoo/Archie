// Before a publish: what two people changed at the same time, and nobody has chosen yet. It stands beside a button that
// opens Review, and it does not stop the publish.
import type { PreflightFinding } from "@render/core";
import { quoted } from "./removal.js";

export const TO_REVIEW = "Open Review";

export function twoVersionsText({ undecided, examples }: PreflightFinding): string {
  const { notes, sections } = undecided ?? { notes: 0, sections: 0 };
  const some = (n: number, one: string) => (n > 0 ? [`${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`] : []);
  const after = sections === 0 ? "Visitors see both until you choose one in Review."
    : notes === 0 ? `Visitors see one of them until you choose in Review.` : "Choose in Review which one stays.";
  return `${[...some(notes, "note"), ...some(sections, "section")].join(" and ")} ${notes + sections === 1 ? "has" : "have"} two versions, in ${quoted(examples)}. ${after}`;
}
