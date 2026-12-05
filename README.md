# Flaccid Sails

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

## Talent updates

Source: [Talents Forever](https://talentsforever.com/), [public JSON](https://talentsforever.com/data.json), by Chris Baldwin. Game text and artwork belong to Blizzard Entertainment.

## Asset site

Publish game artwork in `v1/assets/` and icons in `v1/icons/` in [the asset repository](https://github.com/Flaccid-Sails/site-assets). Its existing Pages workflow deploys when a push to `main` changes either directory. Asset updates use that workflow's built-in Pages permissions.

Push new images there before deploying main-site changes that reference them. The production build loads both directories from [the asset site](https://flaccid-sails.github.io/site-assets/) and leaves the images out of its own deployment. Local builds can use the preview copies in `site/public/assets` and `site/public/icons`.

## Gear guide

The character window's Gear Guide shows ranked pre-raid gear and drop sources by slot and specialization.

The roster uses the best scored outfit observed across specializations. The character window also shows the equipped score. On the 1,000-point scale, rank 1 earns full slot credit. Other ranked items earn a bonus on top of item level and quality. If the specialization is unavailable, the equipped score uses item level and quality.

Run `python3 scripts/refresh-bis.py` to update the imported item rankings from the [wowtbc.gg Warcraft Forever pre-raid guides](https://wowtbc.gg/warcraftforever/bis-list/). Item and interface artwork comes from the WoW Forever client.

## Raid recap

The dashboard uses public boss pulls from the latest 25 guild reports. Boss records use recorded results and durations, attendance uses the fight's player list, and survival and utility awards use logged deaths, interrupts, dispels, and resurrections. Additional awards appear when their underlying data is available. To connect it, configure the `WARCRAFT_LOGS_GUILD_ID` variable and the `WARCRAFT_LOGS_CLIENT_ID` and `WARCRAFT_LOGS_CLIENT_SECRET` secrets for the live refresh. The guild ID is from Warcraft Logs Forever. The optional `WARCRAFT_LOGS_ZONE_IDS` variable accepts comma-separated zone IDs and replaces the default phase-one raid selection.
