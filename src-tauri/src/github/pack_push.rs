// Single-pack deploy upload (Q-13) — stage the site tree into a throwaway repo, commit it on top of
// the remote branch's current tip, then force-push to `gh-pages`. ONE pack push replaces the whole
// ref, which is what lets a tile-heavy library deploy in seconds instead of thousands of per-blob
// REST calls. git2 mechanics and gotchas are from docs/spikes/2026-07-git2-in-tauri.md.

use serde::Serialize;
use std::path::Path;

use super::DeployError;

// The commit is a publish artifact, not authored work — a fixed, non-personal identity.
const COMMIT_NAME: &str = "Archie";
const COMMIT_EMAIL: &str = "publish@archie.local";
const COMMIT_MESSAGE: &str = "Publish to the web";
// We name the local ref explicitly rather than trusting `Repository::init`'s default branch, which the
// spike found is NOT reliably `main`/`master` across libgit2 builds.
const LOCAL_PUSH_REF: &str = "refs/heads/gh-pages";

/// The push outcome. `apps/studio/src/deploy/deploy-flows.svelte.ts` reads it as `{ commitSha }`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub commit_sha: String,
}

/// Any git2 failure becomes a `push` DeployError. A libgit2 HTTP 404 means either the repo doesn't
/// exist yet or the token can't see it (GitHub returns 404 for both) — say so, don't just echo "404".
fn push_err(err: git2::Error) -> DeployError {
    let message = if err.message().contains("404") {
        "GitHub returned 404 — the repository doesn't exist yet, or the sign-in doesn't have access to it."
            .to_string()
    } else {
        err.message().to_string()
    };
    DeployError::new("push", message)
}

/// A failure from before the push began, when the remote is certainly unchanged. The kind stays `push`
/// even when the network is at fault: Studio shows a `push` message as it is, but replaces a `network`
/// one with its own copy, which does not say that nothing was published.
fn not_published(reason: &str) -> DeployError {
    DeployError::new(
        "push",
        format!("Nothing was published. It's safe to try again. ({reason})"),
    )
}

/// Stage every file under `dir` into the repo and record a commit on the local `gh-pages` ref,
/// parented on `base` when the remote branch already had one (see `fetch_base`). Returns the new
/// commit's oid. The `.git` directory libgit2 creates inside `dir` is never itself added to the
/// tree (libgit2 skips it).
fn stage_and_commit(
    repo: &git2::Repository,
    base: Option<git2::Oid>,
) -> Result<git2::Oid, DeployError> {
    let mut index = repo.index().map_err(push_err)?;
    index
        .add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)
        .map_err(push_err)?;
    index.write().map_err(push_err)?;
    let tree_oid = index.write_tree().map_err(push_err)?;
    let tree = repo.find_tree(tree_oid).map_err(push_err)?;

    let sig = git2::Signature::now(COMMIT_NAME, COMMIT_EMAIL).map_err(push_err)?;
    // Parent the commit on the fetched remote tip when there is one — and an explicit local ref
    // name (`gh-pages`, not HEAD's default branch, which the spike found unreliable). The parent
    // is irrelevant to ref acceptance (the push is forced, `+` below); it exists purely for pack
    // negotiation: libgit2's push hides every advertised remote ref from the pack revwalk, but a
    // hidden oid it can't find in the local odb is silently skipped (push.c queue_objects), so a
    // parentless commit re-ships every blob on every deploy while a parented one ships only the
    // changed objects.
    // It also keeps the branch's history, so a `base` we can't read is an error, never "no parent".
    let parent = base.map(|oid| repo.find_commit(oid)).transpose().map_err(push_err)?;
    let parent_refs: Vec<&git2::Commit> = parent.iter().collect();
    repo.commit(
        Some(LOCAL_PUSH_REF),
        &sig,
        &sig,
        COMMIT_MESSAGE,
        &tree,
        &parent_refs,
    )
    .map_err(push_err)
}

