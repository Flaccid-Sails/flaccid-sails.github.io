import type { EquipmentDTO } from '../models/EquipmentDTO.ts';
import catalog from '../data/item-tooltips.json' with { type: 'json' };
import clientTooltips from '../data/item-tooltip-client.json' with { type: 'json' };
import checkedTooltips from '../data/item-tooltip-checked.json' with { type: 'json' };

interface ItemMetadata {
    level?: number;
    type?: string;
    inventory?: string;
    binding?: string;
    unique?: string;
    armor?: number;
    bonusArmor?: number;
    cooldown?: number;
    damage?: string;
    speed?: number;
    dps?: number;
    stats?: string[];
    effects?: Record<string, string>;
    classes?: string[];
    requiresLevel?: number;
    requirement?: string;
    set?: number;
}

interface ItemSet {
    name: string;
    count: number;
    bonuses: [count: number, text: string][];
}

const { items, sets } = catalog as unknown as { items: Record<string, ItemMetadata>; sets: Record<string, ItemSet> };
interface ClientItemMetadata {
    unique?: string;
    cooldown?: number;
    spells?: string[];
    stats?: string[];
    resolvedEffects?: Record<string, string>;
}

const clientItems: Record<string, ClientItemMetadata> = clientTooltips.items;
const checkedItems: Record<string, Pick<ItemMetadata,
    'unique' | 'requiresLevel' | 'armor' | 'bonusArmor' | 'cooldown' | 'damage' | 'speed' | 'dps' |
    'effects'>> = checkedTooltips;

declare const __OBSERVED_ITEM_TOOLTIPS__: Record<number, Pick<EquipmentDTO, 'name' | 'stats' | 'spells'>>;

export function withObservedTooltip(item: EquipmentDTO): EquipmentDTO {
    const observed = __OBSERVED_ITEM_TOOLTIPS__[item.id];
    if (!observed || observed.name !== item.name) return item;
    return {
        ...item,
        stats: item.stats.length ? item.stats : observed.stats,
        spells: item.spells.length ? item.spells : observed.spells,
    };
}

export function itemTooltipData(id: number) {
    const data = items[id];
    const checked = checkedItems[id];
    const unique = checked?.unique ?? clientItems[id]?.unique ?? data?.unique;
    if (checked) return { ...data, ...checked, unique, effects: { ...data?.effects, ...checked.effects } };
    return unique !== data?.unique ? { ...data, unique } : data;
}

export function withGuideMetadata(item: EquipmentDTO): EquipmentDTO {
    const data = itemTooltipData(item.id);
    return {
        ...item, itemSubclass: data?.type ?? '',
        inventoryType: item.slot === 'TWO_HAND' ? 'Two-Hand' : data?.inventory ?? '',
        itemLevel: data?.level ?? -1,
    };
}

export function itemSetFor(item: EquipmentDTO, equipment: EquipmentDTO[]) {
    const id = itemTooltipData(item.id)?.set;
    const set = id && sets[id];
    if (!set) return undefined;
    const worn = new Set(equipment.filter(worn => itemTooltipData(worn.id)?.set === id)
        .map(worn => worn.name));
    return { name: set.name, bonuses: set.bonuses, equipped: Math.min(worn.size, set.count) };
}

const alias: Record<string, string> = {
    hit: 'hit', 'hit rating': 'hit', 'critical strike': 'crit', crit: 'crit', 'crit rating': 'crit',
    'critical strike rating': 'crit', 'spell critical strike': 'crit', 'spell hit': 'hit',
    'spell power': 'spell_power', 'spell damage and healing': 'spell_power',
    'spell damage': 'spell_damage', 'healing power': 'spell_healing', 'spell healing': 'spell_healing',
    'attack power': 'attack_power', defense: 'defense', 'defense rating': 'defense',
    dodge: 'dodge', parry: 'parry', expertise: 'expertise', 'spell penetration': 'spell_penetration',
    'spell piercing': 'spell_penetration', 'mana per 5 sec': 'mp5', 'mana regeneration per 5 sec': 'mp5',
    'health per 5 sec': 'hp5', 'health regeneration per 5 sec': 'hp5', 'weapon damage': 'physical_damage',
    'block value': 'block_value', block: 'block_rating', 'block rating': 'block_rating', 'ranged hit': 'ranged_hit',
};

