// The names of the files that say what Archie made (own-files.ts). Apart from it, because Studio asks for one at each
// start and must not load the writer of whole sites for that.

/** At the top of each tree. In a website it is public, so it has only the names of files that are public there too. */
export const OWN_LIST_FILE = "archie-files.json";
/** Beside it while a write runs, and after a write that stopped. */
export const NEW_LIST_FILE = "archie-files-new.json";
/** Whose save the text of a second list is of. The token is at the top, so a list that was cut short has it too. */
export const saverIn = (text: string): string | undefined => /^\s*"by": "([^"]+)"/m.exec(text)?.[1];
