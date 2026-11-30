import type { CharacterAppearance } from './CharacterAppearance';

export interface PlayerApiDTO {
    id?: number;
    slug?: string;
    equipmentAvailable?: boolean;
    talentsAvailable?: boolean;
    warcraftLogsUrl?: string;
    appearance?: CharacterAppearance;
    characterRender?: string;
    characterPortrait?: string;
    name: string;
    realm: string;
    equippedItemLevel: number;
    estimatedEquippedItemLevel?: number;
    itemLevel: number;
    gearScore?: number;
    equippedGearScore?: number;
    class: string;
    rank: number;
    achievementPoints: number;
    lastLogin: number;
    level: number;
    image: string;
}