const schoolDamage = /^(Arcane|Fire|Frost|Holy|Nature|Shadow) Damage$/i;
const creatureBonus = /^(Attack Power|Spell Damage) (?:vs\.?|against) (.+)$/i;
const flatStat = /^(?:Equip:\s*)?\+?(?<amount>\d+(?:\.\d+)?)(?<percent>%?)\s+(?<name>[^.;]+)\.?$/i;
const flatRegen = /^(?:Equip:\s*)?Restores \+?(\d+(?:\.\d+)?) (mana|health) per 5 sec\.?$/i;
const cooldownSuffix = /\s*\((?:\d+(?:\.\d+)?\s+(?:Hrs?|Hours?|Mins?|Secs?)[,\s]*)+Cooldown\)$/i;
const namedItemEffect = /^(?:equip|onhit|use)_\d+$/;
const percentage = /-?\d+(?:\.\d+)?%/;
const triggeredEffect = /^(?:Use|Chance on hit):/i;

function statKey(name: string) {
    const lower = name.toLowerCase();
    if (Object.hasOwn(alias, lower)) return alias[lower];
    if (lower === 'physical damage' || schoolDamage.test(lower) || creatureBonus.test(lower) || / skill$/.test(lower))
        return lower.replace(' against ', ' vs ').replace(/\s+/g, '_');
}

function flatEffect(line: string) {
    const stat = line.match(flatStat)?.groups;
    if (!stat) return undefined;
    const { amount, name, percent } = stat;
    const key = statKey(name);
    if (!key) return undefined;

    const school = name.match(schoolDamage)?.[1];
    const target = name.match(creatureBonus);
    let text: string | undefined;
    if (key === 'mp5' || key === 'hp5')
        return { key, line: regenText(amount, key === 'mp5' ? 'mana' : 'health'), descriptive: true };
    if (key === 'spell_power') text = `Increases damage and healing done by magical spells and effects by up to ${amount}.`;
    else if (key === 'spell_damage') text = `Increases damage done by magical spells and effects by up to ${amount}.`;
    else if (key === 'spell_healing') text = `Increases healing done by magical spells and effects by up to ${amount}.`;
    else if (key === 'spell_penetration') text = `Your spells pierce ${amount} Magical Resistance.`;
    else if (key === 'physical_damage') text = `+${amount} Weapon Damage.`;
    else if (key === 'defense') text = `Increased Defense +${amount}.`;
    else if (school) text = `Increases damage done by ${school} spells and effects by up to ${amount}.`;
    else if (target) {
        text = target[1].toLowerCase() === 'attack power'
            ? `+${amount} Attack Power against ${target[2]}.`
            : `Increases damage done to ${target[2]} by magical spells and effects by up to ${amount}.`;
    } else if (key.endsWith('_skill')) text = `Increased ${name.slice(0, -6)} +${amount}.`;
    else {
        // The level-60 tooltip converts Forever's combat ratings into percentages.
        const chance = (divisor: number) => `${(Number(amount) / (percent ? 1 : divisor)).toFixed(1)}%`;
        if (key === 'hit') text = `Improves your chance to hit by ${chance(10)}.`;
        else if (key === 'crit') text = `Improves your chance to get a critical strike by ${chance(14)}.`;
        else if (key === 'dodge') text = `Increases your chance to Dodge an attack by ${chance(12)}.`;
        else if (key === 'parry') text = `Increases your chance to Parry an attack by ${chance(15)}.`;
        else if (key === 'expertise') text = `Reduces chance to be Dodged or Parried by ${chance(10)}.`;
        else if (key === 'block_rating') text = `Increases your chance to Block attacks with a shield by ${chance(5)}.`;
        else if (key === 'ranged_hit') text = `Improves your chance to hit with ranged weapons by ${chance(10)}.`;
    }
    return { key, line: `Equip: ${text ?? `+${amount}${percent} ${name}.`}`, descriptive: Boolean(text) };
}

function regenText(amount: string, resource: string) {
    return `Equip: Restores ${amount} ${resource.toLowerCase()} per 5 sec.`;
}

function displayEffect(line: string) {
    const regen = line.match(flatRegen);
    if (regen) return regenText(regen[1], regen[2]);
    const flat = flatEffect(line);
    if (flat?.descriptive) return flat.line;
    return line.replace(/^(Equip: Improves your chance to )ranged hit by /i, '$1hit with ranged weapons by ');
}

function effectKey(text: string) {
    return text.toLowerCase().replace(cooldownSuffix, '').replace(/(?<=\d),(?=\d{3}\b)/g, '')
        .replace(/\s+/g, ' ').trim().replace(/\.$/, '');
}

function effectTemplate(text: string) {
    return effectKey(text).replace(/\$[a-z]\d*|\d+(?:\.\d+)?(?:\s+(?:to|[-–])\s+\d+(?:\.\d+)?)?/g, '#');
}

function addCooldown(effect: string, seconds?: number) {
    if (!seconds || !/^Use:\s/i.test(effect) || cooldownSuffix.test(effect)) return effect;
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    const remainder = seconds % 60;
    const time = [hours && `${hours} Hr`, minutes && `${minutes} Min`, remainder && `${remainder} Sec`]
        .filter(Boolean).join(' ');
    return `${effect} (${time} Cooldown)`;
}

