/** Scroll the pane that `item` is in until the item shows. Not `scrollIntoView`: that scrolls every ancestor too, and
 *  the outermost one is the page that shows the reader. */
export function bringIntoPane(item: HTMLElement): void {
  let pane = item.parentElement;
  while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
  if (!pane) return;
  const box = item.getBoundingClientRect(), view = pane.getBoundingClientRect();
  if (box.top < view.top) pane.scrollTop += box.top - view.top;
  else if (box.bottom > view.bottom) pane.scrollTop += Math.min(box.bottom - view.bottom, box.top - view.top);
}
