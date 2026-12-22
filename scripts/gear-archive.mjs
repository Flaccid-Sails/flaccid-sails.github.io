import { readFile, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { observedGearSpecs } from '../site/src/utils/gear-types.ts';
import { guideItemDisplay } from '../site/src/utils/bis.ts';
import { gearKey, recordPairs } from '../site/src/utils/gear-history.ts';

const archiveFilePattern = /^gear-history\/[1-9]\d*\.json$/;
const outfitLimit = 5;
const usefulFraction = 0.85;
const appearanceOnlySlots = new Set(['SHIRT', 'TABARD']);

export async function readGearArchive(directory, profile) {
    if (!profile.gearArchiveFile) return undefined;
    if (!archiveFilePattern.test(profile.gearArchiveFile))
        throw new Error('Invalid saved gear history file.');
    try { return JSON.parse(await readFile(resolve(directory, profile.gearArchiveFile), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function removeDepartedGearArchives(directory, players) {
    let files;
    try { files = await readdir(resolve(directory, 'gear-history')); }
    catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    const roster = new Set(players.map(player => `${player.id}.json`));
    for (const file of files) {
        const path = `gear-history/${file}`;
        if (archiveFilePattern.test(path) && !roster.has(file)) await rm(resolve(directory, path), { force: true });
    }
}

function itemVariant(item) {
    const { id, slot, inventoryType, itemLevel, quality, armor, itemClass, itemSubclass, enchant, socketBonus } = item;
    const list = values => values?.length ? values.toSorted() : undefined;
    const sockets = item.sockets?.map(({ id, display }) => ({ id, display }));
    return {
        id, slot, inventoryType, itemLevel, quality, armor,
        itemClass: itemClass || undefined, itemSubclass: itemSubclass || undefined, enchant, socketBonus,
        stats: list(item.stats), bonusStats: list(item.bonusStats), spells: list(item.spells),
        bonusIds: list(item.bonusIds), enchantIds: list(item.enchantIds),
        sockets: sockets?.length ? sockets : undefined,
    };
}

function selectOutfits(outfits, items, evaluate) {
    const specs = new Map();
    for (const [index, outfit] of outfits.entries()) {
        const results = specs.get(outfit.spec) ?? [];
        results.push({ index, ...evaluate(outfit.items.map(ref => items[ref]), outfit.spec) });
        specs.set(outfit.spec, results);
    }

    const byScore = (a, b) => b.score - a.score || b.level - a.level || b.index - a.index;
    const byLevel = (a, b) => b.level - a.level || b.score - a.score || b.index - a.index;
    const scoreLeaders = [], levelLeaders = [];
    const alternatives = [];
    for (const [spec, candidates] of specs) {
        const [scoreLeader] = candidates.toSorted(byScore);
        const [levelLeader] = candidates.toSorted(byLevel);
        scoreLeaders.push({ ...scoreLeader, spec });
        levelLeaders.push({ ...levelLeader, spec });
        for (const { index, score, level } of candidates) {
            if (index === scoreLeader.index || index === levelLeader.index) continue;
            const scoreFraction = scoreLeader.score ? score / scoreLeader.score : 0;
            const levelFraction = levelLeader.level ? level / levelLeader.level : 0;
            const strongest = Math.max(scoreFraction, levelFraction);
            if (strongest >= usefulFraction) alternatives.push({ index, strongest, combined: scoreFraction + levelFraction });
        }
    }
    // Reserve the two overall winners, then protect the strongest known off-specs.
    const overall = [scoreLeaders.toSorted(byScore)[0], levelLeaders.toSorted(byLevel)[0]];
    const knownFirst = (a, b) => Number(a.spec === null) - Number(b.spec === null);
    const priority = [...overall,
    ...scoreLeaders.sort((a, b) => knownFirst(a, b) || byScore(a, b)),
    ...levelLeaders.sort((a, b) => knownFirst(a, b) || byLevel(a, b)),
    ...alternatives.sort((a, b) => b.strongest - a.strongest || b.combined - a.combined || b.index - a.index),
    ];
    const keep = new Set([...new Set(priority.map(outfit => outfit.index))].slice(0, outfitLimit));
    return outfits.filter((_, index) => keep.has(index));
}

// Keep the latest version of each observed item even when its outfit loses
// a place in the rankings. Both lists share the same compact item table.
function compactArchive(items, outfits, seen, paired, display) {
    const refs = new Map();
    const retained = [];
    function retain(index) {
        if (!refs.has(index)) {
            refs.set(index, retained.length);
            retained.push(items[index]);
        }
        return refs.get(index);
    }
    const kept = outfits.map(({ spec, items }) => ({ spec, items: items.map(retain) }));
    const lastSeen = [...seen.values()].map(retain);
    const names = Object.fromEntries([...new Set(retained.map(item => item.id))]
        .filter(id => display[id]).map(id => [id, display[id]]));
    return {
        items: retained, outfits: kept,
        ...(lastSeen.length && { lastSeen }),
        ...(paired.size && { paired: [...paired] }),
        ...(Object.keys(names).length && { display: names }),
    };
}

export function archiveOutfits(characterClass, previous, observations, evaluate) {
    const items = [...(previous?.items ?? [])];
    const outfits = [...(previous?.outfits ?? [])];
    const display = { ...previous?.display };
    const itemIndex = new Map(items.map((item, index) => [JSON.stringify(item), index]));
    const outfitKeys = new Set(outfits.map(outfit => JSON.stringify(outfit)));
    const previousCount = outfits.length;
    const paired = new Set(previous?.paired);
    for (const outfit of outfits) recordPairs(paired, outfit.items.map(ref => items[ref]));
    for (const [, equipment] of observations) recordPairs(paired, equipment ?? []);
    const seen = new Map();
    function observe(refs) {
        for (const ref of refs) {
            const item = items[ref];
            if (display[item.id] || guideItemDisplay(item.id)) seen.set(gearKey(item, paired), ref);
        }
    }
    // Older archives store their retained outfits in observation order.
    observe(previous?.lastSeen ?? outfits.flatMap(outfit => outfit.items));
    for (const [spec, equipment] of observations) {
        const pieces = equipment?.filter(item => !appearanceOnlySlots.has(item.slot));
        if (!pieces?.length) continue;
        for (const { id, name, media } of pieces) {
            if (name) display[id] = { name, media: media || display[id]?.media };
        }
        const refs = pieces.map(itemVariant).sort((a, b) => a.slot.localeCompare(b.slot)).map(item => {
            const key = JSON.stringify(item);
            if (!itemIndex.has(key)) {
                itemIndex.set(key, items.length);
                items.push(item);
            }
            return itemIndex.get(key);
        });
        observe(refs);
        const outfit = { spec, items: refs };
        const key = JSON.stringify(outfit);
        if (outfitKeys.has(key)) continue;
        outfitKeys.add(key);
        outfits.push(outfit);
    }
    if (!outfits.length) return undefined;
    const kept = outfits.length === previousCount ? outfits : selectOutfits(outfits, items, evaluate);
    const archive = compactArchive(items, kept, seen, paired, display);
    // A real off-spec outfit can be weaker than all five score leaders.
    archive.seenSpecs = observedGearSpecs(characterClass, previous, observations);
    return JSON.stringify(archive) === JSON.stringify(previous) ? previous : archive;
}
