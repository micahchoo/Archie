# 7. Publish on the web

After this page your library is a website with an address, and you know how to change it later.

![The question where the website should be, with three places to choose from.](img/publish.webp)

## Look first

Select **Preview**. It shows what a visitor gets, and sends nothing. It opens at the exhibit that you have on the screen.

## Choose the place

1. Select **Publish library**. It is there when you have an exhibit of your own. Nothing is sent yet.
2. Select **Put it on the web**.
3. Type the name of your library. Visitors see it at the top of each page.
4. Choose where your website should be:
   - **GitHub Pages** is free, and it is the best choice for most people. GitHub is a company that keeps files.
   - **A folder on this computer** gives you the website as files. It is online when somebody puts the folder on a web host.
   - **Object storage** is for people who rent storage already.
5. Select **Next**.

One line says at which quality the pictures go. Select **Change** if you want smaller files. If **Change** is not
there, your files cannot get smaller that way.

All of your exhibits go. [Page 9](09-private.md) says what visitors see, and how to leave something out.

## Publish to GitHub Pages

### In a browser

You do steps 1 to 3 only once.

1. Make a GitHub account, if you have none.
2. Select **Create a repository on GitHub**, and create it there. A repository is a folder with a name, on the computers of GitHub.
3. Copy its address, and paste it into **Address of the repository**.
4. Select **Create a token on GitHub**. A token is a long code. With it, Archie can put files in this one repository, and you
   never give Archie your password. Under “Repository access”, choose only this repository. Copy the code: GitHub shows it
   once.
5. Paste the code. Read **When you press Publish**. It says what goes, who can see it, and what it takes the place of.
6. Select **Publish**.

A token works for 30 days, if you choose nothing else. Archie does not keep it, and asks for it at each publish. Keep it where
you keep your passwords.

GitHub takes only a certain number of files in a short time. With about 90 pictures or more, it can stop the publish. What is
online then stays as it was. Wait an hour, and publish again. Or use Archie for desktop, which sends all files at once.

### In Archie for desktop

1. Select **Continue with GitHub**. Archie shows a short code.
2. Select **Open GitHub to enter it**, and type the code there.
3. Come back to Archie, and select **Publish**.

Archie keeps you signed in. **Sign out** ends that.

### After it

Archie shows the address of your site. A new site can need 10 minutes before it opens. Keep the tab or the app open until
Archie says that the publish is ready. You can close the window in the meantime: a line on the page then says how it ended, and
**Show** opens the result.

## Change your website

Change your library, then select **Publish library** again. Archie remembers the place, so you select only **Publish changes**.
To use another place, select **Change where this publishes…**.

The new version takes the place of the old one. An exhibit that you deleted also goes from the site.

## Put a folder on a web host

A web host is a company or a person that keeps websites. Upload all of the folder. When you have a newer version, delete the
old one there first, and then upload. Otherwise old files stay online.

If you know the address where the site will be, type it before you make the folder. Archie writes it into the files. Other IIIF
viewers can then open your exhibits, and search engines and citations get the right address. The site works for visitors without
it too. If the address changes, make the folder again.

## Use storage that you rent

Archie writes the website into a folder, and shows two commands for `rclone`. This is a free program that copies the folder to
your storage. Archie never sees your keys. Run both commands, in their order.

Set one thing in the settings of the storage: allow GET and HEAD from any origin. Without it, a browser refuses to show the
library.

## Put an exhibit in another page

The screen after a publish has the code for this. For a site that is not from Archie, such as a blog, make
[a file for visitors](08-copies.md#choose-the-copy).

Next: [Send a copy, and work with somebody](08-copies.md)
