import assert from 'node:assert/strict';
import test from 'node:test';
import { recordObservedGear, rankedGearScores } from './ranked-gear-score.mjs';
import { gearSet } from '../site/src/utils/gear-sets.ts';
import { bisGuidesFor, bisList } from '../site/src/utils/bis.ts';
import { gearAlternatives, retainedEquipment } from '../site/src/components/Character/retained-equipment.ts';

const druid = { class: 'Druid', level: 60 };
const guide = bisList('druid-restoration');
const piece = (id, slot, extra) => ({
    id, slot, name: `Item ${id}`, itemLevel: 60, quality: 'RARE', inventoryType: slot, media: `icons/${id}.webp`,
    stats: [], spells: [], bonusStats: [], sockets: [], ...extra,
});
const record = (gearArchive, ...equipment) => recordObservedGear(druid, { gearArchive, equipment });
const slot = (set, key) => set.equipment.find(item => item.slot === key);
const preview = (equipment, saved, spec = 'druid-restoration', paired = new Set()) =>
    gearSet(equipment, saved, paired, druid.class, spec);

test('sets choose only observed pieces, prioritise the latest tier and rank, and retain cosmetics', () => {
    const [best, second] = guide.HEAD;
    const older = bisList('druid-restoration', 'pre-raid').HEAD.find(item => !guide.HEAD.some(row => row.id === item.id));
    const shirt = piece(700001, 'SHIRT');
    const current = [piece(older.id, 'HEAD', { itemLevel: 80, stats: ['+80 Spell Healing'] }), shirt];
    const saved = [piece(second.id, 'HEAD', { itemLevel: 45, enchant: 'Intellect +8' })];
    const before = structuredClone(current);
    const set = preview(current, saved);
    assert.equal(slot(set, 'HEAD').id, second.id);
    assert.equal(slot(set, 'HEAD').enchant, 'Intellect +8');
    assert.equal(slot(set, 'SHIRT'), shirt);
    assert.equal(set.itemLevel, 45);
    assert.equal(slot(preview(current, [...saved, piece(best.id, 'HEAD', { itemLevel: 35 })]), 'HEAD').id, best.id);
    assert.deepEqual(current, before);
    assert.deepEqual(retainedEquipment(current, druid.class).sets, []);
});

test('unranked pieces use spec stats before level and keep the equipped item on ties', () => {
    const current = [piece(700010, 'CHEST', { itemLevel: 75, stats: ['+10 Stamina', '+20 Defense'] })];
    const saved = [
        piece(700011, 'CHEST', { stats: ['+35 Spell Healing', '+12 Spirit'] }),
        piece(700012, 'CHEST', { stats: ['+28 Spell Damage', '+10 Intellect'] }),
        piece(700013, 'CHEST', { stats: ['+26 Agility', '+12 Strength'] }),
    ];
    const choices = bisGuidesFor(druid.class).map(({ id }) => ({ id, ...preview(current, saved, id) }));
    assert.deepEqual(Object.fromEntries(choices.map(set => [set.id, slot(set, 'CHEST').id])), {
        'druid-restoration': 700011, 'druid-balance': 700012, 'druid-feral-dps': 700013, 'druid-feral-tank': 700010,
    });
    const original = piece(700014, 'HEAD');
    assert.equal(slot(preview([original], [piece(700015, 'HEAD')]), 'HEAD'), original);
    assert.equal(slot(preview([original], [piece(700016, 'HEAD', { itemLevel: 61 })]), 'HEAD').id, 700016);
});

test('sets assign rings across both rows and only use a second copy seen in the same outfit', () => {
    const ring = guide.FINGER_1.find(item => guide.FINGER_2.some(other => other.id === item.id)).id;
    const first = piece(ring, 'FINGER_1');
    const other = piece(700021, 'FINGER_2');
    const set = preview([first, other], [piece(700022, 'FINGER_1', { stats: ['+10 Spirit'] })]);
    assert.deepEqual(set.equipment.map(item => item.id).sort(), [ring, 700022].sort());
    const twin = piece(ring, 'FINGER_2', { enchant: 'Intellect +8' });
    const archive = record(undefined, first, twin);
    const { saved } = retainedEquipment([other], druid.class, archive);
    const both = preview([other], saved.map(entry => entry.item), 'druid-restoration', new Set(archive.paired));
    assert.deepEqual(both.equipment.map(item => item.id), [ring, ring]);
    assert.deepEqual(both.equipment.map(item => item.enchant), [undefined, 'Intellect +8']);
    const swapped = preview([piece(guide.FINGER_2[0].id, 'FINGER_1'), other], [piece(guide.FINGER_1[0].id, 'FINGER_2')]);
    assert.equal(slot(swapped, 'FINGER_1').id, guide.FINGER_1[0].id);
    assert.equal(slot(swapped, 'FINGER_2').id, guide.FINGER_2[0].id);
});

test('two-handers replace both hands, one-handers restore a compatible off-hand and relics share the ranged slot', () => {
    const staff = piece(guide.TWO_HAND[0].id, 'MAIN_HAND', { inventoryType: 'Two-Hand', itemLevel: 54 });
    const main = piece(guide.MAIN_HAND[0].id, 'MAIN_HAND');
    const off = piece(guide.OFF_HAND[0].id, 'OFF_HAND');
    const set = preview([main, off], [staff, piece(700031, 'RELIC'), piece(guide.RANGED[0].id, 'RANGED')]);
    assert.equal(slot(set, 'MAIN_HAND'), staff);
    assert.equal(slot(set, 'OFF_HAND'), undefined);
    assert.equal(slot(set, 'RELIC'), undefined);
    assert.equal(slot(set, 'RANGED').id, guide.RANGED[0].id);
    assert.equal(set.itemLevel, 56);
    const pair = preview([{ ...staff, id: 700032 }], [main, off]);
    assert.equal(slot(pair, 'MAIN_HAND'), main);
    assert.equal(slot(pair, 'OFF_HAND'), off);
});

