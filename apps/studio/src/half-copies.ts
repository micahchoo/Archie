// Half a copy of a media file. The desktop app writes a file under another name and renames it when it is whole
// (atomic-writable.ts), so an app that is killed in a long film leaves that other name for ever. Prior art: storing.ts, which
// removes at a start what the last page stored for no item.
import { isLeftOver, type FsDirectory } from "@render/core";
import { OURS } from "./dropped-media.js";
import { noEditDir, residentProjectDir } from "./resident-store.js";

/** Remove them from the media folders of the open library. A copy that is being written now stays, and so does a file whose
 *  name does not begin with the id of an item: somebody else put it there. */
export async function removeHalfCopies(of?: FsDirectory): Promise<void> {
  const own = of ?? await residentProjectDir();
  if (!own) return;
  const library = noEditDir(own); // it changes nothing that the person made
  const inside = async (dir: FsDirectory, kind: "file" | "directory") => { const names: string[] = []; for await (const e of dir.entries()) if (e.kind === kind) names.push(e.name); return names; };
  if (!(await inside(library, "directory")).includes("exhibits")) return;
  const exhibits = await library.getDirectory("exhibits");
  for (const slug of await inside(exhibits, "directory")) {
    const exhibit = await exhibits.getDirectory(slug);
    for (const name of (await inside(exhibit, "directory")).filter((it) => it.startsWith("assets"))) {
      const media = await exhibit.getDirectory(name);
      for (const file of (await inside(media, "file")).filter((it) => isLeftOver(it) && OURS.test(it))) await media.remove(file);
    }
  }
}
