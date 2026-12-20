import assert from 'node:assert/strict';
import test from 'node:test';
import tooltipCatalog from '../site/src/data/item-tooltips.json' with { type: 'json' };
import { activeBisSpec, bisGuidesFor, bisList, compareGearToGuide, itemGuideRanks } from '../site/src/utils/bis.ts';
import { gearRating, projectedEquip } from '../site/src/utils/gear-rating.ts';
import { itemSetFor, itemTooltipData, tooltipArmor, tooltipRequirements, tooltipStats, withObservedTooltip } from '../site/src/utils/item-tooltip-data.ts';
import { cleanTransmogDisplay, transmogName } from '../site/src/utils/item-text.ts';
import { collectRaidRecap } from './warcraft-logs-recap.mjs';
import { rankedGearScore, rankedGearScores, recordObservedGear } from './ranked-gear-score.mjs';

const piece = (id, slot, inventoryType = '') => ({ id, slot, inventoryType });
const item = (id, rank = 1) => ({ id, rank });
const paladin = { class: 'Paladin', level: 60 };

test('gear guide ranks the worn item by ID and keeps the published alternatives', () => {
    const guide = bisList('paladin-retribution');
    const choices = guide.HEAD;
    const equipped = piece(choices[1].id, 'HEAD');
    const rows = compareGearToGuide(guide, [equipped]);
    assert.deepEqual(rows.get('HEAD'), { slot: 'HEAD', items: choices, equipped, rank: choices[1].rank });
    assert.equal(compareGearToGuide(guide, [piece(-1, 'HEAD')]).get('HEAD').rank, undefined);
});

test('tooltips keep the T1 and Pre-Raid ranks in separate columns, including one-sided matches', () => {
    const ranks = (id, spec) => itemGuideRanks('Paladin', id).find(match => match.id === spec).ranks;
    assert.deepEqual(ranks(226992, 'paladin-protection'), [9, 1]);
    assert.deepEqual(ranks(278488, 'paladin-retribution'), [1, undefined]);
    assert.deepEqual(ranks(226970, 'paladin-retribution'), [undefined, 1]);
    assert.equal(bisList('paladin-protection', 'pre-raid').CHEST[0].id, 226992);
    assert.ok(bisList('mage-fire').OFF_HAND.length);
});

test('each ring and trinket can fill an interchangeable slot once', () => {
    const list = {
        FINGER_1: [item(10), item(20, 2)], FINGER_2: [item(20), item(10, 2)],
        TRINKET_1: [item(30), item(40, 2)], TRINKET_2: [item(40), item(30, 2)],
    };
    const rings = [piece(20, 'FINGER_1'), piece(10, 'FINGER_2')];
    const trinkets = [piece(40, 'TRINKET_1'), piece(30, 'TRINKET_2')];
    const rows = compareGearToGuide(list, [...rings, ...trinkets]);
    assert.deepEqual([...rows.values()].map(row => [row.equipped?.id, row.rank]), [[10, 1], [20, 1], [30, 1], [40, 1]]);
    assert.equal(compareGearToGuide(list, [piece(10, 'FINGER_2')]).get('FINGER_2').equipped, undefined);
});

test('the guide shows both weapon setups and only marks the physically equipped setup', () => {
    const list = { HEAD: [item(1)], MAIN_HAND: [item(2)], OFF_HAND: [item(3)], TWO_HAND: [item(4)] };
    const twoHand = compareGearToGuide(list, [piece(4, 'MAIN_HAND', 'Two-Hand')]);
    assert.equal(twoHand.get('TWO_HAND').rank, 1);
    assert.equal(twoHand.get('MAIN_HAND').equipped, undefined);
    assert.equal(twoHand.get('OFF_HAND').equipped, undefined);
    const oneHand = compareGearToGuide(list, [piece(2, 'MAIN_HAND', 'One-Hand'), piece(3, 'OFF_HAND')]);
    assert.equal(oneHand.get('MAIN_HAND').rank, 1);
    assert.equal(oneHand.get('OFF_HAND').rank, 1);
    assert.equal(oneHand.get('TWO_HAND').equipped, undefined);
});

test('a tied active tree or a flexible Feral build needs a manual guide selection', () => {
    assert.equal(activeBisSpec(paladin, [{ name: 'Active', ranks: { 'Holy/A': 5, 'Protection/B': 5 } }]), undefined);
    assert.equal(activeBisSpec({ class: 'Druid' }, [{ name: 'Active', ranks: { 'Feral/A': 5 } }]), undefined);
});

