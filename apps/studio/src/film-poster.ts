import { residentAssetUrl } from "./asset-store.js";

/** The poster of a film that is in the library, from src-tauri/src/film_poster.rs, or none. Only for the app on Linux: its
 *  addresses have the whole path as their one part. */
export async function filmPoster(slug: string, name: string, seconds: number, height: number): Promise<Blob | undefined> {
  try {
    const address = await residentAssetUrl(slug, name);
    if (address === null) return undefined;
    const { invoke } = await import("@tauri-apps/api/core");
    const bytes = await invoke<ArrayBuffer | number[]>("film_poster", { path: decodeURIComponent(new URL(address).pathname.slice(1)), seconds, height });
    return new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
  } catch (e) {
    console.warn(`[ingest] no poster for ${name}`, e);
    return undefined;
  }
}
