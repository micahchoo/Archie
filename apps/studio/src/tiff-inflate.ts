// What a TIFF needs of pako, for utif2. That package asks for the whole of it, with the half that compresses, and calls
// only `inflateRaw` (UTIF.js, compression 8 and 32946). Core has fflate already, which does the same. vite.config.ts
// puts this file in the place of pako; no other package here uses that one.
export { inflateRaw } from "@render/core";
