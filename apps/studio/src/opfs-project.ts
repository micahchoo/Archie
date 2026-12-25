// The identity of Studio's single working project: the OPFS project directory (resident-store.ts) and,
// as store.ts's WORKING_STORE_ID, the cross-tab writer-lock name. One definition, shared with the core
// migration and the Viewer's live source: copies that drift would split a library across two directories
// with no error, only silent data loss.
export { WORKING_PROJECT as PROJECT } from "@render/core";

/** Structural shape of `navigator.storage`. */
export type OpfsRoot = { getDirectory?: () => Promise<FileSystemDirectoryHandle> };
