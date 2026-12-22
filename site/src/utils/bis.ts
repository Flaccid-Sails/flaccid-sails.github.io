import type { EquipmentDTO } from '../models/EquipmentDTO';
import type { PlayerApiDTO } from '../models/PlayerApiDTO';
import type { TalentBuild } from '../models/Talents';
import catalog from '../data/bis.json' with { type: 'json' };
import { isShockadinBuild } from './paladin-build.ts';

const bisSource = 'https://wowtbc.gg/warcraftforever/bis-list/';

export interface BisItem {
    id: number;
    name: string;
    rank: number;
    quality: number;
    icon: string;
    source: string;
    delta?: number;
}

export type BisList = Record<string, BisItem[]>;
type CatalogEntry = [id: number, rank: number, delta?: number];
type BisGuide = { slug: string; lists: Record<string, Record<string, CatalogEntry[]>> };
type GearMetadata = [name: string, quality: number, icon: string, source: string];

const { guides, items } = catalog as unknown as {
    guides: Record<string, BisGuide>;
    items: Record<string, GearMetadata>;
};
const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');
export const bisTiers = catalog.tiers;

export function bisTierLabel(tier: string) {
    return tier === 'pre-raid' ? 'Pre-Raid' : 'Tier ' + tier.slice(1);
}

export function bisGuidesFor(characterClass: string) {
    const prefix = slug(characterClass) + '-';
    return Object.entries(guides).filter(([id]) => id.startsWith(prefix)).map(([id, guide]) => ({
        id, name: id.slice(prefix.length).replaceAll('-', ' ').replace(/\b\w/g, char => char.toUpperCase()).replace(/\bDps\b/, 'DPS'),
        source: bisSource + guide.slug + '/',
    }));
}

export function activeBisSpec(player: Pick<PlayerApiDTO, 'class'>, builds?: TalentBuild[]) {
    const active = builds?.find(build => build.name === 'Active' || build.name === 'Primary');
    if (!active?.ranks || typeof active.ranks !== 'object') return undefined;
    if (player.class === 'Paladin' && isShockadinBuild(active)) return 'paladin-shockadin';
    const points = new Map<string, number>();
    for (const [talent, rank] of Object.entries(active.ranks)) {
        const [tree] = talent.split('/');
        points.set(tree, (points.get(tree) ?? 0) + rank);
    }
    const [first, second] = [...points].sort((a, b) => b[1] - a[1]);
    // The Feral tree serves both cats and bears.
    if (!first || first[1] === second?.[1] || first[0] === 'Feral') return undefined;
    const id = slug(player.class) + '-' + slug(first[0]);
    return guides[id] ? id : undefined;
}

export function bisList(spec: string, tier = bisTiers[0]) {
    const slots = guides[spec]?.lists?.[tier];
    if (!slots) return undefined;
    return Object.fromEntries(Object.entries(slots).map(([slot, list]) => [slot, list.map(([id, rank, delta]) => {
        const [name, quality, icon, source] = items[id];
        return { id, name, rank, quality, icon, source, delta };
    })])) satisfies BisList;
}

export function guideItemDisplay(id: number) {
    return items[id];
}

export function itemGuideRanks(characterClass: string, itemId: number) {
    return bisGuidesFor(characterClass).flatMap(spec => {
        const ranks = bisTiers.map(tier => {
            const matches = Object.values(guides[spec.id].lists[tier])
                .flatMap(items => items.filter(([id]) => id === itemId).map(([, rank]) => rank));
            return matches.length ? Math.min(...matches) : undefined;
        });
        return ranks.some(Boolean) ? [{ ...spec, ranks }] : [];
    }).sort((a, b) => {
        for (const index of bisTiers.keys()) {
            const difference = (a.ranks[index] ?? Infinity) - (b.ranks[index] ?? Infinity);
            if (difference) return difference;
        }
        return a.name.localeCompare(b.name);
    });
}

export function isTwoHanded(item?: { inventoryType?: string }) {
    return /two[ _-]?hand|^2hweapon$/i.test(item?.inventoryType ?? '');
}

type BisRow<T> = { slot: string; items: BisItem[]; equipped?: T; rank?: number };

function rankItem(equipped: Pick<EquipmentDTO, 'id'> | undefined, choices: BisItem[]) {
    return choices.find(item => equipped?.id === item.id)?.rank;
}

const points = (rank?: number) => rank ? 1 / rank : 0;

export function compareGearToGuide<T extends Pick<EquipmentDTO, 'id' | 'slot' | 'inventoryType'>>(list: BisList, gear: T[]) {
    const outfit = new Map(gear.map(item => [item.slot, item]));
    const mainHand = outfit.get('MAIN_HAND');
    const twoHanded = isTwoHanded(mainHand);
    if (twoHanded && mainHand) {
        outfit.delete('MAIN_HAND');
        outfit.set('TWO_HAND', mainHand);
    }
    const rows = new Map<string, BisRow<T>>(Object.entries(list).map(([slot, items]) => {
        const equipped = outfit.get(slot) ?? (slot === 'RANGED' ? outfit.get('RELIC') : undefined);
        return [slot, { slot, items, equipped, rank: rankItem(equipped, items) }];
    }));

    // Both ring slots and both trinket slots are interchangeable. An equipped
    // item can match one row only, even when both lists contain its ID.
    for (const family of ['FINGER', 'TRINKET']) {
        const first = rows.get(family + '_1');
        const second = rows.get(family + '_2');
        if (!first || !second) continue;
        const swapped = [rankItem(second.equipped, first.items), rankItem(first.equipped, second.items)];
        if (points(swapped[0]) + points(swapped[1]) <= points(first.rank) + points(second.rank)) continue;
        [first.equipped, second.equipped] = [second.equipped, first.equipped];
        [first.rank, second.rank] = swapped;
    }

    return rows;
}
