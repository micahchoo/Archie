// A working-store file that cannot be READ is not a file that is ABSENT
// (.claude/rules/render-core-data-integrity.md §2). Boot and every save decide what to overwrite from
// these answers, so a permission or disk fault that reads as "nothing stored" costs the author's work.
import { describe, it, expect, vi, afterEach } from "vitest";
import { loadLibraryMeta, saveLibraryMeta, loadPendingNotes, savePendingNotes, exhibitHasAnnotations, openExhibitStructureDirIfExists, type LibraryMeta } from "./store.js";

type FakeFile = { text: string; readFault?: DOMException };
type DirNode = { dirs: Record<string, DirNode>; files: Record<string, FakeFile>; openFault?: DOMException };

const dir = (over: Partial<DirNode> = {}): DirNode => ({ dirs: {}, files: {}, ...over });
const fault = () => new DOMException("the disk said no", "NotReadableError");

function handleFor(node: DirNode): unknown {
  return {
    getDirectoryHandle: async (name: string, opts?: { create?: boolean }) => {
      if (!node.dirs[name]) {
        if (!opts?.create) throw new DOMException(`missing dir ${name}`, "NotFoundError");
        node.dirs[name] = dir();
      }
      const child = node.dirs[name]!;
      if (child.openFault) throw child.openFault;
      return handleFor(child);
    },
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      if (!node.files[name]) {
        if (!opts?.create) throw new DOMException(`missing file ${name}`, "NotFoundError");
        node.files[name] = { text: "" };
      }
      const file = node.files[name]!;
      return {
        getFile: async () => {
          if (file.readFault) throw file.readFault;
          return new File([file.text], name);
        },
        createWritable: async () => {
          let next = "";
          return { write: async (data: string) => { next += data; }, close: async () => { file.text = next; } };
        },
      };
    },
    [Symbol.asyncIterator]: async function* () {
      for (const name of Object.keys(node.dirs)) yield [name, { kind: "directory" }];
      for (const name of Object.keys(node.files)) yield [name, { kind: "file" }];
    },
  };
}

function mountProject(project: DirNode | null): void {
  const root = dir(project ? { dirs: { "archie-demo-project": project } } : {});
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => handleFor(root) } });
}

const EMPTY: LibraryMeta = { exhibits: [] };

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("library.json", () => {
  it("leaves out what is stored as a reading's colour and is none", async () => {
    const readings = [{ id: "a", name: "A", colour: "red;background:url(https://tracker.test/x.png)" }, { id: "b", name: "B", colour: "#3a6b4c" }];
    mountProject(dir({ files: { "library.json": { text: JSON.stringify({ title: "L", exhibits: [{ slug: "x", title: "X", objects: [], readings }] }) } } }));
    expect((await loadLibraryMeta())!.exhibits[0]!.readings).toEqual([{ id: "a", name: "A" }, readings[1]]);
  });

  it("absent means first run", async () => {
    mountProject(dir());
    await expect(loadLibraryMeta()).resolves.toBeNull();
  });

  it("unreadable rejects, so boot cannot persist the defaults over it", async () => {
    mountProject(dir({ files: { "library.json": { text: "{}", readFault: fault() } } }));
    await expect(loadLibraryMeta()).rejects.toThrow("the disk said no");
  });

  it("unreadable refuses the save and leaves the stored bytes alone", async () => {
    const file: FakeFile = { text: '{"title":"Mine"}', readFault: fault() };
    mountProject(dir({ files: { "library.json": file } }));
    await expect(saveLibraryMeta(EMPTY)).rejects.toThrow("the disk said no");
    expect(file.text).toBe('{"title":"Mine"}');
  });

  it("absent still saves", async () => {
    const project = dir();
    mountProject(project);
    await saveLibraryMeta(EMPTY);
    expect(JSON.parse(project.files["library.json"]!.text)).toEqual(EMPTY);
  });
});

describe("pending-notes.json", () => {
  it("absent means none", async () => {
    mountProject(dir());
    await expect(loadPendingNotes()).resolves.toEqual({});
  });

  it("unreadable rejects, so a save for one exhibit cannot drop every other exhibit's notes", async () => {
    const file: FakeFile = { text: '{"other":[]}', readFault: fault() };
    mountProject(dir({ files: { "pending-notes.json": file } }));
    await expect(loadPendingNotes()).rejects.toThrow("the disk said no");
    await expect(savePendingNotes({})).rejects.toThrow("the disk said no");
    expect(file.text).toBe('{"other":[]}');
  });
});

describe("exhibitHasAnnotations", () => {
  const withAnnotations = (annotations: DirNode) => dir({ dirs: { exhibits: dir({ dirs: { ex: dir({ dirs: { annotations } }) } }) } });

  it("answers false when nothing is stored: no project, no exhibit, or an empty directory", async () => {
    mountProject(null);
    await expect(exhibitHasAnnotations("ex")).resolves.toBe(false);
    mountProject(dir());
    await expect(exhibitHasAnnotations("ex")).resolves.toBe(false);
    mountProject(withAnnotations(dir()));
    await expect(exhibitHasAnnotations("ex")).resolves.toBe(false);
  });

  it("answers true for stored notes", async () => {
    mountProject(withAnnotations(dir({ files: { "a.json": { text: "{}" } } })));
    await expect(exhibitHasAnnotations("ex")).resolves.toBe(true);
  });

  it("answers true when the directory cannot be read, because false lets boot clear it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mountProject(withAnnotations(dir({ openFault: fault() })));
    await expect(exhibitHasAnnotations("ex")).resolves.toBe(true);
  });
});

// A folder save deletes the folder's section history when there is none here, so "none" must be certain.
describe("an exhibit's section history", () => {
  it("absent means none", async () => {
    mountProject(dir());
    await expect(openExhibitStructureDirIfExists("a")).resolves.toBeNull();
  });
  it("a directory that cannot be opened is an error, not absence", async () => {
    mountProject(dir({ dirs: { exhibits: dir({ dirs: { a: dir({ dirs: { structure: dir({ openFault: fault() }) } }) } }) } }));
    await expect(openExhibitStructureDirIfExists("a")).rejects.toThrow("the disk said no");
  });
  it("no store at all is an error too: nobody looked", async () => {
    vi.stubGlobal("navigator", {});
    await expect(openExhibitStructureDirIfExists("a")).rejects.toThrow();
  });
});
