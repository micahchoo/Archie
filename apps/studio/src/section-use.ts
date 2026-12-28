import type { Section } from "@render/core";

/** Which sections show each media item, in words: "Section 3", "Sections 3, 7". An unused item is not in the map. */
export function sectionUse(sections: ReadonlyArray<Pick<Section, "objectId">>): Map<string, string> {
  const places = new Map<string, number[]>();
  sections.forEach((s, i) => places.set(s.objectId, [...(places.get(s.objectId) ?? []), i + 1]));
  return new Map([...places].map(([id, n]) => [
    id,
    n.length === 1 ? `Section ${n[0]}` : n.length <= 3 ? `Sections ${n.join(", ")}` : `${n.length} sections`,
  ]));
}
