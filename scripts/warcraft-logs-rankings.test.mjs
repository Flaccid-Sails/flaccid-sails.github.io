import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRaidRecap } from './warcraft-logs-recap.mjs';
import { guildRaidLogs } from './guild-raid-logs.mjs';
import { raidBudget } from './warcraft-logs-quota.mjs';

const env = { WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'test', WARCRAFT_LOGS_CLIENT_SECRET: 'test' };
const guild = { region: 'eu' };
const server = { name: 'Normal', region: 'EU' };
const roster = names => names.map(name => ({ name, realm: 'PvE' }));
const range = n => Array.from({ length: n }, (_, i) => i + 1);

function fixture(raids, { application = 0, database = 0, locked = true, failProfiles = false } = {}) {
    const initial = { application, database };
    const queries = [], profiles = [], messages = [];
    function response(data, total, db) {
        const rateLimitData = { limitPerHour: 1000, pointsSpentThisHour: application,
            databaseLimitPerHour: 250, databasePointsSpentThisHour: database, currentRequest: { total, database: db } };
        application += total;
        database += db;
        return Response.json({ data: { ...data, rateLimitData } });
    }
    const fetch = async (url, init) => {
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture' });
        const { query, variables } = JSON.parse(init.body);
        queries.push(query);
        assert.match(query, /databasePointsSpentThisHour/);
        if (query.includes('query RaidReports')) return response({ reportData: { reports: { data: raids.map(({ zone, code }) =>
            ({ code, zone: { id: zone }, visibility: 'public', startTime: 100, endTime: 10000 })) } } }, 1.05, 1);
        if (query.includes('query RaidProfiles')) {
            if (failProfiles) return Response.json({ errors: [{ message: 'unavailable' }] });
            const characterData = {};
            const requests = [...query.matchAll(/(p\d+): character\(id: (\d+)\)\s*\{\s*scores: zoneRankings\(zoneID: (\d+), difficulty: 3, metric: (dps|hps), compare: Rankings, timeframe: Historical\)/g)];
            for (const [, alias, id, zone, metric] of requests) {
                profiles.push(+id);
                const raid = raids.find(r => r.zone === +zone);
                const rankings = raid.bosses.map(({ boss, percent }) => ({
                    encounter: { id: boss }, rankPercent: percent, totalKills: 1, lockedIn: locked, bestSpec: 'Holy',
                }));
                characterData[alias] = { scores: { zone: +zone, metric, rankings } };
            }
            return response({ characterData }, requests.length * 5 + 0.05, requests.length * 5);
        }
        const { bosses, players } = raids.find(r => r.code === variables.code);
        if (query.includes('query RaidFights')) return response({ reportData: { report: {
            masterData: { actors: [] }, region: { compactName: 'EU' },
            fights: bosses.map(({ boss }, i) => ({ id: i + 1, encounterID: boss, name: 'Boss ' + boss,
                kill: true, difficulty: 3, startTime: 100 * i, endTime: 100 * i + 80 })),
        } } }, 3, 0);
        if (query.includes('query RaidEvents')) return response({ reportData: { report: {
            events: { data: [], nextPageTimestamp: null },
        } } }, 4, 0);
        assert.match(query, /query RaidRankings/);
        assert.deepEqual(variables.kills, range(bosses.length));
        const report = {};
        for (const [, alias, metric, timeframe] of query.matchAll(/(\w+): rankings\(fightIDs: \$kills, playerMetric: (dps|hps), compare: Rankings, timeframe: (Today|Historical)\)/g)) {
            const role = metric === 'hps' ? 'healers' : 'dps';
            report[alias] = { data: bosses.map(({ boss, today, historical }, i) => ({
                encounter: { id: boss }, fightID: i + 1, roles: { [role]: { characters: players.filter(p => p.metric === metric)
                    .map(p => ({ ...p, server, spec: 'Holy', rankPercent: timeframe === 'Today' ? today : historical })) } },
            })) };
        }
        return response({ reportData: { report } }, 4 * (1 + 1.5 * bosses.length), 8);
    };
    return {
        queries, profiles, messages,
        cost: () => ({ application: application - initial.application, database: database - initial.database }),
        run: (members, previous) => collectRaidRecap(env, fetch, members, previous, message => messages.push(message)),
    };
}

const light = { name: 'Light Shaft', id: 1, metric: 'hps' };
const members = roster([light.name]);
const raids = [
    { code: 'hyjal', zone: 3002, players: [light, { name: 'Guest', id: 2, metric: 'hps' }], bosses: [
        { boss: 3337, today: 83, historical: 80, percent: 80.5531 },
        { boss: 3338, today: 70, historical: 70, percent: 70.0006 },
    ] },
    { code: 'onyxia', zone: 3001, players: [light], bosses: [
        { boss: 251084, today: 67, historical: 70, percent: 70.963 },
    ] },
];

test('Light Shaft has historical guild scores and one combined precise average, while reports keep Today', async () => {
    const api = fixture(raids);
    const recap = await api.run(members);
    const { logs, dashboard, history, reports } = guildRaidLogs(recap.reports, members, guild);
    assert.deepEqual(api.profiles, [1, 1]); // Two zones, no guest lookup and no per-boss calls.
    assert.deepEqual(reports.flatMap(r => r.bosses.map(b => b.healers[0].log)), [83, 70, 67]);
    assert.deepEqual(dashboard.map(b => b.healers[0].log), [80, 70, 70]);
    assert.deepEqual(history.get('PvE/Light Shaft').map(e => e.log), [80, 70, 70]);
    const player = logs['pve-Light Shaft'];
    assert.deepEqual(player.bosses.map(b => b.healer), [80, 70, 70]);
    assert.equal(player.healer.toFixed(1), '73.8');
    assert.equal(player.killedBosses, 3);
    const repeat = fixture(raids);
    assert.deepEqual(await repeat.run(members, JSON.parse(JSON.stringify(recap))), recap);
    assert.equal(repeat.profiles.length, 0);
});

test('provisional scores are refreshed, and a different personal best cannot replace an eligible guild kill', async () => {
    const first = await fixture(raids, { locked: false }).run(members);
    const changed = structuredClone(raids);
    changed[0].bosses[0].historical = 79;
    const second = fixture(changed);
    const fresh = await second.run(members, first);
    assert.equal(second.profiles.length, 2);
    const { logs } = guildRaidLogs(fresh.reports, members, guild);
    assert.equal(logs['pve-Light Shaft'].healer, (79 + 70.0006 + 70.963) / 3);
    const revised = fixture(raids);
    await revised.run(members, fresh);
    assert.deepEqual(revised.profiles, [1]);
});

test('profile failures and low application or database balances preserve whole historical results', async () => {
    for (const options of [{ failProfiles: true }, { database: 203 }, { application: 853 }]) {
        const api = fixture(raids, options);
        const recap = await api.run(members);
        assert.equal(api.profiles.length, 0);
        assert.equal(guildRaidLogs(recap.reports, members, guild).logs['pve-Light Shaft'].healer, 220 / 3);
        assert.ok(api.messages.some(m => m.includes('historical report scores')));
    }
    const limited = fixture(raids, { database: 222 });
    await assert.rejects(limited.run(members), /budget reached/);
    assert.ok(!limited.queries.some(q => q.includes('RaidRankings')));
});

test('a cached report from before historical rankings can still be opened without inventing profile scores', async () => {
    const { reports } = await fixture(raids).run(members);
    const legacy = guildRaidLogs(reports.map(({ historicalBosses, ...r }) => r), members, guild);
    assert.equal(legacy.reports.length, 2);
    assert.equal(legacy.history.size, 0);
    assert.deepEqual(legacy.logs, {});
    assert.deepEqual(legacy.dashboard, []);
});

test('the per-run cap survives a quota reset and a concurrent client spending points', () => {
    const budget = raidBudget();
    const record = (spent, cost) => budget.record({
        limitPerHour: 1000, pointsSpentThisHour: spent, databaseLimitPerHour: 250, databasePointsSpentThisHour: spent,
        currentRequest: { total: cost, database: cost },
    });
    assert.equal(budget.profileBatchSize, 0);
    record(150, 25);
    record(200, 15);
    assert.equal(budget.profileBatchSize, 1);
    record(0, 25);
    record(25, 25);
    record(50, 20);
    assert.equal(budget.profileBatchSize, 0);
    assert.equal(budget.canSpend(8, 8), false);
});

test('three 20-player raids with 13 kills each fit two refreshes per hour and fill the locked cache over time', async () => {
    const groups = range(3).map(zone => ({
        code: 'raid' + zone, zone,
        bosses: range(13).map(id => ({ boss: zone * 100 + id, today: 86, historical: 81, percent: 81.9 })),
        players: range(20).map(i => ({ id: zone * 100 + i, name: 'Player ' + zone + '-' + i, metric: i <= 4 ? 'hps' : 'dps' })),
    }));
    const players = roster(groups.flatMap(g => g.players.map(p => p.name)));
    const queried = new Set();
    let previous, usage;
    for (let i = 0; i < 5; i++) {
        if (i % 2 === 0) usage = { application: 0, database: 0 };
        const api = fixture(groups, usage);
        const current = await api.run(players, previous);
        const { logs, history } = guildRaidLogs(current.reports, players, guild);
        assert.equal(Object.keys(logs).length, 60);
        assert.equal([...history.values()].flat().length, 780);
        assert.ok([...history.values()].flat().every(e => e.log === 81));
        for (const id of api.profiles) {
            assert.ok(!queried.has(id));
            queried.add(id);
        }
        assert.ok(api.queries.length <= 14);
        if (i === 0) assert.equal(api.profiles.length, 17);
        assert.ok(api.cost().application <= 450);
        assert.ok(api.cost().database <= 112);
        usage.application += api.cost().application;
        usage.database += api.cost().database;
        assert.ok(usage.application <= 900 && usage.database <= 225);
        if (i === 4) {
            assert.equal(queried.size, 60);
            assert.equal(api.profiles.length, 0);
            assert.equal(api.cost().database, 25);
            assert.ok(Object.values(logs).every(p => (p.healer ?? p.dps).toFixed(1) === '81.9'));
        }
        previous = current;
    }
});
