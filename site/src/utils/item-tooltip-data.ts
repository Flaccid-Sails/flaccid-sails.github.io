import type { EquipmentDTO } from '../models/EquipmentDTO.ts';
import catalog from '../data/item-tooltips.json' with { type: 'json' };
import clientTooltips from '../data/item-tooltip-client.json' with { type: 'json' };

interface ItemMetadata {
    level?: number;
    type?: string;
    inventory?: string;
    binding?: string;
    unique?: string;
    armor?: number;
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

declare const __OBSERVED_ITEM_TOOLTIPS__: Record<number, Pick<EquipmentDTO, 'name' | 'stats' | 'spells'>>;

export function withObservedTooltip(item: EquipmentDTO): EquipmentDTO {
    const observed = __OBSERVED_ITEM_TOOLTIPS__[item.id];
    if (observed?.name !== item.name) return item;
    return { ...item, stats: observed.stats, spells: observed.spells };
}

export function itemTooltipData(id: number) {
    const data = items[id];
    const unique = clientItems[id]?.unique;
    return unique ? { ...data, unique } : data;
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
    'spell power': 'spell_power', 'spell damage': 'spell_damage', 'healing power': 'spell_healing',
    'attack power': 'attack_power', defense: 'defense', 'defense rating': 'defense',
    dodge: 'dodge', parry: 'parry', expertise: 'expertise', 'spell penetration': 'spell_penetration',
    'mana per 5 sec': 'mp5', 'block value': 'block_value', 'block rating': 'block_rating',
};

const cooldownSuffix = /\s*\((?:\d+(?:\.\d+)?\s+(?:Hr|Min|Sec)\s*)+Cooldown\)$/i;
const namedItemEffect = /^(?:equip|onhit|use)_\d+$/;

function effectKey(text: string) {
    return text.toLowerCase().replace(cooldownSuffix, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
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
        ?? effect.match(/^Equip:\s*\+(?<amount>\d+(?:\.\d+)?) (?<kind>spell damage|healing power|spell power)\.?$/i)?.groups;
    if (!bonus) return undefined;
    const kind = bonus.kind.toLowerCase();
    const amount = Number(bonus.amount);
    return {
        damage: kind === 'healing' || kind === 'healing power' ? undefined : amount,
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

function combineSpellBonuses(effects: string[]) {
    const bonuses = effects.map(spellBonuses);
    const damage = new Set(bonuses.flatMap(bonus => bonus?.damage ?? []));
    const healing = new Set(bonuses.flatMap(bonus => bonus?.healing ?? []));
    // Merge a single flat bonus for each stat. Ambiguous overlapping amounts can
    // represent separate effects and require a verified source to reconcile.
    if (damage.size !== 1 || healing.size !== 1) return effects;
    const [damageAmount] = damage;
    const [healingAmount] = healing;
    const combined = damageAmount === healingAmount
        ? `Equip: Increases damage and healing done by magical spells and effects by up to ${damageAmount}.`
        : `Equip: Increases healing done by up to ${healingAmount} and damage done by up to ${damageAmount} for all magical spells and effects.`;
    const first = bonuses.findIndex(Boolean);
    return effects.flatMap((effect, index) => index === first ? [combined] : bonuses[index] ? [] : [effect]);
}

export function tooltipStats(item: EquipmentDTO) {
    const data = itemTooltipData(item.id);
    const client = clientItems[item.id];
    const base: string[] = [];
    const statEffects = new Map<string, string>();
    const effectCatalog = { ...data?.effects, ...client?.resolvedEffects };
    const nativeLines = [...(item.spells.length ? item.spells : client?.spells ?? [])];
    for (const stat of item.stats.length ? item.stats : client?.stats ?? []) {
        const name = stat.match(/^[+-]?[\d.]+%?\s+([^.;]+?)[.]?$/)?.[1]?.toLowerCase();
        const key = name && alias[name];
        if (key) {
            const statLine = key === 'crit' ? effectCatalog.crit_text ?? effectCatalog.crit : effectCatalog[key];
            const usesReportedAmount = key === 'attack_power' || coversSpellStat(key, true, true);
            statEffects.set(key, usesReportedAmount ? `Equip: ${stat.replace(/\.$/, '')}.` : statLine ?? `Equip: ${stat}`);
        } else if (/^(?:equip|use|chance on hit):/i.test(stat)) nativeLines.push(stat);
        else base.push(stat);
    }

    const native = combineSpellBonuses(uniqueEffects(nativeLines).map(line => addCooldown(line, client?.cooldown)));
    const nativeKeys = new Set(native.map(effectKey));
    const nativeTemplates = native.map(effectTemplate);
    const catalogEffects = Object.entries(effectCatalog);
    const supplements = catalogEffects.flatMap(([key, line]) => {
        if (statEffects.has(key) || nativeKeys.has(effectKey(line))) return [];
        if (key === 'crit' && data?.effects?.crit_text) return [];
        if (native.some(effect => nativeCoversStat(key, effect))) return [];
        if (namedItemEffect.test(key)) {
            const template = effectTemplate(line);
            if (nativeTemplates.filter(value => value === template).length === 1 &&
                catalogEffects.filter(([field, text]) => namedItemEffect.test(field) && effectTemplate(text) === template).length === 1) return [];
        }
        return [addCooldown(line, key === 'use_1' ? client?.cooldown : undefined)];
    });
    const catalogBase = [data?.damage, data?.speed && `Speed ${data.speed.toFixed(2)}`,
    data?.dps && `(${data.dps} damage per second)`, ...(data?.stats ?? [])];
    const bonuses = item.bonusStats.filter(Boolean).map(text => `Equip: ${/^[+-]/.test(text) ? text : '+' + text}`);
    return {
        base: base.length ? base : catalogBase.filter((line): line is string => Boolean(line)),
        effects: uniqueEffects(combineSpellBonuses([...statEffects.values(), ...supplements, ...native, ...bonuses])),
    };
}
