// The turns of pictures on this page. A turn gives every version of a note another place without a new version
// (ADR-0033), so what an Undo remembers from before it has places of then. This brings them to those of now.
// The numbers come from turn-picture.ts, because this file is in the startup bundle and few pages turn a picture.
import type { AnnotationRecord } from "@render/core";

type PartOf = { objectId: string; start?: string };
export interface Turn {
  /** The same note or section, with its place after the turn. */
  note: (note: AnnotationRecord) => AnnotationRecord;
  section: <S extends PartOf>(section: S) => S;
}

const turns: Turn[] = [];
export function rememberTurn(turn: Turn): void { turns.push(turn); }

/** Ask when an act is done; use the answer when it is taken back. */
export function placesSince() {
  const from = turns.length;
  return {
    note: (note: AnnotationRecord): AnnotationRecord => turns.slice(from).reduce((n, turn) => turn.note(n), note),
    section: <S extends PartOf>(section: S): S => turns.slice(from).reduce((s, turn) => turn.section(s), section),
  };
}
