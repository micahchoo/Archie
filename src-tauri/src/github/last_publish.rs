// The last publish, remembered on this computer. A push needs the branch's current commit and its folder
// listings, to know which files the server already has. Archie made that commit itself, so it keeps those
// few objects in a small file instead of downloading the whole site again to get them.
//
// The file is only a shortcut. Whoever uses it must check that the branch is still at the remembered
// commit, and must download as before when it is not, or when `recall` finds nothing usable.
//
// It holds the site's file names and hashes, never the token, and the contents of one file only: the author's own web
// address (`DOMAIN_FILE`), which the next publish has to put back without a download.

use std::io::Write;
use std::path::{Path, PathBuf};

/// At the top of the branch, GitHub keeps the author's own web address in this file. Archie never writes it.
pub const DOMAIN_FILE: &str = "CNAME";
/// The entry for it in a published commit's top folder.
pub fn domain_file(root: &git2::Tree) -> Option<git2::Oid> {
    root.get_name(DOMAIN_FILE).filter(|entry| entry.kind() == Some(git2::ObjectType::Blob)).map(|entry| entry.id())
}

const FOLDER: &str = "last-publish";
/// The file starts with the commit's id in hex. A git pack of the commit and its trees follows.
const ID_LENGTH: usize = 40;

pub struct LastPublish {
    file: PathBuf,
}

impl LastPublish {
    /// The memory for one branch of one repository. Nothing is read or written yet.
    pub fn of(cache_dir: &Path, url: &str, branch: &str) -> Result<Self, git2::Error> {
        // A git ref cannot contain a line break, so two different pairs cannot give the same text.
        let key = format!("{url}\n{branch}");
        let name = git2::Oid::hash_object(git2::ObjectType::Blob, key.as_bytes())?;
        Ok(LastPublish { file: cache_dir.join(FOLDER).join(name.to_string()) })
    }

    /// Start a repository in `staging` that already knows the remembered commit. `None` when there is no
    /// usable memory; `staging` may then hold a half-made `.git`.
    pub fn recall(&self, staging: &Path) -> Option<(git2::Repository, git2::Oid)> {
        let bytes = std::fs::read(&self.file).ok()?;
        let (id, pack) = bytes.split_at_checked(ID_LENGTH)?;
        let commit = git2::Oid::from_str(std::str::from_utf8(id).ok()?).ok()?;

        let repo = git2::Repository::init(staging).ok()?;
        {
            let odb = repo.odb().ok()?;
            let mut writer = odb.packwriter().ok()?;
            writer.write_all(pack).ok()?;
            writer.commit().ok()?; // checks the pack's own checksum, so a damaged file stops here
        }
        repo.find_commit(commit).ok()?;
        // The older commits are not here. This is how git records that, and it is read on opening.
        std::fs::write(repo.path().join("shallow"), format!("{commit}\n")).ok()?;
        Some((git2::Repository::open(staging).ok()?, commit))
    }

    /// Remember `commit`, which the server has just accepted. Best effort: the site is already published,
    /// so a failure here only means that the next publish downloads.
    pub fn remember(&self, repo: &git2::Repository, commit: git2::Oid) {
        let Ok(pack) = pack_without_files(repo, commit) else { return };
        // Written beside the real file and then renamed, so a crash cannot leave half a file in its place.
        let unfinished = self.file.with_extension(commit.to_string());
        let written = std::fs::create_dir_all(self.file.parent().unwrap_or(Path::new("")))
            .and_then(|()| std::fs::write(&unfinished, [commit.to_string().as_bytes(), &pack].concat()))
            .and_then(|()| std::fs::rename(&unfinished, &self.file));
        if written.is_err() {
            let _ = std::fs::remove_file(&unfinished);
        }
    }

    pub fn forget(&self) {
        let _ = std::fs::remove_file(&self.file);
    }

    /// Forget every repository, for sign-out: the file names of a private site must not stay behind.
    pub fn forget_all(cache_dir: &Path) {
        let _ = std::fs::remove_dir_all(cache_dir.join(FOLDER));
    }
}

/// A pack of `commit`, every folder listing below it, and the author's own web address.
fn pack_without_files(repo: &git2::Repository, commit: git2::Oid) -> Result<Vec<u8>, git2::Error> {
    let root = repo.find_commit(commit)?.tree()?;
    let mut objects = vec![root.id()];
    objects.extend(domain_file(&root));
    root.walk(git2::TreeWalkMode::PreOrder, |_, entry| {
        if entry.kind() == Some(git2::ObjectType::Tree) {
            objects.push(entry.id());
        }
        git2::TreeWalkResult::Ok
    })?;
    let mut pack = repo.packbuilder()?;
    pack.insert_object(commit, None)?;
    for object in objects {
        pack.insert_object(object, None)?;
    }
    let mut bytes = git2::Buf::new();
    pack.write_buf(&mut bytes)?;
    Ok(bytes.to_vec())
}
