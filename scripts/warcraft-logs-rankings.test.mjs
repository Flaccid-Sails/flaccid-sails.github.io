import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishForever, refreshForever } from './refresh-forever.mjs';
import { collectRaidRecap } from './warcraft-logs-recap.mjs';
import { guildRaidLogs } from './guild-raid-logs.mjs';
import { WarcraftLogsQuotaError } from './warcraft-logs-quota.mjs';

const env = { WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'test', WARCRAFT_LOGS_CLIENT_SECRET: 'test' };
const guild = { region: 'eu' };
const server = { name: 'Normal', region: 'EU' };
const roster = names => names.map(name => ({ name, realm: 'PvE' }));
const range = n => Array.from({ length: n }, (_, i) => i + 1);

function fixture(raids, { locked = true, failProfiles = false, rejectAt } = {}) {
    const queries = [], profiles = [], messages = [];
    const response = data => Response.json({ data });
    const fetch = async (url, init) => {
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture' });
        const { query, variables } = JSON.parse(init.body);
        queries.push(query);
        if (queries.length === rejectAt) return new Response(null, { status: 429 });
        if (query.includes('query RaidReports')) return response({
            reportData: {
                reports: {
                    data: raids.map(({ zone, code }) =>
                        ({ code, zone: { id: zone }, visibility: 'public', startTime: 100, endTime: 10000 }))
                }
            }
        });
        if (query.includes('query RaidProfiles')) {
            if (failProfiles === 'quota') return Response.json({
                data: { characterData: {} },
                errors: [{ extensions: { code: 'RATE_LIMITED' } }]
            });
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
            return response({ characterData });
        }
        const { bosses, players } = raids.find(r => r.code === variables.code);
        if (query.includes('query RaidFights')) return response({
            reportData: {
                report: {
                    masterData: { actors: [] }, region: { compactName: 'EU' },
                    fights: bosses.map(({ boss }, i) => ({
                        id: i + 1, encounterID: boss, name: 'Boss ' + boss,
                        kill: true, difficulty: 3, startTime: 100 * i, endTime: 100 * i + 80
                    })),
                }
            }
        });
        if (query.includes('query RaidEvents')) return response({
            reportData: {
                report: {
                    events: { data: [], nextPageTimestamp: null },
                }
            }
        });
        assert.match(query, /query RaidRankings/);
        assert.deepEqual(variables.kills, range(bosses.length));
        const report = {};
        for (const [, alias, metric, timeframe] of query.matchAll(/(\w+): rankings\(fightIDs: \$kills, playerMetric: (dps|hps), compare: Rankings, timeframe: (Today|Historical)\)/g)) {
            const role = metric === 'hps' ? 'healers' : 'dps';
            report[alias] = {
                data: bosses.map(({ boss, today, historical }, i) => ({
                    encounter: { id: boss }, fightID: i + 1, roles: {
                        [role]: {
                            characters: players.filter(p => p.metric === metric)
                                .map(p => ({ ...p, server, spec: 'Holy', rankPercent: timeframe === 'Today' ? today : historical }))
                        }
                    },
                }))
            };
        }
        return response({ reportData: { report } });
    };
    return {
        queries, profiles, messages, fetch,
        run: (members, previous, progress) => collectRaidRecap(env, fetch, members, previous, message => messages.push(message), progress),
    };
}

