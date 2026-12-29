// OpenSeadragon is one file, so a bundler takes all of it or none. It is made of parts, each under a header with its name
// (Gruntfile.js there joins them), and these are only made when a page asks for them. Studio and the Viewer never do.
const UNUSED = [
  "HTMLDrawer", // for a browser without a canvas, where Archie cannot run
  "ReferenceStrip", // `showReferenceStrip`: a row of small pictures. Archie has its own.
];
/** The reader always draws with "canvas" (packages/render-mount/src/read-mount.ts, ADR-0019). Studio's editor does not. */
export const UNUSED_BY_READER = [...UNUSED, "WebGLDrawer"];
const HEADER = /^\/\*\n \* OpenSeadragon - (\w+)/;

/**
 * The source of OpenSeadragon without those parts. Throws when one of them is not there.
 * @param {string} source
 * @param {readonly string[]} [unused]
 */
export function withoutUnusedParts(source, unused = UNUSED) {
  const parts = source.split(/^(?=\/\*\n \* OpenSeadragon - )/m), nameOf = (part) => HEADER.exec(part)?.[1];
  const missing = unused.filter((name) => !parts.some((part) => nameOf(part) === name));
  if (missing.length) throw new Error(`OpenSeadragon has no part with the name ${missing.join(", ")}. Look at its build and correct openseadragon-parts.mjs.`);
  return parts.filter((part) => !unused.includes(nameOf(part))).join("");
}

/** @param {readonly string[]} [unused] */
export const smallerOpenSeadragon = (unused) => /** @type {const} */ ({
  name: "archie:smaller-openseadragon",
  apply: "build",
  transform: { filter: { id: /\/openseadragon\/build\/openseadragon\/openseadragon\.js$/ }, handler: (/** @type {string} */ code) => ({ code: withoutUnusedParts(code, unused), map: null }) },
});
