"""Write the game item and set metadata used by the local tooltip."""
from pathlib import Path
import json
import re

OUTPUT = Path(__file__).resolve().parents[1] / "site/src/data/item-tooltips.json"
STAT_LABELS = {
    "hit": "hit", "crit": "critical strike", "dodge": "dodge", "parry": "parry", "ranged_hit": "ranged hit",
}
FLAT_EFFECTS = {
    "spell_power": "Increases damage and healing done by magical spells and effects by up to {}.",
    "spell_damage": "Increases damage done by magical spells and effects by up to {}.",
    "spell_healing": "Increases healing done by magical spells and effects by up to {}.",
    "mp5": "Restores {} mana per 5 sec.", "hp5": "Restores {} health per 5 sec.",
}
BINDINGS = {"bop": "Binds when picked up", "boe": "Binds when equipped", "boq": "Quest Item"}


def stat_name(key):
    return key.replace("_", " ").title()


def item_effect(key, value):
    if re.match(r"^(equip|onhit|use)_\d+$", key):
        prefix = {"equip": "Equip", "onhit": "Chance on hit", "use": "Use"}[key.split("_")[0]]
        text = str(value).strip()
        return text if re.match(r"^(Equip|Chance on hit|Use):", text, re.I) else f"{prefix}: {text}"
    if key == "crit_text" and isinstance(value, str):
        return value if value.startswith("Equip:") else f"Equip: {value}"
    if isinstance(value, (int, float)):
        if key in STAT_LABELS:
            return f"Equip: Improves your chance to {STAT_LABELS[key]} by {value:.1f}%."
        if key in FLAT_EFFECTS:
            return "Equip: " + FLAT_EFFECTS[key].format(value)
        return f"Equip: +{value} {stat_name(key)}."
    return f"Equip: {value}"


def item_details(item):
    weapon = item.get("special_stats") or {}
    other = item.get("other_stats") or {}
    details = {
        "level": item.get("ilvl"),
        "type": stat_name(item["type"]) if item.get("type") else None,
        "inventory": stat_name(item["slot"]) if item.get("slot") else None,
        "binding": BINDINGS.get(item.get("bind")),
        "unique": "Unique-Equipped" if other.get("unique_equipped") else "Unique" if item.get("unique") else None,
        "armor": weapon.get("armor"),
        "damage": weapon.get("weapon_damage"),
        "speed": weapon.get("weapon_speed"),
        "dps": weapon.get("weapon_dps"),
        "stats": [f"{value:+g} {stat_name(key)}" for key, value in (item.get("primary_stats") or {}).items()
                  if isinstance(value, (int, float)) and value],
        "effects": {key: item_effect(key, value) for key, value in (item.get("secondary_stats") or {}).items() if value},
        "classes": other.get("classes"),
        "requiresLevel": other.get("min_level"),
        "requirement": other.get("requirement"),
        "set": item.get("set_id"),
    }
    return {key: value for key, value in details.items() if value}


def write_tooltip_catalog(pages):
    items = {}
    sets = {}
    for page in pages.values():
        context = page["result"]["pageContext"]
        for item in context["gearData"]:
            items[item["id"]] = item_details(item)
        for family in context["setsData"]:
            info = family.get("set") or {}
            if not info.get("count") or not info.get("set_pieces"):
                continue
            sets[family["id"]] = {"name": family["name"], "count": info["count"], "pieces": info["set_pieces"],
                                  "bonuses": [[bonus["count"], bonus["value"]] for bonus in info.get("set_bonus", [])
                                              if isinstance(bonus.get("count"), int) and bonus.get("value")]}
            if info.get("variants"):
                sets[family["id"]]["variants"] = info["variants"]
    set_ids = {item.get("set") for item in items.values()}

    temporary = OUTPUT.with_suffix(".tmp")
    with temporary.open("w") as handle:
        handle.write('{\n  "items": {\n')
        handle.write(",\n".join(f'    "{id}": {json.dumps(item, ensure_ascii=False, separators=(",", ":"))}'
                                for id, item in sorted(items.items())))
        handle.write('\n  },\n  "sets": {\n')
        handle.write(",\n".join(f'    "{id}": {json.dumps(item, ensure_ascii=False, separators=(",", ":"))}'
                                for id, item in sorted(sets.items()) if id in set_ids))
        handle.write('\n  }\n}\n')
    temporary.replace(OUTPUT)
    print(f"Imported tooltip metadata for {len(items)} items.")
