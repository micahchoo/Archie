// The turns of pictures on this page. A turn gives every version of a note another place without a new version
// (ADR-0033), so what an Undo remembers from before it has places of then. This brings them to those of now.
import { turnFragment, turnTarget, type AnnotationRecord, type Quarter } from "@render/core";

export interface Turn {
  item: string;
  /** The item, as the place of a note names it. */
  canvas: string;
  /** Of the picture before the turn. */
  width: number;
  height: number;
  quarter: Quarter;
}

const turns: Turn[] = [];
export function rememberTurn(turn: Turn): void { turns.push(turn); }

export const isOn = ({ target }: Pick<AnnotationRecord, "target">, canvas: string): boolean => (typeof target === "string" ? target : target.source) === canvas;

/** Ask when an act is done; use the answer when it is taken back. */
export function placesSince() {
  const from = turns.length;
  const through = <T>(value: T, turned: (value: T, turn: Turn) => T): T => { for (let i = from; i < turns.length; i++) value = turned(value, turns[i]!); return value; };
  return {
    note: (note: AnnotationRecord): AnnotationRecord => through(note, (n, t) => {
      const target = isOn(n, t.canvas) ? turnTarget(n.target, t.width, t.height, t.quarter).value : n.target;
      return target === n.target ? n : { ...n, target };
    }),
    section: <S extends { objectId: string; start?: string }>(section: S): S => through(section, (s, t) =>
      (s.objectId === t.item && s.start !== undefined ? { ...s, start: turnFragment(s.start, t.width, t.height, t.quarter).value } : s)),
  };
}
