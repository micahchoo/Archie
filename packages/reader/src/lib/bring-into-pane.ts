/** Scroll the pane that `item` is in until the item shows, below what stays at the pane's top (`scroll-margin-top`). Not
 *  `scrollIntoView`: that scrolls every ancestor too, and the outermost one is the page that shows the reader. */
export function bringIntoPane(item: HTMLElement): void {
  let pane = item.parentElement;
  while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
  if (!pane) return;
  const box = item.getBoundingClientRect(), view = pane.getBoundingClientRect();
  const above = box.top - view.top - (parseFloat(getComputedStyle(item).scrollMarginTop) || 0);
  const below = box.bottom - view.bottom;
  if (above < 0) pane.scrollTop += above;
  else if (below > 0) pane.scrollTop += Math.min(below, above);
}
