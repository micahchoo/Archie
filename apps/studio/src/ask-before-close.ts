// The browser's question before the page goes, for a library whose last changes are in no file on the disk (CONTEXT.md, Safety
// state). A page cannot know if the person closes it or reloads it, so the question comes for both.
//
// Prior art: MDN on `beforeunload` (Usage notes): ask only while there are unsaved changes, for a question at each close is
// a nuisance. NothingKept.svelte asks for a window that stores nothing.
let restarts = false;

/** Archie starts itself again. What is on the page is stored, so nobody is asked. */
export function restart(): void {
  restarts = true;
  location.reload();
}

/** After the listeners that store what is typed, or that counts as not saved. */
export function askBeforeClose(isBehind: () => boolean): void {
  window.addEventListener("beforeunload", (e) => { if (!restarts && isBehind()) e.preventDefault(); });
}
