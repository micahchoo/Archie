import { focusedIn } from "./focus.js";

/** Chromium's own Play button and time slider let no key out to the page: after a click on Play, a hand-held presenter's
 *  Page Down did nothing. So the focus that a click put into the controls goes to the player as a whole, where Space and
 *  the arrows still play and seek. Who came with Tab stays on the button. Firefox has no focus inside its controls.
 *  PRIOR ART: Chromium's `KeepEventInNode` keeps the keys in; Video.js moves the focus from its big Play button to
 *  its control bar once that was pressed. */
export function letKeysOut(player: HTMLMediaElement): { destroy(): void } {
  let clicked = false;
  // A click puts the focus into the controls at once. Tab stops at the player before that, and then it is `:focus`.
  const onFocus = () => { clicked = !player.matches(":focus"); };
  const onActed = () => { if (clicked && !player.matches(":focus") && focusedIn(player) === player) player.focus({ preventScroll: true }); };
  player.addEventListener("focus", onFocus);
  player.addEventListener("play", onActed);
  player.addEventListener("pause", onActed);
  return { destroy() {
    player.removeEventListener("focus", onFocus);
    player.removeEventListener("play", onActed);
    player.removeEventListener("pause", onActed);
  } };
}
