# Publish

Publishing writes your library as a static site. The output includes the exhibit
data, static pages, and an interactive reader. Visitors can browse the exhibits
without an application server.

**Preview**, **Publish library** and **Export…** are at the top of the library, of
each exhibit and of each media item. **Preview** shows what a visitor sees and
publishes nothing. It opens at the exhibit on screen, or at the front page when you
are in the library.

## Publish a site

1. Select **Publish library**.
2. Choose where the library will live.
3. If Archie asks for media quality, choose the quality for this destination.
4. Complete the steps for that destination.

Archie remembers the destination for later updates.

A folder destination writes a site to a folder that you choose. Folder access
depends on the browser or desktop app. A static web host can serve that folder.

Desktop Studio offers GitHub sign-in with a device code. **Continue with GitHub**
starts the flow. Archie uses the OS keyring to retain the token for later visits.
If the keyring is unavailable, Archie reports that it cannot keep you signed in.
**Sign out** clears the stored credential and the list of published file names that
Archie keeps to make the next publish faster.

The desktop flow uploads the site and attempts to enable GitHub Pages. If GitHub needs manual setup, Archie shows the remaining
steps and the site address.

Browser Studio offers an advanced **I already use GitHub** path. This form takes
a repository owner, repository name, branch, and personal access token. The default
branch is `gh-pages`. The token stays in memory for the attempt and clears after
completion, failure, or dismissal.

## Export a copy

1. Select **Export…**.
2. Choose the copy that fits your task.

- **A working copy** produces a `.archie.zip` for exchange, or for later editing in Studio.
  If Archie does not know your name yet, it asks here. The name is optional. It goes on the notes that you write from then on.
  The copy holds every exhibit. To send only some of a large library, select **Choose exhibits**, then **Select none**, and tick the ones to send.
- **One `.html` file** includes a reader for direct opening, subject to the size limit in the dialog.
- **A folder with the reader built in** produces a site for static hosting.
- **A deposit copy** includes checksums in a BagIt archive layout.

Export keeps the remembered publish destination. Local assets travel with the
appropriate copy. Remote media still depends on its source. The Viewer can open
a working copy, but the archive alone does not contain the Viewer application.

## Where a photo was taken

A phone writes the place into each photo and video. Archie takes it out of every
copy that you publish or export. It also takes out the camera maker's own notes,
because they can hold a place. The picture, author, copyright and date stay.

Your own library and your saves keep everything. For a backup, use a save.

If Archie cannot be sure about a file, the copy is still made, and Archie names the
file. This happens with a damaged file, or with some action camera and WebM videos.
Archie does not change words that you wrote, such as a title, a note or a file name.

A site that you published before this version can still hold the places. Publish it
again to replace the files. On GitHub, the branch keeps its older versions.

## Credit the sources

Library, exhibit, and object details can include attribution and license
information. Published output carries these credits with the material.

The [delivery capabilities](../CAPABILITIES.md) describe storage, offline access,
and export limits.

← Back to the [guide index](README.md)
