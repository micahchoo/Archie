import { describe, expect, it } from "vitest";
import { AnnotationSession } from "./session.js";
import { MemoryFilesystem } from "../fs/memory.js";
import type { FsDirectory } from "../fs/seam.js";
import { asClientId } from "../wadm/brand.js";

const editor = asClientId("save-test");
const note = (value: string) => ({ target: "https://example.test/canvas", body: { type: "TextualBody" as const, value } });

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/** Suspend the first page of a save, without suspending authoring. */
function gate(inner: FsDirectory) {
  const entered = deferred();
  const release = deferred();
  let first = true;
  const wrap = (inner: FsDirectory, pages = false): FsDirectory => ({
    getDirectory: async (name, opts) => wrap(await inner.getDirectory(name, opts), name === "history"),
    getFile: async (name, opts) => {
      if (pages && first) { first = false; entered.resolve(); await release.promise; }
      return inner.getFile(name, opts);
    },
    entries: () => inner.entries(),
    remove: (name) => inner.remove(name),
  });
  const dir = wrap(inner);
  return { dir, entered: entered.promise, release };
}

describe("save acknowledgement", () => {
  for (const mode of ["full", "incremental", "after merge"] as const) {
    it(`${mode}: a same-note edit during I/O survives the next save and reload with its history`, async () => {
      const root = await new MemoryFilesystem().root();
      const session = new AnnotationSession(editor);
      const id = session.createNote(note("v1"));
      if (mode !== "full") await session.save(root);
      session.editNote(id, { body: note("v2").body });
      if (mode === "after merge") {
        const colleague = new AnnotationSession(editor);
        colleague.createNote(note("incoming"));
        session.importChanges(colleague.entries);
      }
      const blocked = gate(root);
      const saving = session.save(blocked.dir);
      await blocked.entered;
      session.editNote(id, { body: note("v3").body });
      blocked.release.resolve();
      await saving;
      await session.save(root);
      const reopened = await AnnotationSession.load(root, editor);
      expect(new Set(reopened.entries.map((r) => r.rev))).toEqual(new Set(session.entries.map((r) => r.rev)));
      expect(reopened.notes().find((r) => r.logicalId === id)?.body).toEqual(note("v3").body);
    });

    it(`${mode}: failed I/O retains both the drained edit and edits authored during the attempt`, async () => {
      const root = await new MemoryFilesystem().root();
      const session = new AnnotationSession(editor);
      const id = session.createNote(note("v1"));
      const other = session.createNote(note("other"));
      if (mode !== "full") await session.save(root);
      session.editNote(id, { body: note("v2").body });
      if (mode === "after merge") session.importChanges(session.entries);
      const blocked = gate(root);
      const saving = session.save(blocked.dir);
      const rejected = expect(saving).rejects.toThrow("quota");
      await blocked.entered;
      session.editNote(other, { body: note("edited during save").body });
      session.createNote(note("new during save"));
      blocked.release.reject(new Error("quota"));
      await rejected;
      await session.save(root);
      const reopened = await AnnotationSession.load(root, editor);
      expect(new Set(reopened.entries.map((r) => r.rev))).toEqual(new Set(session.entries.map((r) => r.rev)));
      expect(reopened.notes()).toHaveLength(3);
    });
  }

  it.each([false, true])("a merge during a save (prior baseline: %s) requires the imported pages on the next save", async (persisted) => {
    const root = await new MemoryFilesystem().root();
    const session = new AnnotationSession(editor);
    const local = session.createNote(note("local"));
    if (persisted) { await session.save(root); session.editNote(local, { body: note("local, later").body }); } // else no page is written
    const colleague = new AnnotationSession(editor);
    colleague.createNote(note("incoming"));
    const blocked = gate(root);
    const saving = session.save(blocked.dir);
    await blocked.entered;
    session.importChanges(colleague.entries);
    blocked.release.resolve();
    await saving;
    await session.save(root);
    const reopened = await AnnotationSession.load(root, editor);
    expect(new Set(reopened.entries.map((r) => r.rev))).toEqual(new Set(session.entries.map((r) => r.rev)));
  });

  it("overlapping saves cannot let an older snapshot replace a newer one", async () => {
    const root = await new MemoryFilesystem().root();
    const session = new AnnotationSession(editor);
    const id = session.createNote(note("old"));
    const blocked = gate(root);
    const first = session.save(blocked.dir);
    await blocked.entered;
    session.editNote(id, { body: note("new").body });
    const second = session.save(root);
    blocked.release.resolve();
    await Promise.all([first, second]);
    expect((await AnnotationSession.load(root, editor)).entries).toEqual(session.entries);
  });

  it("a failed page write settles its siblings before a queued retry can replace them", async () => {
    const root = await new MemoryFilesystem().root();
    const session = new AnnotationSession(editor);
    const a = session.createNote(note("a"));
    const b = session.createNote(note("b old"));
    const entered = deferred();
    const release = deferred();
    const failure = new Error("page quota failure");
    const wrap = (inner: FsDirectory, history = false): FsDirectory => ({
      getDirectory: async (name, opts) => wrap(await inner.getDirectory(name, opts), name === "history"),
      getFile: async (name, opts) => {
        if (history && name === `${a}.json`) throw failure;
        const file = await inner.getFile(name, opts);
        if (!history || name !== `${b}.json`) return file;
        return {
          readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
          writable: async () => {
            const writer = await file.writable();
            return {
              write: (data) => writer.write(data),
              close: async () => { entered.resolve(); await release.promise; await writer.close(); },
            };
          },
        };
      },
      entries: () => inner.entries(), remove: (name) => inner.remove(name),
    });
    let settled = false;
    const first = session.save(wrap(root));
    void first.then(() => { settled = true; }, () => { settled = true; });
    const rejected = expect(first).rejects.toBe(failure);
    await entered.promise;
    session.editNote(b, { body: note("b new").body });
    const retry = session.save(root);
    // Allow rejection continuations to run while the sibling's commit remains suspended.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    release.resolve();
    await rejected;
    await retry;
    expect((await AnnotationSession.load(root, editor)).notes()).toEqual(session.notes());
  });
});

