// Escape in a search field clears the search, and only the next press closes the window or leaves the page. A person who
// wanted the whole list back stood in another page. Chrome and Safari clear such a field themselves, but only after
// Archie has acted on the key; Firefox does not. Every `<input type="search">` gets this from here. The lists that open
// for a search (Cite, the fields of the metadata) are comboboxes: there Escape closes the list, as in the W3C's pattern for a combobox.

/** Call once, before anything else listens to keys on this window. */
export function clearSearchFirst(page: Window): void {
  page.addEventListener("keydown", (e) => {
    const field = e.target as Partial<HTMLInputElement> | null;
    if (e.key !== "Escape" || e.defaultPrevented || field?.type !== "search" || !field.value) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    field.value = "";
    field.dispatchEvent!(new Event("input", { bubbles: true }));
  });
}
