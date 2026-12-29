// What Studio uses of mediabunny. A bundler that sees `import("mediabunny")` keeps the whole package; from this file it
// keeps what is named here, and leaves out the formats that Studio does not read or write.
import { MATROSKA, MP4, MPEG_TS, OGG, QTFF, WEBM } from "mediabunny";

/** What a video can be in. Of mediabunny's ALL_FORMATS, HLS is not here: it is a list of addresses of other files, and an
 *  item is one file. WAVE, FLAC, MP3 and ADTS hold only sound, and Studio converts no sound. */
export const VIDEO_FORMATS = [MP4, QTFF, MATROSKA, WEBM, OGG, MPEG_TS];
export {
  BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, WebMOutputFormat,
  canEncodeAudio, canEncodeVideo,
} from "mediabunny";
