import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerImport } from 'vite';
import { raidRanks, topRaidParses } from '../site/src/utils/raid-rankings.ts';

const { module: { sortComparers } } = await runnerImport(fileURLToPath(new URL('../site/src/utils/helpers.ts', import.meta.url)));
const site = fileURLToPath(new URL('../site/src', import.meta.url));
const config = { resolve: { alias: { '@src': site } } };
const { module: { Player } } = await runnerImport(`${site}/components/Leaderboard/Player.tsx`, config);
const { module: { PlayerLogTooltip } } = await runnerImport(`${site}/components/Leaderboard/PlayerLogTooltip.tsx`, config);

function playerCard(player, ranks) {
    return renderToStaticMarkup(createElement(Player, { player, maxLevel: 60, rank: ranks.get(player) }));
}

test('cards display the score used for sorting without a penalty suffix', () => {
    const full = { name: 'Full', class: 'Warrior', level: 60, killedBosses: 18, dps: 67.8 };
    const partial = { name: 'Partial', class: 'Mage', level: 60, killedBosses: 11, dps: 71.2 };
    const ranks = raidRanks([partial, full]);
    assertOrder('LOG', [full, partial]);
    assert.match(playerCard(full, ranks), /blue-parse">67\.8<\/div>/);
    assert.match(playerCard(partial, ranks), /blue-parse">64\.2<\/div>/);
    assert.equal(partial.dps, 71.2);
});

test('cards colour the adjusted role score and show unranked status only in the tooltip', () => {
    const player = { name: 'Mixed', class: 'Druid', level: 60, killedBosses: 4, tank: 50, healer: 97,
        bosses: [{ bossId: 1, tank: 50 }, { bossId: 2, tank: 50 }, { bossId: 3, tank: 50 }, { bossId: 4, healer: 97 }] };
    const card = playerCard(player, raidRanks([player]));
    assert.match(card, /green-parse">49\.0<\/div>/);
    const text = card.replace(/<[^>]+>/g, '');
    assert.match(text, /Tank DPS49\.0/);
    assert.match(text, /Heal97\.0/);
    assert.doesNotMatch(text, /unranked/i);

    const rank = raidRanks([player], 'healer').get(player);
    const tooltip = renderToStaticMarkup(createElement(PlayerLogTooltip, {
        player, role: 'healer', label: 'Heal', rank, value: player.healer,
    }));
    assert.match(tooltip, /Unranked/);
    assert.match(tooltip, /2 bosses required/);
});

test('log tooltip lists shared encounters once, keeps zero parses and explains the role penalty', () => {
    const player = { killedBosses: 3, dps: 40, bosses: [
        { bossId: 1, dps: 80 }, { bossId: 2, dps: 0 }, { bossId: 3, healer: 60 },
    ] };
    const bosses = [{ id: 1, name: 'Summit Guardian' }, { id: 2, name: 'Chillhowl' }, { id: 3, name: 'Onyxia' }];
    const zones = [{ name: 'Dungeons', bosses }, { name: 'Summit', bosses: [bosses[0]] }];
    const rank = raidRanks([player]).get(player);
    const tooltip = renderToStaticMarkup(createElement(PlayerLogTooltip, {
        player, zones, role: 'dps', label: 'DPS', rank, value: rank.score,
    }));
    assert.equal(tooltip.match(/Summit Guardian/g)?.length, 1);
    assert.match(tooltip, /Chillhowl/);
    assert.doesNotMatch(tooltip, /Onyxia/);
    assert.match(tooltip, /Average 40\.0/);
    assert.match(tooltip, /−1/);
    assert.match(tooltip, /39\.0/);
});

test('half of guild progress qualifies, rounded up and recalculated as progress resets', () => {
    const players = [
        { killedBosses: 1, dps: 99, healer: 98 },
        { killedBosses: 3, dps: 44.6, healer: 73 },
        { killedBosses: 3, dps: 44.7, healer: 51 },
        { killedBosses: 2, dps: 80, healer: 90 },
        { dps: 100, healer: 100 },
    ];
    assert.deepEqual(topRaidParses(players, 'dps').map(r => r.player), [players[3], players[2], players[1]]);
    assert.deepEqual(topRaidParses(players, 'healer').map(r => r.player), [players[3], players[1], players[2]]);
    assert.equal(topRaidParses([players[0], players[3]], 'dps')[0].player, players[0]);
    assert.equal(topRaidParses([players[0]], 'healer')[0].player, players[0]);
});

test('a role with no qualifying parses has no winner', () => {
    const players = [{ killedBosses: 1, healer: 95 }, { killedBosses: 3, dps: 62 }];
    assert.deepEqual(topRaidParses(players, 'healer'), []);
    assert.deepEqual(topRaidParses([{ killedBosses: 0, dps: 90 }], 'dps'), []);
    assert.deepEqual(topRaidParses([], 'dps'), []);
});

test('overall charts and roster deduct one point per missing boss, preserve raw averages and favour more bosses on ties', () => {
    const players = [
        { killedBosses: 11, dps: 87.01 },
        { killedBosses: 18, dps: 80 },
        { killedBosses: 11, dps: 87, rankedGearScore: 999 },
        { killedBosses: 9, dps: 84.4 },
        { killedBosses: 17, dps: 76 },
        { killedBosses: 18, dps: 30 },
        { killedBosses: 8, dps: 100 },
        { killedBosses: 1, dps: 100 },
        { level: 60, rankedGearScore: 999 },
    ];
    const top = topRaidParses(players.toReversed(), 'dps');
    assert.deepEqual(top.map(r => r.player), players.slice(0, 5));
    assert.deepEqual(top.map(r => r.score), [80.01, 80, 80, 75.4, 75]);
    assert.equal(top[0].average, 87.01);
    assert.equal(players[0].dps, 87.01);
    assertOrder('LOG', players);
});

test('a high off-role parse cannot borrow progress, and a zero percentile still counts as a boss', () => {
    const mixed = { killedBosses: 18, dps: 72, healer: 100,
        bosses: Array.from({ length: 18 }, (_, bossId) => ({ bossId, ...(bossId < 9
            ? { dps: bossId ? 81 : 0 } : bossId === 9 ? { healer: 100 } : { tank: 30 }) })) };
    const full = { killedBosses: 18, dps: 68 };
    const players = [full, mixed];
    assert.equal(topRaidParses(players, 'dps')[1].score, 63);
    assert.deepEqual(topRaidParses(players, 'healer'), []);
    assertOrder('LOG', players);
});

function assertOrder(criterion, descending) {
    const ascending = descending.toReversed();
    const ranks = raidRanks(descending);
    assert.deepEqual(ascending.toSorted((a, b) => sortComparers[criterion](a, b, 'DESC', ranks)), descending);
    assert.deepEqual(descending.toSorted((a, b) => sortComparers[criterion](a, b, 'ASC', ranks)), ascending);
}

test('GearScore and Log without parses both sort by displayed GearScore, then level', () => {
    const players = [
        { level: 58, rankedGearScore: 700 },
        { level: 60, rankedGearScore: 650, gearScore: 900 },
        { level: 59, rankedGearScore: 650 },
        { level: 20, rankedGearScore: 0 },
        { level: 60 },
        { level: 30, dps: -1 },
    ];
    assertOrder('GEARSCORE', players);
    assertOrder('LOG', players);
});

test('Log keeps difficulty and best qualifying role ahead of GearScore and level', () => {
    const raid = { level: 60, difficulty: 3, killedBosses: 5 };
    assertOrder('LOG', [
        { ...raid, difficulty: 4, killedBosses: 3, dps: 10 },
        { ...raid, tank: 91, rankedGearScore: 600 },
        { ...raid, healer: 90, rankedGearScore: 800 },
        { ...raid, dps: 90, rankedGearScore: 700 },
        { ...raid, killedBosses: 6, dps: 20 },
        { level: 60, rankedGearScore: 900 },
    ]);
});
