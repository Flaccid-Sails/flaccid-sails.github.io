# The Flaccid Sails

A static guild site for World of Warcraft: Forever. It supports Blizzard-only guild snapshots without Warcraft Logs. A fresh checkout uses demo data until a live snapshot is collected.

## Run locally

Use Node 24 or newer.

```sh
npm run dev
```

Other commands:

```sh
npm run data:refresh
npm run data:live -- --allow-authenticated-blizzard
npm test
npm run build
npm run preview
```

## Raid progress

The dashboard and character pages read the same saved Warcraft Logs data. A
refresh batches up to two changed reports per consumables request and follows
additional pages as needed. Unchanged reports reuse their saved results.

Elixirs count once per boss pull with any active time. Uptime is the share of
the player's total boss fight time covered by that elixir. Flask coverage uses
the start of the pull. A first removal or refresh can confirm a starting buff.
Only recorded casts count towards in-combat uses.
Pulls with unknown flask status are excluded from flask coverage and misses.

The consumable icons live in `site-assets/v1/icons/consumables`. For local
development, `npm run dev` copies them from a sibling `../site-assets` checkout
when available. Otherwise the site loads the published icons.

## Talent updates

Source: [Talents Forever](https://talentsforever.com/), [public JSON](https://talentsforever.com/data.json), by Chris Baldwin. Game text and artwork belong to Blizzard Entertainment.
