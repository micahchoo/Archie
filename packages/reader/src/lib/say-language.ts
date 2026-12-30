// The words of a library stand among Archie's own, which are English. Each element that has them says so already, by a
// direction of its own (`dir="auto"`, or a `<bdi>` in a line of Archie). This gives each of them the language too, in one
// place: a component cannot forget it.
/** `use:` this on what is around them. "" is HTML's word for a language that is not known. */
export function sayLanguage(view: HTMLElement, language: string) {
  const say = () => {
    for (const words of view.querySelectorAll("[dir=auto],bdi")) if (words.getAttribute("lang") !== language) words.setAttribute("lang", language);
  };
  const more = new MutationObserver(say); // it runs before the browser draws what is new
  more.observe(view, { childList: true, subtree: true });
  say();
  return {
    update(next: string) { language = next; say(); },
    destroy: () => more.disconnect(),
  };
}