test('each saved item keeps its own enchant after its outfit is pruned, without changing ranked scores', () => {
    const robe = piece(700041, 'CHEST', { enchant: 'Intellect +10', enchantIds: [1893], itemLevel: 15 });
    let archive = record(undefined, robe);
    let current;
    for (let i = 1; i <= 6; i++) {
        current = piece(700041 + i, 'CHEST', { itemLevel: 60 + i });
        archive = record(archive, current);
    }
    assert.equal(archive.outfits.length, 5);
    assert.ok(archive.outfits.every(set => set.items.every(index => archive.items[index].id !== robe.id)));
    assert.equal(archive.lastSeen.length, 7);
    const { saved } = retainedEquipment([current], druid.class, JSON.parse(JSON.stringify(archive)));
    const retained = saved.find(entry => entry.item.id === robe.id).item;
    assert.equal(retained.name, robe.name);
    assert.equal(retained.media, robe.media);
    assert.equal(retained.enchant, robe.enchant);
    assert.deepEqual(retained.enchantIds, robe.enchantIds);
    assert.equal(saved.filter(entry => entry.item.enchant).length, 1);
    const scores = rankedGearScores(druid, { equipment: [current], gearArchive: archive });
    assert.deepEqual(scores, rankedGearScores(druid, { equipment: [current] }));
    assert.equal(record(archive, current), archive);
});

test('old archives use the latest observed enchant and re-equipping an earlier version updates it', () => {
    const base = piece(700051, 'FEET');
    const enchanted = { ...base, enchant: 'Agility +5' };
    const replacement = { ...base, enchant: 'Spirit +5' };
    const current = piece(700052, 'FEET');
    const old = record(record(record(undefined, base), enchanted), replacement);
    delete old.lastSeen;
    const saved = archive => retainedEquipment([current], druid.class, archive).saved;
    assert.equal(saved(old)[0].item.enchant, 'Spirit +5');
    const revisited = record(old, enchanted);
    assert.equal(revisited.outfits.length, 3);
    assert.equal(saved(revisited)[0].item.enchant, 'Agility +5');
    assert.equal(saved(record(revisited, base))[0].item.enchant, undefined);
    const alternatives = gearAlternatives([current], saved(old), [replacement]);
    assert.deepEqual(alternatives.get('FEET').map(entry => entry.item), [current]);
    assert.equal(retainedEquipment([base], druid.class, old).saved.length, 0);
});

const outfit = (base, stat, itemLevel = 60) => ['HEAD', 'CHEST', 'LEGS', 'HANDS', 'FEET', 'WAIST'].map((slot, index) =>
    piece(base + index, slot, { stats: [stat, '+10 Stamina'], itemLevel }));

test('one gear type hides Sets despite upgrades, talent swaps, or a stray defensive item', () => {
    const healing = outfit(710000, '+24 Spell Healing');
    const changed = outfit(710010, '+32 Spell Healing');
    changed[0].stats = ['+7 Defense', '+20 Stamina'];
    const archive = record(record(undefined, ...healing), ...changed);
    const history = retainedEquipment(changed, druid.class, archive);
    assert.ok(history.saved.length);
    assert.deepEqual(history.sets, []);
    const warrior = { class: 'Warrior', level: 60 };
    const physical = outfit(710020, '+20 Strength');
    physical[0].stats.push('+5 Dodge');
    const swapped = recordObservedGear(warrior, { gearTalentSpec: 'warrior-protection', equipment: physical });
    const current = outfit(710030, '+15 Agility');
    assert.deepEqual(retainedEquipment(current, warrior.class, swapped, undefined, undefined, 'warrior-fury').sets, []);
});

test('sets require coherent outfits, including Feral gear with an ambiguous talent tree', () => {
    const healing = outfit(710100, '+24 Spell Healing');
    const caster = outfit(710200, '+30 Spell Damage');
    const tank = outfit(710300, '+18 Defense');
    const cat = outfit(710400, '+24 Agility');
    const archive = record(record(undefined, ...healing), ...caster);
    const ids = (current, history) => retainedEquipment(current, druid.class, history).sets.map(set => set.id);
    assert.deepEqual(ids(caster, archive), ['druid-balance', 'druid-restoration']);
    delete archive.seenSpecs;
    assert.deepEqual(ids(caster, archive), ['druid-balance', 'druid-restoration']);
    assert.deepEqual(ids(tank, record(undefined, ...cat)), ['druid-feral-dps', 'druid-feral-tank']);
    assert.deepEqual(ids(healing, record(undefined, ...tank)), ['druid-feral-tank', 'druid-restoration']);
});

test('a weaker off-spec set remains available after the five ranked outfits rotate out', () => {
    const healing = outfit(720000, '+24 Spell Healing', 30);
    let archive = record(undefined, ...healing);
    let current;
    for (let i = 1; i <= 6; i++) {
        current = outfit(720000 + 10 * i, '+25 Defense', 60 + i);
        archive = record(archive, ...current);
    }
    assert.ok(archive.outfits.every(set => set.items.every(index => archive.items[index].itemLevel > 30)));
    const { sets } = retainedEquipment(current, druid.class, JSON.parse(JSON.stringify(archive)));
    assert.deepEqual(sets.map(set => set.id), ['druid-feral-tank', 'druid-restoration']);
    assert.equal(slot(sets[1], 'CHEST').id, healing[1].id);
});
