import type { EquipmentDTO } from '../models/EquipmentDTO';
import { bisList, bisTiers, isTwoHanded } from './bis.ts';
import { historySlot } from './gear-history.ts';
import { gearRating } from './gear-rating.ts';
import { gearSlotWeight } from './gear-quality.ts';

// Relative estimates for comparing unlisted items. These are deliberately
// separate from GearScore, which measures an observed outfit on the roster.
type Weights = Record<string, number>;
const physical = { 'attack power': 0.5, 'critical strike': 1, hit: 1.2, expertise: 1, 'physical damage': 2, dps: 4 };
const caster = { 'spell power': 1, 'spell damage': 1, 'critical strike': 0.7, hit: 1, intellect: 0.5, spirit: 0.2 };
const healer = { 'spell power': 1, 'spell healing': 1, intellect: 0.7, spirit: 0.8, 'mana regeneration per 5 sec': 2, 'critical strike': 0.4 };
const tank = { stamina: 1.5, defense: 1.5, dodge: 1, armor: 0.05, expertise: 0.7, strength: 0.5, agility: 0.7 };

function statWeights(spec: string): Weights {
    if (spec === 'paladin-holy') return { ...healer, intellect: 1, spirit: 0.2, 'critical strike': 0.8 };
    if (spec.endsWith('-restoration') || spec === 'priest-holy' || spec === 'priest-discipline') return healer;
    if (spec === 'druid-feral-tank') return { ...tank, armor: 0.1, agility: 1 };
    if (spec.endsWith('-protection')) return { ...tank, parry: 1, block: 1, 'block value': 0.7, dps: 1 };
    if (spec === 'druid-feral-dps') return { ...physical, agility: 1.2, strength: 1, dps: 0 };
    if (spec.startsWith('rogue-') || spec.startsWith('hunter-')) return { ...physical, agility: 1.3, strength: 0.5 };
    if (spec.startsWith('warrior-') || spec === 'paladin-retribution' || spec === 'shaman-enhancement')
        return { ...physical, strength: 1.2, agility: 0.7 };
    const schools: Record<string, string[]> = {
        'druid-balance': ['arcane', 'nature'], 'shaman-elemental': ['nature', 'fire'],
        'warlock-destruction': ['fire', 'shadow'], 'warlock-affliction': ['shadow'],
        'warlock-demonology': ['shadow'], 'paladin-shockadin': ['holy'],
    };
    const types = schools[spec] ?? [spec.split('-')[1]];
    return { ...caster, ...Object.fromEntries(types.map(type => [type + ' damage', 1])) };
}

function statValue(item: EquipmentDTO, weights: Weights, spec: string) {
    let value = (item.armor ?? 0) * (weights.armor ?? 0);
    for (const line of [...item.stats, ...item.bonusStats]) {
        const dps = line.match(/^\(([\d.]+) damage per second\)$/i);
        if (dps) {
            const ranged = spec.startsWith('hunter-') && spec !== 'hunter-survival-melee';
            if (ranged === (item.slot === 'RANGED')) value += Number(dps[1]) * (weights.dps ?? 0);
            continue;
        }
        const stat = line.match(/^([+-]?\d+(?:\.\d+)?) (.+)$/);
        if (!stat) continue;
        const name = stat[2].toLowerCase().replace(/^bonus armor$/, 'armor');
        value += Number(stat[1]) * (weights[name] ?? 0);
    }
    return value;
}

function assembleSet(pool: EquipmentDTO[], paired: Set<number>, spec: string) {
    const guides = bisTiers.map(tier => bisList(spec, tier));
    const weights = statWeights(spec);
    const stats = new Map(pool.map(item => [item, statValue(item, weights, spec)]));
    const slots = Map.groupBy(pool, item => isTwoHanded(item) ? 'TWO_HAND' : historySlot(item.slot));
    const result: EquipmentDTO[] = [];
    function rank(item: EquipmentDTO, slot: string) {
        for (const [tier, guide] of guides.entries()) {
            const row = guide?.[slot]?.find(choice => choice.id === item.id);
            if (row) return guides.length - tier + 1 / row.rank;
        }
        return 0;
    }
    // Compare each legal pair together. A two-hander takes both guide slots
    // and both item levels, but its actual stats count only once.
    function pick(first: string, second?: string) {
        let best: EquipmentDTO[] = [];
        let bestScore: number[] = [];
        function consider(a: EquipmentDTO, b?: EquipmentDTO) {
            const two = isTwoHanded(a);
            const left = rank(a, two ? 'TWO_HAND' : first);
            const right = two ? left : b && second ? rank(b, second) : 0;
            // Main-hand and two-hand ranks share a guide order. Rings and
            // trinkets can fill either row, so compare both assignments.
            const ranks = first === 'MAIN_HAND' ? [left, right] : [Math.max(left, right), Math.min(left, right)];
            const score = [...ranks,
                stats.get(a)! + (b ? stats.get(b)! : 0), a.itemLevel + (two ? a.itemLevel : b?.itemLevel ?? 0),
                Number(a.slot === first) + Number(Boolean(b && b.slot === second))];
            const different = score.findIndex((value, i) => value !== bestScore[i]);
            if (best.length && (different < 0 || score[different] < bestScore[different])) return;
            bestScore = score;
            best = [a.slot === first || first === 'RANGED' ? a : { ...a, slot: first }];
            if (b && second) best.push(b.slot === second ? b : { ...b, slot: second });
        }
        const left = slots.get(historySlot(first)) ?? [];
        const right = second ? slots.get(historySlot(second)) ?? [] : [];
        for (const a of left) {
            let matched = false;
            for (const b of right) {
                if (a === b || (a.id === b.id && !paired.has(a.id))) continue;
                matched = true;
                consider(a, b);
            }
            if (!matched) consider(a);
        }
        if (first === 'MAIN_HAND') {
            for (const item of slots.get('TWO_HAND') ?? []) consider(item);
        }
        result.push(...best);
    }
    for (const slot of slots.keys()) {
        if (slot === 'FINGER' || slot === 'TRINKET') pick(slot + '_1', slot + '_2');
        else if (!['MAIN_HAND', 'OFF_HAND', 'TWO_HAND'].includes(slot)) pick(slot);
    }
    if (slots.has('MAIN_HAND') || slots.has('TWO_HAND')) pick('MAIN_HAND', 'OFF_HAND');
    else if (slots.has('OFF_HAND')) pick('OFF_HAND');
    return result;
}

export function gearSet(equipment: EquipmentDTO[], saved: EquipmentDTO[], paired: Set<number>, characterClass: string, spec: string) {
    const pool = [...equipment, ...saved].filter(item => gearSlotWeight(item.slot, characterClass));
    const cosmetic = equipment.filter(item => !gearSlotWeight(item.slot, characterClass));
    const gear = assembleSet(pool, paired, spec);
    const levels = gear.flatMap(item => isTwoHanded(item) ? [item.itemLevel, item.itemLevel] : [item.itemLevel]);
    return {
        equipment: [...gear, ...cosmetic],
        itemLevel: levels.length && levels.every(level => level > 0)
            ? Math.floor(levels.reduce((sum, level) => sum + level, 0) / levels.length) : undefined,
        score: gearRating(gear, characterClass, spec)?.total,
    };
}