function uniqueEffects(lines: string[]) {
    const effects = new Map<string, string>();
    for (const raw of lines) {
        const line = raw.trim().replace(/\s+/g, ' ');
        if (!line) continue;
        const key = effectKey(line);
        const previous = effects.get(key);
        if (!previous || (!cooldownSuffix.test(previous) && cooldownSuffix.test(line))) effects.set(key, line);
    }
    return [...effects.values()];
}

function spellBonuses(effect: string) {
    const pair = effect.match(/^Equip:\s*Increases (?<first>damage|healing) done by up to (?<amount>\d+(?:\.\d+)?) and (?<second>damage|healing) done by up to (?<otherAmount>\d+(?:\.\d+)?) for all magical spells and effects\.?$/i)?.groups;
    if (pair && pair.first.toLowerCase() !== pair.second.toLowerCase()) {
        const damageFirst = pair.first.toLowerCase() === 'damage';
        return { damage: Number(damageFirst ? pair.amount : pair.otherAmount), healing: Number(damageFirst ? pair.otherAmount : pair.amount) };
    }

    const bonus = effect.match(/^(?:Equip:\s*)?Increases (?<kind>damage and healing|damage|healing) done by (?:magical )?spells and effects by up to (?<amount>\d+(?:\.\d+)?)\.?$/i)?.groups
        ?? effect.match(/^Equip:\s*\+(?<amount>\d+(?:\.\d+)?) (?<kind>spell damage|spell healing|healing power|spell power)\.?$/i)?.groups;
    if (!bonus) return undefined;
    const kind = bonus.kind.toLowerCase();
    const amount = Number(bonus.amount);
    return {
        damage: kind === 'healing' || kind === 'healing power' || kind === 'spell healing' ? undefined : amount,
        healing: kind === 'damage' || kind === 'spell damage' ? undefined : amount,
    };
}

function coversSpellStat(key: string, damage: boolean, healing: boolean) {
    return (key === 'spell_damage' && damage) || (key === 'spell_healing' && healing) || (key === 'spell_power' && damage && healing);
}

function nativeCoversStat(key: string, effect: string) {
    if (key === 'attack_power') return /^Equip:\s*\+\d+ Attack Power\b/i.test(effect);
    if (!['spell_damage', 'spell_healing', 'spell_power'].includes(key)) return false;
    const flat = spellBonuses(effect);
    if (flat) return coversSpellStat(key, flat.damage !== undefined, flat.healing !== undefined);

    const conditional = effect.match(/^Equip:\s*Increases (damage and healing|damage|healing) done by (?:magical )?spells and effects by up to \d/i)?.[1]?.toLowerCase();
    return coversSpellStat(key, conditional?.includes('damage') ?? false, conditional?.includes('healing') ?? false);
}

function repeatsNativeStat(line: string, native: string) {
    if (!triggeredEffect.test(line) && effectTemplate(line) === effectTemplate(native)) return true;
    const attackPower = line.match(/^Equip: \+\d+ Attack Power\./i)?.[0];
    return Boolean(attackPower && native.toLowerCase().startsWith(attackPower.toLowerCase()));
}

function spellBonusText(damage?: number, healing?: number) {
    if (damage === undefined) return `Equip: Increases healing done by magical spells and effects by up to ${healing}.`;
    if (healing === undefined) return `Equip: Increases damage done by magical spells and effects by up to ${damage}.`;
    if (damage === healing) return `Equip: Increases damage and healing done by magical spells and effects by up to ${damage}.`;
    return `Equip: Increases healing done by up to ${healing} and damage done by up to ${damage} for all magical spells and effects.`;
}

function missingStat(line: string, preferred: string[]) {
    if (preferred.some(effect => repeatsNativeStat(line, effect))) return [];
    const bonus = spellBonuses(line);
    if (!bonus) return [line];
    const reported = preferred.map(spellBonuses);
    const damage = reported.some(effect => effect?.damage !== undefined) ? undefined : bonus.damage;
    const healing = reported.some(effect => effect?.healing !== undefined) ? undefined : bonus.healing;
    if (damage === bonus.damage && healing === bonus.healing) return [line];
    return damage === undefined && healing === undefined ? [] : [spellBonusText(damage, healing)];
}

function combineSpellBonuses(effects: string[]) {
    const bonuses = effects.map(spellBonuses);
    const damage = new Set(bonuses.flatMap(bonus => bonus?.damage ?? []));
    const healing = new Set(bonuses.flatMap(bonus => bonus?.healing ?? []));
    if (damage.size !== 1 || healing.size !== 1) return effects;
    const [damageAmount] = damage;
    const [healingAmount] = healing;
    const combined = spellBonusText(damageAmount, healingAmount);
    const first = bonuses.findIndex(Boolean);
    return effects.flatMap((effect, index) => index === first ? [combined] : bonuses[index] ? [] : [effect]);
}

