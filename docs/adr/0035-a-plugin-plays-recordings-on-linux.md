# ADR-0035 — On Linux a GStreamer plugin plays the sound and film of the desktop app

**Status:** accepted (2026-12-29).

## Context

A film that Archie stores did not play in the desktop app after a restart. WebKitGTK gives a recording to GStreamer, and
GStreamer does not know the scheme `asset:`, although `fetch` and `<img>` read it. Archie said that the file was damaged.
It was whole.

## Decision

The Flatpak carries `libgsttauriasset.so`, the plugin that Tauri made for this. `src-tauri/src/media_plugin.rs` tells
GStreamer where it is, and puts `asset` on WebKit's list of schemes. If the plugin is not there, it sets nothing: a build from
source, a `.deb`, an `.rpm` and an AppImage start as before. Recordings do not play in them, and Studio says that the file is
still in the library.

The manifest takes the official file by its SHA-256. Tauri's own bundler carries the same bytes. A build from source would be
better to check, but this manifest compiles nothing, the GNOME SDK has no Rust, and the plugin needs 90 packages.

## Why not another way

Measured with a film of 8 Mbit/s, mostly one run each. Memory is that of all processes together.

| Film | `blob:` | HTTP on 127.0.0.1 | plugin |
|---|---|---|---|
| 121 MB | 2 s, 1.1 to 1.4 GB | 0.9 s, 0.5 GB | 1.1 s, 0.4 GB |
| 516 MB | 5 to 35 s, 3 to 4 GB; 1 of 4 failed | 0.9 to 1.5 s, 0.5 GB | 1.4 s, 0.4 GB |
| 1 GB | no picture in 120 s | 1.0 s, 0.5 GB | 1.1 s, 0.4 GB |
| 2.5 GB | failed | 0.9 s, 0.5 GB | 1.2 s, 0.4 GB |

A local server is as fast, but it opens a port to every program and website of the computer, and needs a secret for each file.

## What a page can reach with it

The plugin opens the path that it gets. It does not look at the asset scope, and it follows links and `..`.

- A script in a page of the app can play any recording that the app may read, learn its length, and copy its pictures through
  a canvas. (With the drawing of WebKitGTK 2.54 in the GNOME 49 runtime the canvas got noise. With software drawing it got the
  pixels.)
- It cannot read a file that is no recording this way. But `fetch` of an `asset:` address already reads every file in the home
  folder, hidden ones aside, so little is new: hidden folders, and other disks where the app may read them.
- There is no cheap bound. The plugin has no setting for a folder, and the CSP cannot name one that differs by person.
  What keeps scripts out is `script-src` (`.claude/rules/tauri-csp.md`).

## The poster of a film

A canvas must not make it on Linux: the noise may be memory that nobody filled, and a poster is published. So
`src-tauri/src/film_poster.rs` takes one frame of the stored file with ffmpeg, which the runtime has. A film is data from
outside, so ffmpeg opens only that file, and no kind that names other files, such as a playlist. It is stopped after ten seconds.
If it finds nothing, the film has no poster. `WEBKIT_DISABLE_DMABUF_RENDERER=1` also mends the canvas, but it slows the
drawing of the whole app. On macOS and Windows the canvas stays.

## Limits

The publish preview played each film from a copy in memory. On Linux a film of 121 MB then did not load now and then. Now a
stored film plays there from its `asset:` address too, when the publish sends it as it is. The site that is sent never has such
an address. A film that Web quality converts is still a `blob:` in memory. It is much smaller, at about 2 Mbit/s, and the publish
takes it over.

An app without the plugin does not play a stored film in the preview, as in the editor.

## When it can go

Tauri 2.13.0 finds the plugin by itself and sets both variables. After an upgrade `media_plugin.rs` can go. A `.deb`, an
`.rpm` and an AppImage then get the plugin from Tauri's bundler (the AppImage with `bundleMediaFramework`). The Flatpak must
still install the file, in the folder where Tauri looks.

## Prior art

- ffmpeg's documentation of `protocol_whitelist` and `format_whitelist`, and `video.rs`, which already runs ffmpeg without a shell.
- [Tauri issue 3725](https://github.com/tauri-apps/tauri/issues/3725), open from 2022 to 2026, and
  [pull request 15965](https://github.com/tauri-apps/tauri/pull/15965), which mended it.
- [tauri-gstreamer-plugin](https://github.com/tauri-apps/tauri-gstreamer-plugin) 0.0.2, MIT or Apache-2.0. Archie takes it
  under MIT, and the Flatpak carries the text of that licence.
