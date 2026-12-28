// What a copy for other people keeps of the data around a picture, a film or a recording.
//
// It loses what tells who owns the camera or the computer, which device it was, how to reach a person at home,
// where the file lay and how it was made: nobody chose to send that. It keeps what serves the picture and its
// rights: orientation, colour, title, caption, date, camera model, creator, credit, copyright and licence.
// Prior art: Wikimedia's thumbnails keep Artist, Copyright and ImageDescription (EXIF_FIELDS_TO_KEEP in
// operations-software-thumbor-plugins); Mastodon keeps the colour profile only (lib/paperclip/vips_lazy_thumbnail.rb).
// The numbers and names of the tags are those of ExifTool's tag tables.
//
// Contact details that belong to the rights: the web address of the creator or licensor stays, because it is public
// by its nature and is how a reader asks for permission. E-mail, telephone and street address go: programs write
// them into every photo from a template, and a website is read by machines that collect them.

// — Names in XMP, which has a prefix for each family of names —

const PLACE = "gps\\w*|location(?:shown|created)?|latitude|longitude|altitude";
/** The second group also exists with other meanings, so those need a prefix. */
const PLACE_NAME = new RegExp(`^(?:(?:(?!xmlns:)[\\w.-]+:)?(?:${PLACE}|location_\\w+)|(?!xmlns:)[\\w.-]+:(?:city|state|country|countrycode|sublocation|provincestate|shotlocation|absolutealtitude|relativealtitude))$`, "i");

const SERIAL = "\\w*serial(?:no|num|number)?|(?:camera)?ownername";
const PERSONAL = [
  "ci(?:adr|email|tel)\\w*", "licensor(?:email|telephone\\d?|streetaddress|extendedaddress|city|region|postalcode|country)", "e-?mail\\w*", "(?:tele)?phone\\w*",
  "\\w*history", "documentancestors", "textlayers", "captionwriter", "hostcomputer", "imageeditor", "imageuniqueid",
  "(?:user|log|xp|winxp-)?comments?", "\\w*makernotes?", "shot_log_data", "thumbnails",
  "(?:original|raw|originalraw|export-)?filename", "filepath", "documentname", "docname", "absref", "relatedsoundfile", "windowsatom", "macatom", "projectref",
  "personinimage\\w*", "regioninfo", "regions",
].join("|");
/** Whole families: a document's history and its sources, faces with names, small pictures, and the picture from
 *  before a phone blurred it. Content Credentials, which an SVG holds as text. */
const FAMILY = "xmpmm|stevt|stref|mwg-rs|mp|mpri|mpreg|xmpgimg|gimage|c2pa";
const PERSONAL_NAME = new RegExp(`^(?:(?:(?!xmlns:)[\\w.-]+:)?(?:${SERIAL})|(?!xmlns:)[\\w.-]+:(?:${PERSONAL})|(?:${FAMILY}):[\\w.-]+)$`, "i");
export const isPrivateName = (name: string): boolean => PLACE_NAME.test(name) || PERSONAL_NAME.test(name);

/** Private names in XMP that the walk did not take. */
export const LEFT_OVER = new RegExp(`(?:\\bgps\\w*|:(?:city|state|country(?:code)?|provincestate|(?:sub|shot)?location\\w*)|\\b(?:${SERIAL})|:(?:filepath|ciemail\\w*|citel\\w*))\\s*[=>]|<\\0`, "i");

// — Names in lists that anybody can add to: PNG, Matroska, Vorbis, APE, ID3 and QuickTime keys. An unknown name goes. —

const STAYS = new Set(`title subtitle artist artists albumartist performer author creator byline composer lyricist writer arranger
  conductor director producer publisher organization copyright license licence rights usageterms credit source
  description caption headline synopsis summary lyrics keywords subject genre mood album track tracknumber tracktotal
  totaltracks disc discnumber disctotal totaldiscs partnumber compilation bpm initialkey isrc language
  date year datetaken daterecorded datereleased dateencoded releasedate creationdate creationtime createdate datetime
  datetimeoriginal datetimedigitized make model manufacturer lensmodel software encoder encodersettings encodingtool
  duration bps numberofframes numberofbytes itunsmpb itunnorm majorbrand minorversion compatiblebrands handlername
  fps version warning disclaimer`.split(/\s+/));

