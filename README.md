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

## Updating
If you change any file, change `VERSION` in `sw.js` (for example `shelf-v2`) so phones
fetch the new files.
