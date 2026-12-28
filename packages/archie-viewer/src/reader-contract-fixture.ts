/** Published bytes for reader contract tests: base and Reading-only notes, AV, and remote resources. */
import {
  MemoryFilesystem, publishLibrary, appendNew, asClientId, asLibraryId, asExhibitId, asObjectId,
  type AnnotationLog, type Library,
} from "@render/core";

export async function readerContractFixture() {
  // A real one-second WAV gives browser metadata/paused assertions a decodable source.
  const wav = new Uint8Array(8044);
  const header = new DataView(wav.buffer);
  for (const [offset, text] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    [...text].forEach((char, i) => { wav[offset + i] = char.charCodeAt(0); });
  }
  header.setUint32(4, 8036, true); header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, 8000, true); header.setUint32(28, 8000, true);
  header.setUint16(32, 1, true); header.setUint16(34, 8, true); header.setUint32(40, 8000, true);
  wav.fill(128, 44);
  const audioSource = `data:audio/wav;base64,${btoa(String.fromCharCode(...wav))}`;
  const baseUrl = "https://library.test/";
  const canvas = `${baseUrl}contracts/canvas/audio`;
  let log: AnnotationLog = [];
  const add = (value: string, reading?: string, target: unknown = canvas) => {
    const result = appendNew(log, {
      target: target as string, body: { type: "TextualBody", purpose: "commenting", value },
      lastEditor: asClientId("author"), modifiedAt: "2026-09-05", now: log.length + 1,
      ...(reading ? { reading } : {}),
    });
    log = result.log;
    return result.record.logicalId;
  };
  const wholeId = add("Whole recording context");
  const readingId = add("Exclusive cipher zebra interpretation", "cipher");
  const mediaId = add('Remote media ![Photo](https://tracker.test/note.png)\n\n<video src="https://tracker.test/note.mp4" poster="https://tracker.test/poster.png"></video>\n\n<audio src="https://tracker.test/note.wav"></audio>\n\n<img src="https://tracker.test/raw.png" srcset="https://tracker.test/large.png 2x">');
  // The second exhibit is about remote items whose server is slow, or never answers.
  const at = (object: string, value: string) => ({
    type: "SpecificResource", source: `${baseUrl}slow/canvas/${object}`,
    selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value },
  });
  const nearId = add("Near corner note", undefined, at("plate", "xywh=100,100,100,80"));
  const farId = add("Far corner note", undefined, at("plate", "xywh=800,620,100,80"));
  const layerId = add("Note of the layer", "layer", at("plate", "xywh=450,360,100,80"));
  const earlyId = add("Early moment", undefined, at("tape", "t=10,12"));
  const lateId = add("Late moment", undefined, at("tape", "t=40,42"));
  // The third exhibit has more notes than its list can show at once.
  const longIds = Array.from({ length: 24 }, (_, i) => add(`Folio line ${i + 1}`, undefined, {
    type: "SpecificResource", source: `${baseUrl}long/canvas/page`,
    selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: `xywh=${40 + (i % 6) * 160},${40 + Math.floor(i / 6) * 190},100,80` },
  }));
  const overleafId = add(`Overleaf line, ${"with more words than its row can show ".repeat(6)}`, undefined, {
    type: "SpecificResource", source: `${baseUrl}long/canvas/overleaf`,
    selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: "xywh=450,360,100,80" },
  });
  // On an item that no section shows.
  const besideId = add("Beside the story", undefined, `${baseUrl}contracts/canvas/other`);
  const library: Library = {
    id: asLibraryId("contracts"), title: "Reader contracts",
    exhibits: [{
      id: asExhibitId("contracts"), slug: "contracts", title: "Contract exhibit",
      objects: [
        { id: asObjectId("audio"), label: "Audio", mediaType: "sound", source: audioSource, duration: 60 },
        { id: asObjectId("other"), label: "Other recording", mediaType: "sound", source: audioSource, duration: 60 },
        { id: asObjectId("image"), label: "Remote image", source: "https://tracker.test/image.jpg", thumbnail: "https://tracker.test/thumb.png" },
      ],
      readings: [{ id: "cipher", name: "Cipher", colour: "#336633" }],
      sections: [{ id: "opening", objectId: asObjectId("audio"), title: "Opening", prose: "Narrative ![Remote](https://tracker.test/prose.png)" }],
    }, {
      id: asExhibitId("slow"), slug: "slow", title: "Slow exhibit",
      objects: [
        { id: asObjectId("plate"), label: "Plate", source: "https://tracker.test/plate.svg" },
        { id: asObjectId("tape"), label: "Tape", mediaType: "sound", source: "https://tracker.test/tape.wav", duration: 60 },
      ],
      readings: [{ id: "layer", name: "Layer", colour: "#336633" }],
      sections: [
        { id: "near", objectId: asObjectId("plate"), title: "Near", prose: "The near corner.", start: "xywh=100,100,100,80" },
        { id: "far", objectId: asObjectId("plate"), title: "Far", prose: "The far corner.", start: "xywh=800,620,100,80" },
        { id: "spoken", objectId: asObjectId("tape"), title: "Spoken", prose: "The same, read aloud." },
      ],
    }, {
      id: asExhibitId("long"), slug: "long", title: "Long exhibit",
      objects: [
        { id: asObjectId("page"), label: "Page", source: "https://tracker.test/plate.svg" },
        { id: asObjectId("overleaf"), label: "Overleaf", source: "https://tracker.test/plate.svg" },
        { id: asObjectId("tiled"), label: "Tiled", source: "https://tracker.test/tiled/info.json" },
      ],
    }],
  };
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, library, () => log, { baseUrl });
  const root = await fs.root();
  const galleryFile = await root.getFile("exhibits.json");
  const gallery = JSON.parse(new TextDecoder().decode(await galleryFile.readable()));
  gallery.exhibits[0].cover = "https://tracker.test/cover.png";
  const writer = await galleryFile.writable();
  await writer.write(JSON.stringify(gallery));
  await writer.close();
  return { fs, wholeId, readingId, mediaId, nearId, farId, layerId, earlyId, lateId, longIds, overleafId, besideId };
}