export function staysByName(name: string): boolean {
  const full = name.trim().toLowerCase();
  if (/location|gps|latitude|longitude/.test(full) || isPrivateName(full)) return false;
  const last = full.replace(/^.*[.:/]/, "").replace(/[\s_-]/g, "");
  // ImageMagick writes EXIF as `exif:…`, and its own numbers and dates.
  return STAYS.has(last) || /^(?:exif|tiff|icc|png|date):/.test(full) || /^(?:replaygain|_?statistics)/.test(full);
}

// — EXIF and TIFF tags —

/** Text and raw bytes stay only when they are named here. Numbers stay: they say how the picture was taken. */
const EXIF_TEXT = new Set([
  0x0001, 0x0002, 0x1000, // interoperability
  0x000b, 0x010e, 0x010f, 0x0110, 0x0131, 0x0132, 0x013b, 0x8298, // software, caption, make, model, date, artist, copyright
  0x014d, 0x015b, 0x8773, 0x87b1, 0xa481, 0xc4a5, // inks, JPEG tables, colour profile, map projection, no-data value, print matching
  0x02bc, 0x83bb, 0x8649, // XMP, IPTC and Photoshop: each is cleaned for itself
  0x828e, 0x8824, 0x8828, 0x9216, 0x9000, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9101, 0x9290, 0x9291, 0x9292,
  0xa000, 0xa20c, 0xa300, 0xa301, 0xa302, 0xa433, 0xa434, 0xa436, 0xa437, 0xa439, 0xa43a, 0xa43b, 0xa43c, 0xa462,
  0x9c9b, 0x9c9d, 0x9c9e, 0x9c9f, // Windows: title, author, keywords, subject
]);
/** In the range of DNG most raw bytes are needed to see the picture. These are not: serial number, private data, ids,
 *  the name and the bytes of the first raw file, and the name of a child or a pet. */
const DNG_PRIVATE = new Set([0xc62f, 0xc634, 0xc65d, 0xc68b, 0xc68c, 0xc6d2, 0xc6d3]);
const NUMBER_TYPES = new Set([3, 4, 5, 8, 9, 10, 11, 12, 13, 16, 17, 18]);
export const exifTagStays = (tag: number, type: number): boolean =>
  tag >= 0xc612 && tag <= 0xcd48 ? !DNG_PRIVATE.has(tag) : NUMBER_TYPES.has(type) || EXIF_TEXT.has(tag);

// — IPTC and Photoshop —

/** Places: content location code and name, city, sublocation, state, country code and country. Persons: contact and
 *  caption writer. Then small pictures, and what programs keep for themselves: settings, notes and history. */
export const IPTC_PRIVATE = new Set([26, 27, 90, 92, 95, 100, 101, 118, 122, 200, 201, 202, 221, 225, 230, 231, 232]);
/** Resolution, IPTC, copyright mark and address, colour profile, EXIF, XMP and the IPTC checksum. The rest is the state of the
 *  editor: small pictures, printer names, layers. */
export const PHOTOSHOP_STAYS = new Set([0x03ed, 0x0404, 0x040a, 0x040b, 0x040f, 0x0422, 0x0424, 0x0425]);

// — Parts of a picture file. A part that is not named here goes, whatever is in it. —

/** The parts of a JPEG that a reader needs, by marker and first letters: what libjpeg-turbo (jdmarker.c), Chromium and
 *  Skia (SkJpegMetadataDecoderImpl.cpp), libultrahdr (jpegdecoderhelper.cpp) and Apple's HDR photos read. EXIF, XMP,
 *  Photoshop, MPF, JFIF and JUMBF are cleaned for themselves in metadata.ts. */
export const JPEG_PART: readonly (readonly [marker: number, id: RegExp])[] = [
  [0xe0, /^AVI1/], // the fields of a film picture
  [0xe2, /^ICC_PROFILE\0/],
  [0xe2, /^urn:(?:iso:std:iso:ts:21496:|com:apple:photo:)/], // the brightness map of an HDR photo
  [0xea, /^AROT\0\0/], // the brightness curve of an HDR photo: numbers
  [0xeb, /^HDR_RI /], // JPEG-HDR
  [0xee, /^Adobe/], // how the colours are coded
];
/** A heat camera keeps its measurement in parts of its own, with its serial number between the numbers. Without them
 *  the photo is only a picture of a measurement, so they stay and the author is told. FLIR, Parrot, InfiRay and DJI. */
