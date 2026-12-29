// Keeps the editor of one item in the part of the screen that the on-screen keyboard leaves free, so that the mark and
// the text of its note are both in sight. Android makes the page shorter by itself (`interactive-widget` in
// index.html). An iPhone leaves the page as it is and slides it up, which takes the picture away: there the page gets
// the height of what can be seen, and goes back to its top.

/** For the element that is as high as the screen. It reads `--seen-h`. */
export function aboveKeyboard(screen: HTMLElement): { destroy(): void } {
  const seen = window.visualViewport;
  const fit = () => {
    if (!seen || seen.scale > 1.01) return; // the author has zoomed the page: its size is not about a keyboard
    screen.style.setProperty("--seen-h", `${Math.round(seen.height)}px`);
    screen.classList.toggle("low", seen.height < 300); // a phone on its side: nothing may stand over the words
    if (seen.offsetTop > 0) window.scrollTo(0, 0);
    const field = document.activeElement;
    if (field instanceof HTMLElement && field.matches("textarea, input, select") && screen.contains(field)) field.scrollIntoView({ block: "nearest" });
  };
  fit();
  seen?.addEventListener("resize", fit);
  return { destroy: () => { seen?.removeEventListener("resize", fit); screen.classList.remove("low"); } };
}
