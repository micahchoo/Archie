/** One citable target in the ⌘K picker: App builds the entries, CmdK lists them and hands one back. */
export interface CmdEntry {
  id: string;
  kind: "note" | "exhibit" | "object";
  exhibitSlug: string;
  exhibitTitle: string;
  label: string; // the note's text lead, the object label, or the exhibit title
  ref: string;   // the encoded archie: URI to insert
  thumb?: string; // optional preview image — feeds the Browse (tile) view
}
