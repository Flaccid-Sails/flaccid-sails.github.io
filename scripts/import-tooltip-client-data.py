"""Build tooltip metadata from WoW Forever client tables and hotfixes."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
from shutil import rmtree
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "site/src/data/item-tooltips.json"
OUTPUT = ROOT / "site/src/data/item-tooltip-client.json"
UNIQUE_EQUIPPABLE = 0x00080000
VERSIONS_URL = "https://eu.version.battle.net/wowf/versions"
HOTFIX_URL = "https://storage.googleapis.com/raidbots-static/wow/forever/enUS/DBCache.bin"
CONVERTER_URL = "https://github.com/Marlamin/DBC2CSV/releases/download/v1.0.11/Release-linux-x64.zip"
CONVERTER_HASH = "aeebf3dc2e6509d0655420a0a6b2fd7fb2dd2adb330673d7f566c5a04f863c47"
TABLES = {"ItemSparse": 1572924, "ItemEffect": 969941, "ItemXItemEffect": 3177687, "SpellCooldowns": 1139924}
BUILD_VERSION = r"\d+\.\d+\.\d+\.\d+"

SPELL_TOKENS = {
    "4696": {"$o1": "2394"},
    "6622": {"$ghis:her;": "their"},
    "6681": {"${$x1-1}": "1", "${$f*100}": "50"},
    "10455": {"in a $a1 yard radius ": ""},
    "274152": {"$r": "15"},
}


def csv_rows(directory, table):
    with (directory / (table + ".csv")).open(encoding="utf-8-sig", newline="") as handle:
        yield from csv.DictReader(handle)


def cooldown_ms(effect, spell):
    personal = int(effect["CoolDownMSec"])
    category = int(effect["CategoryCoolDownMSec"])
    if personal < 0:
        personal = int(spell.get("RecoveryTime", 0))
    if category < 0:
        category = int(spell.get("CategoryRecoveryTime", 0))
    return max(0, personal, category)


def observed_tooltips(directory, items):
    snapshot = json.loads((directory / "snapshot.json").read_text())
    index_name = snapshot["characterIndexFile"]
    if not re.fullmatch(r"indexes/[a-f0-9]{64}\.json", index_name):
        raise ValueError("Invalid character index path")
    index = json.loads((directory / index_name).read_text())
    observed = {}
    for path in sorted(set(index.values())):
        if not re.fullmatch(r"characters/[a-f0-9]{64}\.json", path):
            raise ValueError("Invalid character data path")
        character = json.loads((directory / path).read_text())
        timestamp = character.get("fetchedAt", 0)
        for item in character.get("equipment", []):
            key = str(item["id"])
            if not item.get("spells") or item["name"] != items.get(key, {}).get("Display_lang"):
                continue
            if key not in observed or timestamp > observed[key][0]:
                observed[key] = (timestamp, item["spells"], item.get("stats", []))
    return observed


def build_tooltips(exports, catalog, character_data=None, fallback=None):
    fallback = fallback or {}
    items = {row["ID"]: row for row in csv_rows(exports, "ItemSparse") if row["ID"] in catalog}
    effects = {row["ID"]: row for row in csv_rows(exports, "ItemEffect") if row["TriggerType"] == "0"}
    spell_cooldowns = {row["SpellID"]: row for row in csv_rows(exports, "SpellCooldowns") if row["DifficultyID"] == "0"}
    item_uses = defaultdict(list)
    for association in csv_rows(exports, "ItemXItemEffect"):
        effect = effects.get(association["ItemEffectID"])
        if effect and association["ItemID"] in catalog:
            item_uses[association["ItemID"]].append(effect)
    if not all((items, effects, spell_cooldowns, item_uses)):
        raise ValueError("Forever client tables are incomplete")
    observed = observed_tooltips(character_data, items) if character_data else {}

    details = {}
    for key in sorted(catalog, key=int):
        item = items.get(key)
        previous = fallback.get(key, {})
        record = {field: previous[field] for field in ("spells", "stats") if field in previous}
        if not item and "unique" in previous:
            record["unique"] = previous["unique"]
        if item and int(item["Flags[0]"]) & UNIQUE_EQUIPPABLE:
            record["unique"] = "Unique-Equipped"
        elif item and item["MaxCount"] == "1":
            record["unique"] = "Unique"
        for field, text in catalog[key].get("effects", {}).items():
            resolved = text
            for token, value in SPELL_TOKENS.get(key, {}).items():
                resolved = resolved.replace(token, value)
            if resolved != text:
                record.setdefault("resolvedEffects", {})[field] = resolved
        uses = item_uses.get(key, [])
        if len(uses) == 1 and "use_1" in catalog[key].get("effects", {}):
            effect = uses[0]
            remaining_ms = cooldown_ms(effect, spell_cooldowns.get(effect["SpellID"], {}))
            if remaining_ms:
                record["cooldown"] = remaining_ms / 1000
        if key in observed:
            _, spells, stats = observed[key]
            record["spells"] = [" ".join(line.split()) for line in spells]
            if stats:
                record["stats"] = stats
        if record:
            details[key] = record
    return details


def write_tooltips(path, data):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        handle.write(f'{{"build":{json.dumps(data["build"])},"items":{{\n')
        handle.write(",\n".join(f'  "{key}": {json.dumps(value, ensure_ascii=False, separators=(",", ":"))}'
                                for key, value in data["items"].items()))
        handle.write("\n}}\n")
    temporary.replace(path)


def request(url, method="GET", headers=None):
    return urlopen(Request(url, method=method, headers={
        "User-Agent": "FlaccidSails Forever item data", **(headers or {}),
    }), timeout=20)


def download(url, target, headers=None, signature=None):
    limit = 48 * 1024 * 1024
    with request(url, headers=headers) as response:
        content = response.read(limit + 1)
    if not content or len(content) > limit or (signature and not content.startswith(signature)):
        raise ValueError(f"Invalid download for {target.name}")
    target.write_bytes(content)


def current_source(catalog):
    with request(VERSIONS_URL) as response:
        rows = csv.DictReader((line for line in response.read(64 * 1024).decode().splitlines()
                               if not line.startswith("#")), delimiter="|")
        region = next((row for row in rows if row.get("Region!STRING:0") == "eu"), {})
    build = region.get("VersionsName!String:0", "")
    config = region.get("BuildConfig!HEX:16", "")
    if not re.fullmatch(BUILD_VERSION, build) or not re.fullmatch(r"[a-f0-9]{32}", config):
        raise ValueError("Invalid EU WoW Forever build manifest")
    with request(HOTFIX_URL, method="HEAD") as response:
        hotfix_etag = response.headers.get("ETag")
    if not hotfix_etag or hotfix_etag.startswith("W/"):
        raise ValueError("No strong revision tag on the Forever hotfix cache")
    return {"build": build, "config": config, "hotfix": hotfix_etag,
            "inputs": hashlib.sha256(Path(__file__).read_bytes() + catalog).hexdigest()}


def convert_tables(cache, work, source):
    build = source["build"]
    table_dir = cache / f'tables-{build}-{source["config"]}'
    inputs = work / "tables"
    inputs.mkdir()
    with ThreadPoolExecutor(max_workers=5) as pool:
        tasks = [pool.submit(download, HOTFIX_URL, inputs / "DBCache.bin",
                             {"If-Match": source["hotfix"]}, b"XFTH")]
        if not table_dir.exists():
            for name, file_id in TABLES.items():
                tasks.append(pool.submit(download, f"https://wago.tools/api/casc/{file_id}?download&version={build}",
                                         inputs / f"{name}.db2", signature=b"WDC5"))
        for task in tasks:
            task.result()

    with (inputs / "DBCache.bin").open("rb") as handle:
        if int.from_bytes(handle.read(12)[8:12], "little") != int(build.rsplit(".", 1)[1]):
            raise ValueError("The published hotfix cache does not match the live EU build yet")

    archive = cache / "converter.zip"
    if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != CONVERTER_HASH:
        candidate = work / "converter.zip"
        download(CONVERTER_URL, candidate, signature=b"PK\x03\x04")
        if hashlib.sha256(candidate.read_bytes()).hexdigest() != CONVERTER_HASH:
            raise ValueError("DBC2CSV release checksum mismatch")
        candidate.replace(archive)
    converter = work / "converter"
    with ZipFile(archive) as release:
        release.extractall(converter)
    # Use current schemas so new builds do not depend on the ones bundled with the executable.
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = [pool.submit(download, f"https://raw.githubusercontent.com/wowdev/WoWDBDefs/master/definitions/{name}.dbd",
                             converter / "definitions" / f"{name}.dbd", signature=b"COLUMNS") for name in TABLES]
        for task in tasks:
            task.result()
    if table_dir.exists():
        for name in TABLES:
            (inputs / f"{name}.db2").symlink_to(table_dir / f"{name}.db2")
    subprocess.run(["dotnet", "DBC2CSV.dll", str(inputs)], cwd=converter, check=True, timeout=90)
    return inputs, table_dir


def refresh(cache, catalog_bytes, output):
    cache = cache.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    active = json.loads(output.read_bytes())
    state_file = cache / "state.json"
    cached_source = None
    try:
        state = json.loads(state_file.read_text())
        cached_export = state["export"]
        if not isinstance(cached_export["items"], dict) or not cached_export["items"]:
            raise ValueError("Invalid cached tooltip export")
        source_record = state["source"]
        if cached_export != active:
            write_tooltips(output, cached_export)
        cached_source = source_record
        active = cached_export
    except FileNotFoundError:
        pass
    except (ValueError, KeyError, TypeError) as error:
        print(f"::warning::Ignoring the invalid Forever tooltip cache. {error}")
    source = current_source(catalog_bytes)
    if source == cached_source:
        print("Forever tooltip data is current.")
        return False
    with TemporaryDirectory(dir=cache) as temporary:
        work = Path(temporary)
        inputs, table_dir = convert_tables(cache, work, source)
        items = build_tooltips(inputs, json.loads(catalog_bytes)["items"], fallback=active["items"])
        changed = items != active["items"]
        if changed:
            active = {"build": source["build"], "items": items}
        if not table_dir.exists():
            tables = work / "raw"
            tables.mkdir()
            for name in TABLES:
                (inputs / f"{name}.db2").replace(tables / f"{name}.db2")
            tables.replace(table_dir)
        state_candidate = work / "state.json"
        state_candidate.write_text(json.dumps({"source": source, "export": active}, ensure_ascii=False), encoding="utf-8")
        state_candidate.replace(state_file)
        if changed:
            write_tooltips(output, active)
    for previous in cache.glob("tables-*"):
        if previous != table_dir and re.fullmatch(rf"tables-{BUILD_VERSION}-[a-f0-9]{{32}}", previous.name):
            rmtree(previous)
    print(f'Verified tooltip metadata for {len(active["items"])} items against {source["build"]}.')
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exports", type=Path, nargs="?")
    parser.add_argument("--build")
    parser.add_argument("--character-data", type=Path)
    parser.add_argument("--refresh-cache", type=Path)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    catalog_bytes = CATALOG.read_bytes()
    if args.refresh_cache:
        if args.exports or args.build or args.character_data:
            parser.error("--refresh-cache uses the current live game tables")
        try:
            updated = refresh(args.refresh_cache, catalog_bytes, args.output)
        except (OSError, ValueError, KeyError, HTTPException, BadZipFile, subprocess.SubprocessError) as error:
            print(f"::warning::Forever tooltip refresh could not finish. Using the last available export. {error}")
            return
        if updated and (github_output := os.environ.get("GITHUB_OUTPUT")):
            with Path(github_output).open("a", encoding="utf-8") as handle:
                handle.write("cache_updated=true\n")
        return
    if not args.exports or not args.build:
        parser.error("provide CSV exports and --build, or use --refresh-cache")
    details = build_tooltips(args.exports, json.loads(catalog_bytes)["items"], args.character_data)
    write_tooltips(args.output, {"build": args.build, "items": details})
    print(f"Imported client tooltip metadata for {len(details)} items from {args.build}.")


if __name__ == "__main__":
    main()
