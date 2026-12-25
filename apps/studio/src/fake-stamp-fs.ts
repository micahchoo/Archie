import { MIRROR_STAMP_FILE } from "./mirror-stamp.js";

/** Test fake: a minimal in-memory Filesystem that actually STORES root files, so the generation stamp
 *  (.archie-mirror.json) round-trips and a test can simulate an EXTERNAL writer changing the token. */
export function makeStampFs() {
  const files = new Map<string, string>();
  const root = {
    async getFile(name: string, opts?: { create?: boolean }) {
      if (!files.has(name) && !opts?.create) throw new Error("ENOENT");
      return {
        async readable() { return new TextEncoder().encode(files.get(name) ?? "").buffer; },
        async writable() { let buf = ""; return { async write(d: string) { buf += d; }, async close() { files.set(name, buf); } }; },
        async getFile() { return new File([files.get(name) ?? ""], name); },
      };
    },
    async getDirectory() { return root; },
    async remove() {},
    async *entries() {},
  };
  const fs = { root: async () => root } as never;
  return {
    fs,
    /** Simulate a second Archie window / sync tool writing a DIFFERENT token into the folder. */
    externalWrite(token = "external-writer-token") { files.set(MIRROR_STAMP_FILE, JSON.stringify({ v: 1, token })); },
    /** Corrupt the stamp file (unreadable) — the guard must treat this as "can't verify", not "changed". */
    corruptStamp() { files.set(MIRROR_STAMP_FILE, "not-json"); },
    currentToken() {
      const raw = files.get(MIRROR_STAMP_FILE);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { token: string }; // our own stamp shape, written by writeMirrorToken
      return parsed.token;
    },
  };
}
