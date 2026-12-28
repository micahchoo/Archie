import { MediaQuery } from "svelte/reactivity";

/** A narrow screen, where stacked.css gives the readers' controls a compact layout. 768 px is
 *  universalviewer's break between its phone and desktop layouts (ADR-0019, layout row). */
export const narrow = new MediaQuery("(max-width: 767.98px)", false);

/** True when a panel cannot stand beside the picture without starving it: the readers then put it below.
 *  A short wide window, like a phone on its side, keeps the two columns until 560 px, because there the
 *  height is what is scarce. */
export const stacked = new MediaQuery("(max-width: 559.98px), (max-width: 767.98px) and (orientation: portrait)", false);
