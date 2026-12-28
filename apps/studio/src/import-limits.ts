// The three local-file bulk-import vectors (CSV notes, WADM notes, VTT/SRT captions) had no size cap
// either — a many-hundred-MB file gets `.text()`-read then synchronously parsed on the main thread with
// nothing to stop it (tend Issue 7, docs/state/NEGSPACE.md rows 6-8). These are hand-authored annotation
// files; legitimate ones are KBs to low MBs even for thousands of notes.
export const LOCAL_TEXT_IMPORT_MAX_BYTES = 64 * 1024 * 1024;
