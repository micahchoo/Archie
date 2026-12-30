// The items of the library one by one: the search, "All items", and what is chosen for an act on many. The first screen has
// only the cards of the exhibits, so this is not in the start of Studio (library-items-part.svelte.ts loads it).
import type { AnnotationLog } from "@render/core";
import FoundExhibits from "./FoundExhibits.svelte";
import FoundItems from "./FoundItems.svelte";
import { searchWithDates } from "./found-line.js";
import { countByExhibit, filterExhibits, filterImages, flattenLibraryImages, itemsNamed, itemsToChoose, searchLibrary, textsOfLibrary, whyFound, whyItemFound, type GalleryImage } from "./gallery-data.js";
import GalleryWall from "./GalleryWall.svelte";
import { LACKS, lacksLicence, noLicenceMeans, type Lack } from "./item-lacks.js";
import { itemKey } from "./library-items.js";
import type { LibraryNote } from "./library-notes.js";
import { openLibraryId } from "./open-library.js";
import SelectionBar from "./SelectionBar.svelte";
import ShowSelect from "./ShowSelect.svelte";
import type { ExhibitMeta } from "./store.js";

export { patchWhereNone } from "./bulk-rights.js";
export { FoundExhibits, FoundItems, GalleryWall, SelectionBar, ShowSelect };

export interface LibraryFindsDeps {
  /** All, in the library order; and those that are on the page, in the order of the page. */
  exhibits: () => readonly ExhibitMeta[];
  own: () => readonly ExhibitMeta[];
  examples: () => readonly ExhibitMeta[];
  query: () => string;
  /** On All items: only those that lack this. */
  only: () => Lack | "all";
  onlyItems: () => boolean;
  loadnotes: ((slugs: ReadonlySet<string>) => Promise<Record<string, AnnotationLog>>) | undefined;
}

export type LibraryFinds = ReturnType<typeof createLibraryFinds>;

