import type { EquipmentDTO } from '../models/EquipmentDTO.ts';
import catalog from '../data/item-tooltips.json' with { type: 'json' };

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
export const itemTooltipData = (id: number) => items[id];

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

function combineSpellBonuses(effects: string[]) {
    const damage = new Set<number>();
    const healing = new Set<number>();
    const amounts = effects.map(effect => {
        const bonus = effect.match(/^(?:Equip:\s*)?Increases (?<kind>damage and healing|damage|healing) done by (?:magical )?spells and effects by up to (?<amount>\d+(?:\.\d+)?)\.?$/i)?.groups
            ?? effect.match(/^Equip:\s*\+(?<amount>\d+(?:\.\d+)?) (?<kind>spell damage|healing power|spell power)\.?$/i)?.groups;
        if (!bonus) return undefined;
        const kind = bonus.kind.toLowerCase();
        const amount = Number(bonus.amount);
        if (kind !== 'healing' && kind !== 'healing power') damage.add(amount);
        if (kind !== 'damage' && kind !== 'spell damage') healing.add(amount);
        return amount;
    });

    return [...new Set(effects.map((effect, index) => {
        const amount = amounts[index];
        return amount !== undefined && damage.has(amount) && healing.has(amount)
            ? `Equip: Increases damage and healing done by magical spells and effects by up to ${amount}.`
            : effect;
    }))];
}

export function tooltipStats(item: EquipmentDTO) {
    const data = itemTooltipData(item.id);
    const base: string[] = [];
    const effects = new Set<string>();
    for (const stat of item.stats) {
        const name = stat.match(/^[+-]?[\d.]+%?\s+([^.;]+?)[.]?$/)?.[1]?.toLowerCase();
        const key = name && alias[name];
        if (key) {
            effects.add(data?.effects?.[key] ?? `Equip: ${stat}`);
        } else if (/^(?:equip|use|chance on hit):/i.test(stat)) effects.add(stat);
        else base.push(stat);
    }
    const catalogBase = [data?.damage, data?.speed && `Speed ${data.speed.toFixed(2)}`,
        data?.dps && `(${data.dps} damage per second)`, ...(data?.stats ?? [])];
    const bonuses = item.bonusStats.filter(Boolean).map(text => `Equip: ${/^[+-]/.test(text) ? text : '+' + text}`);
    return {
        base: base.length ? base : catalogBase.filter((line): line is string => Boolean(line)),
        effects: combineSpellBonuses([...effects, ...Object.values(data?.effects ?? {}), ...item.spells, ...bonuses]),
    };
}
