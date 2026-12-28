// Single-pack deploy upload (Q-13) — stage the site tree into a throwaway repo, commit it on top of
// the remote branch's current tip (remembered from the last publish, or else fetched), then force-push
// to `gh-pages`. ONE pack push replaces the whole ref, which is what lets a tile-heavy library deploy in
// seconds instead of thousands of per-blob REST calls. git2 mechanics and gotchas are from docs/spikes/2026-07-git2-in-tauri.md.

use serde::Serialize;
use std::cell::Cell;
use std::path::Path;
use tauri::Manager;

use super::last_publish::{domain_file, LastPublish, DOMAIN_FILE};
use super::DeployError;

// The commit is a publish artifact, not authored work — a fixed, non-personal identity.
const COMMIT_NAME: &str = "Archie";
const COMMIT_EMAIL: &str = "publish@archie.local";
const COMMIT_MESSAGE: &str = "Publish to the web";
// We name the local ref explicitly rather than trusting `Repository::init`'s default branch, which the
// spike found is NOT reliably `main`/`master` across libgit2 builds.
const LOCAL_PUSH_REF: &str = "refs/heads/gh-pages";
/// In bytes. See `send_large_files_whole`.
const LARGEST_COMPARED: i64 = 50_000;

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
/// commit's oid. The site replaces everything that `base` has, but for the author's own web address: GitHub keeps it in
/// the branch, and without it the site goes back to `github.io`. The `.git` directory libgit2 creates inside `dir` is never itself added to the
/// tree (`list_files` skips it).
fn stage_and_commit(
    repo: &git2::Repository,
    base: Option<git2::Oid>,
) -> Result<git2::Oid, DeployError> {
    // A `base` that we can't read is an error, never "no parent" and never "no web address".
    let unreadable = |err: git2::Error| not_published(&push_err(err).message);
    let parent = base.map(|oid| repo.find_commit(oid)).transpose().map_err(unreadable)?;
    let root = parent.as_ref().map(|commit| commit.tree()).transpose().map_err(unreadable)?;
    let mut index =
        index_of_site(repo, root.as_ref()).map_err(|err| not_published(&err.to_string()))?;
    let domain = root.as_ref().and_then(domain_file);
    if let Some(id) = domain.filter(|_| index.get_path(Path::new(DOMAIN_FILE), 0).is_none()) {
        index.add(&entry_of(DOMAIN_FILE.to_string(), id)).map_err(push_err)?;
    }
    let tree_oid = index.write_tree_to(repo).map_err(push_err)?;
    let tree = repo.find_tree(tree_oid).map_err(push_err)?;

    let sig = git2::Signature::now(COMMIT_NAME, COMMIT_EMAIL).map_err(push_err)?;
    // Parent the commit on the fetched remote tip when there is one — and an explicit local ref
    // name (`gh-pages`, not HEAD's default branch, which the spike found unreliable). The parent
    // is irrelevant to ref acceptance (the push is forced, `+` below); it exists purely for pack
    // negotiation: libgit2's push hides every advertised remote ref from the pack revwalk, but a
    // hidden oid it can't find in the local odb is silently skipped (push.c queue_objects), so a
    // parentless commit re-ships every blob on every deploy while a parented one ships only the
    // changed objects.
    // It also keeps the branch's history.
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

/// List every file of the site in a new index, and store in `repo` those that `published`, the server's commit, does
/// not have. To store a file is to compress it, and an update would do that for every photo, for nothing.
///
/// Not `Index::add_all`: that obeys the author's own git settings, so it leaves out what their ignore list names,
/// changes line ends, and takes `A.jpg` and `a.jpg` for one file. An index without a repository reads no settings, and
/// the object store takes bytes as they are.
fn index_of_site(
    repo: &git2::Repository,
    published: Option<&git2::Tree>,
) -> Result<git2::Index, Box<dyn std::error::Error>> {
    // Not `workdir()`, which a setting can move. The repository is always the `.git` of the staged folder.
    let site = repo.path().parent().unwrap_or(repo.path());
    let mut files = Vec::new();
    list_files(site, "", &mut files)?;
    let mut on_server = std::collections::HashSet::new();
    if let Some(published) = published {
        published.walk(git2::TreeWalkMode::PreOrder, |_, entry| {
            if entry.kind() == Some(git2::ObjectType::Blob) {
                on_server.insert(entry.id());
            }
            git2::TreeWalkResult::Ok
        })?;
        // libgit2 refuses to name a file that is not in this repository. It is one switch for the whole program, so it
        // stays off: to turn it on again would stop another publish half-way. Only the publish uses libgit2, and the
        // push still stops at a file that neither side has.
        git2::opts::strict_object_creation(false);
    }
    let odb = repo.odb()?;
    let mut index = git2::Index::new()?;
    for name in files {
        let path = site.join(&name);
        if !on_server.is_empty() {
            let id = git2::Oid::hash_file(git2::ObjectType::Blob, &path)?;
            if on_server.contains(&id) {
                index.add(&entry_of(name, id))?;
                continue;
            }
        }
        let mut file = std::fs::File::open(&path)?;
        let mut stored = odb.writer(file.metadata()?.len().try_into()?, git2::ObjectType::Blob)?;
        std::io::copy(&mut file, &mut stored)?;
        index.add(&entry_of(name, stored.finalize()?))?;
    }
    Ok(index)
}

/// Every file under `site`, as git names it: from the top, with `/` on every system.
fn list_files(site: &Path, folder: &str, files: &mut Vec<String>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(site.join(folder))? {
        let entry = entry?;
        let name = entry.file_name().into_string().map_err(|name| {
            std::io::Error::other(format!("The file name {name:?} is not valid text."))
        })?;
        let path = format!("{folder}{name}");
        if !entry.file_type()?.is_dir() {
            files.push(path);
        } else if path != ".git" {
            list_files(site, &format!("{path}/"), files)?;
        }
    }
    Ok(())
}

/// An index entry for a file of a site. A web page needs no other mode, whatever the disk says.
fn entry_of(name: String, id: git2::Oid) -> git2::IndexEntry {
    let never = git2::IndexTime::new(0, 0);
    git2::IndexEntry {
        ctime: never,
        mtime: never,
        dev: 0,
        ino: 0,
        mode: 0o100644,
        uid: 0,
        gid: 0,
        file_size: 0,
        id,
        flags: 0,
        flags_extended: 0,
        path: name.into_bytes(),
    }
}

/// git compares every two files of about one size, to send only the difference. Photos have nothing in common, and for
/// them this takes most of the time of a first publish. So a file above `LARGEST_COMPARED` is sent as it is.
/// libgit2 1.9 reads this limit from the first key by mistake, and 2.0 from the second, which is git's own.
fn send_large_files_whole(repo: &git2::Repository) -> Result<(), git2::Error> {
    let mut config = repo.config()?;
    for key in ["pack.deltaCacheSize", "core.bigFileThreshold"] {
        config.set_i64(key, LARGEST_COMPARED)?;
    }
    Ok(())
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
    cache_dir: Option<&Path>,
) -> Result<PushResult, DeployError> {
    let url = format!("https://github.com/{owner}/{repo}.git");
    push_tree_to_url(dir, &url, branch, token, cache_dir)
}

/// The transport-agnostic core: stage, commit (parented on the remote tip when it exists), and
/// force-push `dir` to `url`'s `branch`. The token is used ONLY as the fetch/push credential — it
/// is never written into the repo's `.git/config` (the remote is anonymous/in-memory, and its URL
/// carries no token). `url` is a parameter so tests can point it at a local bare repo.
///
/// `cache_dir` is where the last publish is remembered; without one, every publish fetches.
fn push_tree_to_url(
    dir: &str,
    url: &str,
    branch: &str,
    token: &str,
    cache_dir: Option<&Path>,
) -> Result<PushResult, DeployError> {
    let staging = Path::new(dir);
    let last = cache_dir.and_then(|cache_dir| LastPublish::of(cache_dir, url, branch).ok());
    let sending = Cell::new(false);

    let remembered = last.as_ref().and_then(|last| {
        if let Some((repo, base)) = last.recall(staging) {
            let pushed = commit_and_push(&repo, url, Some(base), branch, token, &sending);
            // Once sending began, this answer is final: a second push could publish twice.
            if pushed.is_ok() || sending.get() {
                return Some(pushed);
            }
        }
        // Nothing was sent. Start again from an empty repository, as if there had been no memory. If the
        // old one cannot be removed, the fetch below still decides the parent.
        let _ = std::fs::remove_dir_all(staging.join(".git"));
        None
    });
    let pushed = remembered.unwrap_or_else(|| {
        let repo = git2::Repository::init(staging).map_err(push_err)?;
        let mut remote = repo.remote_anonymous(url).map_err(push_err)?;
        let base = fetch_base(&repo, &mut remote, branch, token)
            .map_err(|err| not_published(&push_err(err).message))?;
        commit_and_push(&repo, url, base, branch, token, &sending)
    });

    if let Some(last) = last {
        match &pushed {
            Ok(commit) => {
                if let Ok(repo) = git2::Repository::open(staging) {
                    last.remember(&repo, *commit);
                }
            }
            // The server may or may not have taken it, so let the next publish ask the server.
            Err(_) if sending.get() => last.forget(),
            Err(_) => {}
        }
    }
    pushed.map(|commit| PushResult { commit_sha: commit.to_string() })
}

/// Commit the staged site on top of `base` and force-push it, if the remote branch is still at `base`.
/// `sending` becomes true just before the upload; while it is false, the remote is certainly unchanged.
fn commit_and_push(
    git_repo: &git2::Repository,
    url: &str,
    base: Option<git2::Oid>,
    branch: &str,
    token: &str,
    sending: &Cell<bool>,
) -> Result<git2::Oid, DeployError> {
    let mut remote = git_repo.remote_anonymous(url).map_err(push_err)?;
    send_large_files_whole(git_repo).map_err(push_err)?;
    let commit_oid = stage_and_commit(git_repo, base)?;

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
    // Someone may have published since `base` was fetched or remembered, and a forced push would drop their
    // commit. libgit2 runs this before it sends anything, with the tip the remote just listed (all zeros:
    // no such branch). git itself refuses the update if the branch moves after that list.
    let expected_tip = base.unwrap_or_else(git2::Oid::zero);
    callbacks.push_negotiation(move |updates| {
        if updates.iter().all(|update| update.src() == expected_tip) {
            sending.set(true);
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
    Ok(commit_oid)
}

/// Push the staged site tree at `dir` to `owner/repo`'s `branch` as one pack (Q-13). `dir` is an
/// absolute path the webview staged via the Tauri fs plugin; its contents become the deployed site.
#[tauri::command]
pub async fn gh_push_tree(
    app: tauri::AppHandle,
    dir: String,
    owner: String,
    repo: String,
    branch: String,
    token: String,
) -> Result<PushResult, DeployError> {
    tauri::async_runtime::spawn_blocking(move || {
        let cache_dir = app.path().app_cache_dir().ok();
        push_tree_blocking(&dir, &owner, &repo, &branch, &token, cache_dir.as_deref())
    })
    .await
    .unwrap_or_else(|_| Err(DeployError::new("push", "The upload task did not complete.")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::git_http_server::GitHttpServer;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
    use std::sync::Arc;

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
            push_tree_to_url(dir1.path().to_str().unwrap(), url, "gh-pages", "unused-token", None)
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
            push_tree_to_url(dir2.path().to_str().unwrap(), url, "gh-pages", "unused-token", None)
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
                    None,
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
                None,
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

    /// The remembered commit is the parent, so nothing has to come back from the server first.
    #[test]
    fn a_republish_from_the_same_computer_downloads_nothing() {
        let root = remote_with_publishes(0);
        let (server, downloads) = serve_counting_downloads(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        let first = publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
        let objects_before = count_objects(&bare_path(root.path()));
        downloads.store(0, SeqCst);

        let second = publish_from(computer.path(), &server.url("site.git"), 2).expect("republish");

        assert_eq!(downloads.load(SeqCst), 0, "no request to download the site");
        assert_eq!(tip_and_commits(root.path()), (Some(second.commit_sha.clone()), 2));
        assert_eq!(parent_of(root.path(), &second.commit_sha), first.commit_sha);
        let new_objects = 3; // changed.bin + tree + commit
        assert_eq!(count_objects(&bare_path(root.path())), objects_before + new_objects);
    }

    #[test]
    fn a_branch_moved_by_someone_else_is_downloaded_and_their_publish_is_kept() {
        let root = remote_with_publishes(0);
        let (server, downloads) = serve_counting_downloads(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
        let theirs = publish(bare_path(root.path()).to_str().unwrap(), 50).expect("the other publish");

        let ours = publish_from(computer.path(), &server.url("site.git"), 2).expect("republish");

        assert_eq!(tip_and_commits(root.path()), (Some(ours.commit_sha.clone()), 3));
        assert_eq!(parent_of(root.path(), &ours.commit_sha), theirs.commit_sha);
        downloads.store(0, SeqCst);
        publish_from(computer.path(), &server.url("site.git"), 3).expect("the next republish");
        assert_eq!(downloads.load(SeqCst), 0, "the memory was brought up to date");
        assert_eq!(tip_and_commits(root.path()).1, 4);
    }

    #[test]
    fn a_missing_or_damaged_memory_only_costs_the_download() {
        let root = remote_with_publishes(0);
        let (server, downloads) = serve_counting_downloads(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
        type Damage = fn(&mut Vec<u8>);
        let damages: [(&str, Damage); 6] = [
            ("empty", |file| file.clear()),
            ("cut inside the id", |file| file.truncate(20)),
            ("cut after the id", |file| file.truncate(40)),
            ("cut inside the pack", |file| file.truncate(file.len() - 30)),
            ("one wrong id digit", |file| file[7] = if file[7] == b'0' { b'1' } else { b'0' }),
            ("one wrong pack byte", |file| {
                let middle = 40 + (file.len() - 40) / 2;
                file[middle] ^= 0x10;
            }),
        ];
        for (commits, (name, damage)) in (2..).zip(damages) {
            let memory = only_memory(computer.path());
            let mut bytes = std::fs::read(&memory).expect("memory");
            damage(&mut bytes);
            std::fs::write(&memory, bytes).unwrap();
            downloads.store(0, SeqCst);

            let pushed = publish_from(computer.path(), &server.url("site.git"), commits as u32)
                .unwrap_or_else(|err| panic!("{name}: {}", err.message));

            assert!(downloads.load(SeqCst) > 0, "{name}: the damage was noticed");
            assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), commits), "{name}");
        }
        std::fs::remove_file(only_memory(computer.path())).unwrap();
        let pushed = publish_from(computer.path(), &server.url("site.git"), 99).expect("no memory");
        assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), 8));
    }

    /// After sending began, the server may hold the new publish or not. Sending again could publish twice,
    /// so the error is returned, and the next publish asks the server.
    #[test]
    fn a_push_that_fails_part_way_is_sent_once_and_forgotten() {
        for by_a_server_rule in [false, true] {
            let root = remote_with_publishes(0);
            let computer = tempfile::tempdir().expect("tempdir");
            let refuse = Arc::new(AtomicBool::new(false));
            let uploads = Arc::new(AtomicUsize::new(0));
            let (refusing, count) = (refuse.clone(), uploads.clone());
            let server = serve(root.path(), move |target, body| {
                let upload = target.ends_with("/git-receive-pack") && contains(body, b"PACK");
                if !upload || !refusing.load(SeqCst) {
                    return None;
                }
                count.fetch_add(1, SeqCst);
                (!by_a_server_rule).then_some(500)
            });
            publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
            let before = tip_and_commits(root.path());
            let hook = bare_path(root.path()).join("hooks").join("update");
            if by_a_server_rule {
                write_refusing_hook(&hook);
            }
            refuse.store(true, SeqCst);

            let result = publish_from(computer.path(), &server.url("site.git"), 2);

            assert_eq!(result.err().expect("the author is told").kind, "push");
            assert_eq!(uploads.load(SeqCst), 1, "sent once");
            assert_eq!(tip_and_commits(root.path()), before);
            assert_eq!(memories(computer.path()), Vec::<PathBuf>::new(), "the memory is deleted");

            refuse.store(false, SeqCst);
            let _ = std::fs::remove_file(&hook);
            let again = publish_from(computer.path(), &server.url("site.git"), 3).expect("a later try");
            assert_eq!(tip_and_commits(root.path()), (Some(again.commit_sha), 2));
        }
    }

    #[test]
    fn a_publish_refused_before_sending_says_so_and_keeps_the_memory() {
        let root = remote_with_publishes(0);
        let computer = tempfile::tempdir().expect("tempdir");
        let (signed_out, downloads) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicUsize::new(0)));
        let (refusing, count) = (signed_out.clone(), downloads.clone());
        let server = serve(root.path(), move |target, _| {
            count.fetch_add(usize::from(target.contains("git-upload-pack")), SeqCst);
            refusing.load(SeqCst).then_some(401)
        });
        publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
        let before = tip_and_commits(root.path());
        signed_out.store(true, SeqCst);

        assert_says_nothing_was_published(publish_from(computer.path(), &server.url("site.git"), 2));

        assert_eq!(tip_and_commits(root.path()), before);
        signed_out.store(false, SeqCst);
        downloads.store(0, SeqCst);
        publish_from(computer.path(), &server.url("site.git"), 3).expect("signed in again");
        assert_eq!(downloads.load(SeqCst), 0, "the memory was still good");
    }

    #[test]
    fn two_repositories_and_two_branches_are_remembered_apart() {
        let (one, two) = (remote_with_publishes(0), remote_with_publishes(0));
        let (server_one, downloads_one) = serve_counting_downloads(one.path());
        let (server_two, downloads_two) = serve_counting_downloads(two.path());
        let computer = tempfile::tempdir().expect("tempdir");
        let targets = [
            (server_one.url("site.git"), "gh-pages"),
            (server_two.url("site.git"), "gh-pages"),
            (server_one.url("site.git"), "other"),
        ];
        for round in 0..2 {
            downloads_one.store(0, SeqCst);
            downloads_two.store(0, SeqCst);
            for (version, (url, branch)) in (round * 10..).zip(&targets) {
                let staging = site(version);
                push_tree_to_url(staging.path().to_str().unwrap(), url, branch, TOKEN, Some(computer.path()))
                    .expect("publish");
            }
        }
        assert_eq!(memories(computer.path()).len(), 3);
        assert_eq!((downloads_one.load(SeqCst), downloads_two.load(SeqCst)), (0, 0), "second round");
        assert_eq!(tip_and_commits(one.path()).1, 2);
        assert_eq!(tip_and_commits(two.path()).1, 2);
    }

    #[test]
    fn a_memory_that_cannot_be_written_does_not_fail_the_publish() {
        let root = remote_with_publishes(0);
        let server = serve(root.path(), |_, _| None);
        let not_a_folder = tempfile::NamedTempFile::new().expect("temp file");

        for commits in 1..=2 {
            let pushed = publish_from(not_a_folder.path(), &server.url("site.git"), commits as u32)
                .expect("the site is published");
            assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), commits));
        }
    }

    #[test]
    fn the_memory_holds_no_file_contents_and_sign_out_removes_it() {
        let root = remote_with_publishes(0);
        let server = serve(root.path(), |_, _| None);
        let computer = tempfile::tempdir().expect("tempdir");
        let url = server.url("site.git");
        publish_from(computer.path(), &url, 1).expect("publish");

        let empty = tempfile::tempdir().expect("tempdir");
        let last = LastPublish::of(computer.path(), &url, "gh-pages").expect("memory");
        let (repo, _) = last.recall(empty.path()).expect("a usable memory");
        let odb = repo.odb().expect("odb");
        let mut kinds = Vec::new();
        odb.foreach(|id| {
            let object = odb.read(*id).expect("object");
            assert!(!contains(object.data(), TOKEN.as_bytes()));
            kinds.push(object.kind().to_string());
            true
        })
        .expect("odb foreach");
        kinds.sort();
        assert_eq!(kinds, ["commit", "tree"]);

        LastPublish::forget_all(computer.path());
        assert_eq!(memories(computer.path()), Vec::<PathBuf>::new());
    }

    /// The new commit is built without the old files at hand, so check it with a second program: after each
    /// kind of change, the server's tree must be the one that `git` itself makes from the same folder, and
    /// the server's repository must be complete.
    #[test]
    fn republishes_without_a_download_match_what_git_makes_of_the_same_folder() {
        let root = remote_with_publishes(0);
        let bare = bare_path(root.path());
        git(&["-C", bare.to_str().unwrap(), "config", "receive.fsckObjects", "true"]);
        let (server, downloads) = serve_counting_downloads(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        // Each round is a whole site: path and contents.
        let rounds: [&[(&str, &str)]; 6] = [
            &[("index.html", "home"), ("a/b/one.json", "1"), ("a/two.json", "2"), ("img/p.jpg", "photo")],
            // A change deep down, an added file, and everything else left alone.
            &[("index.html", "home"), ("a/b/one.json", "1!"), ("a/two.json", "2"), ("img/p.jpg", "photo"), ("new/x", "x")],
            // A folder renamed, a file deleted, a copy made.
            &[("index.html", "home"), ("c/b/one.json", "1!"), ("img/p.jpg", "photo"), ("img/copy.jpg", "photo")],
            // A folder becomes a file, and a file becomes a folder.
            &[("index.html/deep", "home"), ("c", "was a folder"), ("img/p.jpg", "photo")],
            // Contents that only an older publish had come back.
            &[("index.html", "home"), ("a/b/one.json", "1"), ("a/two.json", "2"), ("img/p.jpg", "photo")],
            // Nothing changed.
            &[("index.html", "home"), ("a/b/one.json", "1"), ("a/two.json", "2"), ("img/p.jpg", "photo")],
        ];
        for (round, files) in rounds.iter().enumerate() {
            let staging = tempfile::tempdir().expect("tempdir");
            for (path, contents) in *files {
                let path = staging.path().join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, contents).unwrap();
            }
            let expected = tree_made_by_git(staging.path());
            if round == 1 {
                downloads.store(0, SeqCst);
            }

            let pushed = push_tree_to_url(
                staging.path().to_str().unwrap(),
                &server.url("site.git"),
                "gh-pages",
                TOKEN,
                Some(computer.path()),
            )
            .expect("publish");

            let published = git(&["-C", bare.to_str().unwrap(), "rev-parse", "gh-pages^{tree}"]);
            assert_eq!(published, expected, "round {round}");
            assert_eq!(tip_and_commits(root.path()), (Some(pushed.commit_sha), round + 1));
        }
        assert_eq!(downloads.load(SeqCst), 0, "every republish used the memory");
        git(&["-C", bare.to_str().unwrap(), "fsck", "--full", "--strict"]);
    }

    /// GitHub puts the author's own web address into the branch as a commit, so the next publish downloads once. After
    /// that the memory has it, and the address stays without a download.
    #[test]
    fn the_authors_own_web_address_stays_and_other_files_go() {
        let root = remote_with_publishes(0);
        let bare = bare_path(root.path());
        git(&["-C", bare.to_str().unwrap(), "config", "receive.fsckObjects", "true"]);
        let (server, downloads) = serve_counting_downloads(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        publish_from(computer.path(), &server.url("site.git"), 1).expect("first publish");
        let by_hand = site(1);
        std::fs::write(by_hand.path().join("CNAME"), "library.example.org\n").unwrap();
        std::fs::write(by_hand.path().join("robots.txt"), "User-agent: *\n").unwrap();
        push_tree_to_url(by_hand.path().to_str().unwrap(), bare.to_str().unwrap(), "gh-pages", TOKEN, None)
            .expect("the commit that GitHub makes");

        for (version, downloaded) in [(2, true), (3, false), (4, false)] {
            downloads.store(0, SeqCst);
            publish_from(computer.path(), &server.url("site.git"), version).expect("republish");
            assert_eq!(downloads.load(SeqCst) > 0, downloaded, "version {version}");
            let names = git(&["-C", bare.to_str().unwrap(), "ls-tree", "--name-only", "gh-pages"]);
            assert_eq!(names, "CNAME\nchanged.bin\nindex.html", "version {version}");
            let address = git(&["-C", bare.to_str().unwrap(), "show", "gh-pages:CNAME"]);
            assert_eq!(address, "library.example.org");
        }
        git(&["-C", bare.to_str().unwrap(), "fsck", "--full", "--strict"]);
    }

    /// The author's own git settings are for their own work. Whatever these say, the server must get each file of
    /// the site with its own bytes, on a first publish and on an update.
    #[test]
    fn a_publish_does_not_obey_the_authors_own_git_settings() {
        // libgit2 looks for the settings below HOME, once for each process. So each case runs this same test in
        // a process of its own, with a home folder made for it. This computer's own settings are not read.
        const HOME: &str = "ARCHIE_TEST_GIT_HOME";
        if std::env::var_os(HOME).is_some() {
            return publishes_every_file_with_its_own_bytes();
        }
        let cases = [
            ("an ignore list", "excludesFile = ~/names", "*.woff2\nassets/\n"),
            ("Windows line ends", "autocrlf = true", ""),
            ("a list of text files", "attributesFile = ~/names", "*.csv text\n"),
            ("a list of files with an id", "attributesFile = ~/names", "*.html ident\n"),
            ("names that differ in case only", "ignorecase = true", ""),
            ("links and modes", "symlinks = false\n\tfileMode = true", ""),
        ];
        let (_, this_module) = module_path!().split_once("::").expect("inside a crate");
        let this_test = format!("{this_module}::a_publish_does_not_obey_the_authors_own_git_settings");
        let mut failures = Vec::new();
        for (name, setting, names) in cases {
            let home = tempfile::tempdir().expect("tempdir");
            std::fs::write(home.path().join(".gitconfig"), format!("[core]\n\t{setting}\n")).unwrap();
            std::fs::write(home.path().join("names"), names).unwrap();
            let run = std::process::Command::new(std::env::current_exe().expect("this test program"))
                .args(["--exact", &this_test])
                .env(HOME, home.path())
                .env("HOME", home.path())
                .env("XDG_CONFIG_HOME", home.path())
                .output()
                .expect("a second process");
            let said = String::from_utf8_lossy(&run.stdout).into_owned();
            if !run.status.success() || !said.contains("1 passed") {
                failures.push(format!("{name}: {said}"));
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    fn publishes_every_file_with_its_own_bytes() {
        use std::os::unix::fs::PermissionsExt;
        // The settings of the case are really in force, so a pass is not a home folder that nobody read.
        let settings = git2::Config::open_default().expect("the settings of the case");
        let own = std::env::var("HOME").unwrap();
        assert_eq!(git2::Config::find_global().expect("a settings file"), Path::new(&own).join(".gitconfig"));
        assert!(settings.entries(Some("core\\..*")).unwrap().next().is_some());

        let root = remote_with_publishes(0);
        let bare = bare_path(root.path());
        let computer = tempfile::tempdir().expect("tempdir");
        for version in ["one", "two"] {
            let mut site: Vec<(&str, Vec<u8>)> = vec![
                ("empty.txt", Vec::new()),
                ("fonts/title.woff2", vec![0, 159, 146, 150, 13, 10]),
                ("index.html", format!("<p>{version} $Id: mine$\r\n").into_bytes()),
                ("notes.csv", b"a,b\r\n1,2\r\n".to_vec()),
                ("one/assets/PLATE.jpg", b"large letters".to_vec()),
                ("one/assets/plate.jpg", b"small letters".to_vec()),
                ("\u{fc}n\u{ef}/\u{df}.json", b"{}".to_vec()),
            ];
            let staging = tempfile::tempdir().expect("tempdir");
            for (path, bytes) in &site {
                let path = staging.path().join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(&path, bytes).unwrap();
            }
            // Some disks show every file as a program.
            let program = std::fs::Permissions::from_mode(0o755);
            std::fs::set_permissions(staging.path().join("notes.csv"), program).unwrap();

            push_tree_to_url(
                staging.path().to_str().unwrap(),
                bare.to_str().unwrap(),
                "gh-pages",
                TOKEN,
                Some(computer.path()),
            )
            .expect("publish");

            site.sort();
            let expected: Vec<_> =
                site.into_iter().map(|(path, bytes)| (path.to_string(), 0o100644, bytes)).collect();
            assert_eq!(published_files(root.path()), expected, "version {version}");
        }
    }

    /// Path, mode and bytes of every file at the branch's tip, in the order of their paths.
    fn published_files(root: &Path) -> Vec<(String, i32, Vec<u8>)> {
        let bare = git2::Repository::open(bare_path(root)).expect("open bare remote");
        let tip = bare.find_reference("refs/heads/gh-pages").unwrap().peel_to_tree().unwrap();
        let mut files = Vec::new();
        tip.walk(git2::TreeWalkMode::PreOrder, |folder, entry| {
            if entry.kind() == Some(git2::ObjectType::Blob) {
                let bytes = bare.find_blob(entry.id()).expect("the server has it").content().to_vec();
                files.push((format!("{folder}{}", entry.name().unwrap()), entry.filemode(), bytes));
            }
            git2::TreeWalkResult::Ok
        })
        .unwrap();
        files.sort();
        files
    }

    /// git compares files of about one size, to send only the difference. That takes minutes for photos and finds
    /// nothing, so a large file must go as it is. These two would be sent as one and a small difference. An update of
    /// libgit2 that reads the limit from another setting fails here.
    #[test]
    fn a_first_publish_does_not_compare_large_files() {
        let root = remote_with_publishes(0);
        let staging = tempfile::tempdir().expect("tempdir");
        let mut photo = random_bytes(1, 60_000);
        std::fs::write(staging.path().join("one.jpg"), &photo).unwrap();
        photo[30_000] ^= 1;
        std::fs::write(staging.path().join("two.jpg"), &photo).unwrap();
        let bare = bare_path(root.path());

        push_tree_to_url(staging.path().to_str().unwrap(), bare.to_str().unwrap(), "gh-pages", TOKEN, None)
            .expect("publish");

        let sent: u64 = pack_files(&bare).iter().map(|(_, size)| size).sum();
        assert!(sent > 120_000, "both files whole, not {sent} bytes");
    }

    /// An update must not compress and store the photos again: they are on the server. A photo in another place is
    /// still the same photo. It is the same for a computer that remembers the last publish and for one that
    /// downloads it.
    #[test]
    fn an_update_stores_only_the_files_that_changed() {
        let photo = random_bytes(1, 60_000);
        let site = |folder: &str, text: &str| {
            let staging = tempfile::tempdir().expect("tempdir");
            std::fs::create_dir(staging.path().join(folder)).unwrap();
            std::fs::write(staging.path().join(folder).join("photo.jpg"), &photo).unwrap();
            std::fs::write(staging.path().join("same.html"), "same").unwrap();
            std::fs::write(staging.path().join("text.html"), text).unwrap();
            staging
        };
        for remembers in [true, false] {
            let root = remote_with_publishes(0);
            let bare = bare_path(root.path());
            let computer = tempfile::tempdir().expect("tempdir");
            let push = |staging: &tempfile::TempDir| {
                let memory = remembers.then_some(computer.path());
                push_tree_to_url(staging.path().to_str().unwrap(), bare.to_str().unwrap(), "gh-pages", TOKEN, memory)
                    .expect("publish");
            };
            let first = site("one", "1");
            push(&first);
            assert_eq!(stored_files(first.path()).len(), 3, "a first publish stores each file");

            for (folder, text) in [("one", "2"), ("two", "3")] {
                let update = site(folder, text);
                push(&update);
                let changed = git2::Oid::hash_object(git2::ObjectType::Blob, text.as_bytes()).unwrap();
                assert_eq!(stored_files(update.path()), [changed], "remembers: {remembers}");
                let expected = [
                    ("same.html".to_string(), 0o100644, b"same".to_vec()),
                    ("text.html".to_string(), 0o100644, text.into()),
                    (format!("{folder}/photo.jpg"), 0o100644, photo.clone()),
                ];
                let mut expected = expected.to_vec();
                expected.sort();
                assert_eq!(published_files(root.path()), expected);
            }
        }
    }

    /// Every file that a publish itself put into the repository in `staging`. What it remembered or downloaded is in a
    /// pack, not here.
    fn stored_files(staging: &Path) -> Vec<git2::Oid> {
        let repo = git2::Repository::open(staging).expect("staging repo");
        let mut files = Vec::new();
        for folder in std::fs::read_dir(staging.join(".git/objects")).unwrap().map(|entry| entry.unwrap()) {
            let start = folder.file_name().into_string().unwrap();
            if start.len() != 2 {
                continue; // `info` and `pack`
            }
            for rest in std::fs::read_dir(folder.path()).unwrap() {
                let id = format!("{start}{}", rest.unwrap().file_name().to_str().unwrap());
                let id = git2::Oid::from_str(&id).unwrap();
                if repo.find_blob(id).is_ok() {
                    files.push(id);
                }
            }
        }
        files
    }

    /// Bytes that do not compress, others for each `seed`.
    fn random_bytes(seed: u32, length: usize) -> Vec<u8> {
        let mut x = 0x9e37_79b9u32.wrapping_mul(seed + 1);
        (0..length)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x as u8
            })
            .collect()
    }

    const TOKEN: &str = "secret-test-token";

    /// Run the `git` program, which must succeed, without this computer's own git settings.
    fn git(args: &[&str]) -> String {
        let output = std::process::Command::new("git")
            .args(args)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .expect("the `git` program is installed");
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn tree_made_by_git(site: &Path) -> String {
        let scratch = tempfile::tempdir().expect("tempdir");
        let git_dir = format!("--git-dir={}", scratch.path().join("repo").display());
        let work_tree = format!("--work-tree={}", site.display());
        git(&[&git_dir, "init", "--quiet", "--bare"]);
        git(&[&git_dir, "config", "core.bare", "false"]);
        git(&[&git_dir, &work_tree, "add", "--all", site.to_str().unwrap()]);
        git(&[&git_dir, "write-tree"])
    }

    /// Publish from a computer that keeps its memory of the last publish in `cache_dir`.
    fn publish_from(cache_dir: &Path, url: &str, version: u32) -> Result<PushResult, DeployError> {
        let staging = site(version);
        push_tree_to_url(staging.path().to_str().unwrap(), url, "gh-pages", TOKEN, Some(cache_dir))
    }

    /// Every file the computer keeps, unfinished ones included.
    fn memories(cache_dir: &Path) -> Vec<PathBuf> {
        let Ok(files) = std::fs::read_dir(cache_dir.join("last-publish")) else { return Vec::new() };
        files.map(|file| file.expect("entry").path()).collect()
    }

    fn only_memory(cache_dir: &Path) -> PathBuf {
        let files = memories(cache_dir);
        assert_eq!(files.len(), 1, "one memory and no leftovers: {files:?}");
        files[0].clone()
    }

    /// Counts the requests that a download needs; a push makes none of them.
    fn serve_counting_downloads(root: &Path) -> (GitHttpServer, Arc<AtomicUsize>) {
        let downloads = Arc::new(AtomicUsize::new(0));
        let count = downloads.clone();
        let server = serve(root, move |target, _| {
            count.fetch_add(usize::from(target.contains("git-upload-pack")), SeqCst);
            None
        });
        (server, downloads)
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|window| window == needle)
    }

    fn parent_of(root: &Path, commit: &str) -> String {
        let bare = git2::Repository::open(bare_path(root)).expect("open bare remote");
        let commit = bare.revparse_single(commit).unwrap().peel_to_commit().unwrap();
        assert_eq!(commit.parent_count(), 1);
        commit.parent_id(0).unwrap().to_string()
    }

    fn write_refusing_hook(hook: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(hook, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A staged site whose one large file differs in every `version` and does not compress.
    fn site(version: u32) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("index.html"), b"<h1>same every time</h1>").unwrap();
        std::fs::write(dir.path().join("changed.bin"), random_bytes(version, 32_768)).unwrap();
        dir
    }

    fn publish(url: &str, version: u32) -> Result<PushResult, DeployError> {
        push_tree_to_url(site(version).path().to_str().unwrap(), url, "gh-pages", TOKEN, None)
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
        let result = push_tree_blocking(dir.path().to_str().unwrap(), &owner, &repo, "gh-pages", &token, None)
            .expect("push succeeds");
        eprintln!("push_live: commit {} in {:?}", result.commit_sha, started.elapsed());
    }
}
