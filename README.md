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

## Updating
If you change any file, change `VERSION` in `sw.js` (for example `shelf-v2`) so phones
fetch the new files.
