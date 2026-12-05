import { scoreItem } from '../site/src/utils/gear-quality.ts';
export { gearSlotWeight, itemQualityScore, scoreItem } from '../site/src/utils/gear-quality.ts';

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