test('offensive Holy Shock builds use Shockadin while Holy healers and standard Ret keep their guides', () => {
    const hybrid = {
        'Holy/Holy Shock': 1, 'Holy/Improved Seals': 5, 'Holy/Purifying Power': 2,
        'Retribution/Seal of Command': 1, 'Retribution/Sacred Arbiter': 2, 'Retribution/Conviction': 5,
    };
    const healer = { 'Holy/Holy Shock': 1, "Holy/Light's Vigil": 3, 'Holy/Spiritual Focus': 5 };
    const ret = { ...hybrid, 'Holy/Holy Shock': 0 };
    const active = ranks => ({ name: 'Active', ranks });
    assert.equal(activeBisSpec(paladin, [active(hybrid)]), 'paladin-shockadin');
    assert.equal(activeBisSpec(paladin, [active(healer), { name: 'Alternate', ranks: hybrid }]), 'paladin-holy');
    assert.equal(activeBisSpec(paladin, [active(ret)]), 'paladin-retribution');
    assert.equal(rankedGearScores(paladin, {
        equipment: [{ ...piece(226971, 'WAIST'), itemLevel: 65, quality: 'RARE' }],
        talentBuilds: [active(hybrid)],
    }).rankedEquippedSpec, 'paladin-shockadin');
});

test('tooltips collapse duplicate appearances and use equipped Soulforge pieces to resolve set bonuses', () => {
    const belt = { id: 226971, name: 'Soulforge Belt', stats: ['+11 Stamina', '+10 Hit', '+8 Spell Power'], spells: [], bonusStats: [] };
    assert.deepEqual(tooltipStats(belt), {
        base: ['+11 Stamina'],
        effects: ['Equip: Improves your chance to hit by 1.0%.',
            'Equip: Increases damage and healing done by magical spells and effects by up to 8.'],
    });
    const set = itemSetFor(belt, [belt, belt]);
    assert.equal(set.equipped, 1);
    assert.equal(set.name, 'Soulforge Armor');
    assert.deepEqual(set.bonuses.map(([count]) => count), [2, 3, 4, 5, 6]);
    assert.ok(itemGuideRanks('Paladin', belt.id).length > 0);
    assert.deepEqual(itemGuideRanks('Warrior', belt.id), []);
    const appearance = "Transmogrified to:\nCutthroat's Mantle";
    assert.equal(cleanTransmogDisplay(appearance + "\nCutthroat's Mantle"), appearance);
    assert.equal(transmogName(appearance), "Cutthroat's Mantle");
});

test('tooltips put flat spell damage and healing bonuses on one line', () => {
    const damage = 'Equip: Increases damage done by magical spells and effects by up to 68.';
    const healing = 'Equip: Increases healing done by magical spells and effects by up to 68.';
    const both = 'Equip: Increases damage and healing done by magical spells and effects by up to 68.';
    const use = 'Use: Increases damage done by magical spells and effects by up to 68.';
    const item = { id: -1, stats: [], spells: [], bonusStats: [] };
    const hammer = { ...item, id: 18048, stats: ['+10 Stamina', '+10 Hit'], spells: [both] };
    assert.deepEqual(tooltipStats(hammer).effects, ['Equip: Improves your chance to hit by 1.0%.', both]);
    assert.deepEqual(tooltipStats({ ...item, spells: [healing, damage, use] }).effects, [both, use]);
    assert.deepEqual(tooltipStats({ ...item, stats: ['+68 Spell Damage', '+68 Healing Power'] }).effects, [both]);
    const unequalHealing = healing.replace('68', '136');
    const unequal = 'Equip: Increases healing done by up to 136 and damage done by up to 68 for all magical spells and effects.';
    assert.deepEqual(tooltipStats({ ...item, spells: [damage, unequalHealing, use] }).effects, [unequal, use]);
    assert.deepEqual(tooltipStats({ ...item, spells: [unequal, damage, unequalHealing] }).effects, [unequal]);
    const conditional = `${both} This effect is tripled in Forest and Grassland areas.`;
    assert.deepEqual(tooltipStats({ ...item, spells: [damage, unequalHealing, conditional] }).effects, [unequal, conditional]);
    const staff = { ...item, id: 812 };
    assert.deepEqual(tooltipStats(staff).effects, [
        'Equip: Increases healing done by up to 150 and damage done by up to 50 for all magical spells and effects.',
    ]);
    assert.deepEqual(tooltipStats({ ...staff, spells: [unequal] }).effects, [unequal]);
    assert.deepEqual(tooltipStats({ ...item, id: 284401 }).effects, [
        'Equip: Increases healing done by up to 21 and damage done by up to 5 for all magical spells and effects.',
        'Equip: Restores 3 mana per 5 sec.',
    ]);
});

