import type { EquipmentDTO } from './EquipmentDTO';

type ArchivedItem = Pick<EquipmentDTO, 'id' | 'slot' | 'itemLevel'> & Partial<EquipmentDTO>;

export interface GearArchive {
    items: ArchivedItem[];
    outfits: { spec: string | null; items: number[] }[];
    lastSeen?: number[];
    paired?: number[];
    seenSpecs?: string[];
    display?: Record<number, { name: string; media?: string }>;
}

export type LegacyItem = Pick<EquipmentDTO, 'id'> & Partial<Pick<EquipmentDTO, 'itemLevel'>>;

export interface LegacyGearHistory {
    slots?: Record<string, LegacyItem | null>;
    FINGER?: (LegacyItem | null)[];
    TRINKET?: (LegacyItem | null)[];
    weapons?: { mainHand?: LegacyItem[]; offHand?: LegacyItem[]; paired?: LegacyItem[] };
}
