# Files with private data

## `phone` and `geo`: where they were taken

Real files, made with ImageMagick 7, ffmpeg 8 and exiftool 13. Each one holds the same place, Berlin at
52.516275 N 13.377704 E, and the credit "Ada Example".

| File | Where the place is |
|---|---|
| `phone.jpg` | EXIF, XMP, IPTC, and the EXIF of the small preview inside the EXIF. Orientation 6 |
| `geo.png`, `geo.webp`, `geo.tif`, `geo.avif` | EXIF and XMP |
| `geo.gif` | XMP |
| `imagemagick.png` | `phone.jpg` after `magick phone.jpg imagemagick.png`: text fields and packed profiles |
| `geo.mov` | QuickTime `©xyz`, Apple `mdta` keys, XMP |
| `geo.mp4` | `loci` and an iTunes `©xyz` |
| `geo.webm` | A Matroska tag |

To look at one: `exiftool -ee -G1 -a -s phone.jpg`.

## `owner`: who made them, and with what

Made with ImageMagick 7, libwebp, libheif, ffmpeg 8, exiftool 13 and mutagen 1.47. Each value that must go has
`SECRET` in it, and each value that must stay has `KEEP`. The photos have EXIF, XMP and, for JPEG and TIFF, IPTC and
Photoshop data: owner, serial numbers, comments, contact details, file paths, histories, faces and small previews.
The recordings and films have a comment, an owner, an encoder's name, a file path, and a cover with an owner of its
own. The comment of `owner.ogg` is so long that it lies over several pages.