test('equipped, archived and guide tooltips render each Drape of Recovery bonus once', () => {
    const drape = { id: 272413, stats: [], spells: [], bonusStats: [] };
    const stats = ['+8 Stamina', '+10 Spell Damage', '+31 Spell Healing', '+4 Mana Regeneration per 5 sec'];
    const healing = 'Equip: Increases healing done by up to 31 and damage done by up to 10 for all magical spells and effects.';
    const regeneration = 'Equip: Restores 4 mana per 5 sec.';
    for (const item of [drape, { ...drape, stats }, {
        ...drape, stats: [...stats].sort(),
        spells: [healing, 'Equip: Restores 4 mana per 5 sec.']
    }]) {
        const tooltip = tooltipStats(item);
        assert.deepEqual(tooltip.base, ['+8 Stamina']);
        assert.deepEqual(tooltip.effects.toSorted(), [healing, regeneration].toSorted());
    }
});

test('other live stat aliases do not repeat their guide effects or fold in scoped bonuses', () => {
    const tooltip = (id, stats, spells = []) => tooltipStats({ id, stats, spells, bonusStats: [] });
    assert.deepEqual(tooltip(18315, ['+10 Stamina', '+7 Defense', '+12 Health Per 5 Sec.']), {
        base: ['+10 Stamina'],
        effects: ['Equip: Increased Defense +7.', 'Equip: Restores 12 health per 5 sec.'],
    });
    assert.deepEqual(tooltip(16666, ['+2 Spell Piercing', '+23 Spell Power']).effects, [
        'Equip: Your spells pierce 2 Magical Resistance.',
        'Equip: Increases damage and healing done by magical spells and effects by up to 23.',
    ]);
    assert.deepEqual(tooltip(14111, ['+10 Intellect', '+30 Shadow Damage']).effects, [
        'Equip: Increases damage done by Shadow spells and effects by up to 30.',
    ]);
    assert.deepEqual(tooltip(274385, ['+6 Attack Power', '+6 Attack Power Vs Humanoids']).effects.slice(0, 2), [
        'Equip: +6 Attack Power.',
        'Equip: +6 Attack Power against Humanoids.',
    ]);
    assert.deepEqual(tooltip(279829, ['+8 Hit']).effects, ['Equip: Improves your chance to hit by 0.8%.']);
    assert.deepEqual(tooltip(13375, ['+6 Block']).effects.filter(line => /Block attacks/i.test(line)),
        ['Equip: Increases your chance to Block attacks with a shield by 1.2%.']);
    const bonusArmor = { id: 12939, stats: ['+100 Bonus Armor'], spells: [], bonusStats: [] };
    const { base } = tooltipStats(bonusArmor);
    assert.deepEqual(base, ['+100 Armor']);
    assert.equal(tooltipArmor(bonusArmor, base), 0);
    assert.equal(tooltipArmor({ ...bonusArmor, id: 12633, armor: 509 }, ['+120 Armor']), 509);
    const guide = { ...bonusArmor, stats: [] };
    assert.ok(tooltipStats(guide).base.includes('+100 Armor'));
    assert.equal(tooltipArmor(guide, tooltipStats(guide).base), 0);
});

test('tooltips retain named uniqueness and fill absent requirements without repeating the item’s own', () => {
    assert.equal(itemTooltipData(272439).unique, 'Unique-Equipped: Undermine Trinkets (1)');
    assert.equal(itemTooltipData(11118).unique, 'Unique-Equipped');
    assert.deepEqual(tooltipRequirements({ id: 11118, requirements: [] }), ['Requires Level 42']);
    assert.deepEqual(tooltipRequirements({ id: 11118, requirements: ['Requires Level 43'] }), ['Requires Level 43']);
});

test('the full gear guide has no redundant tooltip effects or split flat spell bonuses', () => {
    for (const id of Object.keys(tooltipCatalog.items)) {
        const { effects } = tooltipStats({ id: Number(id), stats: [], spells: [], bonusStats: [] });
        const normalized = effects.map(effect => effect.toLowerCase().replace(/\s*\([^)]*cooldown\)$/i, '')
            .replace(/[^a-z0-9]+/g, ' ').trim());
        assert.equal(new Set(normalized).size, normalized.length, `Repeated effect for item ${id}`);
        const flatSpellBonuses = effects.filter(effect => /^Equip: Increases (?:damage and healing|damage|healing) done by (?:magical )?spells and effects by up to \d+\.$/i.test(effect));
        assert.ok(flatSpellBonuses.length <= 1, `Repeated flat spell bonus for item ${id}`);
        assert.ok(!effects.some(effect => /\+\d+(?:\.\d+)? (?:spell power|spell damage|spell healing|healing power)\b/i.test(effect)),
            `Raw spell stat for item ${id}`);
    }
});