export function createLibraryFinds(page: LibraryFindsDeps) {
  const query = $derived(page.query()), only = $derived(page.only()), onlyItems = $derived(page.onlyItems());
  const ownImages = $derived(flattenLibraryImages(page.own()));
  const exampleImages = $derived(flattenLibraryImages(page.examples()));
  const allImages = $derived([...ownImages, ...exampleImages]);
  const exhibitsHere = $derived([...page.own(), ...page.examples()]);

  // The notes are read at the first typed letter. While this page stays they change only with the list of exhibits (an
  // import, an undone delete, another library), so each exhibit is read once for each visit, by its id.
  let notesByExhibit = $state.raw<ReadonlyMap<string, readonly LibraryNote[]>>(new Map());
  let notesFailed = $state(false);
  let reading = false;
  let readOf = openLibraryId(); // two copies of one library have exhibits with the same ids
  // Reactive, because the search can ask for them before they are here.
  let finder = $state.raw<typeof import("./library-notes.js")>();
  let FoundNotes = $state.raw<typeof import("./FoundNotes.svelte").default>();
  const unread = $derived(page.exhibits().filter((ex) => !notesByExhibit.has(ex.id)));
  async function readNotes() {
    if (readOf !== openLibraryId()) { readOf = openLibraryId(); notesByExhibit = new Map(); }
    if (!page.loadnotes || reading) return;
    reading = true;
    notesFailed = false;
    try {
      while (unread.length > 0 || !finder) {
        const now = unread, library = readOf;
        const parts = Promise.all([import("./library-notes.js"), import("./FoundNotes.svelte")]).then(([find, list]) => { FoundNotes = list.default; return (finder = find); }); // the narratives do not wait for the notes
        const [{ notesOfLibrary }, logs] = await Promise.all([parts, page.loadnotes!(new Set(now.map((ex) => ex.slug)))]);
        if (library !== readOf) continue; // these are of the library that was here before
        const all = new Map(notesByExhibit);
        for (const ex of now) all.set(ex.id, notesOfLibrary([ex], logs));
        notesByExhibit = all;
      }
    } catch (e) {
      console.warn("[library] the notes could not be read for the search", e);
      notesFailed = true;
    } finally { reading = false; }
  }
  const itemAt = $derived(new Map<string, GalleryImage>(notesByExhibit.size > 0 || finder ? allImages.map((im) => [itemKey(im.exhibitSlug, im.objectId), im]) : []));
  const itemIn = (slug: string, objId: string) => itemAt.get(itemKey(slug, objId));
  const itemOf = (n: LibraryNote) => itemAt.get(itemKey(n.exhibitSlug, n.object.id));
  const sectionsHere = $derived(finder?.sectionsOfLibrary(exhibitsHere) ?? []);
  /** Not of an exhibit that was deleted since they were read, or that is hidden. */
  const notesHere = $derived(page.exhibits().flatMap((ex) => notesByExhibit.get(ex.id) ?? []).filter(itemOf));
  const lookingInNotes = $derived(!!page.loadnotes && (unread.length > 0 || !finder) && !notesFailed);

  const withNotes = $derived(new Set(notesHere.map((n) => itemKey(n.exhibitSlug, n.object.id))));
  const lacks: Partial<Record<Lack, (im: GalleryImage) => boolean>> = {
    notes: (im) => !lookingInNotes && !notesFailed && !withNotes.has(itemKey(im.exhibitSlug, im.objectId)),
    licence: lacksLicence,
    hidden: (im) => !!im.hidden,
  };
  const lacking = $derived((Object.keys(lacks) as Lack[]).map((id) => ({ id, n: id === "notes" && lookingInNotes ? undefined : ownImages.filter(lacks[id]!).length })));
  const wallImages = $derived(only === "all" ? ownImages : ownImages.filter(lacks[only] ?? (() => true)));
  /** What the list means, or why it is empty. */
  const onlySays = $derived(only === "all" ? "" : only === "notes" && notesFailed ? "The notes could not be read." : only === "notes" && lookingInNotes ? "Looking in the notes…"
    : wallImages.length === 0 ? LACKS[only].none : only === "licence" ? noLicenceMeans(ownImages) : "");
  // Before the notes are here nobody knows that nothing has the word, so nothing is guessed.
  const found = $derived(lookingInNotes ? searchWithDates(query) : searchLibrary(exhibitsHere, allImages, query, [...notesHere, ...sectionsHere]));
  const shownNotes = $derived(finder?.findNotes(notesHere, query, found) ?? []);
  const shownSections = $derived(finder?.findSections(sectionsHere, query, found) ?? []);
  /** It names what was searched, so that nobody reads it as "it is not here". */
  const notFound = (of: string, more = " and file names") => `No “${query.trim()}” in the titles, descriptions, details, credits${more} ${of}.`;
  const FIRST_NOTES = 12;
  let allNotesFor = $state(""), allSectionsFor = $state("");
  const foundNotes = $derived(allNotesFor === query ? shownNotes : shownNotes.slice(0, FIRST_NOTES));
  const shownImages = $derived(filterImages(allImages, query, found));
  // One letter finds thousands of images, and each letter would draw them all. The first two rows or so say if the
  // search is right; the person asks for the rest.
  const FIRST_FOUND = 24;
  let allFoundFor = $state(""); // the search whose images are all asked for
  const itemsFound = $derived(onlyItems ? itemsToChoose(wallImages, query, found) : shownImages);
  const foundImages = $derived(allFoundFor === query ? itemsFound : itemsFound.slice(0, FIRST_FOUND));
  // An exhibit is also found by the titles of its items. Not by their details: one creator can be in all exhibits, and
  // all of these would stand before the items.
  const mediaHits = $derived(countByExhibit(query.trim() ? itemsNamed(shownImages, found) : []));
  const shownExhibits = $derived([page.own(), page.examples()].flatMap((shelf) => filterExhibits(shelf, query, mediaHits, found)));

  // Not before the notes are here: the number would be too low.
  const texts = $derived(query.trim() && !lookingInNotes ? textsOfLibrary(onlyItems ? [] : exhibitsHere, onlyItems ? wallImages : allImages, onlyItems ? [] : [...notesHere, ...sectionsHere]) : []);
  /** How many a query finds of all that this page can show for it. */
  function countFor(q: string): number {
    const by = searchLibrary(exhibitsHere, allImages, q, [...notesHere, ...sectionsHere]);
    if (onlyItems) return itemsToChoose(wallImages, q, by).length;
    const images = filterImages(allImages, q, by);
    return images.length + filterExhibits(exhibitsHere, q, countByExhibit(itemsNamed(images, by)), by).length + (finder ? finder.findNotes(notesHere, q, by).length + finder.findSections(sectionsHere, q, by).length : 0);
  }

  return {
    readNotes, countFor,
    get texts() { return texts; },
    get unread() { return unread; },
    get query() { return query; },
    get onlyItems() { return onlyItems; },
    get only() { return only; },
    get ownCount() { return page.own().length; },
    get exampleImages() { return exampleImages; },
    get wallImages() { return wallImages; },
    get lacking() { return lacking; },
    get onlySays() { return onlySays; },
    get lookingInNotes() { return lookingInNotes; },
    get notesFailed() { return notesFailed; },
    get narrativesRead() { return finder !== undefined; },
    get found() { return found; },
    get shownExhibits() { return shownExhibits; },
    get itemsFound() { return itemsFound; },
    get foundImages() { return foundImages; },
    get shownNotes() { return shownNotes; },
    get foundNotes() { return foundNotes; },
    get shownSections() { return shownSections; },
    get foundSections() { return allSectionsFor === query ? shownSections : shownSections.slice(0, FIRST_NOTES); },
    get FoundNotes() { return FoundNotes; },
    itemIn, notFound,
    whyFound: (ex: ExhibitMeta) => whyFound(ex, query, mediaHits, found),
    whyItemFound: (im: GalleryImage) => whyItemFound(im, query, found),
    showAllItems() { allFoundFor = query; },
    showAllNotes() { allNotesFor = query; },
    showAllSections() { allSectionsFor = query; },
  };
}
