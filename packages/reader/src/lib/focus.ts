/** The element with the focus, as seen from `node`. In a shadow root, `document.activeElement` is only the host. */
export function focusedIn(node: Node): HTMLElement | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
}

/** Where an event began. A listener outside a shadow root sees only the host as its `target`. */
export function originOf(e: Event): HTMLElement | null {
  return (e.composedPath()[0] ?? e.target) as HTMLElement | null;
}

/** `use:arrive={true}` on the name of a view that took the place of the control that opened it. The keyboard, which that
 *  control had, continues here, and a screen reader says where that is. Where something else has it, also in the page
 *  around the reader, it stays there. */
export function arrive(name: HTMLElement, here: boolean): void {
  const at = document.activeElement;
  if (!here || (at && at !== document.body)) return;
  // A hidden panel takes no focus. The picture beside it does.
  const to = name.closest("[inert]") ? name.closest("[inert]")!.parentElement!.querySelector<HTMLElement>("main") : name;
  if (!to) return;
  if (to.tabIndex < 0) to.tabIndex = -1; // a name that is a button stays a stop for Tab
  to.focus({ preventScroll: true });
}
