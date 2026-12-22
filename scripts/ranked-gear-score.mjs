import { activeBisSpec } from '../site/src/utils/bis.ts';
import { gearRating } from '../site/src/utils/gear-rating.ts';
import { archiveOutfits } from './gear-archive.mjs';
import { recordEquipment } from './gear-history.mjs';

const scoreOutfit = (equipment, characterClass, spec) => gearRating(equipment, characterClass, spec)?.total;

function outfitSpec(player, profile, maxLevel) {
    if (!profile || player.level !== maxLevel) return undefined;
    return Object.hasOwn(profile, 'gearTalentSpec')
        ? profile.gearTalentSpec ?? undefined : activeBisSpec(player, profile.talentBuilds);
}

export function rankedGearScore(player, profile, maxLevel = 60) {
    return scoreOutfit(profile?.equipment, player.class, outfitSpec(player, profile, maxLevel));
}

export function recordObservedGear(player, profile, maxLevel = 60) {
    if (!profile) return undefined;
    const archive = profile.gearArchive;
    const legacy = archive ? [] : Object.entries(profile.rankedGearSets ?? {})
        .map(([spec, equipment]) => [spec === 'unknown' ? null : spec, equipment]);
    return archiveOutfits(player.class, archive, [...legacy, [outfitSpec(player, profile, maxLevel) ?? null, profile.equipment]], (gear, spec) => ({
        score: scoreOutfit(gear, player.class, spec) ?? 0,
        level: recordEquipment(undefined, gear)?.maximum ?? 0,
    }));
}

export function rankedGearScores(player, profile, maxLevel = 60) {
    const spec = outfitSpec(player, profile, maxLevel);
    const equipped = rankedGearScore(player, profile, maxLevel);
    let best = equipped ?? -1;
    if (profile?.gearArchive) {
        const { items, outfits } = profile.gearArchive;
        for (const outfit of outfits) {
            const equipment = outfit.items.map(index => items[index]);
            best = Math.max(best, scoreOutfit(equipment, player.class, outfit.spec) ?? -1);
        }
    } else {
        for (const [spec, equipment] of Object.entries(profile?.rankedGearSets ?? {})) {
            best = Math.max(best, scoreOutfit(equipment, player.class, spec) ?? -1);
        }
    }
    return {
        rankedEquippedGearScore: equipped, rankedGearScore: best >= 0 ? best : undefined,
        rankedEquippedSpec: equipped !== undefined ? spec ?? null : undefined
    };
}
