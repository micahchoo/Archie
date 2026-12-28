// The styles of the readers that stand in a shadow root. One constructed sheet for each piece of CSS, shared by every
// element on the page: a page whose policy forbids `<style>` (`style-src 'self'`) still lets a script make a sheet.
// Prior art: lit's `adoptStyles` (packages/reactive-element/src/css-tag.ts).

const roots = new Set<ShadowRoot>();
const sheets: CSSStyleSheet[] = [];
/** How many of `sheets` come after every component's own: the app loads those last too. */
let last = 0;

function sheet(css: string): CSSStyleSheet {
  const made = new CSSStyleSheet();
  made.replaceSync(css);
  return made;
}

const show = (root: ShadowRoot) => { root.adoptedStyleSheets = sheets; };

/** The build gives each component's CSS to this. A component that is loaded later reaches the roots that stand. */
export function addStyles(css: string): void {
  sheets.splice(sheets.length - last, 0, sheet(css));
  for (const root of roots) show(root);
}

/** What the page's stylesheet is to the app. `after` outranks the components. */
export function setPageStyles(before: string, after: string): void {
  sheets.unshift(sheet(before));
  sheets.push(sheet(after));
  last = 1;
}

export function adoptStyles(root: ShadowRoot): void {
  roots.add(root);
  show(root);
}

export function dropStyles(root: ShadowRoot): void {
  roots.delete(root);
}
