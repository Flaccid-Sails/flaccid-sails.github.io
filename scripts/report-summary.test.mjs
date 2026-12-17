import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeReports } from './report-summary.mjs';

test('dashboard summary keeps only the highest difficulty and best character logs', () => {
    const log = (name, value) => ({ name, realm: 'Preview', log: value });
    const sourceLog = (name, value) => ({ ...log(name, value), dps: value * 10, hps: value * 5 });
    const reports = [
        { bosses: [{ id: 1, difficulty: 3, dps: [sourceLog('Sailor', 90)], tanks: [], healers: [] }] },
        { bosses: [{ id: 1, difficulty: 4, dps: [sourceLog('Sailor', 65)], tanks: [], healers: [sourceLog('Healer', 70)] }] },
        { bosses: [{ id: 1, difficulty: 4, dps: [sourceLog('Sailor', 80)], tanks: [], healers: [sourceLog('Healer', 75)] }] },
    ];
    const [boss] = summarizeReports(reports, [{ bosses: [{ id: 1, name: 'Reef Guardian' }] }]);
    assert.equal(boss.name, 'Reef Guardian');
    assert.equal(boss.difficulty, 4);
    assert.deepEqual(boss.dps, [log('Sailor', 80)]);
    assert.deepEqual(boss.healers, [log('Healer', 75)]);
});

test('guild roster cards average the best rank on each boss and keep only matching realm and region history', async () => {
    const { guildRaidLogs } = await import('./guild-raid-logs.mjs');
    const parse = (log, realm = 'Normal', region = 'EU') => ({ name: 'SAILOR', realm, region, log });
    const boss = (id, dps, healers = []) => ({ id, name: 'Boss ' + id, difficulty: 3, tanks: [], dps, healers });
    const report = (code, bosses) => ({ code, title: code, endTime: 100, zoneId: 3001, zoneName: 'Raid', bosses, historicalBosses: bosses });
    const data = guildRaidLogs([
        report('first', [boss(1, [parse(0), parse(100, 'PvP'), parse(100, 'Normal', 'US')]), boss(2, [], [parse(0)])]),
        report('second', [boss(1, [parse(80)]), boss(2, [parse(60)])]),
    ], [{ name: 'Sailor', realm: 'PvE' }], { region: 'eu' });
    const player = data.logs['pve-Sailor'];
    assert.equal(player.dps, 70);
    assert.equal(player.healer, 0);
    assert.equal(player.killedBosses, 2);
    assert.equal(data.history.get('PvE/Sailor').length, 4);
    assert.equal(data.zones[0].bosses.length, 2);
    assert.equal(data.dashboard[0].dps[0].log, 80);
});
