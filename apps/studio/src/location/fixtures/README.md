# Files that say where they were taken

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
| `geo.webm` | A Matroska tag, which Archie sees and does not take out |

To look at one: `exiftool -ee -G1 -a -s phone.jpg`.
