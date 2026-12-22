import type { EquipmentDTO } from '../models/EquipmentDTO';

export const historySlot = (slot: string) => slot === 'RELIC' ? 'RANGED' : slot.replace(/^(FINGER|TRINKET)_[12]$/, '$1');

// A new enchant or socket updates the same piece. Random bonuses can distinguish
// two different items with the same base ID.
export function gearKey(item: Pick<EquipmentDTO, 'slot' | 'id' | 'bonusIds'>, paired?: Set<number>) {
    const slot = paired?.has(item.id) ? item.slot : historySlot(item.slot);
    return `${slot}/${item.id}/${item.bonusIds?.toSorted().join(',') ?? ''}`;
}

// Moving one ring between fingers is not evidence that the player owns two.
// When both copies were worn at once, keep their enchants separately by slot.
export function recordPairs(paired: Set<number>, outfit: Pick<EquipmentDTO, 'id'>[]) {
    const ids = new Set<number>();
    for (const { id } of outfit) {
        if (ids.has(id)) paired.add(id);
        ids.add(id);
    }
}
