/** Holds the one picture that comes before the visitor asks for it. Tell it which one is `next`, and which one is `shown`. */
export function createFetchAhead(make = () => new Image()) {
  let picture: HTMLImageElement | undefined, url: string | undefined;
  return (next: string | undefined, shown: string | undefined): void => {
    if (next === url || (!next && shown === url)) return; // the visitor went to it: the canvas takes over the download
    if (picture && shown !== url) picture.src = ""; // the visitor went elsewhere: this ends the download, but not in WebKit
    url = next;
    picture = next ? make() : undefined;
    if (picture) Object.assign(picture, { crossOrigin: "anonymous", fetchPriority: "low", src: next }); // as the canvas asks, or it comes twice
  };
}
