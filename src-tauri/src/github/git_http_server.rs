// Test-only git server: answers smart HTTP from local bare repositories through `git http-backend`.
// libgit2's local-path transport refuses a shallow fetch, so a test that needs one has to go over HTTP,
// which is also what GitHub speaks. Needs only the `git` program, and listens only on 127.0.0.1.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};

/// Runs before each request, with its path + query and its body. `Some(status)` answers with that
/// status in place of git. It may also change the repository first, as another publisher would.
type Intercept = dyn Fn(&str, &[u8]) -> Option<u16> + Send + Sync;

pub struct GitHttpServer {
    port: u16,
}

impl GitHttpServer {
    /// Serve every repository under `root` until the test process ends.
    pub fn start(root: &Path, intercept: Box<Intercept>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a free port");
        let port = listener.local_addr().expect("bound address").port();
        let root = root.to_path_buf();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                // `None` is a client that hung up early; the test sees that from its own side.
                let _ = answer(stream, &root, &*intercept);
            }
        });
        GitHttpServer { port }
    }

    pub fn url(&self, repo: &str) -> String {
        format!("http://127.0.0.1:{}/{repo}", self.port)
    }
}

/// Answer one request, then close the connection. `None` when the client hung up early.
fn answer(mut stream: TcpStream, root: &Path, intercept: &Intercept) -> Option<()> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut words = line.split_whitespace();
    let (method, target) = (words.next()?.to_string(), words.next()?.to_string());

    let (mut length, mut chunked, mut content_type) = (0usize, false, String::new());
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).ok()?;
        let Some((name, value)) = header.trim_end().split_once(':') else { break };
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "content-length" => length = value.parse().ok()?,
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            "content-type" => content_type = value.to_string(),
            _ => {}
        }
    }
    let mut body = Vec::new();
    if chunked {
        loop {
            let mut size = String::new();
            reader.read_line(&mut size).ok()?;
            let size = usize::from_str_radix(size.trim(), 16).ok()?;
            let mut chunk = vec![0; size + 2]; // the chunk and its trailing CRLF
            reader.read_exact(&mut chunk).ok()?;
            if size == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..size]);
        }
    } else {
        body.resize(length, 0);
        reader.read_exact(&mut body).ok()?;
    }

    let (head, reply) = match intercept(&target, &body) {
        Some(401) => {
            ("Status: 401 Refused\r\nWWW-Authenticate: Basic realm=\"test\"".to_string(), Vec::new())
        }
        Some(status) => (format!("Status: {status} Refused"), Vec::new()),
        None => run_git(root, &method, &target, &content_type, &body),
    };
    let (mut status, mut headers) = ("200 OK", String::new());
    for header in head.split("\r\n") {
        match header.strip_prefix("Status: ") {
            Some(value) => status = value,
            None => headers.push_str(&format!("{header}\r\n")),
        }
    }
    let head =
        format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n", reply.len());
    stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(&reply)).ok()
}

/// One CGI call. Returns the CGI header block and the reply body.
fn run_git(root: &Path, method: &str, target: &str, content_type: &str, body: &[u8]) -> (String, Vec<u8>) {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut child = Command::new("git")
        .arg("http-backend")
        .env("GIT_PROJECT_ROOT", root)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("PATH_INFO", path)
        .env("QUERY_STRING", query)
        .env("REQUEST_METHOD", method)
        .env("CONTENT_TYPE", content_type)
        .env("CONTENT_LENGTH", body.len().to_string())
        .env("REMOTE_USER", "test") // http-backend accepts a push only from a signed-in user
        .env("REMOTE_ADDR", "127.0.0.1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the `git` program is installed");
    // Fed from its own thread, so a large reply cannot deadlock against a large request.
    let mut stdin = child.stdin.take().expect("piped stdin");
    let body = body.to_vec();
    let feeder = std::thread::spawn(move || {
        let _ = stdin.write_all(&body);
    });
    let output = child.wait_with_output().expect("git http-backend ran");
    let _ = feeder.join();
    let split = output.stdout.windows(4).position(|w| w == b"\r\n\r\n").expect("CGI header block");
    let head = String::from_utf8_lossy(&output.stdout[..split]).into_owned();
    (head, output.stdout[split + 4..].to_vec())
}
