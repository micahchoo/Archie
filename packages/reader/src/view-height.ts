/**
 * Tells `report` how tall the reader would be if `view` showed all that is in it: a page that gives the reader no
 * height gives it this one. `view` scrolls, or its parent does; the bars around that keep their height.
 */
export function watchHeight(view: HTMLElement, frame: () => HTMLElement, report: (natural: number | null) => void): { destroy(): void } {
  const style = getComputedStyle(view);
  const scroller = style.overflowY === "auto" ? view : view.parentElement!;
  // A view that is as tall as its content answers for itself. The others fill the height they get.
  const plain = scroller !== view && style.display === "block";
  const measure = () => {
    const first = view.firstElementChild, last = view.lastElementChild;
    if (!first || !last) return;
    const content = plain ? view.offsetHeight : last.getBoundingClientRect().bottom - first.getBoundingClientRect().top + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const bars = frame().clientHeight - scroller.clientHeight;
    report(Math.ceil(content + bars));
  };
  const size = new ResizeObserver(measure);
  const watch = () => { size.disconnect(); size.observe(view); for (const part of view.children) size.observe(part); };
  const parts = new MutationObserver(watch);
  parts.observe(view, { childList: true });
  watch();
  return {
    destroy() {
      size.disconnect();
      parts.disconnect();
      report(null);
    },
  };
}
