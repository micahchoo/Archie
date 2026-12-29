//! Makes WebKitGTK play `asset:` addresses, so that sound and film play from the disk (ADR-0035). Linux only.
//!
//! WebKit gives a recording to GStreamer, which needs a plugin for that scheme, and WebKit refuses a scheme that is not on
//! its list. Tauri 2.13 does both by itself (`crates/tauri/src/app.rs`); after an upgrade this file can go.

use std::env;
use std::ffi::{OsStr, OsString};
use std::path::PathBuf;

const PLUGIN: &str = "libgsttauriasset.so";
/// From the folder of the program. In the Flatpak that is /app/bin.
const FOLDER: &str = "../lib/archie/gstreamer-1.0";

/// Before the first thread and the first web view: the processes of WebKit take their environment from this one.
/// Without the plugin nothing is set, and Studio says that this app cannot play the recording.
pub fn announce() {
    let folder = env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join(FOLDER)));
    for (name, value) in wanted(folder, |name| env::var_os(name)) {
        env::set_var(name, value);
    }
}

fn wanted(folder: Option<PathBuf>, now: impl Fn(&str) -> Option<OsString>) -> Vec<(&'static str, OsString)> {
    let Some(folder) = folder.and_then(|f| f.canonicalize().ok()).filter(|f| f.join(PLUGIN).is_file()) else {
        return Vec::new();
    };
    // GStreamer does not read the second name when the first one is set.
    let path = ["GST_PLUGIN_PATH_1_0", "GST_PLUGIN_PATH"].into_iter().find(|name| now(name).is_some()).unwrap_or("GST_PLUGIN_PATH");
    let schemes = "WEBKIT_GST_ALLOWED_URI_PROTOCOLS";
    vec![(path, added(now(path), ":", folder.as_os_str())), (schemes, added(now(schemes), ",", OsStr::new("asset")))]
}

/// `list` with `item` at its end. What a person or a system has set stays, and stays first.
fn added(list: Option<OsString>, between: &str, item: &OsStr) -> OsString {
    let mut list = list.unwrap_or_default();
    if !list.is_empty() {
        list.push(between);
    }
    list.push(item);
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_of(set: &'static [(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        move |name| set.iter().find(|(n, _)| *n == name).map(|(_, v)| OsString::from(v))
    }

    #[test]
    fn sets_nothing_without_the_plugin() {
        let dir = tempfile::tempdir().unwrap();
        assert!(wanted(Some(dir.path().into()), env_of(&[])).is_empty());
        assert!(wanted(Some(dir.path().join("none")), env_of(&[])).is_empty());
        assert!(wanted(None, env_of(&[])).is_empty());
    }

    #[test]
    fn adds_to_what_is_set() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(PLUGIN), "").unwrap();
        let folder = dir.path().canonicalize().unwrap().into_os_string().into_string().unwrap();
        let set = |now: &'static [(&str, &str)]| -> Vec<(String, String)> {
            wanted(Some(dir.path().into()), env_of(now)).into_iter().map(|(n, v)| (n.into(), v.into_string().unwrap())).collect()
        };
        let pair = |n: &str, v: String| (n.to_string(), v);
        assert_eq!(set(&[]), [pair("GST_PLUGIN_PATH", folder.clone()), pair("WEBKIT_GST_ALLOWED_URI_PROTOCOLS", "asset".into())]);
        assert_eq!(
            set(&[("GST_PLUGIN_PATH", "/theirs"), ("WEBKIT_GST_ALLOWED_URI_PROTOCOLS", "rtsp")]),
            [pair("GST_PLUGIN_PATH", format!("/theirs:{folder}")), pair("WEBKIT_GST_ALLOWED_URI_PROTOCOLS", "rtsp,asset".into())]
        );
        assert_eq!(set(&[("GST_PLUGIN_PATH_1_0", "/one"), ("GST_PLUGIN_PATH", "/two")])[0], pair("GST_PLUGIN_PATH_1_0", format!("/one:{folder}")));
    }

    #[test]
    fn the_flatpak_puts_the_plugin_where_the_app_looks() {
        let manifest = include_str!("../flatpak/digital.compost.archie.yml");
        let place = format!("/app/{}/{PLUGIN}", FOLDER.strip_prefix("../").unwrap());
        assert!(manifest.lines().any(|l| l.trim_start().starts_with("- install ") && l.ends_with(&place)), "{place} is not installed");
        assert!(manifest.contains("install -Dm755 archie /app/bin/archie"));
        // One checksum for each kind of computer, or the build takes any file that is at the address.
        assert_eq!(manifest.matches("/libgsttauriasset-").count(), manifest.matches("sha256: ").count());
    }
}
