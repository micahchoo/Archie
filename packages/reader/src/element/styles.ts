// The styles of the readers that stand in a shadow root. One constructed sheet for each piece of CSS, shared by every
// element of a document: a page whose policy forbids `<style>` (`style-src 'self'`) still lets a script make a sheet.
// Prior art: lit's `adoptStyles` (packages/reactive-element/src/css-tag.ts).

/** One piece of CSS. A sheet belongs to the document it was made for, and a page can move an element into an iframe. */
class Piece {
  #made = new WeakMap<Document, CSSStyleSheet>();
  constructor(readonly css: string) {}
  in(doc: Document): CSSStyleSheet {
    let sheet = this.#made.get(doc);
    if (!sheet) {
      sheet = new (doc.defaultView ?? window).CSSStyleSheet();
      sheet.replaceSync(this.css);
      this.#made.set(doc, sheet);
    }
    return sheet;
  }
}

const roots = new Set<ShadowRoot>();
const pieces: Piece[] = [];
/** How many of `pieces` come after every component's own: the app loads those last too. */
let last = 0;

const show = (root: ShadowRoot) => { root.adoptedStyleSheets = pieces.map((piece) => piece.in(root.ownerDocument)); };

/** The build gives each component's CSS to this. A component that is loaded later reaches the roots that stand. */
export function addStyles(css: string): void {
  pieces.splice(pieces.length - last, 0, new Piece(css));
  for (const root of roots) show(root);
}

/** What the page's stylesheet is to the app. `after` outranks the components. */
export function setPageStyles(before: string, after: string): void {
  pieces.unshift(new Piece(before));
  pieces.push(new Piece(after));
  last = 1;
}

export function adoptStyles(root: ShadowRoot): void {
  roots.add(root);
  show(root);
}

export function dropStyles(root: ShadowRoot): void {
  roots.delete(root);
}
