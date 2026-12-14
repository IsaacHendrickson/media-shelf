# Media Shelf

A private photo, GIF and video library with tags. Everything (files, previews, tags)
is stored in your phone's own browser database. Nothing is uploaded anywhere.

This is a static site: open `index.html` from any HTTPS web host and add it to your
Home Screen. The host only serves these app files; it never sees your media.

## Put it online with GitHub Pages
1. Create a new public repository and upload all of these files, keeping the `icons/`
   and `fonts/` folders.
2. Repository Settings, Pages, Source: "Deploy from a branch", Branch: `main`, folder `/ (root)`.
3. After a minute the site is live at `https://<your-username>.github.io/<repository>/`.

## Install on iPhone
Open the site in Safari, tap Share, then Add to Home Screen. Open Shelf from the new
icon and add your files there. The Home Screen app and the Safari tab keep separate
storage, so always use the Home Screen icon once installed.

## Searching
Type in the search box, or tap tags below it. Several tags must all match, unless you say otherwise:

| Type | Meaning |
| --- | --- |
| `cat dog` | the name or a tag contains both words |
| `cat or dog` | either one will do (also `cat | dog`) |
| `-cat` | leave out anything that matches (`-#cat` only looks at tags) |
| `#cat` | only look at tags, not file names |
| `"road trip"` | a phrase with spaces |

They combine: `tag1 tag2 tag3 or tag4 -tag5` means tag1 and tag2 and (tag3 or tag4) and not tag5.

The ALL / ANY / NOT button in the search box decides what tapping a tag does: require it,
allow any one of the tapped tags, or leave out files that have it. A line under the tags
spells out how the search was read.

## Sorting, and finding files that were never tagged
Library (the i button) → **Sort**: *Newest added*, *Date taken*, *Name*, or **Last tagged**.

**Last tagged** puts the files you tagged most recently first. The longer since a file was tagged, the
farther down it goes, so files that were never tagged sit at the very end (the *untagged* chip in the tag
row shows only those). Tag a file and it jumps to the top. Folders sort the same way.

- What counts as tagging a file: changing its own tags (in the viewer or with *Select → Tag*), changing
  its folder's tags, or putting it in a folder that gives it a tag it did not have. Renaming a tag does
  not count. Putting back a tag it already had does not either.
- The time is saved with the file (`tg`) and with each folder, and goes into the tag backup, so a
  restore keeps the order. Files tagged before this existed have no time: they come after everything
  tagged since, newest added first, and before the files with no tags at all.

## Managing tags
Library (the i button) → **Manage tags**, or press and hold a tag in the row under the search box.

- **Rename**: changes the tag on every file. Renaming to a name that already exists merges the two.
- **Delete**: takes the tag off every file (the files stay).
- **Color**: pick one of ten, or any color with the rainbow circle.
- **Star**: shows the tag's color in the corner of every file that has it. A file with several
  starred tags shows up to three colors, stepping out from the corner.
- **Favorite** (heart): lists the tag first in suggestions, in the tag row and in the tag editor.
  A tag that is both starred and a favorite takes the corner.

Tag colors, stars and hearts are stored in a `tags` table in the phone's database (database
version 2; an older library upgrades in place without touching any files) and are included in
the tag backup.

## Folders
A folder has a name, tags of its own, and holds files in an order you choose. A file can be in any
number of folders, and files in folders still show in the main grid.

- **Make one:** select files, tap **Folder**, and pick a folder or name a new one. Or turn on **Folders**
  in the *Show* row and tap **New folder**. Files go in at the end, in the order you tapped them.
- **The folder list** (when you tap **Folder**) shows a small picture of each folder's first file, its
  file count and its tags. With more than a few folders there is a search box that works like the main
  one (words match the name or a tag, `#tag`, `-word`, `or`; names where a word starts with what you typed
  come first). Only the rows on screen are drawn, so it stays quick with thousands of folders. If nothing
  matches, you can create a folder with what you typed.
- **Look at them:** the *Show* row picks what you see. **Loose files** = files in no folder, **In folders** =
  files in at least one folder, **Folders** = the folders themselves. Turn on any mix (none on = every
  file). Folder names and tags are searched like file names and tags, and the tag row shows the tags of
  whatever is being shown.
- **Folder tags are shared with the files inside.** A file counts as having its own tags plus the tags
  of every folder it is in, for as long as it is in them. That holds everywhere a tag is used: search
  (`#tag`, `-tag`, `or`), the tag row and its counts, "untagged", the starred-tag corner colour, tag
  suggestions and the tag count in the viewer. Nothing is copied onto the files: take a tag off the
  folder, or the file out of the folder, and it goes away; a file in two folders gets both folders'
  tags. In the viewer the tags from folders are the dimmer chips with a folder icon, after the file's
  own tags; you change them on the folder, not on the file. Renaming or deleting a tag in *Manage tags*
  changes it on folders too, and the file counts there include files that have it through a folder.
- **Inside a folder:** the files are in the folder's order and the viewer swipes through them in that
  order. **Add from shelf** picks existing files, **ADD** imports new ones straight into it, **Edit
  folder** renames it, edits its tags, sorts it (A to Z, by date, reverse) or deletes it (the files stay
  on the shelf). Select files and tap **Remove** to take them out of the folder only.
- **Reorder:** tap a file to pick it up, then tap the file whose place it should take, or use
  **To start** / **To end**.
- Deleting a file takes it out of every folder. The tag backup includes folders (name, tags, files in
  order); restoring adds back folders that are missing and fills in missing files and tags in ones that
  exist. A file in many folders is written once in the backup, so 5,000 folders with about 100,000
  places in them make a file of about 1.3 MB. Backups from earlier versions still restore.

## Viewing and zooming
Tap a photo to hide or show the bars (full screen); the Tags panel at the bottom folds away too.
To zoom, pinch with two fingers or double-tap a photo (double-tap again to zoom back out). While
zoomed in, drag with one finger to look around; zoom back out to swipe to the next file. On a
computer, use ctrl + scroll or the + / - / 0 keys. Videos keep their own controls.

**Typing a tag with the keyboard up:** the viewer shrinks to the part of the screen above the
keyboard (even when the phone slides the page up to keep the box in view), the tags panel gets
smaller so the picture keeps about half of that space, and the tags and suggestions each sit on
one line you can swipe sideways. Tap the picture to put the keyboard away. Sheets (such as the
folder list) fit above the keyboard the same way.

## Big libraries
The grid only draws the rows near the screen (the rest is empty space of the same height), so
scrolling stays smooth however many files there are. Searching, tag filters, renaming a tag and
select-all were timed on a fake library of 30,000 files with the CPU slowed 4x: each takes well
under half a second (tagging all 30,000 at once takes a few seconds). Files are added one at a
time and each is saved as it goes, so closing the app mid-way keeps everything added so far.
How much the phone lets the app keep is up to Safari; the Library screen shows what is used.

Folders were timed too: 5,000 folders holding about 100,000 files between them, on 3,000 files with the CPU
slowed 4x. The folder list opens in about a tenth of a second, searching it, adding files to a folder and
restoring a backup all take well under a second.

Adding videos only has to save them, so it is as fast as the phone can write the files. The preview
picture, size and length of each video are made afterwards, one at a time in the background (the
count at the top says how many are left). A video whose preview could not be made is tried again at
the next launch, twice at most, so a file the phone cannot decode is not retried forever.

## Updating
If you change any file, change `VERSION` in `sw.js` (for example `shelf-v2`) so phones
fetch the new files.
