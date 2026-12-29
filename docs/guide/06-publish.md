# Publish

Publishing writes your library as a static site. The output includes the exhibit
data, static pages, and an interactive reader. Visitors can browse the exhibits
without an application server.

**Preview**, **Publish library** and **Export…** are at the top of the library, of
each exhibit and of each media item. **Preview** shows what a visitor sees and
publishes nothing. It opens at the exhibit on screen, or at the front page when you
are in the library.

## Publish a site

1. Select **Publish library**. This sends nothing. The first time, Archie asks what
   you want to do.
2. Select **Put it on the web**. The other two answers, **Give it to somebody** and
   **Keep a copy**, lead to the [copies](#export-a-copy).
3. Choose where your website should be: on GitHub Pages, in a folder on this
   computer, or in storage that you rent.
4. Read the line about quality. It says what Archie chose for this library. Select
   **Change** for the other choice.
5. Complete the steps for that place.

Before the button that sends the site, **When you press Publish** says what goes,
where to, who can see it, and what it replaces.

The next time, Archie starts from the place of your last publish, so it takes two
presses.
**Change where this publishes…** keeps the old site until a publish to another
place is done.

While Archie works, it shows the step and how far it is. You can close the box and
go on working. **Publish library** brings you back to it. Keep the tab or the app
open until the publish is done.

A folder gets the finished website as files. It is not online until you, or somebody
who helps you, put the folder on a web host. Folder access depends on the browser or
desktop app.

Before you upload a newer version, delete the old one on the web host. An upload over
it leaves old files online, also of what you hid or deleted since.

Desktop Studio offers GitHub sign-in with a device code. **Continue with GitHub**
starts the flow. When you are signed in and have a site, **Publish changes** sends it at once. Archie uses the OS keyring to retain the token for later visits.
If the keyring is unavailable, Archie reports that it cannot keep you signed in.
**Sign out** clears the stored credential and the list of published file names that
Archie keeps to make the next publish faster.

The desktop flow uploads the site and attempts to enable GitHub Pages. If GitHub needs manual setup, Archie shows the remaining
steps and the site address.

Browser Studio publishes with a personal access token:

1. Make a GitHub account, if you have none. GitHub is a company that keeps files for
   people, and it makes free websites from them.
2. Select **Create a repository on GitHub**, and create it there. A repository is a
   folder with a name, on GitHub's computers.
3. Copy its address, and paste it into **Address of the repository**.
4. Select **Create a token on GitHub**. An access token is a long code that lets
   Archie put the site in the repository, so you never give Archie your password.
   The permissions are filled in. Under **Repository access**, choose only this
   repository. Copy the code: GitHub shows it only once.
5. Paste the token, read **When you press Publish**, then select **Publish**.

You do the first three steps once. A token works for 30 days, if you do not choose
another time on GitHub. Archie sends it only to GitHub, to look at the place and to
publish. It never stores a token, so it asks for one at each publish. Keep the token
where you keep your passwords to use it again.

When the address and the token are there, Archie asks GitHub what is on the branch, and
names what goes away: files and folders that Archie did not make, also in the folder of
an exhibit, exhibits that you deleted or renamed, and the exhibits whose original
photos go. It does not name its own other old files. In a site that an older Archie
made, or in a very large one, it cannot always tell your files from its own: then the
screen says that there can be more, or you see the general warning. You see that
warning also when GitHub gives no answer. You can still publish.

In a browser, Archie sends each picture and each recording by itself. GitHub takes only
a limited number of files in a short time. So with about 90 pictures or more to send, the
screen says that GitHub may stop the publish part-way. Then nothing is published, and what
is online stays as it is. Wait an hour and publish again. If GitHub stops it again, use Archie
for desktop: it sends all files at once.

A website never has your original photos, the files from before Archie turned them
upright. An earlier Archie could add them. If your site has some, the list names their
exhibits, and the next publish takes them off. Your library keeps them.

A new site is not there at once. GitHub can need 10 minutes. The result screen says
what to check after that.

The site goes to the `gh-pages` branch, and replaces everything there but a
domain of your own, if you set one on GitHub. To use another branch, open
**Branch**. If something must be repaired before you can publish,
the reason is at the **Publish** button.

## Export a copy

1. Select **Export…**. On the library page it is in the **Library** menu.
2. Choose the copy that fits your task.

To give to somebody:

- **One `.html` file** is for reading. It opens with a double-click, subject to the size limit in the dialog.
  To send your library to a friend or a relative, take this one.
- **A folder with the reader built in** is the finished website, for a person who has a web host.
- **A `.archie.zip` file for visitors** is for a web page you already have: a blog, a course page or a website.
  Upload the file, and paste its address in the next screen. Archie gives you a link, and the code for the page.
  It holds only what visitors see.
- **A working copy** produces a `.archie.zip` for exchange, or for later editing in Studio.
  If Archie does not know your name yet, it asks here. The name is optional. It goes on the notes that you write from then on.
  The copy holds every exhibit. To send only some of a large library, select **Choose exhibits**, then **Select none**, and tick the ones to send.
  It also holds hidden items, earlier versions and deleted notes. Do not put it on a website.

To keep:

- **A backup of everything** is the same as **Save**. It holds your original photos and all the private data in them.
- **A deposit copy** is for an archive. It includes checksums in a BagIt archive layout. Hidden items and original photos are not in it.

Export keeps the remembered publish destination. Local assets travel with the
appropriate copy. Remote media still depends on its source. The Viewer can open
a working copy, but the archive alone does not contain the Viewer application.

## Private data in your files

A phone or a camera writes more than the picture into a file, and so do programs.
Archie takes this out of every copy that you publish or export:

- the place where a photo or video was taken
- the owner's name and the serial numbers of the camera and the lens
- comments, and the camera maker's own notes
- e-mail addresses, telephone numbers and street addresses
- names of people that a program put on faces
- file names and folders on your computer, and the history of the edits
- data of the camera maker or a program that Archie does not know
- small previews, which can show what you cut off, and the hidden layers of a TIFF

These stay in the file, and people can read them: the name in “Creator” or “Artist”,
the credit, the copyright, the web address for permission, the title, the caption,
the keywords, the date and the camera model. If you do not want your name in a file,
take it out before you add the file.

The picture and the sound do not change. Content Credentials go too: they are signed
for the first file, and they hold names and edits.

Your own library and your saves keep everything. For a backup, use a save.

If Archie cannot be sure about a file, the copy is still made, and Archie names the
file. This happens with a damaged file, videos of some action cameras, photos of heat
cameras and the raw files of a camera.
Archie does not change words that you wrote, such as a title, a note or a file name.

A site that you published before this version can still hold private data. Publish it
again to replace the files. On GitHub, the branch keeps its older versions.

## Hide an item from visitors

To keep an item out of all that visitors get, open the item and select **Hide from visitors**. For many items, use
**Select** on the page **Items**, then the **More** menu. Visitors do not get its picture, its details or its notes.
You keep it in your library, and it is in a working copy.

These still say something about a hidden item:

- **What you wrote in other places:** a section about it, or the words of a link to it.
- **The title and the address of the exhibit.** For an exhibit that you made from one file, both are the name of that
  file. Archie tells you when they are the name of a hidden file. Change the title on **About**. An address cannot be
  changed: make a new exhibit with another title, add the items there, and delete the old one.
- **What you published before.** Publish there again. If you upload a folder yourself, delete the old site on the web
  host first. A file that you gave to somebody keeps what it has.
- **GitHub.** The history of the repository keeps every older version, and anyone can read it when the repository is
  public. A new publish does not change that.

If the item is really private and was on GitHub, delete the repository, and publish to a new one. A copy that somebody
made of the repository (a fork) stays. If you cannot delete it,
[GitHub's own guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
says how to take a file out of the history, and when to ask GitHub Support. Nobody can take back what a visitor or a
search engine has already copied.

## Credit the sources

The library, each exhibit, and each object can have attribution and license
information. For an exhibit, open its **About** page. For the library or an object,
open its details. Published output carries these credits with the material.

The [delivery capabilities](../CAPABILITIES.md) describe storage, offline access,
and export limits.

← Back to the [guide index](README.md)
