import assert from 'node:assert/strict';
import test from 'node:test';
import tooltipCatalog from '../site/src/data/item-tooltips.json' with { type: 'json' };
import { activeBisSpec, bisGuidesFor, bisList, compareGearToGuide, itemGuideRanks } from '../site/src/utils/bis.ts';
import { gearRating, projectedEquip } from '../site/src/utils/gear-rating.ts';
import { itemSetFor, itemTooltipData, tooltipStats } from '../site/src/utils/item-tooltip-data.ts';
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

test('the full gear guide has no redundant tooltip effects or split flat spell bonuses', () => {
    for (const id of Object.keys(tooltipCatalog.items)) {
        const { effects } = tooltipStats({ id: Number(id), stats: [], spells: [], bonusStats: [] });
        const normalized = effects.map(effect => effect.toLowerCase().replace(/\s*\([^)]*cooldown\)$/i, '')
            .replace(/[^a-z0-9]+/g, ' ').trim());
        assert.equal(new Set(normalized).size, normalized.length, `Repeated effect for item ${id}`);
        const flatSpellBonuses = effects.filter(effect => /^Equip: Increases (?:damage and healing|damage|healing) done by .*spells and effects(?: by up to \d+)?\.$/i.test(effect));
        assert.ok(flatSpellBonuses.length <= 1, `Repeated flat spell bonus for item ${id}`);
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
    const list = bisList(shockadin.id);
    assert.equal(list.HEAD.length, 10);
    assert.equal(list.TRINKET_1.length, 12);
    assert.deepEqual(list.HEAD[1], {
        id: 226976, name: 'Soulforge Greathelm', rank: 2, quality: 4, icon: 'inv_helmet_08',
        source: 'Saving the Best for Last · Quest (Alliance)', delta: -1.5,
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

test('raid ingestion filters non-raid and private reports and counts paged combat events for participating players', async () => {
    const report = result => Response.json({ data: { reportData: result } });
    const deaths = (data, nextPageTimestamp = null) => report({ report: { events: { data, nextPageTimestamp } } });
    const event = (targetID, timestamp) => ({ type: 'death', targetID, timestamp });
    const zone = { id: 8, name: "Onyxia’s Lair" };
    const fight = (id, startTime, kill, bossPercentage) => ({
        id, startTime, endTime: startTime + 50, kill, bossPercentage,
        encounterID: 45, name: 'Onyxia', friendlyPlayers: [1, 2],
    });
    const responses = [
        Response.json({ access_token: 'fixture-token' }),
        report({ reports: { data: [
            { code: 'a', visibility: 'public', zone }, { code: 'a', visibility: 'public', zone },
            { code: 'b', visibility: 'private', zone },
            { code: 'c', visibility: 'public', zone: { id: 9, name: 'Scholomance' } },
        ] } }),
        report({ report: {
            title: 'Onyxia raid',
            masterData: { actors: [{ id: 1, name: 'First' }, { id: 2, name: 'Second' }] },
            fights: [
                fight(1, 100, false, 1.2), fight(2, 200, false, 0.3), fight(3, 300, true, 0),
                { ...fight(4, 400, false, 0.1), encounterID: 0 },
                { ...fight(5, 500, false, 0.1), inProgress: true },
            ],
        } }),
        deaths([event(9, 100), event(1, 101), event(1, 101), event(2, 109),
            { type: 'interrupt', timestamp: 110, sourceID: 2, targetID: 9 },
            { type: 'interrupt', timestamp: 111, sourceID: 9, targetID: 1 }], 200),
        deaths([event(1, 208), event(1, 210), event(1, 410),
            { type: 'dispell', timestamp: 212, sourceID: 2, targetID: 1 },
            { type: 'dispel', timestamp: 213, sourceID: 2, targetID: 1 },
            { type: 'resurrect', timestamp: 209, sourceID: 2, targetID: 1 },
            { type: 'resurrect', timestamp: 214, sourceID: 1, targetID: 1 }]),
    ];
    const result = await collectRaidRecap({
        WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'fixture-id', WARCRAFT_LOGS_CLIENT_SECRET: 'fixture-secret',
    }, async (url, init) => {
        if (url.endsWith('oauth/token')) assert.match(init.headers.Authorization, /^Basic /);
        else {
            assert.equal(init.headers.Authorization, 'Bearer fixture-token');
            const { variables } = JSON.parse(init.body);
            if (variables.filter) assert.match(variables.filter, /resurrect/);
        }
        return responses.shift();
    });
    assert.equal(responses.length, 0);
    const { details, ...highlights } = result;
    assert.deepEqual(highlights, {
        guild: 99, reportCount: 1, pulls: 3, kills: 1,
        mostDeaths: [{ name: 'First', count: 3 }], firstDeaths: [{ name: 'First', count: 2 }],
        nemesis: [{ name: 'Onyxia', count: 2 }],
        closestWipe: { name: 'Onyxia', health: 0.3, reportCode: 'a', fightId: 2 },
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
    assert.deepEqual(details.resurrections, [{ name: 'Second', count: 1 }]);
    assert.deepEqual(details.receivedResurrections, [{ name: 'First', count: 1 }]);
});
