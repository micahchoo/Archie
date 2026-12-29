# Archie Studio desktop shell

The Tauri v2 shell packages Studio and Viewer in a native window. Studio keeps
its working library in a resident filesystem folder. The shell also supplies
native dialogs, GitHub sign-in, deployment, and video conversion.

## Run and build

A local build needs the Rust toolchain and platform webview dependencies.
The repository supplies the Tauri CLI, JavaScript dependencies, and bundle icons.
The [desktop workflow](../.github/workflows/desktop.yml) records the build prerequisites.

From the repository root, run:

```bash
pnpm tauri dev      # Studio at http://localhost:5174/studio/
pnpm tauri build    # packaged application
```

The development command starts Vite through `beforeDevCommand`.
`scripts/build-tauri-frontend.sh` builds the packaged frontend into `src-tauri/frontend/`.
Studio occupies `/` with relative asset URLs. Viewer occupies `/viewer/`.
The native **View** menu switches between them in the packaged app.

## Entry points

| File | Role |
|------|------|
| `tauri.conf.json` | Build commands, window, CSP, and asset protocol scope |
| `src/lib.rs` | Plugins, command registration, native menu, and single-instance guard |
| `src/github/device_flow.rs` | GitHub device-code authorization |
| `src/github/keyring.rs` | Token persistence in the OS keyring |
| `src/github/pack_push.rs` | Site deployment through a `git2` pack push |
| `src/github/last_publish.rs` | The last publish, remembered so that a republish does not download the site |
| `src/media_plugin.rs` | Tells WebKitGTK about the plugin that plays `asset:` recordings |
| `src/film_poster.rs` | Takes the poster of a stored film with ffmpeg; Studio uses it on Linux |
| `src/video.rs` | Native encoder probe and video conversion |
| `../packages/render-core/src/fs/desktop.ts` | Tauri bridge for the shared filesystem interface, and the place of the library |
| `../apps/studio/src/resident-store.ts` | Desktop working library location |
| `../packages/render-core/src/fs/tauri.ts` | Filesystem backend and contained writes |

The GitHub flow retains the token in the OS keyring. If the keyring is unavailable,
Studio reports that it cannot keep the session signed in. The advanced personal
access token flow has a separate, temporary token lifecycle.

Pictures, audio and video use the asset protocol. `convertFileSrc` supplies URLs that
the webview reads from disk. The asset scope covers `$APPDATA/**` and `$HOME/**`.
On Linux, audio and video also need a GStreamer plugin, which only the Flatpak carries
([ADR-0035](../docs/adr/0035-a-plugin-plays-recordings-on-linux.md)). It reads the file itself, without
the scope. In any other Linux build recordings do not play, and Studio says so. To try it in a local build, put the file
that the Flatpak manifest names at `target/lib/archie/gstreamer-1.0/libgsttauriasset.so`. The video bridge stages temporary files under `$APPDATA`.

[Delivery capabilities](../docs/CAPABILITIES.md) describes the desktop contract.
[Testing](../docs/TESTING.md) distinguishes compilation, packaged launch,
and complete save/open/publish checks.
