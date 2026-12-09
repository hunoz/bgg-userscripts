# BGG: My Status on Other Users' Collections

When you are signed in to [BoardGameGeek](https://boardgamegeek.com) and viewing **another user's** collection, this script adds two columns:

- **My Status**, next to their Status column.
- **My Comment**, next to their Comment column (or at the end of the table if their Comment column is hidden).

## What it shows

**My Status:**

- **Your status(es)** for each game, one per line, colored the same way BGG colors them (e.g. Owned, Want to Play, Wishlist).
- **`(no status)`** if the game is in your collection without a status (e.g. only rated or commented).
- **`Not In Collection`** if the game isn't in your collection.

**My Comment:** your collection comment for the game, if you have one; otherwise blank.

The columns aren't added when you're signed out or viewing your own collection.

## How it works

Your collection is loaded in the background from your own collection pages (all pages, matching the current page's `subtype`) and cached in `localStorage` for 15 minutes. Click **↻** in the My Status header to refresh it.

Comments are read from the Comment column of your own collection pages, so that column must be visible in your collection view.

## Install

With a userscript manager (Tampermonkey, Greasemonkey, Violentmonkey) installed, open
[bgg-my-collection-status.user.js](https://raw.githubusercontent.com/hunoz/bgg-userscripts/main/bgg-my-collection-status/bgg-my-collection-status.user.js).

Updates are picked up automatically via `@updateURL`.
