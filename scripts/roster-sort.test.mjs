import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { raidRanks, topRaidParses } from '../site/src/utils/raid-rankings.ts';

const { module: { sortComparers } } = await runnerImport(fileURLToPath(new URL('../site/src/utils/helpers.ts', import.meta.url)));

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
