// Whose are the wheel and one finger over a picture: the picture's, or the page's around the reader? This is the question of
// Google Maps' `gestureHandling: "auto"` ("depending on whether the page is scrollable or in an iframe"), and a page can
// answer it in Google's words.
import { isFramed } from "./embed-autogrow.js";

/** What a page asks for. Null: the reader finds it out. */
export type GestureHandling = "cooperative" | "greedy" | null;

/** px. A page that has less than this beside the reader has margins there, and nothing to read. */
const MARGINS = 48;

const height = (box: Element) => box.getBoundingClientRect().height;

/** A box around the reader can scroll to something else. What is fixed over the page does not go with it. */
function pageScrolls(reader: Element): boolean {
  const own = height(reader), page = reader.ownerDocument.scrollingElement;
  for (let at: Element | null = reader; at; at = at.assignedSlot ?? at.parentElement ?? ((at.getRootNode() as ShadowRoot).host as Element | undefined) ?? null) {
    const { position, overflowY } = getComputedStyle(at);
    if (at === page ? overflowY !== "hidden" : /auto|scroll/.test(overflowY)) {
      if (at.scrollHeight > at.clientHeight && at.scrollHeight - own > MARGINS) return true;
    }
    if (position === "fixed") return false;
  }
  return false;
}

/** The page has the wheel and one finger. `whole`: the reader is the page. */
export function leavesScroll(reader: Element, whole: boolean, asked: GestureHandling = null): boolean {
  if (asked) return asked === "cooperative";
  const { fullscreenElement } = document;
  // A shadow root inside of the one that fills the screen is not `contains`ed by it.
  for (let at: Node | null = reader; at && fullscreenElement; at = at.parentNode ?? (at as ShadowRoot).host ?? null) if (at === fullscreenElement) return false;
  if (isFramed(window)) return innerWidth < screen.width || innerHeight < screen.height;
  return !whole && pageScrolls(reader);
}
