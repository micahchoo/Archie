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
  a canvas. (Tried in the app: the canvas gave the pixels.)
- It cannot read a file that is no recording this way. But `fetch` of an `asset:` address already reads every file in the home
  folder, hidden ones aside, so little is new: hidden folders, and other disks where the app may read them.
- There is no cheap bound. The plugin has no setting for a folder, and the CSP cannot name one that differs by person.
  What keeps scripts out is `script-src` (`.claude/rules/tauri-csp.md`).

## Limits

The publish preview holds the finished site in memory and plays it from `blob:` addresses. On Linux that is not reliable: a film
of 121 MB opened most times, but now and then it did not load. A larger one can fail each time.

## When it can go

Tauri 2.13.0 finds the plugin by itself and sets both variables. After an upgrade `media_plugin.rs` can go. A `.deb`, an
`.rpm` and an AppImage then get the plugin from Tauri's bundler (the AppImage with `bundleMediaFramework`). The Flatpak must
still install the file, in the folder where Tauri looks.

## Prior art

- [Tauri issue 3725](https://github.com/tauri-apps/tauri/issues/3725), open from 2022 to 2026, and
  [pull request 15965](https://github.com/tauri-apps/tauri/pull/15965), which mended it.
- [tauri-gstreamer-plugin](https://github.com/tauri-apps/tauri-gstreamer-plugin) 0.0.2, MIT or Apache-2.0. Archie takes it
  under MIT, and the Flatpak carries the text of that licence.
