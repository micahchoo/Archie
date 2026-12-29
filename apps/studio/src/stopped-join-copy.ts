// A library as a file, when a start cannot end a join (stopped-join.ts). The stored one can have the half of it, and
// `joining.json` has the rest, so the file is the joined library, whole. It reads only.
import { ZipFilesystem, asClientId, asExhibitId, isNotFound, forDisk, publishLibrary, workingToLibrary, type FsDirectory, type FsFile } from "@render/core";
import { readRecord } from "./act-record.js";
import { placeOf } from "./media-files.js";
import { zipNameFor } from "./binding.js";
import { openStreamingZipSave, saveZipToDisk, supportsStreamingZipSave } from "./zip-save.js";
import { readSide, type Joining } from "./join-store.js";
import { residentProjectDir } from "./resident-store.js";
import { JOINING_FILE } from "./stopped-join.js";
import { catchUp } from "./structure-reconcile.js";
import { readLibraryText, type LibraryMeta } from "./store.js";

/** `dir` as it is with these files over it. Null: it is not there. */
export function over(dir: FsDirectory | null, files: ReadonlyMap<string, string | null>, at = ""): FsDirectory {
  const absent = (name: string) => new DOMException(`no such file or directory: ${at}${name}`, "NotFoundError");
  const orNull = <T>(found: Promise<T> | undefined) => found?.catch((e: unknown) => { if (isNotFound(e)) return null; throw e; }) ?? null;
  const no = () => Promise.reject(new Error("this copy is only read"));
  return {
    async getDirectory(name) {
      const under = await orNull(dir?.getDirectory(name)), path = `${at}${name}/`;
      if (!under && ![...files].some(([p, text]) => text !== null && p.startsWith(path))) throw absent(name);
      return over(under, files, path);
    },
    async getFile(name): Promise<FsFile> {
      const text = files.get(at + name);
      if (text === null) throw absent(name);
      if (text === undefined) { if (!dir) throw absent(name); return dir.getFile(name); }
      const file = new File([text], name);
      return { readable: () => file.arrayBuffer(), getFile: async () => file, size: async () => file.size, writable: no };
    },
    remove: no,
    async *entries() {
      const seen = new Set<string>();
      if (dir) for await (const e of dir.entries()) { seen.add(e.name); if (files.get(at + e.name) !== null) yield e; }
      for (const [path, text] of files) {
        if (text === null || !path.startsWith(at)) continue;
        const [name, ...rest] = path.slice(at.length).split("/");
        if (!seen.has(name!)) { seen.add(name!); yield { name: name!, kind: rest.length > 0 ? "directory" as const : "file" as const }; }
      }
    },
  };
}

/** Resolves to the name of the file, or null: the person closed the picker. */
export async function saveStoppedJoin(): Promise<string | null> {
  const stored = await residentProjectDir(false);
  if (!stored) throw new Error("there is no store");
  const joining = await readRecord<Joining>(stored, JOINING_FILE), whole = joining !== null && joining !== "torn";
  const project = whole ? over(stored, new Map(Object.entries(joining.pages))) : stored;
  const meta = whole ? joining.library : JSON.parse((await readLibraryText(stored))!) as LibraryMeta, name = zipNameFor(meta.title || "My library");
  const target = supportsStreamingZipSave() ? await openStreamingZipSave(name) : null; // first: the picker needs the click
  if (!target && supportsStreamingZipSave()) return null;
  try {
    const { logs, sections } = await readSide(project, meta), slugOf = new Map<string, string>(meta.exhibits.map((e) => [e.id, e.slug]));
    const file = (dir: string) => async (slug: string, name: string): Promise<File | null> => {
      try { const at = await placeOf(project, `exhibits/${slug}/${dir}/${name}`); return await (await at.dir.getFile(at.name)).getFile(); } catch (e) { if (isNotFound(e)) return null; throw e; }
    };
    const zip = target ? null : new ZipFilesystem();
    const [library, opts] = forDisk(workingToLibrary(meta), {
      baseUrl: "", getAsset: file("assets"), getThumbnail: file("assets-thumb"), getOriginal: file("assets-original"), getStructure: async (id, slug) => {
        const e = meta.exhibits.find((x) => x.slug === slug), log = sections[slug];
        return e && log ? catchUp(log, asExhibitId(id), e.sections ?? [], { lastEditor: asClientId("unknown"), from: e.sectionsFrom }) : log ?? null;
      },
    });
    await publishLibrary(target?.fs ?? zip!, library, (id) => logs[slugOf.get(id)!] ?? [], opts);
    if (zip) return (await saveZipToDisk(zip, name)).name;
    await target!.finish();
    return target!.name;
  } catch (e) {
    await target?.abort();
    throw e;
  }
}
