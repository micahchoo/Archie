import { typingInField } from "./shortcuts.js";

/** On Linux a middle click pastes what was selected last, anywhere on the computer, into the field that has the focus.
 *  The picture and the film leave the focus in the open note, so a press on them would write in it. A middle press that
 *  begins outside a text field pastes nothing; one in the field pastes as usual, and one on a link still opens a tab.
 *  Chromium pastes at `mouseup`, Firefox at `auxclick`; to stop `mousedown` or `pointerdown` stops neither. */
export function keepMiddlePressOut(page: Window): () => void {
  let outside = false;
  const press = (e: MouseEvent) => {
    if (e.button !== 1) return;
    if (e.type === "mousedown") outside = !typingInField(e);
    else if (outside && !(e.type === "auxclick" && (e.target as Element | null)?.closest?.("a[href]"))) e.preventDefault();
  };
  const HEARD = ["mousedown", "mouseup", "auxclick"] as const;
  for (const type of HEARD) page.addEventListener(type, press, true);
  return () => { for (const type of HEARD) page.removeEventListener(type, press, true); };
}
