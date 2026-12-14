import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const { module: { sortComparers, topRaidParses } } = await runnerImport(fileURLToPath(new URL('../site/src/utils/helpers.ts', import.meta.url)));

test('overall DPS and healing rank only players tied for the most bosses, even with fewer than five qualifiers', () => {
    const players = [
        { killedBosses: 1, dps: 99, healer: 98 },
        { killedBosses: 3, dps: 44.6, healer: 73 },
        { killedBosses: 3, dps: 44.7, healer: 51 },
        { killedBosses: 2, dps: 80, healer: 90 },
        { dps: 100, healer: 100 },
    ];
    assert.deepEqual(topRaidParses(players, p => p.dps), [players[2], players[1]]);
    assert.deepEqual(topRaidParses(players, p => p.healer), [players[1], players[2]]);
});

test('a role with no qualifying parses has no winner', () => {
    const players = [{ killedBosses: 1, healer: 95 }, { killedBosses: 2, dps: 62 }];
    assert.deepEqual(topRaidParses(players, p => p.healer), []);
    assert.deepEqual(topRaidParses([{ killedBosses: 0, dps: 90 }], p => p.dps), []);
    assert.deepEqual(topRaidParses([], p => p.dps), []);
});

function assertOrder(criterion, descending) {
    const ascending = descending.toReversed();
    assert.deepEqual(ascending.toSorted((a, b) => sortComparers[criterion](a, b, 'DESC')), descending);
    assert.deepEqual(descending.toSorted((a, b) => sortComparers[criterion](a, b, 'ASC')), ascending);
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

test('Log keeps raid progress and best parse ahead of GearScore and level', () => {
    const raid = { level: 60, difficulty: 3, killedBosses: 5 };
    assertOrder('LOG', [
        { ...raid, difficulty: 4, killedBosses: 1, dps: 10 },
        { ...raid, killedBosses: 6, dps: 20 },
        { ...raid, tank: 91, rankedGearScore: 600 },
        { ...raid, healer: 90, rankedGearScore: 800 },
        { ...raid, dps: 90, rankedGearScore: 700 },
        { level: 60, rankedGearScore: 900 },
    ]);
});
