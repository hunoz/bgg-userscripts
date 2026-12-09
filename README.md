# bgg-userscripts

Userscripts for [BoardGameGeek](https://boardgamegeek.com), for use with Tampermonkey / Greasemonkey / Violentmonkey.

## BGG: My Status on Other Users' Collections

When you are signed in and viewing **another user's** collection, adds a **My Status** column next to their Status column showing:

- your status(es) for each game, one per line, colored the same way BGG colors them;
- `(no status)` if the game is in your collection without a status (e.g. only rated);
- `Not In Collection` otherwise.

The column isn't added when you're signed out or viewing your own collection.

Your collection is loaded from your own collection pages in the background and cached for 15 minutes. Click ↻ in the column header to refresh it.

**Install:** with a userscript manager installed, open
[bgg-my-collection-status.user.js](https://raw.githubusercontent.com/hunoz/bgg-userscripts/main/bgg-my-collection-status.user.js).