/** Pictures on the image server `at`, each with one note. `odd` says another size than its server does. */
export async function picturesFixture(at: string) {
  const baseUrl = "https://library.test/";
  const note = (item: string, xywh: string) => {
    const { log, record } = appendNew(notes, {
      target: { type: "SpecificResource", source: `${baseUrl}pictures/canvas/${item}`, selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: `xywh=${xywh}` } } as never,
      body: { type: "TextualBody", purpose: "commenting", value: `Note on ${item}` },
      lastEditor: asClientId("author"), modifiedAt: "2026-12-28", now: notes.length + 1,
    });
    notes = log;
    return record.logicalId;
  };
  let notes: AnnotationLog = [];
  const iiif = (id: string, width: number, height: number) => ({ id: asObjectId(id), label: id, source: `${at}/${id}/info.json`, width, height });
  const ids = { wide: note("wide", "600,300,240,240"), tall: note("tall", "200,600,240,240"), own: note("own", "600,300,240,240"), odd: note("odd", "600,300,240,240") };
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, {
    id: asLibraryId("pictures"), title: "Pictures",
    exhibits: [{
      id: asExhibitId("pictures"), slug: "pictures", title: "Pictures",
      objects: [
        iiif("wide", 2400, 1200), iiif("tall", 800, 2400),
        { id: asObjectId("own"), label: "own", source: `${at}/own.svg`, thumbnail: `${at}/assets-thumb/own.svg`, width: 2400, height: 1200 },
        iiif("odd", 1200, 900),
        { id: asObjectId("map"), label: "map", source: `${at}/map/{z}/{x}/{y}.png`, width: 256, height: 256, tileSource: { kind: "xyz", template: `${at}/map/{z}/{x}/{y}.png`, minZoom: 0, maxZoom: 2, attribution: "" } as never },
      ],
    }],
  }, () => notes, { baseUrl });
  return { fs, ...ids };
}
