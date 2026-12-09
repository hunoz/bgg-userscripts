# BGG: My Status on Other Users' Collections

When you are signed in to [BoardGameGeek](https://boardgamegeek.com) and viewing **another user's** collection, this script adds a **My Status** column next to their Status column.

## What it shows

- **Your status(es)** for each game, one per line, colored the same way BGG colors them (e.g. Owned, Want to Play, Wishlist).
- **`(no status)`** if the game is in your collection without a status (e.g. only rated or commented).
- **`Not In Collection`** if the game isn't in your collection.

The column isn't added when you're signed out or viewing your own collection.

## How it works

Your collection is loaded in the background from your own collection pages (all pages, matching the current page's `subtype`) and cached in `localStorage` for 15 minutes. Click **↻** in the column header to refresh it.

## Install

With a userscript manager (Tampermonkey, Greasemonkey, Violentmonkey) installed, open
[bgg-my-collection-status.user.js](https://raw.githubusercontent.com/hunoz/bgg-userscripts/main/bgg-my-collection-status/bgg-my-collection-status.user.js).

Updates are picked up automatically via `@updateURL`.
