// What an item of an exhibit still lacks. The Items page says it on the item, and can show only those.
export type Lack = "notes" | "name" | "picture";

/** The name that an import gives when the source has none. Visitors read it as it is. */
const NO_NAME = "untitled object";
export const lacksName = (label: string): boolean => ["", NO_NAME].includes(label.trim().toLowerCase());
