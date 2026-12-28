/** Scroll the pane that `item` is in until the item shows, below what stays at the pane's top (`scroll-margin-top`). Not
 *  `scrollIntoView`: that scrolls every ancestor too, and the outermost one is the page that shows the reader. */
export function bringIntoPane(item: HTMLElement): void {
  let pane = item.parentElement;
  while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
  if (!pane) return;
  const box = item.getBoundingClientRect(), view = pane.getBoundingClientRect();
  const above = box.top - view.top - (parseFloat(getComputedStyle(item).scrollMarginTop) || 0);
  const below = box.bottom - view.bottom;
  if (above >= 0 && below <= 0) return;
  // The item goes to the top, so that the pane's edge is the item's edge and cuts no line. Where the pane ends too soon
  // for that, the pane's own start is as clean, if the item shows there.
  const top = pane.scrollTop + above;
  pane.scrollTop = top > pane.scrollHeight - pane.clientHeight && top < pane.clientHeight / 2 ? 0 : top;
}
