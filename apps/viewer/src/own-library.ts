/** Set while this browser's own library fronts the gallery. The page reads it before the app runs, so that an
 *  author does not see the site's library first (ViewerApp.astro). */
export const OWN_LIBRARY_HERE = "archie:own-library-here";
export function rememberOwnLibrary(here: boolean): void {
  try { if (here) localStorage.setItem(OWN_LIBRARY_HERE, "1"); else localStorage.removeItem(OWN_LIBRARY_HERE); } catch { /* storage is off */ }
}