export const MEASUREMENT = /^(?:FLIR\0|PARROT\0|DTAT\0\0|[^]{4}IJPEG\0|\xaa\x55\x12\x06|(?:[^]{32})?[^]{32}(?:\x2c\x01\x20\0|\xaa\x55\x38\0))/;

/** PNG names tell with a small second letter that a chunk is a program's own. These matter: the moving pictures of an
 *  APNG, the brightness map of an HDR picture, and ImageMagick's place, canvas and orientation. */
const PNG_OWN = /^(?:acTL|fcTL|fdAT|gmAP|gdAT|vpAg|caNv|orNT)$/;
/** Apple's list of positions (iDOT) goes too: a chunk that gets shorter makes it wrong, and it only saves time. */
export const pngChunkStays = (type: string): boolean => type !== "iDOT" && (!/^[a-z][a-z]/.test(type) || PNG_OWN.test(type));

export const RIFF_PART = /^(?:VP8[ LX]|ALPH|ANIM|ANMF|ICCP|fmt |data|fact|cue |plst|smpl|inst|PEAK|LIST|bext|JUNK|PAD |FLLR)$/;
/** Applications in a GIF: how often it repeats, and its colours. */
export const GIF_PART = /^(?:NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)$/;

/** What Samsung's gallery needs to play a photo with a short video, and the time. Each has eight bytes in front.
 *  Its other notes hold the country, and the path of the file from before an edit. */
export const BEHIND_PICTURE = /[^]{8}(?:MotionPhoto_Data(?:mpv\d)?|Image_UTC_Data\d{1,16})|SEFH[^]{8,4096}?SEFT/g;
/** The front of a photo that has more pictures behind it, such as a second view or a brightness map. */
export const MORE_PICTURES = /MPF\0|Container:(?:Directory|Item)|hdrgm:/;

// — Fields with short codes —

/** User data and iTunes items of a film. */
export const FILM_FIELD = /^(?:\xa9(?:nam|ART|aut|cpy|day|des|mak|mod|swr|too|alb|gen|wrt|trk|dir|prd|prf|src|key|fmt|req|lyr|st3)|aART|titl|auth|perf|cprt|dscp|albm|gnre|yrrc|rtng|clsf|kywd|coll|tsel|name|kind|chpl|hnti|hinf|tagc|ludt|manu|modl|LOOP|SelO|AllF|WLOC|trkn|disk|tmpo|cpil|pgap|desc|ldes|sdes|covr|keyw|catg|stik|hdvd|so(?:nm|ar|aa|al|co))$/;
/** The INFO list of a WAV: title, artist, copyright, date, genre, keywords, subject, software, source, product, track, language. */
export const WAV_FIELD = /^(?:INAM|IART|ICOP|ICRD|IGNR|IKEY|ISBJ|ISFT|ISRC|IPRD|ITRK|IPRT|ILNG)$/;
/** ID3 frames of version 2.2 (three letters) and later. Not here: comments, private and owner frames, ids, the e-mail
 *  address of a rating, and text that names a file, an owner or who encoded it. TXXX, COMM and APIC are looked into. */
export const ID3_FRAME = /^(?:T(?!OWN|ENC$|OFN|RSO|RSN|XXX|EN$|OF$|XX$)[A-Z0-9]{2,3}|USLT|ULT|SYLT|SLT|MLLT|ETCO|SYTC|RVA[2D]?|EQU2|IPLS|IPL|CHAP|CTOC|MVNM|MVIN|WCOP|WCP|WOAR|WAR|WOAF|WAF|WOAS|WAS|WPUB|WPB|WCOM|WCM)$/;

/** Text that private data is written with. For data that Archie does not take apart, so it asks for enough letters that
 *  chance alone does not make them. */
const SIGNS = new RegExp([
  "GPS(?:Lat|Lon|Info|Pos|Coord|[59LU])", "GPS ?\\(", "gps_?[Ll](?:at|on)", "[Gg]eo_?[Ll]ocation", "location\\.ISO6709", "[Ll]atitude", "[-+]\\d{1,2}\\.\\d{3,}[-+]\\d{1,3}\\.\\d{3,}",
  "[Ss]erial ?(?:[Nn]o|[Nn]um|#)", "SERIAL", "[Oo]wner ?[Nn]ame", "[A-Z]:\\\\Users\\\\", "/Users/\\w", "/home/\\w", "file:///", "[\\w.+-]{3,}@[\\w-]{3,}\\.[a-z]{2,}",
].join("|"));
export const hasSigns = (text: string): boolean => SIGNS.test(text);
