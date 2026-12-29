let started = false;

/** `use:pageHeading={which}` on the heading of a page. A page that takes the place of another starts there, for the
 *  keyboard and for a person who hears it: the control that was pressed is gone. Only when nothing else has the
 *  keyboard, because a page can open at a note or an item. The first page of all starts as each web page does. */
export function pageHeading(heading: HTMLElement, _which: string) {
  heading.tabIndex = -1; // it can be given the keyboard, and Tab does not stop there
  // Not at once: the last page, or the dialog that led here, is still leaving.
  const start = () => requestAnimationFrame(() => {
    if (heading.isConnected && (!document.activeElement || document.activeElement === document.body)) heading.focus({ preventScroll: true });
  });
  if (started) start();
  started = true;
  return { update: start };
}
