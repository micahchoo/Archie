/** The element with the focus, as seen from `node`. In a shadow root, `document.activeElement` is only the host. */
export function focusedIn(node: Node): HTMLElement | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
}

/** Where an event began. A listener outside a shadow root sees only the host as its `target`. */
export function originOf(e: Event): HTMLElement | null {
  return (e.composedPath()[0] ?? e.target) as HTMLElement | null;
}
