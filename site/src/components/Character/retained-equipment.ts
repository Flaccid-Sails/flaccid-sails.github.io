import type { EquipmentDTO } from '@src/models/EquipmentDTO';
import type { GearArchive, LegacyGearHistory, LegacyItem } from '@src/models/GearArchive';
import { guideItemDisplay } from '@src/utils/bis';
import { gearRating } from '@src/utils/gear-rating';
import { itemIcon } from '@src/utils/images';

type ArchivedItem = GearArchive['items'][number];
export interface RetainedItem { item: EquipmentDTO; outfit: EquipmentDTO[]; spec: string | null; points: number }

const qualities = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
export const historySlot = (slot: string) => slot === 'RELIC' ? 'RANGED' : slot.replace(/^(FINGER|TRINKET)_[12]$/, '$1');

function itemDetails(item: ArchivedItem, display?: GearArchive['display']): EquipmentDTO {
    const [name, quality, icon] = guideItemDisplay(item.id) ?? [];
    const saved = display?.[item.id];
    return {
        itemClass: '', itemSubclass: '', inventoryType: '', stats: [], spells: [], bonusStats: [], requirements: [], sockets: [],
        ...item,
        name: saved?.name || item.name || name || '',
        quality: item.quality || qualities[quality ?? -1] || 'COMMON',
        media: saved?.media || item.media || (icon ? itemIcon(icon) : ''),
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
    bestGear?: LegacyGearHistory, gearScoreHistory?: LegacyGearHistory) {
    const worn = new Set(equipment.map(item => `${historySlot(item.slot)}/${item.id}`));
    const slots = new Map<string, Map<number, RetainedItem>>();
    const strongest = (a: RetainedItem, b: RetainedItem) => b.points - a.points || b.item.itemLevel - a.item.itemLevel;
    function add(entry: RetainedItem) {
        const { item } = entry;
        const slot = historySlot(item.slot);
        if (!item.name || worn.has(`${slot}/${item.id}`)) return;
        const group = slots.get(slot) ?? new Map<number, RetainedItem>();
        const previous = group.get(item.id);
        if (!previous || strongest(entry, previous) < 0) group.set(item.id, entry);
        slots.set(slot, group);
    }
    if (archive) {
        const items = archive.items.map(item => itemDetails(item, archive.display));
        for (const { spec, items: refs } of archive.outfits) {
            const outfit = refs.map(ref => items[ref]).filter(Boolean);
            const rating = gearRating(outfit, characterClass, spec ?? undefined);
            for (const item of outfit) add({ item, outfit, spec, points: rating?.byItem.get(item) ?? 0 });
        }
    }
    if (!archive || archive.outfits.length <= 1) {
        for (const item of [...legacyItems(bestGear), ...legacyItems(gearScoreHistory)])
            add({ item: itemDetails(item), outfit: [], spec: null, points: 0 });
    }
    return new Map([...slots].map(([slot, items]) => [slot, [...items.values()].sort(strongest)]));
}
