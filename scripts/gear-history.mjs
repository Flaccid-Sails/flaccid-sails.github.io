import { gearScorePiece, sumGearScore } from './gear-score.mjs';

const singleSlots = new Set(['HEAD', 'NECK', 'SHOULDER', 'BACK', 'CHEST', 'WRIST', 'HANDS', 'WAIST',
    'LEGS', 'FEET', 'RANGED']);

function itemLevelPiece(item) {
    if (Number.isSafeInteger(item?.itemLevel) && item.itemLevel > 0 && Number.isSafeInteger(item.id) && item.id > 0)
        return { id: item.id, itemLevel: item.itemLevel };
}

const value = item => item.gearScore ?? item.itemLevel;
const strongestFirst = (a, b) => value(b) - value(a) || a.id - b.id;
const total = pieces => pieces.reduce((sum, item) => sum + value(item), 0);

// A second copy of an item is eligible only after both copies were worn together.
function bestTwo(saved, observed) {
    const copies = new Map();
    for (const loadout of [saved, observed]) {
        const seen = new Set();
        for (const item of loadout.filter(Boolean).toSorted(strongestFirst)) {
            const key = seen.has(item.id) ? item.id + '/2' : item.id;
            seen.add(item.id);
            if (!copies.has(key) || value(item) > value(copies.get(key))) copies.set(key, item);
        }
    }
    return [...copies.values()].sort(strongestFirst).slice(0, 2);
}

function bestWeapons(saved = {}, main, off, toPiece) {
    const mainPiece = toPiece(main), offPiece = toPiece(off);
    const twoHanded = main?.inventoryType === 'Two-Hand';
    const mainHand = bestTwo(saved.mainHand ?? [], twoHanded ? [] : [mainPiece]);
    const offHand = bestTwo(saved.offHand ?? [], [offPiece]);
    // Save exceptional pairs as worn. A two-hander occupies both hands on its own.
    let paired = saved.paired;
    if (mainPiece && (twoHanded || mainPiece.id === offPiece?.id)) {
        const actual = [mainPiece, off ? offPiece : mainPiece];
        if (actual[1] && (!paired || total(actual) > total(paired))) paired = actual;
    }
    let best = paired;
    for (const left of mainHand) {
        for (const right of offHand) {
            if (left.id !== right.id && (!best || value(left) + value(right) > total(best))) best = [left, right];
        }
    }
    best ??= [...mainHand, ...offHand].sort(strongestFirst).slice(0, 1);
    const weapons = {};
    if (saved.mainHand || main) weapons.mainHand = mainHand;
    if (saved.offHand || off) weapons.offHand = offHand;
    if (paired) weapons.paired = paired;
    if (saved.bothHands || twoHanded || (main && off)) weapons.bothHands = true;
    const complete = best.length === 2 || (!weapons.bothHands &&
        (!weapons.mainHand || mainHand.length > 0) && (!weapons.offHand || offHand.length > 0));
    return { weapons, best, complete };
}

function recordBestEquipment(previous, equipment, toPiece, calculate) {
    if (!equipment?.length) return previous;
    const slots = { ...previous?.slots };
    const equipped = new Map(equipment.map(item => [item.slot, item]));
    for (const item of equipment) {
        const slot = item.slot === 'RELIC' ? 'RANGED' : item.slot;
        if (!singleSlots.has(slot)) continue;
        const candidate = toPiece(item);
        slots[slot] ??= null;
        if (candidate && (!slots[slot] || value(candidate) > value(slots[slot]))) slots[slot] = candidate;
    }
    const best = Object.values(slots);
    const history = { slots };
    for (const group of ['FINGER', 'TRINKET']) {
        const worn = [equipped.get(group + '_1'), equipped.get(group + '_2')].filter(Boolean);
        const items = bestTwo(previous?.[group] ?? [], worn.map(toPiece));
        // Keep unresolved slots in the denominator until a known piece can fill them.
        const width = Math.max(worn.length, previous?.[group]?.length ?? 0);
        while (items.length < width) items.push(null);
        if (items.length) {
            history[group] = items;
            best.push(...items);
        }
    }
    const hands = bestWeapons(previous?.weapons, equipped.get('MAIN_HAND'), equipped.get('OFF_HAND'), toPiece);
    if (Object.keys(hands.weapons).length) {
        history.weapons = hands.weapons;
        best.push(...hands.best);
    }
    if (!best.length && !history.weapons) return previous;
    const maximum = best.length && best.every(Boolean) && hands.complete
        ? calculate(best, hands.best, slots.RANGED) : undefined;
    if (maximum || previous?.maximum) history.maximum = Math.max(maximum ?? 0, previous?.maximum ?? 0);
    return history;
}

export function recordEquipment(previous, equipment) {
    return recordBestEquipment(previous, equipment, itemLevelPiece, best => Math.floor(total(best) / best.length));
}

export function recordGearScore(previous, equipment, characterClass) {
    return recordBestEquipment(previous, equipment, gearScorePiece,
        (best, hands, ranged) => sumGearScore(best, hands, ranged, characterClass));
}
