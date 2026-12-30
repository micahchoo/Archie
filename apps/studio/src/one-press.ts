// A double press does one act. Many people double-click every button. After an act that removes, hides, moves or sends
// something, the next thing often has the same button in the same place, and the second press then acts on that one,
// unseen. So a control with `data-one-press` does not act on a press that is only the rest of the one before it, and the
// rest of a press on such a control does nothing at all, whatever lies there then. The rest of a press is one that comes
//  - at the same place, and less than a double click's time after it (or the system calls it a double click), or
//  - at the same place, and before the screen has shown what the one before did, or
//  - from a key that is held down.
// With a key, the first two count only after a press on a marked control: nobody double-clicks a key, and a person who knows
// the keys opens a menu and takes its first act within that time.
// A press with a look before it always counts, also at the same place. Controls that people press fast on purpose, such as
// Undo, Next item and Turn right, do not have the mark.
// Chromium does this for its own prompts: views::InputEventActivationProtector, with the system's double-click time.

/** The usual double-click time of the systems. */
const DOUBLE_MS = 500;
/** How far a second press can be from the first: a hand shakes, and a finger more. */
const NEAR = { mouse: 10, finger: 30 };

interface Press { at: number; place: { x: number; y: number } | "key" }
const isNear = (a: Press["place"], b: Press["place"], by: number) =>
  a === "key" || b === "key" ? a === b : Math.hypot(a.x - b.x, a.y - b.y) <= by;

/** Call once, before anything else listens to clicks on this window. */
export function watchPresses(page: Window): void {
  let last: Press | null = null;
  let isRest = false; // the press that goes on now is the rest of the one before
  let onAct = false; // this press, or the one that it is the rest of, began on a control with the mark
  const isAct = (e: Event) => !!(e.target as Element | null)?.closest?.("[data-one-press]");
  let shownAt = 0; // when the screen showed what the last press did

  function press(e: Event, place: Press["place"], near: number, isHeld = false): void {
    const at = e.timeStamp;
    isRest = isHeld || (last !== null && isNear(last.place, place, near) && (place !== "key" || onAct) && (at - last.at < DOUBLE_MS || at < shownAt));
    onAct = isAct(e) || (isRest && onAct);
    last = { at, place };
  }
  page.addEventListener("pointerdown", (e) => press(e, { x: e.clientX, y: e.clientY }, e.pointerType === "mouse" ? NEAR.mouse : NEAR.finger), true);
  page.addEventListener("keydown", (e) => {
    const typesSpace = e.key === " " && !!(e.target as Element | null)?.closest?.("input, textarea, [contenteditable]") && !isAct(e);
    if ((e.key === "Enter" || e.key === " ") && !typesSpace) press(e, "key", 0, e.repeat);
    else if (!e.repeat) last = null; // Tab, for one: the person goes somewhere
  }, true);
  // The focus stays too: a question that has come under the pointer leaves when it loses the focus.
  page.addEventListener("mousedown", (e) => { if (isRest && onAct) e.preventDefault(); }, true);
  page.addEventListener("click", (e) => {
    if (!e.isTrusted) return; // a script's
    const mine = last;
    page.setTimeout(() => { if (last === mine) isRest = false; }); // a screen reader can click with no press before it. On a busy page the next press is here first
    if ((isRest || e.detail > 1) && (onAct || isAct(e))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    shownAt = Infinity;
    page.requestAnimationFrame(() => page.requestAnimationFrame(() => { shownAt = page.performance.now(); }));
  }, true);
}
