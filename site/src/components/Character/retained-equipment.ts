import type { EquipmentDTO } from '@src/models/EquipmentDTO';
import type { GearArchive, LegacyGearHistory, LegacyItem } from '@src/models/GearArchive';
import { observedGearSpecs } from '../../utils/gear-types.ts';
import { gearSet } from '../../utils/gear-sets.ts';
import { bisGuidesFor, guideItemDisplay } from '../../utils/bis.ts';
import { gearRating } from '../../utils/gear-rating.ts';
import { gearKey, historySlot, recordPairs } from '../../utils/gear-history.ts';

type ArchivedItem = GearArchive['items'][number];
export interface RetainedItem { item: EquipmentDTO; outfit: EquipmentDTO[]; spec: string | null; points: number }

const qualities = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
export { historySlot };

function itemDetails(item: ArchivedItem, display?: GearArchive['display']): EquipmentDTO {
    const [name, quality, icon] = guideItemDisplay(item.id) ?? [];
    const saved = display?.[item.id];
    return {
        ...item,
        itemClass: item.itemClass ?? '', itemSubclass: item.itemSubclass ?? '', inventoryType: item.inventoryType ?? '',
        stats: item.stats ?? [], spells: item.spells ?? [], bonusStats: item.bonusStats ?? [],
        requirements: item.requirements ?? [], sockets: item.sockets ?? [],
        name: saved?.name || item.name || name || '',
        quality: item.quality || qualities[quality ?? -1] || 'COMMON',
        media: saved?.media || item.media || icon || '',
    };
}

function legacyItems(history?: LegacyGearHistory): ArchivedItem[] {
    if (!history) return [];
    const result: ArchivedItem[] = [];
    const add = (slot: string, items: (LegacyItem | null)[], inventoryType?: string) => {
        for (const item of items) {
            if (item) result.push({ ...item, slot, itemLevel: item.itemLevel ?? -1, inventoryType });
        }
    };
    for (const [slot, item] of Object.entries(history.slots ?? {})) add(slot, [item]);
    add('FINGER_1', history.FINGER ?? []);
    add('TRINKET_1', history.TRINKET ?? []);
    add('MAIN_HAND', history.weapons?.mainHand ?? []);
    add('OFF_HAND', history.weapons?.offHand ?? []);
    const [main, off] = history.weapons?.paired ?? [];
    if (main) add('MAIN_HAND', [main], main.id === off?.id ? 'Two-Hand' : undefined);
    if (off && main?.id !== off.id) add('OFF_HAND', [off]);
    return result;
}

export function retainedEquipment(equipment: EquipmentDTO[], characterClass: string, archive?: GearArchive,
    bestGear?: LegacyGearHistory, gearScoreHistory?: LegacyGearHistory, spec?: string | null) {
    const known = new Map<string, RetainedItem>();
    const paired = new Set(archive?.paired);
    recordPairs(paired, equipment);
    if (!archive || archive.outfits.length <= 1) {
        for (const item of [...legacyItems(bestGear), ...legacyItems(gearScoreHistory)]) {
            const saved = itemDetails(item);
            if (saved.name && !known.has(gearKey(saved)))
                known.set(gearKey(saved), { item: saved, outfit: [], spec: null, points: 0 });
        }
    }
    if (archive) {
        const items = archive.items.map(item => itemDetails(item, archive.display));
        const contexts = new Map<EquipmentDTO, RetainedItem>();
        for (const { spec, items: refs } of archive.outfits) {
            const outfit = refs.map(ref => items[ref]).filter(Boolean);
            recordPairs(paired, outfit);
            const rating = gearRating(outfit, characterClass, spec ?? undefined);
            for (const item of outfit) contexts.set(item, { item, outfit, spec, points: rating?.byItem.get(item) ?? 0 });
        }
        // Old snapshots have no explicit last-seen index. Walk the outfits
        // oldest first so a later enchant wins over an older, higher score.
        for (const ref of archive.lastSeen ?? archive.outfits.flatMap(outfit => outfit.items)) {
            const item = items[ref];
            if (item?.name) known.set(gearKey(item, paired), contexts.get(item) ?? { item, outfit: [], spec: null, points: 0 });
        }
    }
    for (const item of equipment) known.delete(gearKey(item, paired));
    const saved = [...known.values()].sort((a, b) => b.points - a.points || b.item.itemLevel - a.item.itemLevel);
    const specs = observedGearSpecs(characterClass, archive, [[spec, equipment]]);
    const choices = bisGuidesFor(characterClass).filter(guide => specs.includes(guide.id));
    const pieces = saved.map(entry => entry.item);
    const sets = pieces.length && choices.length > 1 ? choices.map(({ id, name }) => ({
        id, name, ...gearSet(equipment, pieces, paired, characterClass, id),
    })) : [];
    // Shared gear can yield the same set even for different builds.
    const distinct = new Map(sets.map(set => [
        set.equipment.map(item => gearKey(item)).sort().join('|'), set,
    ]));
    return { saved, sets: distinct.size > 1 ? [...distinct.values()] : [] };
}

export function gearAlternatives(equipment: EquipmentDTO[], saved: RetainedItem[], preview?: EquipmentDTO[], spec?: string | null) {
    const visible = new Set((preview ?? equipment).map(item => gearKey(item)));
    const worn = preview ? equipment.map(item => ({ item, outfit: equipment, spec: spec ?? null, points: 0 })) : [];
    return Map.groupBy([...worn, ...saved].filter(({ item }) => !visible.has(gearKey(item))), entry => historySlot(entry.item.slot));
}
