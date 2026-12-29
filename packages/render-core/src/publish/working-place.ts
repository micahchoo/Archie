// Where the Studio keeps its library, and where it says that the library changed. In a file of their own, because the
// Viewer needs both at its start, and loads what reads the library (working.ts) only when there is one.

/** The Studio's working-store root directory name (one project per origin in v1). */
export const WORKING_PROJECT = "archie-demo-project";

/** Same-origin BroadcastChannel the Studio posts to when the working library's structure changes
 *  (exhibit added/removed), so the Viewer's live source can refresh WITHOUT a reload. Shared name so
 *  writer (Studio) and listener (Viewer) agree. Message shape: `{ type: "library-changed" }`. */
export const LIVE_CHANNEL = "archie:live";
