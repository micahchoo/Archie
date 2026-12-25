// The commit discipline the Tauri and Node backends share, over an in-memory path store so a write can
// fail at a chosen step. The round trips on a real disk are in tauri.test.ts and node.conformance.test.ts.
import { describe, it, expect } from "vitest";
import { atomicWritable, type AtomicWriteIo } from "./atomic-writable.js";

const text = (b: Uint8Array | undefined): string | undefined => (b ? new TextDecoder().decode(b) : undefined);

/** Path store. `maxWrite` caps each handle write, as POSIX allows; `fail` names the step that throws. */
function store(opts: { maxWrite?: number; fail?: "write" | "writeFile" | "rename" } = {}) {
  const files = new Map<string, Uint8Array>([["/lib/m.json", new TextEncoder().encode("old")]]);
  const io: AtomicWriteIo = {
    async open(path) {
      files.set(path, new Uint8Array(0));
      return {
        async write(data) {
          const n = Math.min(data.byteLength, opts.maxWrite ?? Infinity);
          files.set(path, new Uint8Array([...files.get(path)!, ...data.subarray(0, n)]));
          if (opts.fail === "write") throw new Error("disk full");
          return n;
        },
        async close() {},
      };
    },
    async writeFile(path, data) {
      files.set(path, data.slice());
      if (opts.fail === "writeFile") throw new Error("disk full");
    },
    async rename(from, to) {
      if (opts.fail === "rename") throw new Error("denied");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    async remove(path) {
      if (!files.delete(path)) throw new Error(`no such file: ${path}`);
    },
  };
  return { files, io };
}

describe("atomicWritable", () => {
  it("leaves the destination untouched until close()", async () => {
    const { files, io } = store();
    const w = atomicWritable("/lib/m.json", io);
    await w.write(new Blob(["new"]));
    expect(text(files.get("/lib/m.json"))).toBe("old");
    await w.close();
    expect(text(files.get("/lib/m.json"))).toBe("new");
    expect([...files.keys()]).toEqual(["/lib/m.json"]);
  });

  it("keeps the order of mixed string, Blob and ArrayBuffer writes, through short writes", async () => {
    const { files, io } = store({ maxWrite: 2 });
    const w = atomicWritable("/lib/m.json", io);
    await w.write("first,");
    await w.write(new Blob(["second,"]));
    await w.write(new TextEncoder().encode("third").buffer);
    await w.close();
    expect(text(files.get("/lib/m.json"))).toBe("first,second,third");
  });

  it("a stream that fails part-way keeps the old file and removes the temp", async () => {
    const { files, io } = store({ fail: "write" });
    const w = atomicWritable("/lib/m.json", io);
    await expect(w.write(new Blob(["new"]))).rejects.toThrow("disk full");
    expect(text(files.get("/lib/m.json"))).toBe("old");
    expect([...files.keys()]).toEqual(["/lib/m.json"]);
  });

  it.each(["writeFile", "rename"] as const)("a failed %s on close() keeps the old file and removes the temp", async (fail) => {
    const { files, io } = store({ fail });
    const w = atomicWritable("/lib/m.json", io);
    await w.write("new");
    await expect(w.close()).rejects.toThrow();
    expect(text(files.get("/lib/m.json"))).toBe("old");
    expect([...files.keys()]).toEqual(["/lib/m.json"]);
  });

  it("two open writers of one path use separate temps", async () => {
    const { files, io } = store();
    const a = atomicWritable("/lib/m.json", io);
    const b = atomicWritable("/lib/m.json", io);
    await a.write(new Blob(["aaa"]));
    await b.write(new Blob(["b"]));
    await a.close();
    expect(text(files.get("/lib/m.json"))).toBe("aaa");
    await b.close();
    expect(text(files.get("/lib/m.json"))).toBe("b");
  });
});
