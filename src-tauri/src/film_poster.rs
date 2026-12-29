//! One picture of a stored film, for its card. In WebKitGTK a canvas gets noise or black from a video, and noise may be memory
//! that nobody filled. So on Linux ffmpeg makes the picture, and the page never does (ADR-0035).
//!
//! The film is data from outside. ffmpeg may open only that file, and only as a film: a playlist names other files, and their
//! text could end up in a picture that is then published.

use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use crate::video::{validate_path, TranscodeError, FFMPEG};

const TIME_LIMIT: Duration = Duration::from_secs(10);
/// A noisy frame of 8K has about 20 MB.
const MAX_BYTES: u64 = 32 * 1024 * 1024;
const FILMS: &str = "mov,matroska,avi,ogg,mpegts,mpeg,flv,asf";

/// The picture at `seconds`, as a JPEG in the size in which a player shows the film. `height` is that of the film.
#[tauri::command]
pub async fn film_poster(path: String, seconds: f64, height: u32) -> Result<tauri::ipc::Response, TranscodeError> {
    tauri::async_runtime::spawn_blocking(move || output_of(FFMPEG, &poster_args(&path, seconds, height)?, TIME_LIMIT, MAX_BYTES))
        .await
        .unwrap_or_else(|_| Err(no_picture()))
        .map(tauri::ipc::Response::new)
}

fn no_picture() -> TranscodeError {
    TranscodeError::new("no-picture", "No picture could be taken from the film.")
}

fn poster_args(path: &str, seconds: f64, height: u32) -> Result<Vec<String>, TranscodeError> {
    validate_path(path, "film")?;
    if !seconds.is_finite() || seconds < 0.0 {
        return Err(TranscodeError::new("bad-request", "The time is not a time in a film."));
    }
    let time = format!("{seconds:.3}");
    let before = ["-nostdin", "-v", "quiet", "-protocol_whitelist", "file", "-format_whitelist", FILMS, "-max_pixels", "67108864"];
    // A browser takes a film that does not name its colours for BT.709 from 720 lines on. A name in the film wins.
    let colours: &[&str] = if height >= 720 { &["-colorspace:v", "bt709"] } else { &[] };
    // V: not the cover picture of a file. A JPEG has the colours of BT.601, and most films have those of BT.709.
    let after = ["-map", "0:V:0", "-frames:v", "1", "-vf", "scale=trunc(iw*sar/2)*2:ih:out_color_matrix=bt601:out_range=full,setsar=1"];
    let to = ["-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1"];
    // The time stands before the film, so that ffmpeg jumps there and does not decode the way to it.
    Ok([&before[..], colours, &["-ss", &time, "-i", path], &after, &to].concat().into_iter().map(String::from).collect())
}

