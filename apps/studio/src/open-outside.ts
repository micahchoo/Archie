// A page of the web from inside Studio. In a browser it is a new tab. The desktop window has no tabs, and a link with
// `target="_blank"` does nothing there, so the person's own browser opens it. Which addresses the desktop app may open is
// in src-tauri/capabilities/default.json.
import { isTauri } from "@render/core/is-tauri";

/** The guide on GitHub. */
export const GUIDE = "https://github.com/micahchoo/Archie/tree/main/docs/guide#readme";

export async function openOutside(url: string): Promise<void> {
  if (!isTauri()) { window.open(url, "_blank", "noopener"); return; }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

/** For a link where no line on the screen can say that it did not work. */
export const openOrSay = (url: string): Promise<void> => openOutside(url).catch((e: unknown) => {
  console.warn("[open-outside] the browser did not open", e);
  window.alert(`Archie couldn't open your browser. This is the address: ${url}`);
});
