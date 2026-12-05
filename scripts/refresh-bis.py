#!/usr/bin/env python3
"""Import the ranked pre-raid gear for WoW Forever from wowtbc.gg."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen
from item_tooltip_catalog import write_tooltip_catalog

HOST = "https://wowtbc.gg"
GUIDES = "/warcraftforever/bis-list/"
OUTPUT = Path(__file__).resolve().parents[1] / "site/src/data/pre-raid-bis.json"
SLOTS = {
    "head": "HEAD", "neck": "NECK", "shoulder": "SHOULDER", "back": "BACK",
    "chest": "CHEST", "wrist": "WRIST", "hands": "HANDS", "waist": "WAIST",
    "legs": "LEGS", "feet": "FEET", "finger 1": "FINGER_1", "finger 2": "FINGER_2",
    "trinket 1": "TRINKET_1", "trinket 2": "TRINKET_2", "off hand": "OFF_HAND",
    "ranged": "RANGED",
}
QUALITIES = {"poor": 0, "common": 1, "uncommon": 2, "rare": 3, "epic": 4, "legendary": 5}


def fetch(path):
    request = Request(HOST + path, headers={"User-Agent": "FlaccidSails gear data import"})
    with urlopen(request, timeout=30) as response:
        return response.read().decode()


def load(slug):
    return json.loads(fetch(f"/page-data{GUIDES}{slug}/page-data.json"))


def parse(slug, payload, items):
    page = payload["result"]["pageContext"]
    guide = page["bisList"]
    spec = guide["spec"].replace(" ", "-")
    if not page["isClassicPlus"] or page["spec"] != slug or slug != f'{spec}-{guide["class"]}':
        raise ValueError(f"{slug} did not return a matching WoW Forever guide")
    gear = guide["pre-raid"]["gear"]
    if len(gear) < 16:
        raise ValueError(f"Incomplete pre-raid guide for {slug}")
    meta = {item["id"]: item for item in page["gearData"]}
    slots = {}
    for group, choices in gear.items():
        seen = set()
        for rank, choice in enumerate(choices, start=1):
            item_id = choice["id"]
            if item_id in seen:
                raise ValueError(f"Duplicate item {item_id} in {slug} {group}")
            seen.add(item_id)
            source = meta[item_id]
            slot = SLOTS[group] if group != "weapon" else (
                "TWO_HAND" if source["slot"] == "two-hand" else "MAIN_HAND"
            )
            record = [item_id, rank]
            if isinstance(choice.get("delta"), (int, float)):
                record.append(choice["delta"])
            slots.setdefault(slot, []).append(record)

            locations = [part for part in (source.get("source"), source.get("source_type")) if part]
            info = [source["name"], QUALITIES[source["rarity"]], source.get("icon") or "", " · ".join(dict.fromkeys(locations))]
            if items.setdefault(item_id, info) != info:
                raise ValueError(f"Conflicting item metadata for {item_id}")
    return f'{guide["class"]}-{spec}', {"slug": slug, "slots": slots}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--guide-directory", type=Path, help="Read previously downloaded Gatsby page data")
    args = parser.parse_args()
    if args.guide_directory:
        pages = {file.stem: json.loads(file.read_text()) for file in sorted(args.guide_directory.glob("*.json"))}
    else:
        slugs = sorted(set(re.findall(rf'href="{GUIDES}([a-z-]+)/"', fetch(GUIDES))))
        with ThreadPoolExecutor(max_workers=5) as pool:
            pages = dict(zip(slugs, pool.map(load, slugs)))
    if len(pages) < 30:
        raise ValueError(f"Expected at least 30 Forever guides, found {len(pages)}")
    items = {}
    guides = dict(parse(slug, payload, items) for slug, payload in pages.items())
    write_tooltip_catalog(pages)
    temporary = OUTPUT.with_suffix(".tmp")
    with temporary.open("w") as handle:
        handle.write('{\n  "items": {\n')
        handle.write(",\n".join(f'    "{id}": {json.dumps(item, ensure_ascii=False)}' for id, item in sorted(items.items())))
        handle.write('\n  },\n  "guides": {\n')
        handle.write(",\n".join(f'    "{id}": {json.dumps(guide, ensure_ascii=False)}' for id, guide in sorted(guides.items())))
        handle.write("\n  }\n}\n")
    temporary.replace(OUTPUT)
    print(f"Imported {len(guides)} WoW Forever guides and {len(items)} unique pre-raid items.")


if __name__ == "__main__":
    main()
