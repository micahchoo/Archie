/** What a search in the items reads: the title, the description and every detail value, one on each line. As
 *  written: `searchIn` and `foldForSearch` (match.ts) take away case and accents. Studio and the visitor's page
 *  both use it, so both find an item by the same words. */
export function itemWords(o: { label: string; summary?: string | undefined; metadata?: readonly { value: string }[] | undefined }): string {
  return [o.label, o.summary, ...(o.metadata ?? []).map((m) => m.value)].filter(Boolean).join("\n");
}
