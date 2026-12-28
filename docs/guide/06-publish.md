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

The next time, Archie starts from the destination of your last publish.
**Change where this publishes…** keeps the old site until a publish to another
place is done.

While Archie works, it shows the step and how far it is. You can close the box and
go on working. **Publish library** brings you back to it. Keep the tab or the app
open until the publish is done.

A folder destination writes a site to a folder that you choose. Folder access
depends on the browser or desktop app. A static web host can serve that folder.

Desktop Studio offers GitHub sign-in with a device code. **Continue with GitHub**
starts the flow. Archie uses the OS keyring to retain the token for later visits.
If the keyring is unavailable, Archie reports that it cannot keep you signed in.
**Sign out** clears the stored credential and the list of published file names that
Archie keeps to make the next publish faster.

The desktop flow uploads the site and attempts to enable GitHub Pages. If GitHub needs manual setup, Archie shows the remaining
steps and the site address.

Browser Studio publishes with a personal access token:

1. Select **Create a repository on GitHub**, and create it there.
2. Copy its address, and paste it into **Owner** or **Repository**. It fills both.
3. Select **Create a token on GitHub**. The permissions are filled in. Under
   **Repository access**, choose only this repository.
4. Paste the token, then select **Publish**.

Archie sends the token only to GitHub. It asks for a token at each publish, because
it never stores one. The other fields are filled in the next time.

The site goes to the `gh-pages` branch, and replaces everything there but a
domain of your own, if you set one on GitHub. To use another branch, open
**Branch and original photos**. If something must be repaired before you can publish,
the reason is at the **Publish** button.

## Export a copy

1. Select **Export…**. On the library page it is in the **Library** menu.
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

The library, each exhibit, and each object can have attribution and license
information. For an exhibit, open its **About** page. For the library or an object,
open its details. Published output carries these credits with the material.

The [delivery capabilities](../CAPABILITIES.md) describe storage, offline access,
and export limits.

← Back to the [guide index](README.md)
