// A turned phone, its keyboard, a split screen, a wider column: the text gets other heights, and the browser then moves
// the scroll. Nobody scrolled, so who holds a place puts it back.

export interface Resized {
  /** Ask this before a scroll is taken for a person's: its event can come before the observer is told. True when the size
   *  was another one, and `changed` was called. */
  look(): boolean;
  stop(): void;
}

/** Calls `changed` when one of `elements` has another size than before. Not while the first of them is hidden. */
export function onResized(elements: HTMLElement[], changed: () => void): Resized {
  const sizes = () => elements.map((el) => `${el.offsetWidth} ${el.offsetHeight}`).join();
  let known = sizes();
  function look(): boolean {
    const now = sizes();
    if (now === known || elements[0]!.clientHeight === 0) return false;
    known = now;
    changed();
    return true;
  }
  const observer = new ResizeObserver(look);
  for (const element of elements) observer.observe(element);
  return { look, stop: () => observer.disconnect() };
}