export function tooltipStats(item: EquipmentDTO) {
    const data = itemTooltipData(item.id);
    const client = clientItems[item.id];
    const cooldown = client?.cooldown ?? data?.cooldown;
    const base: string[] = [];
    const statEffects = new Map<string, string>();
    const effectCatalog = { ...data?.effects, ...client?.resolvedEffects };
    const nativeLines = [...item.spells];
    for (const stat of item.stats.length ? item.stats : client?.stats ?? []) {
        const effect = flatEffect(stat);
        if (effect) {
            const { key } = effect;
            const wording = key === 'crit' ? effectCatalog.crit_text ?? effectCatalog.crit : effectCatalog[key];
            const value = effect.line.match(percentage)?.[0];
            statEffects.set(key, value && wording && percentage.test(wording)
                ? wording.replace(percentage, value) : effect.line);
        } else if (/^(?:equip|use|chance on hit):/i.test(stat) || flatRegen.test(stat)) nativeLines.push(stat);
        else base.push(stat.replace(/^([+]\d+) Bonus Armor\.?$/i, '$1 Armor'));
    }

    const nativeEffects = nativeLines.map(displayEffect);
    const cachedEffects = item.spells.length ? [] : (client?.spells ?? []).map(displayEffect)
        .flatMap(line => missingStat(line, [...statEffects.values(), ...nativeEffects]));
    nativeEffects.push(...cachedEffects);
    const native = combineSpellBonuses(uniqueEffects(nativeEffects).map(line => addCooldown(line, cooldown)));
    const nativeKeys = new Set(native.map(effectKey));
    const nativeTemplates = native.map(effectTemplate);
    const stats = [...statEffects.values()].flatMap(line => missingStat(line, native));
    const preferred = [...stats, ...native];
    const catalogEffects = Object.entries(effectCatalog);
    const supplements = catalogEffects.flatMap(([key, line]) => {
        const effect = displayEffect(line);
        if (statEffects.has(key) || nativeKeys.has(effectKey(effect))) return [];
        if (key === 'crit' && data?.effects?.crit_text) return [];
        if (preferred.some(effect => nativeCoversStat(key, effect))) return [];
        const kind = line.match(triggeredEffect)?.[0]?.toLowerCase();
        if (kind && native.some(effect => effect.toLowerCase().startsWith(kind))) return [];
        if (namedItemEffect.test(key)) {
            const template = effectTemplate(line);
            if (nativeTemplates.filter(value => value === template).length === 1 &&
                catalogEffects.filter(([field, text]) => namedItemEffect.test(field) && effectTemplate(text) === template).length === 1) return [];
        } else if (preferred.some(line => effectTemplate(line) === effectTemplate(effect))) return [];
        const missing = spellBonuses(effect) ? missingStat(effect, preferred) : [effect];
        return missing.map(text => addCooldown(text, key === 'use_1' ? cooldown : undefined));
    });
    const catalogBase = [data?.damage, data?.speed && `Speed ${data.speed.toFixed(2)}`,
    data?.dps && `(${data.dps} damage per second)`, ...(data?.stats ?? [])];
    const baseStats = base.length ? base : catalogBase.filter((line): line is string => Boolean(line));
    if (!item.stats.length && data?.bonusArmor && !baseStats.some(line => /^\+\d+ Armor$/.test(line)))
        baseStats.push(`+${data.bonusArmor} Armor`);
    const bonuses = item.bonusStats.filter(Boolean).map(text => `Equip: ${/^[+-]/.test(text) ? text : '+' + text}`);
    return {
        base: [...new Set(baseStats)],
        effects: uniqueEffects(combineSpellBonuses([...stats, ...supplements, ...native, ...bonuses.map(displayEffect)])),
    };
}

export function tooltipArmor(item: EquipmentDTO, base: string[]) {
    if (item.armor !== undefined) return item.armor;
    const armor = itemTooltipData(item.id)?.armor;
    const bonus = base.find(line => /^\+\d+ Armor$/.test(line));
    return armor && bonus ? Math.max(0, armor - Number.parseInt(bonus, 10)) : armor;
}

export function tooltipRequirements(item: EquipmentDTO) {
    const data = itemTooltipData(item.id);
    const hasLevel = item.requirements.some(line => /^Requires Level\b/i.test(line.trim()));
    return [...new Set([
        ...item.requirements,
        !hasLevel && data?.requiresLevel ? `Requires Level ${data.requiresLevel}` : '',
        data?.requirement ? `Requires ${data.requirement}` : '',
        data?.classes?.length ? 'Classes: ' + data.classes.join(', ') : '',
    ].filter(Boolean))];
}
