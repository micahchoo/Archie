// QA(studio-keyboard-navigation): the keyboard REGISTRY is the single source of truth driving both the
// `?` cheat-sheet and the handlers. These tests pin the `matches`/`typingInField` matcher vocabulary so the
// two can never silently drift. Node env (no DOM): KeyboardEvent/target are fabricated as plain objects,
// which is all the pure matcher reads.
import { describe, it, expect } from "vitest";
import { SHORTCUTS, SHORTCUT_GROUPS } from "./shortcut-list.js";
import { viewPrefs } from "./view-prefs.svelte.js";
import { inWord, matches, typingInField, watchWords } from "./shortcuts.js";

const ev = (key: string, mod: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, ...mod }) as KeyboardEvent;

describe("shortcuts registry", () => {
  it("every shortcut declares a group the cheat-sheet knows", () => {
    for (const s of SHORTCUTS) expect(SHORTCUT_GROUPS).toContain(s.group);
  });
  it("keys are unique WITHIN each cheat-sheet group", () => {
    // A key can legitimately repeat ACROSS groups — the same physical key means different things by
    // context (⌫ removes selected media items on the overview, deletes the selected note in the editor;
    // Esc clears a selection in Organizing, steps back out in Anywhere). The cheat-sheet renders per group,
    // so the invariant is: no key appears twice in ONE group's section.
    for (const g of SHORTCUT_GROUPS) {
      const keys = SHORTCUTS.filter((s) => s.group === g).map((s) => s.keys);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("matches — modified shortcuts", () => {
  it("⌘S fires on meta+s AND ctrl+s (cross-platform), not bare s", () => {
    expect(matches(ev("s", { metaKey: true }), "⌘S")).toBe(true);
    expect(matches(ev("s", { ctrlKey: true }), "⌘S")).toBe(true);
    expect(matches(ev("s"), "⌘S")).toBe(false);
  });
  it("⌘K requires a modifier so it never collides with bare K", () => {
    expect(matches(ev("k", { metaKey: true }), "⌘K")).toBe(true);
    expect(matches(ev("k"), "⌘K")).toBe(false);
  });
});

describe("matches — bare keys require NO modifier (⌘K ≠ K)", () => {
  it("a single letter fires only without meta/ctrl/alt", () => {
    expect(matches(ev("n"), "N")).toBe(true);
    expect(matches(ev("N"), "N")).toBe(true); // case-insensitive
    expect(matches(ev("n", { metaKey: true }), "N")).toBe(false);
    expect(matches(ev("b", { ctrlKey: true }), "B")).toBe(false);
    expect(matches(ev("i", { altKey: true }), "I")).toBe(false);
  });
});

describe("matches — named keys", () => {
  it.each([
    ["Escape", "Esc"],
    ["ArrowLeft", "←"],
    ["ArrowRight", "→"],
    ["?", "?"],
    ["[", "["],
    ["]", "]"],
  ])("%s maps to %s", (key, descriptor) => {
    expect(matches(ev(key), descriptor)).toBe(true);
  });
  it("Space accepts both ' ' and legacy 'Spacebar'", () => {
    expect(matches(ev(" "), "Space")).toBe(true);
    expect(matches(ev("Spacebar"), "Space")).toBe(true);
  });
  it("⌫ accepts Backspace and Delete", () => {
    expect(matches(ev("Backspace"), "⌫")).toBe(true);
    expect(matches(ev("Delete"), "⌫")).toBe(true);
  });
});

describe("typingInField — bare-letter shortcuts must not fire while typing", () => {
  const withTarget = (t: unknown) => ({ target: t }) as unknown as KeyboardEvent;
  it.each(["INPUT", "TEXTAREA", "SELECT"])("true inside <%s>", (tagName) => {
    expect(typingInField(withTarget({ tagName }))).toBe(true);
  });
  it("true inside a contenteditable element", () => {
    expect(typingInField(withTarget({ tagName: "DIV", isContentEditable: true }))).toBe(true);
  });
  it("false on a plain element and on a null target", () => {
    expect(typingInField(withTarget({ tagName: "DIV", isContentEditable: false }))).toBe(false);
    expect(typingInField(withTarget(null))).toBe(false);
  });
});

describe("a word that is typed where no field has the focus", () => {
  /** Types the keys, `gap` ms apart, and gives those that are part of a word. */
  const typed = (keys: string[], gap: number, target: unknown = null) => {
    let see: (e: KeyboardEvent) => void = () => {};
    const stop = watchWords({ addEventListener: (_: string, on: typeof see) => { see = on; }, removeEventListener() {} } as unknown as Window);
    const found = keys.filter((key, i) => { const e = { ...ev(key), target, repeat: false, timeStamp: 1e6 + i * gap } as KeyboardEvent; see(e); return inWord(e); });
    stop();
    return found;
  };
  it("is no shortcut after its first letter, and neither is what corrects it", () =>
    expect(typed(["w", "h", "o", "?", "Backspace"], 150)).toEqual(["h", "o", "?", "Backspace"]));
  it("ends with a pause", () => expect(typed(["b", "o", "?"], 1500)).toEqual([]));
  it("is not begun by a sign, so [ and ] step on", () => expect(typed(["]", "]", "[", "?"], 100)).toEqual([]));
  it("is not begun in a field", () => expect(typed(["w", "h", "?"], 100, { tagName: "TEXTAREA" })).toEqual([]));
});

describe("a person who turned the keys of one character off", () => {
  it("has none of them, and keeps all the others", () => {
    viewPrefs.setCharacterKeysOff(true);
    try {
      expect(["B", "O", "[", "]", "I", "N", "?"].filter((k) => matches(ev(k), k))).toEqual([]);
      expect([matches(ev("s", { ctrlKey: true }), "⌘S"), matches(ev("Escape"), "Esc"), matches(ev("Backspace"), "⌫"), matches(ev("ArrowLeft"), "←")]).toEqual([true, true, true, true]);
    } finally { viewPrefs.setCharacterKeysOff(false); }
    expect(matches(ev("b"), "B")).toBe(true);
  });
});
