// What searches the library and shows its items (library-finds.svelte.ts), once for all visits to the library page, so that
// the way back from an exhibit finds it here.
import { lazyPart } from "./lazy.svelte.js";
import { partOrNotice } from "./missing-part.svelte.js";

export const libraryItems = lazyPart(async () => {
  const part = await partOrNotice(import("./library-finds.svelte.js"));
  if (!part) throw new Error("the library cannot be searched");
  return part;
});