const light = { name: 'Light Shaft', id: 1, metric: 'hps' };
const members = roster([light.name]);
const raids = [
    {
        code: 'hyjal', zone: 3002, players: [light, { name: 'Guest', id: 2, metric: 'hps' }], bosses: [
            { boss: 3337, today: 83, historical: 80, percent: 80.5531 },
            { boss: 3338, today: 70, historical: 70, percent: 70.0006 },
        ]
    },
    {
        code: 'onyxia', zone: 3001, players: [light], bosses: [
            { boss: 251084, today: 67, historical: 70, percent: 70.963 },
        ]
    },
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

test('ordinary profile failures preserve whole historical results', async () => {
    const api = fixture(raids, { failProfiles: true });
    const recap = await api.run(members);
    assert.equal(guildRaidLogs(recap.reports, members, guild).logs['pve-Light Shaft'].healer, 220 / 3);
    assert.ok(api.messages.some(m => m.includes('historical report scores')));
});

test('only data requests are made and server limits stop every stage, including partial GraphQL responses', async () => {
    const api = fixture(raids);
    await api.run(members);
    assert.equal(api.queries.length, 8);
    assert.doesNotMatch(api.queries.join(' '), /rateLimitData|pointsSpentThisHour|currentRequest/i);
    for (const rejectAt of range(api.queries.length)) {
        const limited = fixture(raids, { rejectAt });
        await assert.rejects(limited.run(members), WarcraftLogsQuotaError);
        assert.equal(limited.queries.length, rejectAt);
    }
    await assert.rejects(fixture(raids, { failProfiles: 'quota' }).run(members), WarcraftLogsQuotaError);
    const exhausted = async url => url.endsWith('oauth/token') ? Response.json({ access_token: 'fixture' }) :
        Response.json({ error: 'You have exhausted your API points.' }, { status: 403 });
    await assert.rejects(collectRaidRecap(env, exhausted, members), WarcraftLogsQuotaError);
});

test('legacy recaps retain guild scores and label the cached report percentiles until historical rankings arrive', async () => {
    const { reports } = await fixture(raids).run(members);
    const previous = { guild: 99, reports: reports.map(({ historicalBosses, ...r }) => r) };
    const legacy = guildRaidLogs(previous.reports, members, guild);
    assert.equal(legacy.reports.length, 2);
    assert.equal(legacy.history.size, 1);
    assert.ok(legacy.history.get('PvE/Light Shaft').every(e => e.cachedToday));
    assert.equal(legacy.logs['pve-Light Shaft'].healer, (83 + 70 + 67) / 3);
    assert.deepEqual(legacy.dashboard.map(b => b.healers[0].log), [83, 70, 67]);
    assert.equal(legacy.zones.length, 2);
    const fresh = await fixture(raids).run(members, previous);
    const updated = guildRaidLogs(fresh.reports, members, guild);
    assert.ok(updated.history.get('PvE/Light Shaft').every(e => !e.cachedToday));
    assert.deepEqual(updated.dashboard.map(b => b.healers[0].log), [80, 70, 70]);
    assert.equal(updated.logs['pve-Light Shaft'].healer.toFixed(1), '73.8');
});

test('quota failures leave the public files untouched and retry only unfinished profiles before publishing', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'forever-quota-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'config'));
    await mkdir(join(directory, 'data'));
    await writeFile(join(directory, 'config/collection-policy.json'), JSON.stringify({
        detailedLevel: 60, maxCharactersPerRun: 0, wowheadItemLevelFallback: false,
    }));
    await writeFile(join(directory, 'data/talents.json'), '{}');
    const output = join(directory, 'site/public/data');
    const groups = structuredClone(raids);
    const others = range(4).map(i => ({ ...light, name: 'Other ' + i, id: i + 10 }));
    groups[0].players.push(...others);
    const players = roster([light, ...others].map(player => player.name));
    const recap = await fixture(groups).run(players);
    recap.reports = recap.reports.map(({ historicalBosses, ...r }) => r);
    const initial = await publishForever({
        guild: { ...guild, id: 42, ruleset: 'PvE', slug: 'test-guild' }, profiles: {}, players,
        parameters: { maxLevel: 60, lastUpdate: 1 }, raidRecap: recap,
    }, {}, output);
    const before = await readFile(join(output, 'snapshot.json'));
    const files = await readdir(output, { recursive: true });
    const messages = [];
    let api;
    t.mock.method(globalThis, 'fetch', (...args) => api.fetch(...args));
    const run = options => {
        api = fixture(groups, { locked: false, ...options });
        return refreshForever({
            directory, args: ['--from-env', '--allow-authenticated-blizzard', '--require-roster'],
            environment: {
                ...env, BLIZZARD_GUILD_ID: '42', BLIZZARD_GUILD_SLUG: 'test-guild',
                BLIZZARD_CLIENT_ID: 'test', BLIZZARD_CLIENT_SECRET: 'test'
            },
            clientFactory: () => ({
                async get(path) {
                    if (!path.endsWith('/roster')) return { id: 42, name: 'Test Guild' };
                    return {
                        guild: { id: 42 }, members: [light, ...others].map(player => {
                            const [name, surname] = player.name.split(' ');
                            return { character: { id: player.id, name, surname, level: 60, playable_class: { id: 2 } }, rank: 1 };
                        })
                    };
                }
            }),
            onProgress: message => messages.push(message),
        });
    };
    for (const options of [{ rejectAt: 2 }, { failProfiles: 'quota' }, { rejectAt: 9 }]) {
        await assert.rejects(run(options), WarcraftLogsQuotaError);
        assert.deepEqual(await readFile(join(output, 'snapshot.json')), before);
        assert.deepEqual(await readdir(output, { recursive: true }), files);
        assert.ok(!messages.some(m => m.includes('Saved guild snapshot')));
    }
    assert.equal(api.profiles.length, 5);
    const updated = await run({});
    assert.equal(api.profiles.length, 1);
    assert.notEqual(updated.raidRecapFile, initial.raidRecapFile);
    assert.equal(updated.logs['pve-Light Shaft'].healer.toFixed(1), '73.8');
    assert.equal(updated.sources.warcraftLogs.status, 'available');
    await run({});
    assert.equal(api.profiles.length, 6, 'provisional rankings are rechecked after a successful publication');
});

test('all 60 players are checked in batches without a local cap and locked results are reused', async () => {
    const groups = range(3).map(zone => ({
        code: 'raid' + zone, zone,
        bosses: range(13).map(id => ({ boss: zone * 100 + id, today: 86, historical: 81, percent: 81.9 })),
        players: range(20).map(i => ({ id: zone * 100 + i, name: 'Player ' + zone + '-' + i, metric: i <= 4 ? 'hps' : 'dps' })),
    }));
    const players = roster(groups.flatMap(g => g.players.map(p => p.name)));
    const api = fixture(groups);
    const current = await api.run(players);
    assert.equal(api.profiles.length, 60);
    assert.equal(new Set(api.profiles).size, 60);
    assert.equal(api.queries.filter(q => q.includes('RaidProfiles')).length, 12);
    const { logs, history } = guildRaidLogs(current.reports, players, guild);
    assert.equal(Object.keys(logs).length, 60);
    assert.equal([...history.values()].flat().length, 780);
    assert.ok([...history.values()].flat().every(e => e.log === 81));
    assert.ok(Object.values(logs).every(p => (p.healer ?? p.dps).toFixed(1) === '81.9'));
    const repeat = fixture(groups);
    assert.deepEqual(await repeat.run(players, current), current);
    assert.deepEqual(repeat.profiles, []);
});
