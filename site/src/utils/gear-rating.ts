import type { EquipmentDTO } from '../models/EquipmentDTO';
import { bisList, bisTiers, compareGearToGuide, isTwoHanded } from './bis.ts';
import { gearScoreScale, gearSlotWeight, itemLevelScoreShare } from './gear-quality.ts';

type GearPiece = Pick<EquipmentDTO, 'id' | 'slot' | 'inventoryType' | 'itemLevel'>;
const topRankCredits = [1, 0.98, 0.96];
const previousTierMultiplier = 0.5;
const unlistedGuideCredit = 0.2;
const referenceItemLevel = 70;
const equipmentSlots = [
    'HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'WAIST', 'LEGS', 'FEET',
    'FINGER_1', 'FINGER_2', 'TRINKET_1', 'TRINKET_2', 'MAIN_HAND', 'OFF_HAND', 'RANGED',
];

function itemLevelCredit(item?: GearPiece) {
    if (!item || !Number.isSafeInteger(item.itemLevel) || item.itemLevel <= 0) return 0;
    return Math.min(1, item.itemLevel / referenceItemLevel) * itemLevelScoreShare;
}

function slotCredit(item?: GearPiece, rankedShare = 0) {
    const level = itemLevelCredit(item);
    // Give observed gear a small starting credit because guides list only selected items.
    const baseline = level > 0 ? unlistedGuideCredit : 0;
    const guideShare = baseline + (1 - baseline) * rankedShare;
    return level + guideShare * (1 - itemLevelScoreShare);
}

function guideCredits(spec: string | undefined, equipment: GearPiece[]) {
    const credits = new Map<GearPiece, number>();
    if (!spec) return credits;
    // The newest matching tier wins, even when an older list ranks the same item higher.
    for (const [index, tier] of bisTiers.entries()) {
        const list = bisList(spec, tier);
        if (!list) continue;
        for (const { equipped, rank } of compareGearToGuide(list, equipment).values()) {
            if (!equipped || !rank || credits.has(equipped)) continue;
            const credit = topRankCredits[rank - 1] ?? topRankCredits[2] / (rank - 2);
            credits.set(equipped, credit * previousTierMultiplier ** index);
        }
    }
    return credits;
}

export function gearRating(equipment: GearPiece[] | undefined, characterClass: string, spec?: string) {
    if (!equipment?.some(item => gearSlotWeight(item.slot, characterClass))) return undefined;
    const credits = guideCredits(spec, equipment);
    const gear = new Map(equipment.map(item => [item.slot, item]));
    const mainHand = gear.get('MAIN_HAND');
    if (mainHand && isTwoHanded(mainHand)) gear.set('OFF_HAND', mainHand);
    const pieces = equipmentSlots.map(slot => {
        const item = gear.get(slot) ?? (slot === 'RANGED' ? gear.get('RELIC') : undefined);
        return { item, weight: gearSlotWeight(slot, characterClass) ?? 0, credit: slotCredit(item, item && credits.get(item)) };
    });
    const possible = pieces.reduce((sum, piece) => sum + piece.weight, 0);
    if (!possible) return undefined;
    const byItem = new Map<GearPiece, number>();
    let total = 0;
    for (const { item, weight, credit } of pieces) {
        const points = gearScoreScale * weight * credit / possible;
        total += points;
        if (item) byItem.set(item, (byItem.get(item) ?? 0) + points);
    }
    return { total: Math.round(total), byItem };
}

export function projectedEquip(candidate: GearPiece, equipment: GearPiece[]) {
    const slot = candidate.slot === 'TWO_HAND' ? 'MAIN_HAND' : candidate.slot;
    const item = slot === candidate.slot ? candidate : { ...candidate, slot };
    const filtered = equipment.filter(worn => {
        if (worn.slot === slot) return false;
        if (slot === 'RANGED' && worn.slot === 'RELIC') return false;
        if (slot === 'OFF_HAND' && worn.slot === 'MAIN_HAND' && isTwoHanded(worn)) return false;
        return !(slot === 'MAIN_HAND' && isTwoHanded(item) && worn.slot === 'OFF_HAND');
    });
    return { equipment: [...filtered, item], item };
}
