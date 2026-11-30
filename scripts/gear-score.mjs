// TacoTip v1.1.2 uses the GearScoreLite level curves and slot weights on Forever.
// https://github.com/ssdeanx/TacoTip-Gearscore-TBC/blob/main/gearscore.lua
const slotWeights = {
    HEAD: 1, CHEST: 1, LEGS: 1, MAIN_HAND: 1, OFF_HAND: 1,
    SHOULDER: 0.75, WAIST: 0.75, FEET: 0.75, HANDS: 0.75,
    NECK: 0.5625, WRIST: 0.5625, BACK: 0.5625,
    FINGER_1: 0.5625, FINGER_2: 0.5625, TRINKET_1: 0.5625, TRINKET_2: 0.5625,
    RANGED: 0.3164, RELIC: 0.3164,
};

const curves = {
    EPIC: [[100, 0.25, 1.6275], [168, 26, 1.2], [Infinity, 91.45, 0.65]],
    RARE: [[148, 0.75, 1.8], [Infinity, 81.375, 0.8125]],
    UNCOMMON: [[138, 8, 2], [Infinity, 73, 1]],
};

export function scoreItem(item) {
    if (!Object.hasOwn(slotWeights, item.slot)) return;
    let { quality, itemLevel } = item;
    if (!Number.isSafeInteger(itemLevel) || itemLevel <= 0) return;
    let qualityMultiplier = 1;
    switch (quality) {
        case 'LEGENDARY':
            quality = 'EPIC';
            qualityMultiplier = 1.3;
            break;
        case 'COMMON':
        case 'POOR':
            quality = 'UNCOMMON';
            qualityMultiplier = 0.005;
            break;
        case 'HEIRLOOM':
            quality = 'RARE';
            itemLevel = 187.05;
            break;
        case 'ARTIFACT':
            return 0;
    }
    if (!Object.hasOwn(curves, quality)) return;
    const [, offset, divisor] = curves[quality].find(([limit]) => itemLevel < limit);
    const weight = slotWeights[item.slot] * (item.inventoryType === 'Two-Hand' ? 2 : 1);
    return Math.max(0, Math.floor((itemLevel - offset) / divisor * weight * 1.8618 * qualityMultiplier));
}

export function gearScorePiece(item) {
    if (!item) return;
    const score = scoreItem(item);
    if (score === undefined || !Number.isSafeInteger(item.id) || item.id === 0) return;
    // The history assigns a standalone two-hander to both hands.
    return { id: item.id, gearScore: item.inventoryType === 'Two-Hand' ? score / 2 : score };
}

export function sumGearScore(pieces, hands, ranged, characterClass) {
    let score = pieces.reduce((sum, item) => sum + item.gearScore, 0);
    if (characterClass === 'Hunter' && ranged) {
        const handScore = hands.reduce((sum, item) => sum + item.gearScore, 0);
        score += ranged.gearScore * (5.3224 - 1) - handScore * (1 - 0.3164);
    }
    return score > 0 ? Math.max(1, Math.floor(score)) : undefined;
}
