import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const { module: { sortComparers } } = await runnerImport(fileURLToPath(new URL('../site/src/utils/helpers.ts', import.meta.url)));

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
