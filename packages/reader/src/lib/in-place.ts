// A real link that opens its place without a new view: a plain click does what the page wants, and every other one stays
// the browser's (a new tab, a window, a download).

export const inPlace = (go: (e: MouseEvent & { currentTarget: HTMLElement }) => void) => (e: MouseEvent & { currentTarget: HTMLElement }): void => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  go(e);
};
