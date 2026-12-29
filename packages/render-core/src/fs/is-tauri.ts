/** True when running inside the Tauri webview. v2 always injects __TAURI_INTERNALS__. A subpath of its own:
 *  the Viewer asks this at its start, and what a yes needs (fs/desktop.ts) loads only then. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
