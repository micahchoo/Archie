// Internal persistence mechanics shared by annotation and structure history stores.
// Codecs own domain validation; this module owns page discovery, recovery, absence classification, and commit order.
import { isNotFound, type FsDirectory } from "../fs/seam.js";

export interface CorruptHistoryPage {
  id: string;
  url: string;
  reason: string;
  /** The read itself failed, so the page may be good. Absent = its bytes are damaged, or it is missing. */
  unread?: true;
}

export async function writeJson(dir: FsDirectory, name: string, data: unknown): Promise<void> {
  const writer = await (await dir.getFile(name, { create: true })).writable();
  await writer.write(JSON.stringify(data, null, 2));
  await writer.close();
}

/**
 * Who has to find the pages of a history.
 *
 * - `working`: Studio's own store (OPFS, or the desktop folder). It can list a directory, so the pages
 *   are the store and there is no index. An index was a second record of the same fact, and the browser
 *   creates a file before it fills it: a page closed in between left a 0-byte index, and the exhibit
 *   could not be opened again.
 * - `published`: a site, folder or zip that others read. HTTP cannot list a directory, so `index.json`
 *   names the pages and is written after them.
 */
export type HistoryStore = "working" | "published";

const INDEX = "index.json";

async function readBytes(dir: FsDirectory, name: string): Promise<ArrayBuffer> {
  return (await dir.getFile(name)).readable();
}

const parse = (bytes: ArrayBuffer): unknown => JSON.parse(new TextDecoder().decode(bytes));

/** Finish every started write before rejecting, so a retry cannot race residual page writes.
 * Existing pages are replaced in place: this is not snapshot isolation, and an interrupted update can
 * still leave a mixture of old and new page contents. */
export async function writeHistoryPages(
  dir: FsDirectory,
  store: HistoryStore,
  history: { index: Record<string, string>; pages: Record<string, unknown> },
  only?: ReadonlySet<string>,
): Promise<void> {
  const hist = await dir.getDirectory("history", { create: true });
  const entries = Object.entries(history.pages).filter(([id]) => !only || only.has(id));
  const results = await Promise.allSettled(entries.map(([id, page]) => writeJson(hist, `${id}.json`, page)));
  // A file is written beside the old one, so together they need room for all of them, and one at a time only for one.
  for (const [i, result] of results.entries()) {
    if (result.status === "fulfilled") continue;
    if ((result.reason as Error | null)?.name !== "QuotaExceededError") throw result.reason;
    await writeJson(hist, `${entries[i]![0]}.json`, entries[i]![1]);
  }
  if (store === "published") await writeJson(hist, INDEX, history.index);
}

interface PageRef { id: string; url: string }

/** Every page file, by name: OPFS lists in no fixed order. The `.json` ending leaves out the temporary
 *  files of a write in progress (`.crswap` in Chromium, `.tmp-N` on the desktop). An index that an older
 *  version left here is not a page, and may be stale or empty. */
async function listPages(hist: FsDirectory): Promise<PageRef[]> {
  const names: string[] = [];
  for await (const entry of hist.entries()) {
    if (entry.kind === "file" && entry.name.endsWith(".json") && entry.name !== INDEX) names.push(entry.name);
  }
  return names.sort().map((name) => ({ id: name.slice(0, -".json".length), url: name }));
}

/** The pages that the index names, in its order. No index means that the write never finished: null. */
async function indexedPages(hist: FsDirectory, indexError: (corrupt: CorruptHistoryPage) => Error): Promise<PageRef[] | null> {
  try {
    const raw = parse(await readBytes(hist, INDEX));
    if (raw === null || typeof raw !== "object" || Array.isArray(raw) ||
      !Object.values(raw).every((url) => typeof url === "string")) {
      throw new Error("not a history index (expected an object mapping ids to page URLs)");
    }
    return Object.entries(raw as Record<string, string>).map(([id, url]) => ({ id, url }));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw indexError({ id: INDEX, url: INDEX, reason: reason(error) });
  }
}

/** Recover independent pages through their codec, then deduplicate revisions in page order.
 * Only not-found is absence; inaccessible stores reject and malformed indexes use the domain error. */
export async function readHistoryRecords<T extends { rev: string }>(
  dir: FsDirectory,
  store: HistoryStore,
  decode: (page: unknown) => readonly T[],
  indexError: (corrupt: CorruptHistoryPage) => Error,
): Promise<{ log: T[]; corrupt: CorruptHistoryPage[] }> {
  let hist: FsDirectory;
  try {
    hist = await dir.getDirectory("history");
  } catch (error) {
    if (isNotFound(error)) return { log: [], corrupt: [] };
    throw error;
  }
  const pages = store === "working" ? await listPages(hist) : await indexedPages(hist, indexError);
  if (pages === null) return { log: [], corrupt: [] };
  const results = await Promise.all(pages.map(async ({ id, url }): Promise<{ records: readonly T[] } | { corrupt: CorruptHistoryPage }> => {
    let bytes: ArrayBuffer;
    try {
      bytes = await readBytes(hist, `${id}.json`);
    } catch (error) {
      return { corrupt: { id, url, reason: reason(error), ...(isNotFound(error) ? {} : { unread: true as const }) } };
    }
    try {
      // A page is empty only until its first write ends. That write never did, so nothing is damaged.
      if (store === "working" && bytes.byteLength === 0) return { records: [] };
      return { records: decode(parse(bytes)) };
    } catch (error) {
      return { corrupt: { id, url, reason: reason(error) } };
    }
  }));
  const seen = new Set<string>();
  const log: T[] = [];
  const corrupt: CorruptHistoryPage[] = [];
  for (const result of results) {
    if ("corrupt" in result) corrupt.push(result.corrupt);
    else for (const record of result.records) {
      if (!seen.has(record.rev)) { seen.add(record.rev); log.push(record); }
    }
  }
  return { log, corrupt };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