/// What the program writes, if it ends well, in time and within the size. It is stopped otherwise.
fn output_of(program: &str, args: &[String], time: Duration, max: u64) -> Result<Vec<u8>, TranscodeError> {
    let end = Instant::now() + time;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| no_picture())?;
    let (done, waits) = mpsc::channel();
    if let Some(out) = child.stdout.take() {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let read = out.take(max + 1).read_to_end(&mut bytes);
            let _ = done.send(read.map(|_| bytes));
        });
    }
    let bytes = waits.recv_timeout(time).ok().and_then(Result::ok).filter(|b| !b.is_empty() && b.len() as u64 <= max);
    // A program can close its output and go on.
    while bytes.is_some() && Instant::now() < end && matches!(child.try_wait(), Ok(None)) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let _ = child.kill(); // does nothing to a program that ended
    let ended_well = child.wait().is_ok_and(|status| status.success());
    bytes.filter(|_| ended_well).ok_or_else(no_picture)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(script: &str, time: u64, max: u64) -> Result<Vec<u8>, TranscodeError> {
        output_of("sh", &["-c".into(), script.into()], Duration::from_millis(time), max)
    }

    #[test]
    fn jumps_to_the_time_and_opens_only_a_local_film() {
        let args = poster_args("/library/a film; rm.mp4", 1.0, 720).unwrap();
        let at = |what: &str| args.iter().position(|a| a == what).unwrap_or_else(|| panic!("{what} is missing"));
        assert_eq!(args[at("-ss") + 1], "1.000");
        assert_eq!(args[at("-i") + 1], "/library/a film; rm.mp4");
        assert_eq!(args[at("-protocol_whitelist") + 1], "file");
        assert!(!args[at("-format_whitelist") + 1].split(',').any(|f| ["hls", "concat", "dash", "image2", "tty"].contains(&f)));
        for option in ["-ss", "-protocol_whitelist", "-format_whitelist", "-max_pixels"] {
            assert!(at(option) < at("-i"), "{option} must be an option of the film");
        }
        assert_eq!(args.last().unwrap(), "pipe:1");
    }

    #[test]
    fn refuses_a_bad_path_and_a_bad_time() {
        for path in ["", "film.mp4", "-i", "http://example.org/film.mp4", "/a\0b"] {
            assert_eq!(poster_args(path, 1.0, 720).unwrap_err().kind, "bad-request", "{path:?}");
        }
        for time in [-1.0, f64::NAN, f64::INFINITY] {
            assert_eq!(poster_args("/film.mp4", time, 720).unwrap_err().kind, "bad-request", "{time}");
        }
    }

    #[test]
    fn stops_a_program_that_takes_too_long() {
        for script in ["exec sleep 30", "printf picture; exec sleep 30", "printf picture; exec >&-; exec sleep 30"] {
            let start = Instant::now();
            assert_eq!(sh(script, 300, 100).unwrap_err().kind, "no-picture", "{script}");
            assert!(start.elapsed() < Duration::from_secs(5), "{script}");
        }
    }

    #[test]
    fn takes_only_the_whole_output_of_a_program_that_ends_well() {
        assert_eq!(sh("printf picture", 5000, 7).unwrap(), b"picture");
        for script in ["printf pictures", "printf half; exit 1", "true"] {
            assert_eq!(sh(script, 5000, 7).unwrap_err().kind, "no-picture", "{script}");
        }
        assert!(output_of("archie-no-such-program", &[], TIME_LIMIT, 1).is_err());
    }

    #[test]
    fn a_file_that_is_no_film_gives_no_picture() {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in [("text.mp4", "no film"), ("list.m3u8", "#EXTM3U\n#EXTINF:1,\nfilm.ts\n"), ("list.mp4", "ffconcat version 1.0\nfile film.mp4\n")] {
            let film = dir.path().join(name);
            std::fs::write(&film, text).unwrap();
            assert!(output_of(FFMPEG, &poster_args(film.to_str().unwrap(), 0.0, 720).unwrap(), TIME_LIMIT, MAX_BYTES).is_err(), "{name}");
        }
    }

    #[test]
    #[ignore = "needs an ffmpeg with H.264, which the runner of the checks may not have"]
    fn a_film_gives_a_jpeg_in_its_colours_and_a_playlist_of_it_gives_none() {
        let dir = tempfile::tempdir().unwrap();
        let film = dir.path().join("film.mp4").to_str().unwrap().to_string();
        let run = |args: &[&str]| Command::new(FFMPEG).args(["-v", "error"]).args(args).output().unwrap();
        for (matrix, name, height) in [("bt709", "bt709", 720), ("bt709", "unknown", 720), ("smpte170m", "smpte170m", 720), ("smpte170m", "unknown", 480)] {
            let picture = format!("color=0xC04020:s=640x{height}:d=2");
            let colours = format!("format=gbrp,scale=out_color_matrix={matrix}:out_range=tv,format=yuv420p,setparams=colorspace={name}");
            run(&["-y", "-f", "lavfi", "-i", &picture, "-vf", &colours, "-c:v", "libx264", &film]);
            let poster = output_of(FFMPEG, &poster_args(&film, 1.0, height).unwrap(), TIME_LIMIT, MAX_BYTES).unwrap();
            let jpeg = dir.path().join("poster.jpg").to_str().unwrap().to_string();
            std::fs::write(&jpeg, &poster).unwrap();
            let pixel = run(&["-i", &jpeg, "-vf", "format=rgb24,crop=1:1:300:300", "-f", "rawvideo", "-"]).stdout;
            assert!(pixel.len() == 3 && pixel.iter().zip([0xC0u8, 0x40, 0x20]).all(|(a, b)| a.abs_diff(b) < 6), "{matrix} {name}: {pixel:?}");
        }

        let list = dir.path().join("list.mp4").to_str().unwrap().to_string();
        std::fs::write(&list, "ffconcat version 1.0\nfile film.mp4\n").unwrap();
        assert!(!run(&["-i", &list, "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-"]).stdout.is_empty(), "the playlist is good");
        assert!(output_of(FFMPEG, &poster_args(&list, 0.0, 720).unwrap(), TIME_LIMIT, MAX_BYTES).is_err());
    }
}