describe("the list of current notes that an older Archie left", () => {
  /** An exhibit with one stored note and an old list. `fail`: what the removal of the list throws. */
  async function withList(fail: () => unknown = () => null) {
    const root = await new MemoryFilesystem().root(), removed: string[] = [];
    const first = new AnnotationSession(editor);
    const id = first.createNote(note("words that are deleted later"));
    await first.save(root);
    const w = await (await root.getFile("heads.json", { create: true })).writable();
    await w.write("words that are deleted later"); await w.close();
    const dir: FsDirectory = {
      getDirectory: (name, opts) => root.getDirectory(name, opts), getFile: (name, opts) => root.getFile(name, opts), entries: () => root.entries(),
      remove: async (name) => { removed.push(name); const error = fail(); if (error) throw error; await root.remove(name); },
    };
    const names = async () => { const all: string[] = []; for await (const e of root.entries()) all.push(e.name); return all; };
    return { root, dir, id, removed, names, session: await AnnotationSession.load(dir, editor) };
  }

  it("goes when the notes are stored next, and is looked for once in a visit", async () => {
    const { dir, id, removed, names, session } = await withList();
    session.deleteNote(id);
    await session.save(dir);
    expect(await names()).toEqual(["history"]);
    session.createNote(note("another"));
    await session.save(dir);
    expect(removed).toEqual(["heads.json"]);
  });

  it("is looked for once also when there is none", async () => {
    const { root, dir, removed, session } = await withList();
    await root.remove("heads.json");
    for (const words of ["a", "b", "c"]) { session.createNote(note(words)); await session.save(dir); }
    expect(removed).toEqual(["heads.json"]);
  });

  it("does not fail the save when it cannot go, and goes with a later one", async () => {
    let busy = true;
    const { root, dir, names, session } = await withList(() => (busy ? new DOMException("in use", "NoModificationAllowedError") : null));
    session.createNote(note("stored all the same"));
    await session.save(dir);
    expect((await AnnotationSession.load(root, editor)).notes()).toHaveLength(2);
    expect(await names()).toContain("heads.json");
    busy = false;
    session.createNote(note("later"));
    await session.save(dir);
    expect(await names()).toEqual(["history"]);
  });

  it("stays when the notes could not be stored", async () => {
    const { root, dir, removed, session } = await withList();
    session.createNote(note("refused"));
    await expect(session.save({ ...dir, getDirectory: async () => { throw new Error("quota"); } })).rejects.toThrow("quota");
    expect(removed).toEqual([]);
    await root.getFile("heads.json");
  });
});

describe("a deleted note stays deleted", () => {
  it("also when a later session, which starts empty, does not know its page", async () => {
    const root = await new MemoryFilesystem().root();
    const session = new AnnotationSession(editor);
    const gone = session.createNote(note("gone"));
    await session.save(root);
    session.deleteNote(gone);
    await session.save(root);

    // Studio starts a fresh log over an exhibit without live notes, so this save never mentions `gone`.
    const fresh = new AnnotationSession(editor);
    const kept = fresh.createNote(note("kept"));
    await fresh.save(root);

    const loaded = await AnnotationSession.load(root, editor);
    expect(loaded.entries.filter((r) => r.logicalId === gone)).toHaveLength(2); // its page is found again
    expect(loaded.notes().map((r) => r.logicalId)).toEqual([kept]);
  });
});
