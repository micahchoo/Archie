// Keyboard-shortcut REGISTRY: the keys that the `?` help (ShortcutsHelp.svelte) shows. Apart from shortcuts.ts, whose
// `matches` the handlers use, because only that window needs these words.

export interface Shortcut {
  /** Display string for the cheat-sheet (e.g. "⌘S", "[ ]", "← →"). */
  keys: string;
  /** Plain-language description (curator voice — see memory archie-ui-copy-curator-voice). */
  label: string;
  /** Cheat-sheet grouping. */
  group: "Anywhere" | "Organizing" | "Image" | "Audio & video";
}

export const SHORTCUTS: Shortcut[] = [
  { keys: "?", label: "Show or hide this shortcuts help", group: "Anywhere" },
  { keys: "⌘S", label: "Save the library", group: "Anywhere" },
  { keys: "⌘Z", label: "Undo the last change or removal, until you reload Archie", group: "Anywhere" },
  { keys: "⇧⌘Z", label: "Redo a note change you undid", group: "Anywhere" },
  { keys: "Esc", label: "Close what's open — palette, then the note, then step back out", group: "Anywhere" },
  { keys: "⌘A", label: "Select all items (on the Items page)", group: "Organizing" },
  { keys: "⌫", label: "Remove the selected items", group: "Organizing" },
  { keys: "Esc", label: "Clear the selection, then leave select mode", group: "Organizing" },
  { keys: "B", label: "Take Box. Esc puts it away", group: "Image" },
  { keys: "O", label: "Take Outline. Esc puts it away", group: "Image" },
  { keys: "Space", label: "Move the image while you hold it and drag, also with Box or Outline", group: "Image" },
  { keys: "⌫", label: "Delete the selected note", group: "Image" },
  { keys: "← → ↑ ↓", label: "Move the image, after a click on it", group: "Image" },
  { keys: "Enter", label: "Put a place in the middle, with Box or Outline and the focus on the image", group: "Image" },
  { keys: "+ - 0", label: "Zoom in, zoom out, show all of it", group: "Image" },
  { keys: "[ ]", label: "Previous / next item", group: "Image" },
  { keys: "⌘K", label: "Cite a note or exhibit (while editing a note or section)", group: "Image" },
  { keys: "Space", label: "Play / pause", group: "Audio & video" },
  { keys: "I", label: "Mark the start of a moment", group: "Audio & video" },
  { keys: "N", label: "Add a note here", group: "Audio & video" },
  { keys: "← →", label: "Previous / next note", group: "Audio & video" },
];

export const SHORTCUT_GROUPS: Shortcut["group"][] = ["Anywhere", "Organizing", "Image", "Audio & video"];