/// Fetch `branch`'s current tip into the staging repo and return it, so `stage_and_commit` can
/// parent the new commit on it and the push's pack negotiation can exclude everything the remote
/// already has. `Ok(None)` means a first publish: the fetch succeeded, so the remote did list its refs,
/// and that list has no such branch. Every other failure is an `Err` and must stop the publish: the push
/// is forced, so a commit without a parent would replace the branch's whole history. (Local-transport
/// subtlety: the temp ref under `refs/remotes/` persists in the staging dir's `.git`, which libgit2
/// never stages.)
fn fetch_base(
    repo: &git2::Repository,
    remote: &mut git2::Remote<'_>,
    branch: &str,
    token: &str,
) -> Result<Option<git2::Oid>, git2::Error> {
    let local_ref = format!("refs/remotes/publish/{branch}");
    let refspec = format!("+refs/heads/{branch}:{local_ref}");
    let mut callbacks = git2::RemoteCallbacks::new();
    callbacks.credentials(move |_url, _username, _allowed| {
        git2::Cred::userpass_plaintext("x-access-token", token)
    });
    let mut opts = git2::FetchOptions::new();
    opts.remote_callbacks(callbacks);
    // The last publish is all the push needs, so leave the older ones on the remote. A server may refuse
    // a shallow fetch (libgit2's local-path transport always does), so a failure is tried once more in
    // full before it counts.
    opts.depth(1);
    if remote.fetch(&[refspec.as_str()], Some(&mut opts), None).is_err() {
        opts.depth(0); // 0 is git2's value for the full history
        remote.fetch(&[refspec.as_str()], Some(&mut opts), None)?;
    }
    // Not `Remote::list`: in git2 0.20.4 it builds a slice from a null pointer when the repo is empty.
    match repo.find_reference(local_ref.as_str()) {
        Ok(tip) => Ok(Some(tip.peel_to_commit()?.id())),
        Err(err) if err.code() == git2::ErrorCode::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

/// Stage, commit, and force-push `dir` to `owner/repo`'s `branch`. Blocking (libgit2 C + network),
/// so the command runs it off the async reactor.
fn push_tree_blocking(
    dir: &str,
    owner: &str,
    repo: &str,
    branch: &str,
    token: &str,
) -> Result<PushResult, DeployError> {
    let url = format!("https://github.com/{owner}/{repo}.git");
    push_tree_to_url(dir, &url, branch, token)
}

/// The transport-agnostic core: stage, commit (parented on the remote tip when it exists), and
/// force-push `dir` to `url`'s `branch`. The token is used ONLY as the fetch/push credential — it
/// is never written into the repo's `.git/config` (the remote is anonymous/in-memory, and its URL
/// carries no token). `url` is a parameter so tests can point it at a local bare repo.
fn push_tree_to_url(
    dir: &str,
    url: &str,
    branch: &str,
    token: &str,
) -> Result<PushResult, DeployError> {
    let git_repo = git2::Repository::init(Path::new(dir)).map_err(push_err)?;

    let mut remote = git_repo.remote_anonymous(url).map_err(push_err)?;

    let base = fetch_base(&git_repo, &mut remote, branch, token)
        .map_err(|err| not_published(&push_err(err).message))?;
    let commit_oid = stage_and_commit(&git_repo, base)?;

    let mut callbacks = git2::RemoteCallbacks::new();
    // GitHub token auth over HTTPS: username "x-access-token", token as password (spike-proven).
    callbacks.credentials(move |_url, _username, _allowed| {
        git2::Cred::userpass_plaintext("x-access-token", token)
    });
    // Server-side rejections surface here, not from `remote.push`'s Ok (spike gotcha #5).
    let rejection = std::rc::Rc::new(std::cell::RefCell::new(None::<String>));
    let sink = rejection.clone();
    callbacks.push_update_reference(move |refname, status| {
        if let Some(msg) = status {
            *sink.borrow_mut() = Some(format!("{refname}: {msg}"));
        }
        Ok(())
    });
    // Someone may have published since the fetch, and a forced push would drop their commit. libgit2 runs
    // this before it sends anything, with the tip the remote just listed (all zeros: no such branch). git
    // itself refuses the update if the branch moves after that list.
    let expected_tip = base.unwrap_or_else(git2::Oid::zero);
    callbacks.push_negotiation(move |updates| {
        if updates.iter().all(|update| update.src() == expected_tip) {
            return Ok(());
        }
        let stopped = not_published("The site was published from somewhere else at the same moment.");
        Err(git2::Error::from_str(&stopped.message))
    });

    let mut opts = git2::PushOptions::new();
    opts.remote_callbacks(callbacks);
    // Force (`+`): the publisher fully owns gh-pages, and a publish is a full replacement of the ref.
    let refspec = format!("+{LOCAL_PUSH_REF}:refs/heads/{branch}");
    remote.push(&[refspec.as_str()], Some(&mut opts)).map_err(push_err)?;

    if let Some(msg) = rejection.borrow().clone() {
        return Err(DeployError::new("push", format!("GitHub rejected the upload ({msg}).")));
    }
    Ok(PushResult { commit_sha: commit_oid.to_string() })
}

/// Push the staged site tree at `dir` to `owner/repo`'s `branch` as one pack (Q-13). `dir` is an
/// absolute path the webview staged via the Tauri fs plugin; its contents become the deployed site.
#[tauri::command]
pub async fn gh_push_tree(
    dir: String,
    owner: String,
    repo: String,
    branch: String,
    token: String,
) -> Result<PushResult, DeployError> {
    tauri::async_runtime::spawn_blocking(move || {
        push_tree_blocking(&dir, &owner, &repo, &branch, &token)
    })
    .await
    .unwrap_or_else(|_| Err(DeployError::new("push", "The upload task did not complete.")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::git_http_server::GitHttpServer;

    #[test]
    fn stage_and_commit_tree_mirrors_the_dir_exactly() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("index.html"), b"<h1>hi</h1>").unwrap();
        std::fs::write(dir.path().join("data.json"), b"{}").unwrap();
        std::fs::create_dir(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets").join("app.js"), b"//x").unwrap();

        let repo = git2::Repository::init(dir.path()).expect("staging repo");
        let oid = stage_and_commit(&repo, None).expect("commits");
        let commit = repo.find_commit(oid).expect("commit exists");
        let tree = commit.tree().expect("tree");

        // Top level lists exactly the staged entries — and never the .git dir libgit2 created in `dir`.
        let mut names: Vec<String> =
            tree.iter().map(|e| e.name().unwrap_or_default().to_string()).collect();
        names.sort();
        assert_eq!(names, vec!["assets", "data.json", "index.html"]);

        // Nested files are committed too (recursive stage).
        let assets = tree
            .get_name("assets")
            .and_then(|e| e.to_object(&repo).ok())
            .and_then(|o| o.peel_to_tree().ok())
            .expect("assets subtree");
        assert!(assets.get_name("app.js").is_some(), "nested file is in the tree");

        // With no fetched base it's a root commit (no parents) with the fixed publish identity.
        assert_eq!(commit.parent_count(), 0, "first publish (no base) is a parent-less commit");
        assert_eq!(commit.author().name(), Some(COMMIT_NAME));
        assert_eq!(commit.author().email(), Some(COMMIT_EMAIL));    }

    /// Archie-35ad acceptance, measured against a LOCAL BARE repo as the remote: the first push
    /// ships the full pack; a second push with one changed blob ships only the new objects. The
    /// local transport writes the shipped packfile straight into the bare remote's `objects/pack/`
    /// (git_packbuilder_write in transports/local.c), so pack sizes and odb object counts are read
    /// off what actually shipped — not reasoned about.
    #[test]
    fn second_push_ships_only_the_new_blobs() {
        let remote_dir = tempfile::tempdir().expect("tempdir");
        git2::Repository::init_bare(remote_dir.path()).expect("bare remote");
        let url = remote_dir.path().to_str().expect("utf-8 path");

        // A big INCOMPRESSIBLE payload (xorshift bytes) so a full re-ship shows up in pack bytes
        // instead of being compressed away.
        let mut x = 0x1234_5678u32;
        let unchanged: Vec<u8> = (0..65_536)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x as u8
            })
            .collect();
        let dir1 = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir1.path().join("index.html"), b"<h1>v1</h1>").unwrap();
        std::fs::write(dir1.path().join("blob.bin"), &unchanged).unwrap();
        std::fs::write(dir1.path().join("data.json"), b"{\"v\":1}").unwrap();

        let push1 =
            push_tree_to_url(dir1.path().to_str().unwrap(), url, "gh-pages", "unused-token")
                .expect("first push succeeds");
        let packs1 = pack_files(remote_dir.path());
        assert_eq!(packs1.len(), 1, "first push wrote exactly one pack");
        assert_eq!(count_objects(remote_dir.path()), 5, "full pack: 3 blobs + tree + commit");

        // Second publish: a FRESH staging dir (the webview stages a new one every deploy), same
        // index.html and blob.bin, one changed blob.
        let dir2 = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir2.path().join("index.html"), b"<h1>v1</h1>").unwrap();
        std::fs::write(dir2.path().join("blob.bin"), &unchanged).unwrap();
        std::fs::write(dir2.path().join("data.json"), b"{\"v\":2}").unwrap();

        let push2 =
            push_tree_to_url(dir2.path().to_str().unwrap(), url, "gh-pages", "unused-token")
                .expect("second push succeeds");
        let packs2 = pack_files(remote_dir.path());
        assert_eq!(packs2.len(), 2, "second push wrote its own pack");
        let (pack2, pack2_bytes) =
            packs2.iter().find(|(p, _)| Some(p) != Some(&packs1[0].0)).expect("second pack");
        let (_, pack1_bytes) = packs1[0];
        assert_eq!(count_objects(remote_dir.path()), 8, "second pack adds only blob + tree + commit");
        eprintln!("pack sizes: first push {pack1_bytes} bytes, second push {pack2_bytes} bytes");
        assert!(
            *pack2_bytes < pack1_bytes / 4,
            "pack shrank {pack1_bytes} -> {pack2_bytes} bytes (pack {})",
            pack2.display()
        );

        // The remote tip is the new commit, parented on the first push's commit.
        let bare = git2::Repository::open(remote_dir.path()).expect("open bare remote");
        let tip = bare
            .find_reference("refs/heads/gh-pages")
            .expect("gh-pages exists")
            .peel_to_commit()
            .expect("tip commit");
        assert_eq!(tip.id().to_string(), push2.commit_sha);
        assert_eq!(tip.parent_count(), 1, "deploy commit is parented on the previous tip");
        assert_eq!(tip.parent_id(0).expect("parent").to_string(), push1.commit_sha);
    }

    /// A failed fetch must stop the publish. The listing and the push both work here, so a publish that
    /// went on without a parent would reach the remote and replace its history.
    #[test]
    fn a_refused_fetch_publishes_nothing() {
        let root = remote_with_publishes(3);
        let before = tip_and_commits(root.path());
        let server = serve(root.path(), |target, _| target.ends_with("/git-upload-pack").then_some(500));

        let result = publish(&server.url("site.git"), 99);

        assert_eq!(tip_and_commits(root.path()), before, "the remote is untouched");
        assert_says_nothing_was_published(result);
    }

    #[test]
    fn a_refused_sign_in_publishes_nothing_and_never_shows_the_token() {
        let root = remote_with_publishes(3);
        let before = tip_and_commits(root.path());
        let server = serve(root.path(), |_, _| Some(401));

        let result = publish(&server.url("site.git"), 99);

        assert_eq!(tip_and_commits(root.path()), before, "the remote is untouched");
        assert_says_nothing_was_published(result);
    }

    #[test]
    fn an_unreachable_remote_says_nothing_was_published() {
        // Port 1 refuses the connection; nothing leaves this computer.
        assert_says_nothing_was_published(publish("http://127.0.0.1:1/site.git", 1));
    }

    /// Someone else publishes after our fetch and before our push: their publish must survive.
    #[test]
    fn a_remote_that_moves_after_the_fetch_is_not_overwritten() {
        for earlier_publishes in [0, 3] {
            let root = remote_with_publishes(earlier_publishes);
            let path = root.path().to_path_buf();
            let moved = std::sync::Once::new();
            let server = serve(root.path(), move |target, _| {
                if target.ends_with("service=git-receive-pack") {
                    moved.call_once(|| {
                        publish(bare_path(&path).to_str().unwrap(), 50).expect("the other publish lands");
                    });
                }
                None
            });

            let result = publish(&server.url("site.git"), 99);

            let (_, commits) = tip_and_commits(root.path());
            assert_eq!(commits, earlier_publishes + 1, "every earlier commit, and the other publish");
            assert_says_nothing_was_published(result);
        }
    }

    #[test]
    fn a_first_publish_works_when_the_repo_is_empty_or_lacks_the_branch() {
        for has_another_branch in [false, true] {
            let root = remote_with_publishes(0);
            if has_another_branch {
                let staging = site(1);
                push_tree_to_url(
                    staging.path().to_str().unwrap(),
                    bare_path(root.path()).to_str().unwrap(),
                    "main",
                    TOKEN,
                )
                .expect("the other branch exists");
            }
            let server = serve(root.path(), |_, _| None);

            let pushed = publish(&server.url("site.git"), 2).expect("a first publish needs no parent");

            assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), 1));
        }
    }

    /// What one publish downloads must not grow with the number of earlier publishes, and the result must
    /// be the same as with a full fetch: one parent, one more commit, only new objects sent.
    #[test]
    fn a_publish_downloads_only_the_last_publish() {
        let objects_fetched = [2, 10].map(|earlier_publishes| {
            let root = remote_with_publishes(earlier_publishes);
            let (old_tip, _) = tip_and_commits(root.path());
            let objects_before = count_objects(&bare_path(root.path()));
            let server = serve(root.path(), |_, _| None);
            let staging = site(99);

            let pushed = push_tree_to_url(
                staging.path().to_str().unwrap(),
                &server.url("site.git"),
                "gh-pages",
                TOKEN,
            )
            .expect("publish succeeds");

            assert_eq!(
                tip_and_commits(root.path()),
                (Some(pushed.commit_sha.clone()), earlier_publishes + 1)
            );
            let bare = git2::Repository::open(bare_path(root.path())).expect("open bare remote");
            let tip = bare.revparse_single(&pushed.commit_sha).unwrap().peel_to_commit().unwrap();
            assert_eq!(tip.parent_count(), 1);
            assert_eq!(Some(tip.parent_id(0).unwrap().to_string()), old_tip);
            assert!(!bare.is_shallow(), "the remote keeps its full history");
            let new_objects = 3; // changed.bin + tree + commit
            assert_eq!(count_objects(&bare_path(root.path())), objects_before + new_objects);

            let staged = git2::Repository::open(staging.path()).expect("staging repo");
            assert!(staged.is_shallow(), "only the last publish was fetched");
            count_objects(staging.path()) - new_objects
        });
        // The last publish is index.html + changed.bin + tree + commit.
        assert_eq!(objects_fetched, [4, 4]);
    }

    /// A server may refuse a shallow fetch. The full fetch is then used, not a commit without a parent.
    #[test]
    fn a_refused_shallow_fetch_still_keeps_the_history() {
        let root = remote_with_publishes(3);
        let refused = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = refused.clone();
        let server = serve(root.path(), move |_, body| {
            let shallow = body.windows(6).any(|word| word == b"deepen");
            if shallow {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
            shallow.then_some(500)
        });

        let pushed = publish(&server.url("site.git"), 99).expect("the full fetch works");

        assert!(refused.load(std::sync::atomic::Ordering::SeqCst) > 0, "a shallow fetch was tried");
        assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), 4));
    }

    const TOKEN: &str = "secret-test-token";

    /// A staged site whose one large file differs in every `version` and does not compress.
    fn site(version: u32) -> tempfile::TempDir {
        let mut x = 0x9e37_79b9u32.wrapping_mul(version + 1);
        let changed: Vec<u8> = (0..32_768)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x as u8
            })
            .collect();
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("index.html"), b"<h1>same every time</h1>").unwrap();
        std::fs::write(dir.path().join("changed.bin"), changed).unwrap();
        dir
    }

    fn publish(url: &str, version: u32) -> Result<PushResult, DeployError> {
        push_tree_to_url(site(version).path().to_str().unwrap(), url, "gh-pages", TOKEN)
    }

    fn bare_path(root: &Path) -> std::path::PathBuf {
        root.join("site.git")
    }

    /// A folder holding the bare repo `site.git`, already published to `publishes` times.
    fn remote_with_publishes(publishes: usize) -> tempfile::TempDir {
        let root = tempfile::tempdir().expect("tempdir");
        let bare = bare_path(root.path());
        git2::Repository::init_bare(&bare).expect("bare remote");
        for version in 0..publishes {
            publish(bare.to_str().unwrap(), version as u32).expect("earlier publish");
        }
        root
    }

    fn serve(
        root: &Path,
        intercept: impl Fn(&str, &[u8]) -> Option<u16> + Send + Sync + 'static,
    ) -> GitHttpServer {
        GitHttpServer::start(root, Box::new(intercept))
    }

    /// The remote's `gh-pages` tip and the number of commits reachable from it.
    fn tip_and_commits(root: &Path) -> (Option<String>, usize) {
        let bare = git2::Repository::open(bare_path(root)).expect("open bare remote");
        let Ok(tip) = bare.refname_to_id("refs/heads/gh-pages") else { return (None, 0) };
        let mut walk = bare.revwalk().expect("revwalk");
        walk.push(tip).expect("walk from the tip");
        (Some(tip.to_string()), walk.count())
    }

    fn assert_says_nothing_was_published(result: Result<PushResult, DeployError>) {
        let err = result.err().expect("the publish stops");
        // Studio shows a `push` message as it is, and replaces a `network` one with its own copy.
        assert_eq!(err.kind, "push");
        assert!(err.message.contains("Nothing was published"), "{}", err.message);
        assert!(err.message.contains("safe to try again"), "{}", err.message);
        assert!(!err.message.contains(TOKEN), "the token is never shown");
    }

    /// `(path, byte size)` of every `.pack` in the bare remote's objects/pack dir, sorted by path.
    fn pack_files(remote_root: &std::path::Path) -> Vec<(std::path::PathBuf, u64)> {
        let mut out: Vec<_> = std::fs::read_dir(remote_root.join("objects").join("pack"))
            .expect("objects/pack exists")
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "pack"))
            .map(|p| (p.clone(), p.metadata().expect("pack metadata").len()))
            .collect();
        out.sort();
        out
    }

    /// Distinct objects visible in the bare remote's odb (packs included).
    fn count_objects(remote_root: &std::path::Path) -> usize {
        let bare = git2::Repository::open(remote_root).expect("open bare remote");
        let odb = bare.odb().expect("odb");
        let mut count = 0usize;
        odb.foreach(|_| {
            count += 1;
            true
        })
        .expect("odb foreach");
        count
    }

    /// Live push — user-run (needs a real token + scratch repo). Mirrors the spike's `push_smoke`.
    /// Create the scratch repo first, e.g. `gh repo create <owner>/<repo> --private`, then:
    ///   GITHUB_TOKEN=$(gh auth token) cargo test -p archie push_live -- --ignored --nocapture
    #[test]
    #[ignore = "requires GITHUB_TOKEN + a scratch repo; run manually"]
    fn push_live() {
        let token = std::env::var("GITHUB_TOKEN").expect("set GITHUB_TOKEN");
        let owner = std::env::var("ARCHIE_PUSH_OWNER").unwrap_or_else(|_| "micahchoo".into());
        let repo = std::env::var("ARCHIE_PUSH_REPO").unwrap_or_else(|_| "archie-pages-probe".into());

        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("index.html"), b"<h1>archie push_live</h1>").unwrap();

        let started = std::time::Instant::now();
        let result = push_tree_blocking(dir.path().to_str().unwrap(), &owner, &repo, "gh-pages", &token)
            .expect("push succeeds");
        eprintln!("push_live: commit {} in {:?}", result.commit_sha, started.elapsed());
    }
}
