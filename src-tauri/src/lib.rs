// The webview host. App behaviour lives in the Studio/Viewer bundles, driven through the standard
// fs + dialog plugins (see apps/studio/src/tauri-fs.ts → @render/core TauriFilesystem). The Rust side
// adds what the webview can't do itself: the github and video modules below, and a native menu to
// navigate between the two same-origin apps (Studio at /, Viewer at /viewer/), since there is no URL
// bar.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{MenuBuilder, SubmenuBuilder};
use tauri::Manager;

// GitHub publish handshake — device-flow sign-in + keyring token custody. See the github module;
// the token persists only in the OS keyring (Q-12) and the endpoints have no CORS, so the
// webview can't call them.
mod github;

// Native video transcode (Archie-7e6f) — the web quality tier's desktop encoder. WebKitGTK has no
// WebCodecs, so the webview cannot transcode video itself; this shells out to the runtime's ffmpeg.
// See video.rs for the measured GNOME 49 codec findings (H.264 needs the codecs-extra extension).
mod video;
mod film_poster;

#[cfg(target_os = "linux")]
mod media_plugin;

/// The page has stored what it had.
#[tauri::command]
fn close_now(window: tauri::WebviewWindow) {
    let _ = window.destroy();
}

pub fn run() {
    #[cfg(target_os = "linux")]
    media_plugin::announce();
    tauri::Builder::default()
        // Single-instance FIRST (the plugin requires it): a second launch of the app fires this
        // callback in the ALREADY-RUNNING process instead of standing up a second webview. We focus
        // the existing "main" window rather than open a second writer over the native library folder
        // (Archie-623e Phase 5 — the desktop analogue of OPFS's cross-tab navigator.locks serialization,
        // which does NOT cross OS processes). The on-disk generation-token guard
        // (apps/studio/src/resident-store.ts) is the defence-in-depth sibling of this.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            github::gh_device_start,
            github::gh_device_poll,
            github::gh_token_save,
            github::gh_token_load,
            github::gh_token_clear,
            github::gh_push_tree,
            video::video_probe_encoders,
            video::video_transcode,
            film_poster::film_poster,
            close_now,
        ])
        .setup(|app| {
            let file = SubmenuBuilder::new(app, "File");
            // The stock Quit does not exist on Linux (muda 0.19.3, items/predefined.rs), and File was empty there.
            #[cfg(target_os = "linux")]
            let file = file.text("quit", "Quit");
            #[cfg(not(target_os = "linux"))]
            let file = file.quit();
            let file = file.build()?;
            let view = SubmenuBuilder::new(app, "View")
                .text("nav_studio", "Studio")
                .text("nav_viewer", "Viewer")
                .separator()
                .text("reload", "Reload")
                .build()?;
            let menu = MenuBuilder::new(app).items(&[&file, &view]).build()?;
            app.set_menu(menu)?;
            Ok(())
        })
        // The web view sends its page no event at a close (WebKitGTK), so the last words typed were lost. Studio is asked
        // first, as for View > Viewer below, and closes the window itself (App.svelte, closeWindow). In the Viewer nobody
        // listens. A page that does not answer keeps nobody here: a second press closes at once, and so do five seconds.
        .on_window_event(|window, event| {
            static ASKED: AtomicBool = AtomicBool::new(false);
            let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
            let Some(page) = window.app_handle().get_webview_window(window.label()) else { return };
            if ASKED.swap(true, Ordering::SeqCst) || page.eval("window.dispatchEvent(new CustomEvent('archie:close', { cancelable: true })) && window.__TAURI_INTERNALS__.invoke('close_now')").is_err() {
                return;
            }
            api.prevent_close();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(5));
                let _ = page.destroy();
            });
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "quit" {
                // As the window's close button does, so that what runs at a close runs here too.
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.close();
                }
                return;
            }
            // Same-origin navigation within the single "main" webview. location.replace keeps the
            // history clean; both pages read the same library folder. The Viewer reads it once, when it opens. So
            // Studio is asked first: it stores the words of the field in use, and then goes there itself
            // (App.svelte, openViewer). In the Viewer nobody listens, and the page is loaded again.
            let js = match event.id().as_ref() {
                "nav_studio" => "window.location.replace('/index.html')",
                "nav_viewer" => "window.dispatchEvent(new CustomEvent('archie:viewer', { cancelable: true, detail: '/viewer/index.html' })) && window.location.replace('/viewer/index.html')",
                "reload" => "window.location.reload()",
                _ => return,
            };
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.eval(js);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