test('tooltips retain scoped crit and show an item use and its cooldown once', () => {
    const item = { id: 13965, stats: [], spells: [], bonusStats: [] };
    const scopedCrit = 'Equip: Improves your chance to get a Critical Strike with Melee and Ranged attacks by 1.0%.';
    const use = 'Use: Marks your target, increasing your Critical Strike chance against them by 5% for 20 sec. This effect is doubled against Orcs and Ogres.';
    const lines = [scopedCrit, `${use} (5 Min Cooldown)`];
    assert.equal(itemTooltipData(item.id).unique, 'Unique-Equipped');
    assert.deepEqual(tooltipStats(item).effects, lines);
    assert.deepEqual(tooltipStats({ ...item, stats: ['+10 Crit'], spells: [scopedCrit, use, lines[1]] }).effects, lines);

    const eye = tooltipStats({ ...item, id: 13968 }).effects;
    assert.equal(eye.length, 2);
    assert.match(eye[0], /with Spells by 1\.0%/);
    assert.match(eye[1], /Spell Hit.*\(5 Min Cooldown\)$/);
});

test('tooltips preserve native roll ranges, conditional bonuses, and resolved guide effects', () => {
    const guide = id => tooltipStats({ id, stats: [], spells: [], bonusStats: [] }).effects;
    assert.equal(guide(13285).length, 1);
    assert.match(guide(13285)[0], /53 to 159 damage/);
    assert.equal(guide(23201).length, 1);
    assert.match(guide(23201)[0], /23 to 28/);
    assert.deepEqual(guide(19120).filter(line => /Attack Power/.test(line)),
        ['Equip: +14 Attack Power. This effect is tripled in Forest and Grassland areas.']);
    assert.deepEqual(guide(270225).filter(line => /damage and healing/.test(line)),
        ['Equip: Increases damage and healing done by magical spells and effects by up to 8. This effect is tripled in Forest and Grassland areas.']);
    assert.match(guide(276337).find(line => line.startsWith('Use:')), /within 15 yds.*\(5 Min Cooldown\)$/);
    assert.match(guide(274152)[0], /within 15 yds.*\(5 Min Cooldown\)$/);
    assert.match(guide(274615)[0], /up to 19.*\(6 Min Cooldown\)$/);
    for (const id of [4696, 6622, 6681, 10455]) assert.doesNotMatch(guide(id).join('\n'), /\$[a-z{]/i);
});

test('Blizzard proc values take precedence for both equipped and saved gear', () => {
    const cases = [
        [2915, 'Chance on hit: Hurls a fiery ball that causes 297 to 363 Fire damage and an additional 110 damage over 8 sec.'],
        [12583, 'Chance on hit: Delivers a fatal wound for 395 to 555 Physical damage. Deals 50% increased damage to targets below 25% health.'],
        [13285, 'Chance on hit: Wounds the target for 53 to 159 damage and deals an additional 13 damage every 1 sec for 10 sec.'],
        [20503, 'Use: Summons a Mana Spring Totem for 24 sec, restoring 37 Mana every 2 sec to party members within 30 yards. (8 Min Cooldown)'],
        [22458, 'Equip: Harmful spell casts have a chance to deal 92 Arcane or Shadow damage.'],
    ];
    for (const [id, reported] of cases) {
        const fixture = { id, stats: [], bonusStats: [] };
        const prefix = reported.slice(0, reported.search(/\d/));
        for (const spell of [reported, reported.replace(/\d+/, '999')]) {
            for (const bonusIds of [undefined, [1]]) {
                const effects = tooltipStats({ ...fixture, spells: [spell, spell], bonusIds }).effects;
                assert.deepEqual(effects.filter(line => line.startsWith(prefix)), [spell], `Item ${id}`);
            }
        }
    }
    const newUse = 'Use: Places a Mana Spring Totem that restores 45 Mana to party members every 2 sec. (8 Min Cooldown)';
    const uses = tooltipStats({ id: 20503, stats: [], spells: [newUse], bonusStats: [] }).effects;
    assert.deepEqual(uses.filter(line => line.startsWith('Use:')), [newUse]);
});

test('reported stats are styled and deduplicated without an item-specific correction', () => {
    const item = {
        id: -1, stats: ['+45 Stamina', '+45 Stamina', '+19 Spell Power', '+3 Mana Regeneration per 5 sec'],
        spells: ['Equip: +19 Spell Damage.', 'Equip: Restores 3 mana per 5 sec.'], bonusStats: []
    };
    assert.deepEqual(tooltipStats(item), {
        base: ['+45 Stamina'], effects: ['Equip: Increases damage and healing done by magical spells and effects by up to 19.',
            'Equip: Restores 3 mana per 5 sec.'],
    });
    const cowl = { ...item, id: 280072, stats: ['+24 Spell Damage'], spells: [] };
    assert.deepEqual(tooltipStats(cowl).effects, ['Equip: Increases damage done by magical spells and effects by up to 24.']);
    const drape = { ...cowl, id: 272413, stats: ['+12 Spell Damage', '+34 Spell Healing', '+5 Mana Per 5 Sec'] };
    assert.deepEqual(tooltipStats(drape).effects, [
        'Equip: Increases healing done by up to 34 and damage done by up to 12 for all magical spells and effects.',
        'Equip: Restores 5 mana per 5 sec.',
    ]);
    const rating = { ...cowl, id: 11726, stats: ['+28 Critical Strike'] };
    assert.deepEqual(tooltipStats(rating).effects, ['Equip: Improves your chance to critical strike by 2.0%.',
        'Equip: Reduces the hit chance of Fear effects against you by 4%.']);
});

test('gear guide tooltips use the latest observed Blizzard fields', () => {
    const item = { id: 272413, name: 'Drape of Recovery', stats: [], spells: [], bonusStats: [] };
    globalThis.__OBSERVED_ITEM_TOOLTIPS__ = { [item.id]: { name: item.name, stats: ['+34 Spell Healing', '+12 Spell Damage'], spells: [] } };
    try {
        assert.match(tooltipStats(withObservedTooltip(item)).effects[0], /34 and damage done by up to 12/);
        const existing = { ...item, stats: ['+27 Spell Power'] };
        assert.deepEqual(withObservedTooltip(existing), existing);
    } finally {
        delete globalThis.__OBSERVED_ITEM_TOOLTIPS__;
    }
});

test('guide proc fallbacks keep verified ranges, radii, and tick values', () => {
    const guide = id => tooltipStats({ id, stats: [], spells: [], bonusStats: [] }).effects.join('\n');
    assert.match(guide(3416), /420 Holy damage.*15 yds/);
    assert.match(guide(9492), /152 to 172 Nature damage.*\(5 Min Cooldown\)/);
    assert.match(guide(10455), /6 yard radius.*140 Nature damage every 2 sec.*\(10 Min Cooldown\)/);
    assert.match(guide(11923), /40 yds for 1082 to 1270/);
    assert.match(guide(10761), /34 to 50 Frost damage/);
    assert.match(guide(13982), /22 to 33 Frost damage/);
    assert.match(guide(13348), /150 Shadow damage and dealing 34 damage every 2 sec/);
    assert.match(guide(279480), /14 Physical damage every 2 sec for 20 sec/);
    assert.match(guide(285275), /1 to 11 Fire damage/);
});

test('item level earns three quarters of the available credit, with the remaining quarter earned through the BiS guide', () => {
    const head = bisList('paladin-retribution').HEAD[0];
    const max = { ...piece(head.id, 'HEAD'), quality: 'RARE', itemLevel: 70 };
    const points = item => gearRating([item], paladin.class, 'paladin-retribution').byItem.get(item);
    const maxPoints = points(max);
    assert.ok(Math.abs(points({ ...max, id: -1 }) / maxPoints - 0.8) < 1e-10);
    assert.ok(Math.abs(points({ ...max, itemLevel: 35 }) / maxPoints - 0.625) < 1e-10);
    assert.ok(Math.abs(points({ ...max, itemLevel: -1 }) / maxPoints - 0.25) < 1e-10);
    assert.equal(points({ ...max, id: -1, itemLevel: -1 }), 0);
    const last = bisList('paladin-retribution').HEAD.at(-1);
    assert.ok(points({ ...max, id: last.id }) > points({ ...max, id: -1 }));
    assert.equal(points(max), points({ ...max, quality: 'EPIC' }));
    assert.ok(points({ ...max, itemLevel: 65 }) > points({ ...max, quality: 'EPIC', itemLevel: 59 }));
});

test('only the newest matching tier scores and Pre-Raid earns half the rank bonus', () => {
    const points = (id, slot) => {
        const gear = { ...piece(id, slot), itemLevel: 70 };
        return gearRating([gear], paladin.class, 'paladin-retribution').byItem.get(gear);
    };
    const bonus = (id, slot) => points(id, slot) - points(-1, slot);
    const wrist = bisList('paladin-retribution').WRIST[0];
    assert.ok(Math.abs(bonus(226970, 'WRIST') / bonus(wrist.id, 'WRIST') - 0.5) < 1e-10);
    assert.ok(Math.abs(bonus(12640, 'HEAD') / bonus(278488, 'HEAD') - 0.98) < 1e-10);
});

test('the first three BiS ranks score close together and full ranked blues still beat unlisted epics', () => {
    const list = bisList('paladin-retribution');
    const equipment = Object.entries(list).map(([slot, items]) => ({
        ...piece(items[0].id, slot === 'TWO_HAND' ? 'MAIN_HAND' : slot, slot === 'TWO_HAND' ? 'Two-Hand' : ''),
        quality: 'RARE', itemLevel: 55,
    }));
    const talentBuilds = [{ name: 'Active', ranks: { 'Retribution/Conviction': 5 } }];
    const withHead = id => equipment.map(item => item.slot === 'HEAD' ? { ...item, id } : item);
    const score = gear => rankedGearScore(paladin, { equipment: gear, talentBuilds });
    const unlisted = equipment.map(item => ({ ...item, id: -item.id, quality: 'EPIC', itemLevel: 150 }));
    assert.ok(score(equipment) < 900);
    const rating = gearRating(equipment, paladin.class, 'paladin-retribution');
    assert.equal(Math.round([...rating.byItem.values()].reduce((total, points) => total + points)), rating.total);
    const candidate = { ...equipment.find(item => item.slot === 'HEAD'), id: list.HEAD[1].id };
    const projected = projectedEquip(candidate, equipment);
    assert.equal(projected.equipment.filter(item => item.slot === 'HEAD').length, 1);
    assert.ok(gearRating(projected.equipment, paladin.class, 'paladin-retribution').byItem.get(projected.item)
        < rating.byItem.get(equipment.find(item => item.slot === 'HEAD')));
    const headPoints = id => {
        const gear = withHead(id);
        return gearRating(gear, paladin.class, 'paladin-retribution').byItem.get(gear.find(item => item.slot === 'HEAD'));
    };
    assert.ok(headPoints(list.HEAD[0].id) > headPoints(list.HEAD[1].id));
    assert.ok(headPoints(list.HEAD[1].id) > headPoints(list.HEAD[2].id));
    assert.ok(score(equipment) - score(withHead(list.HEAD[2].id)) <= 1);
    assert.ok(score(withHead(list.HEAD[2].id)) > score(withHead(list.HEAD[3].id)));
    assert.ok(score(withHead(list.HEAD[3].id)) > score(withHead(-1)));
    assert.ok(score(equipment) > score(unlisted));
    assert.equal(rankedGearScore(paladin, { equipment: [] }), undefined);
});

test('the Forever Shockadin guide carries all of its published alternatives', () => {
    const shockadin = bisGuidesFor('Paladin').find(guide => guide.id === 'paladin-shockadin');
    assert.match(shockadin.source, /wowtbc\.gg\/warcraftforever\/bis-list\/shockadin-paladin/);
    const list = bisList(shockadin.id, 'pre-raid');
    assert.equal(list.HEAD.length, 10);
    assert.equal(list.TRINKET_1.length, 11);
    assert.deepEqual(list.HEAD[1], {
        id: 226976, name: 'Soulforge Greathelm', rank: 2, quality: 4, icon: 'icons/inv_helmet_08.webp',
        source: 'Saving the Best for Last, Quest (Alliance)', delta: -1,
    });
});

test('the best complete set survives a weaker off-spec swap and GearScore never merges the two outfits', () => {
    const best = Object.entries(bisList('paladin-retribution')).map(([slot, items]) => ({
        ...piece(items[0].id, slot === 'TWO_HAND' ? 'MAIN_HAND' : slot, slot === 'TWO_HAND' ? 'Two-Hand' : ''),
        quality: 'RARE', itemLevel: 59,
    }));
    const ret = { equipment: best, gearTalentSpec: 'paladin-retribution' };
    const prot = {
        equipment: [{ ...piece(1, 'HEAD'), quality: 'RARE', itemLevel: 56 }],
        gearTalentSpec: 'paladin-protection',
        gearArchive: recordObservedGear(paladin, ret),
    };
    prot.gearArchive = recordObservedGear(paladin, prot);
    assert.deepEqual(prot.gearArchive.outfits.map(outfit => outfit.spec), ['paladin-retribution', 'paladin-protection']);
    const scores = rankedGearScores(paladin, prot);
    assert.equal(scores.rankedGearScore, rankedGearScore(paladin, ret));
    assert.ok(scores.rankedEquippedGearScore < scores.rankedGearScore);
    assert.deepEqual(prot.gearArchive.outfits[0].items.map(index => prot.gearArchive.items[index]).map(item => item.id).sort(),
        best.map(item => item.id).sort());
});

test('gear history retains five outfits by priority with distinct item variants', () => {
    const player = { class: 'Warrior', level: 60 };
    const gear = (itemLevel, quality = 'RARE', enchant) => ({ id: 1, slot: 'HEAD', itemLevel, quality, inventoryType: 'Head', enchant });
    const olderEpic = gear(70, 'EPIC');
    const bestLevel = gear(75, 'RARE');
    let gearArchive;
    for (const piece of [olderEpic, bestLevel, gear(72), gear(73), gear(74)]) {
        gearArchive = recordObservedGear(player, { equipment: [piece], gearArchive });
    }
    const low = recordObservedGear(player, { equipment: [gear(20)], gearArchive });
    assert.deepEqual(low, gearArchive);
    gearArchive = recordObservedGear(player, { equipment: [gear(74, 'RARE', 'Strength +8')], gearArchive });
    assert.equal(gearArchive.outfits.length, 5);
    assert.equal(gearArchive.items.length, 5);
    assert.equal(gearArchive.items.some(item => item.itemLevel === olderEpic.itemLevel), false);
    assert.ok(gearArchive.items.some(item => item.itemLevel === bestLevel.itemLevel));
    assert.ok(gearArchive.items.some(item => item.enchant === 'Strength +8'));
    assert.equal(recordObservedGear(player, {
        equipment: [{ ...gear(74, 'RARE', 'Strength +8'), transmog: 'Different appearance', durability: '5 / 30' },
        { ...gear(1), id: 2, slot: 'SHIRT' }],
        gearArchive,
    }), gearArchive);
});

test('gear history keeps names and icons for retained items without recording a new outfit for display changes', () => {
    const piece = { id: 700001, slot: 'HEAD', itemLevel: 63, quality: 'RARE', inventoryType: 'Head' };
    let gearArchive = recordObservedGear(paladin, { equipment: [piece] });
    const older = { ...piece, name: 'Retained helm', media: 'retained-helm.jpg' };
    gearArchive = recordObservedGear(paladin, { equipment: [older], gearArchive });
    assert.equal(gearArchive.outfits.length, 1);
    assert.deepEqual(gearArchive.display[older.id], { name: older.name, media: older.media });

    const newer = { ...piece, id: 700002, name: 'New helm' };
    gearArchive = recordObservedGear(paladin, { equipment: [newer], gearArchive });
    assert.equal(gearArchive.outfits.length, 2);
    assert.equal(gearArchive.display[older.id].media, older.media);
    assert.equal(gearArchive.display[newer.id].name, newer.name);
});

test('raid ingestion discovers Normal raids and skips other difficulties while counting public combat events', async () => {
    const report = result => Response.json({ data: { reportData: result } });
    const deaths = (data, nextPageTimestamp = null) => report({ report: { events: { data, nextPageTimestamp } } });
    const event = (targetID, timestamp) => ({ type: 'death', targetID, timestamp });
    const fight = (id, startTime, kill, bossPercentage) => ({
        id, startTime, endTime: startTime + 50, kill, bossPercentage, difficulty: 3,
        encounterID: 45, name: 'New raid boss', friendlyPlayers: [1, 2, 9],
    });
    const responses = [
        Response.json({ access_token: 'fixture-token' }),
        report({
            reports: {
                data: [
                    { code: 'a', visibility: 'public', startTime: 123000, zone: null },
                    { code: 'a', visibility: 'public', startTime: 123000, zone: null },
                    { code: 'b', visibility: 'private', zone: { id: 3100 } },
                    { code: 'c', visibility: 'public', zone: { id: 3000 } },
                ]
            }
        }),
        report({
            report: {
                title: 'New raid', region: { compactName: 'EU' },
                masterData: {
                    actors: [{ id: 1, name: 'First', server: 'Normal' }, { id: 2, name: 'Second', server: 'Normal' },
                    { id: 9, name: 'Guest', server: 'Normal' }]
                },
                fights: [
                    fight(1, 100, false, 1.2), fight(2, 200, false, 0.3), fight(3, 300, true, 0),
                    { ...fight(4, 400, false, 0.1), encounterID: 0 },
                    { ...fight(5, 500, false, 0.1), inProgress: true },
                    { ...fight(6, 600, true, 0), difficulty: 10 },
                    { ...fight(7, 700, true, 0), difficulty: 4 },
                ],
            }
        }),
        deaths([event(9, 100), event(1, 101), event(1, 101), event(2, 109),
        { type: 'interrupt', timestamp: 110, sourceID: 2, targetID: 9 },
        { type: 'interrupt', timestamp: 111, sourceID: 9, targetID: 1 }], 200),
        deaths([event(1, 208), event(1, 210), event(1, 410),
        { type: 'dispell', timestamp: 212, sourceID: 2, targetID: 1 },
        { type: 'dispel', timestamp: 213, sourceID: 2, targetID: 1 },
        { type: 'resurrect', timestamp: 209, sourceID: 2, targetID: 1 },
        { type: 'resurrect', timestamp: 214, sourceID: 1, targetID: 1 },
        { type: 'resurrect', timestamp: 215, sourceID: 2, targetID: 9 },
        { type: 'resurrect', timestamp: 216, sourceID: 9, targetID: 1 }]),
        report({
            report: {
                damage: {
                    data: [{
                        fightID: 3, roles: {
                            tanks: {
                                characters: [
                                    { name: 'First', server: { name: 'Normal', region: 'EU' }, rankPercent: 0 },
                                ]
                            }
                        }
                    }]
                },
                healing: {
                    data: [{
                        fightID: 3, roles: {
                            healers: {
                                characters: [
                                    { name: 'Second', server: { name: 'Normal', region: 'EU' }, rankPercent: 87 },
                                ]
                            }
                        }
                    }]
                },
                historicalDamage: {
                    data: [{
                        fightID: 3, roles: {
                            tanks: {
                                characters: [
                                    { name: 'First', server: { name: 'Normal', region: 'EU' }, rankPercent: 6 },
                                ]
                            }
                        }
                    }]
                },
                historicalHealing: {
                    data: [{
                        fightID: 3, roles: {
                            healers: {
                                characters: [
                                    { name: 'Second', server: { name: 'Normal', region: 'EU' }, rankPercent: 82 },
                                ]
                            }
                        }
                    }]
                },
            }
        }),
        report({ report: { fights: [{ ...fight(1, 100, true, 0), difficulty: 10 }] } }),
        report({ r0: { events: { data: [], nextPageTimestamp: null } } }),
    ];
    const result = await collectRaidRecap({
        WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'fixture-id', WARCRAFT_LOGS_CLIENT_SECRET: 'fixture-secret',
    }, async (url, init) => {
        if (url.endsWith('oauth/token')) assert.match(init.headers.Authorization, /^Basic /);
        else {
            assert.equal(init.headers.Authorization, 'Bearer fixture-token');
            const { query, variables } = JSON.parse(init.body);
            if (query.includes('query RaidReports')) assert.match(query, /reports\(guildID: \$guild, limit: 5\)/);
            if (variables.filter) {
                assert.match(variables.filter, /resurrect/);
                assert.deepEqual(variables.fights, [1, 2, 3]);
            }
        }
        return responses.shift();
    }, [{ name: 'First', realm: 'PvE' }, { name: 'Second', realm: 'PvE' }]);
    assert.equal(responses.length, 0);
    const { details, reports, uploadOrder, ...highlights } = result;
    assert.deepEqual(uploadOrder, ['a']);
    assert.deepEqual(reports[0].consumables.pulls.map(pull => pull.fightId), [1, 2, 3]);
    assert.deepEqual(reports.map(({ consumables, encounters, ...report }) => report), [
        {
            code: 'a', title: 'New raid', startTime: 123000, endTime: 123350, zoneId: 0, zoneName: undefined,
            pulls: 3, kills: 1, bosses: [{
                id: 45, name: 'New raid boss', difficulty: 3, dps: [],
                tanks: [{ name: 'First', realm: 'Normal', region: 'EU', log: 0 }],
                healers: [{ name: 'Second', realm: 'Normal', region: 'EU', log: 87 }]
            }],
            historicalBosses: [{
                id: 45, name: 'New raid boss', difficulty: 3, dps: [],
                tanks: [{ name: 'First', realm: 'Normal', region: 'EU', log: 6 }],
                healers: [{ name: 'Second', realm: 'Normal', region: 'EU', log: 82 }]
            }]
        },
    ]);
    assert.deepEqual(highlights, {
        guild: 99, reportCount: 1, pulls: 3, kills: 1,
        mostDeaths: [{ name: 'First', count: 3 }], firstDeaths: [{ name: 'First', count: 2 }],
        nemesis: [{ name: 'New raid boss', count: 2 }],
        closestWipe: { name: 'New raid boss', health: 0.3, reportCode: 'a', fightId: 2 },
    });
    assert.equal(details.totalDeaths, 4);
    assert.equal(details.longestWipe.duration, 50);
    assert.equal(details.fastestKill.fightId, 3);
    assert.equal(details.busiestReport.count, 3);
    assert.equal(details.mostDeathsInPull.count, 2);
    assert.equal(details.cleanKills[0].count, 1);
    assert.equal(details.openingKills.length, 0);
    assert.deepEqual(details.pullsPerPlayer.map(player => player.count), [3, 3]);
    assert.deepEqual(details.interrupts, [{ name: 'Second', count: 1 }]);
    assert.deepEqual(details.dispels, [{ name: 'Second', count: 1 }]);
    assert.deepEqual(details.resurrections, [{ name: 'Second', count: 2 }]);
    assert.deepEqual(details.receivedResurrections, [{ name: 'First', count: 2 }]);
});

test('configured raid zone IDs restrict which public reports are fetched', async () => {
    const result = await collectRaidRecap({
        WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'fixture-id', WARCRAFT_LOGS_CLIENT_SECRET: 'fixture-secret',
        WARCRAFT_LOGS_ZONE_IDS: '3002, 3003',
    }, async (url, init) => {
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture-token' });
        const { query, variables } = JSON.parse(init.body);
        if (query.includes('query RaidReports')) return Response.json({
            data: {
                reportData: {
                    reports: {
                        data: [
                            { code: 'included', visibility: 'public', zone: { id: 3003 } },
                            { code: 'excluded', visibility: 'public', zone: { id: 3001 } },
                            { code: 'unknown', visibility: 'public', zone: null },
                        ]
                    }
                }
            }
        });
        assert.match(query, /query RaidFights/);
        assert.equal(variables.code, 'included');
        return Response.json({ data: { reportData: { report: { fights: [] } } } });
    });
    assert.equal(result.pulls, 0);
    assert.deepEqual(result.reports, []);
});
