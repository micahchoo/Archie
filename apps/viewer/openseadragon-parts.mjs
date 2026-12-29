// OpenSeadragon is one file, so a bundler takes all of it or none. It is made of parts, each under a header with its name
// (Gruntfile.js there joins them), and these are only made when a page asks for them. The Viewer never does.
const UNUSED = [
  "WebGLDrawer", "HTMLDrawer", // the reader always draws with "canvas" (packages/render-mount/src/read-mount.ts, ADR-0019)
  "ReferenceStrip", // `showReferenceStrip`: a row of small pictures. The reader has its own.
];
const HEADER = /^\/\*\n \* OpenSeadragon - (\w+)/;

/** The source of OpenSeadragon without those parts. Throws when one of them is not there. */
export function withoutUnusedParts(source) {
  const parts = source.split(/^(?=\/\*\n \* OpenSeadragon - )/m), nameOf = (part) => HEADER.exec(part)?.[1];
  const missing = UNUSED.filter((name) => !parts.some((part) => nameOf(part) === name));
  if (missing.length) throw new Error(`OpenSeadragon has no part with the name ${missing.join(", ")}. Look at its build and correct openseadragon-parts.mjs.`);
  return parts.filter((part) => !UNUSED.includes(nameOf(part))).join("");
}

export const smallerOpenSeadragon = {
  name: "archie:smaller-openseadragon",
  apply: "build",
  transform: { filter: { id: /\/openseadragon\/build\/openseadragon\/openseadragon\.js$/ }, handler: (code) => ({ code: withoutUnusedParts(code), map: null }) },
};
