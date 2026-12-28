/** The element with the focus, as seen from `node`. In a shadow root, `document.activeElement` is only the host. */
export function focusedIn(node: Node): HTMLElement | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
}

/** Where an event began. A listener outside a shadow root sees only the host as its `target`. */
export function originOf(e: Event): HTMLElement | null {
  return (e.composedPath()[0] ?? e.target) as HTMLElement | null;
}

/** `use:arrive={true}` on the name of a view that took the place of the control that opened it. The keyboard, which that
 *  control had, continues here. Where something else has it, it stays there. */
export function arrive(name: HTMLElement, here: boolean): void {
  const at = focusedIn(name);
  if (!here || (at && at !== document.body)) return;
  // A hidden panel takes no focus. The picture beside it does.
  const to = name.closest("[inert]") ? name.closest("[inert]")!.parentElement!.querySelector<HTMLElement>("main") : name;
  if (!to) return;
  to.tabIndex = -1;
  to.focus({ preventScroll: true });
}
