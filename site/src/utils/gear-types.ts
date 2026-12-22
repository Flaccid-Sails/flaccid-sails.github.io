import type { GearArchive } from '../models/GearArchive';
import { bisGuidesFor, bisList, bisTiers, isTwoHanded } from './bis.ts';
import { gearSlotWeight } from './gear-quality.ts';

type Piece = GearArchive['items'][number];
type GearType = 'tank' | 'healing' | 'caster' | 'melee' | 'ranged' | 'arms';

function gearType(spec: string): GearType {
    if (spec.endsWith('-protection') || spec === 'druid-feral-tank') return 'tank';
    if (spec.endsWith('-holy') || spec.endsWith('-restoration') || spec === 'priest-discipline') return 'healing';
    if (spec === 'warrior-arms') return 'arms';
    if (spec.startsWith('hunter-') && spec !== 'hunter-survival-melee') return 'ranged';
    if (spec.startsWith('rogue-') || ['hunter-survival-melee', 'druid-feral-dps', 'paladin-retribution',
        'shaman-enhancement', 'warrior-fury'].includes(spec)) return 'melee';
    return 'caster';
}

const catalogs = new Map<string, Map<number, Set<GearType>>>();
function guideTypes(characterClass: string) {
    const cached = catalogs.get(characterClass);
    if (cached) return cached;
    const types = new Map<number, Set<GearType>>();
    for (const { id } of bisGuidesFor(characterClass)) {
        for (const tier of bisTiers) {
            for (const item of Object.values(bisList(id, tier) ?? {}).flat()) {
                const matches = types.get(item.id) ?? new Set();
                matches.add(gearType(id));
                types.set(item.id, matches);
            }
        }
    }
    catalogs.set(characterClass, types);
    return types;
}

// Classify one outfit at a time. Shared guide items, stamina and ordinary
// armour alone cannot establish that a character actually wore tank gear.
function outfitGearSpec(characterClass: string, equipment: Piece[], spec?: string | null) {
    const guides = bisGuidesFor(characterClass);
    const types = Map.groupBy(guides, guide => gearType(guide.id));
    if (types.size < 2) return;
    const worn = equipment.filter(item => gearSlotWeight(item.slot, characterClass));
    const guide = guideTypes(characterClass);
    const known = guides.find(option => option.id === spec);
    const hint = known && gearType(known.id);
    const counts: Record<GearType, number> = { tank: 0, healing: 0, melee: 0, caster: 0, ranged: 0, arms: 0 };
    const physical = characterClass === 'Warrior' && worn.some(item => item.slot === 'MAIN_HAND' && isTwoHanded(item)) ? 'arms'
        : characterClass === 'Hunter' && hint !== 'melee' ? 'ranged' : 'melee';
    for (const item of worn) {
        const matches = guide.get(item.id);
        const evidence = new Set(matches?.size === 1 ? matches : []);
        const stats = [...(item.stats ?? []), ...(item.bonusStats ?? [])];
        const has = (pattern: RegExp) => stats.some(line => pattern.test(line));
        if (has(/\b(defense|dodge|parry|block|bonus armor)\b/i)) evidence.add('tank');
        if (has(/\b(spell healing|healing power)\b/i)) evidence.add('healing');
        else if (has(/\b(spell power|(?:spell|arcane|fire|frost|nature|shadow|holy) damage)\b/i)) evidence.add('caster');
        if (has(/\b(strength|agility|attack power|expertise)\b/i)) evidence.add(physical);
        for (const type of evidence) counts[type]++;
    }

    // Require corroboration across slots, even for an explicit talent spec.
    // For ambiguous Feral builds, defensive gear distinguishes bears from cats.
    const minimum = Math.max(2, Math.ceil(worn.length / 4));
    let type = [...types.keys()].sort((a, b) => counts[b] - counts[a])[0];
    if (hint && counts[hint] >= minimum) type = hint;
    else if (types.has('tank') && counts.tank >= Math.max(2, Math.ceil(worn.length / 3))) type = 'tank';
    else if (types.has('healing') && counts.healing >= minimum) type = 'healing';
    if (counts[type] < minimum) return;
    return type === hint ? known?.id : types.get(type)?.[0].id;
}

// Use a single representative per gear type, preferring the current build.
export function observedGearSpecs(characterClass: string, archive: GearArchive | undefined,
    observations: [spec: string | null | undefined, equipment?: Piece[]][]) {
    const seen = new Map<GearType, string>();
    const add = (id?: string) => { if (id) seen.set(gearType(id), id); };
    if (archive?.seenSpecs) archive.seenSpecs.forEach(add);
    else if (archive) {
        for (const outfit of archive.outfits)
            add(outfitGearSpec(characterClass, outfit.items.map(index => archive.items[index]), outfit.spec));
    }
    for (const [spec, equipment] of observations)
        if (equipment?.length) add(outfitGearSpec(characterClass, equipment, spec));
    return [...seen.values()];
}
