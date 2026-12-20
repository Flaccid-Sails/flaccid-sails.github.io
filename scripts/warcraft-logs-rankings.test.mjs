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
    const queries = [], profiles = [], messages = [], requested = [];
    const response = data => Response.json({ data });
    const fetch = async (url, init) => {
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture' });
        const { query, variables } = JSON.parse(init.body);
        queries.push(query);
        for (const [key, value] of Object.entries(variables)) if (/^code\d*$/.test(key)) requested.push(value);
        if (queries.length === rejectAt) return new Response(null, { status: 429 });
        if (query.includes('query RaidReports')) return response({
            reportData: {
                reports: {
                    data: raids.map(({ zone, code, visibility = 'public', startTime = 100 }) =>
                        ({ code, zone: { id: zone }, visibility, startTime, endTime: startTime + 9900 }))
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
        if (query.includes('query RaidConsumables')) {
            const reportData = {};
            for (const i of [0, 1]) {
                const raid = raids.find(r => r.code === variables['code' + i]);
                if (raid) reportData['r' + i] = { events: { data: raid.consumables ?? [] } };
            }
            return response({ reportData });
        }
        const { bosses, players, actors = [], events = [] } = raids.find(r => r.code === variables.code);
        if (query.includes('query RaidFights')) return response({
            reportData: {
                report: {
                    masterData: { actors }, revision: 1, region: { compactName: 'EU' },
                    fights: bosses.map(({ boss }, i) => ({
                        id: i + 1, encounterID: boss, name: 'Boss ' + boss,
                        friendlyPlayers: actors.map(actor => actor.id),
                        kill: true, difficulty: 3, startTime: 100 * i, endTime: 100 * i + 80
                    })),
                }
            }
        });
        if (query.includes('query RaidEvents')) return response({
            reportData: {
                report: {
                    events: { data: events, nextPageTimestamp: null },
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
        queries, profiles, messages, requested, fetch,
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

test('only five uploads are queried while older parses, attendance, consumables and awards survive publication', async t => {
    const players = roster([light.name, 'Crew']);
    const crew = { id: 2, name: 'Crew', server: 'Normal' };
    const uploads = range(7).reverse().map(n => ({
        code: 'raid' + n, startTime: n * 10000, zone: 3001, players: [], actors: [crew],
        bosses: [{ boss: 1, today: 70, historical: 69 }],
        events: [{ type: 'interrupt', timestamp: 5, sourceID: 2 }],
    }));
    const first = uploads.at(-1);
    first.zone = 3002;
    first.actors.push({ id: 1, name: light.name, server: 'Normal' });
    first.players = [light];
    first.bosses = [{ boss: 2, today: 93, historical: 92, percent: 92.4 }];
    first.events.push(
        { type: 'death', timestamp: 10, targetID: 1 },
        { type: 'resurrect', timestamp: 11, sourceID: 2, targetID: 1 },
        { type: 'death', timestamp: 15, targetID: 2 },
    );
    first.consumables = [{ type: 'cast', timestamp: 5, sourceID: 1, abilityGameID: 27869 }];
    const saved = await fixture(uploads.slice(2), { locked: false }).run(players);
    const json = data => JSON.parse(JSON.stringify(data));
    const sixth = fixture(uploads.slice(1, 6));
    const rotated = await sixth.run(players, json(saved));
    assert.deepEqual([...new Set(sixth.requested)], ['raid6', 'raid5', 'raid4', 'raid3', 'raid2']);
    assert.deepEqual(sixth.profiles, []);
    assert.deepEqual(rotated.reports.at(-1), json(saved.reports.at(-1)));
    const latest = fixture(uploads.slice(0, 5));
    const recap = await latest.run(players, json(rotated));
    assert.deepEqual([...new Set(latest.requested)], ['raid7', 'raid6', 'raid5', 'raid4', 'raid3']);
    assert.deepEqual(latest.profiles, []);
    assert.deepEqual(recap.reports.map(r => r.code), uploads.map(r => r.code));
    assert.deepEqual([recap.reportCount, recap.pulls, recap.kills], [7, 7, 7]);
    assert.deepEqual(recap.details.reportsPerPlayer, [{ name: 'Crew', count: 7 }]);
    assert.deepEqual(recap.details.interrupts, [{ name: 'Crew', count: 7 }]);
    assert.deepEqual(recap.firstDeaths, [{ name: light.name, count: 1 }]);
    assert.deepEqual(recap.details.receivedResurrections, [{ name: light.name, count: 1 }]);
    assert.deepEqual(json(await latest.run(players, json(recap))), json(recap));

    const directory = await mkdtemp(join(tmpdir(), 'raid-archive-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const snapshot = await publishForever({ guild, players, profiles: {}, raidRecap: recap }, {}, directory);
    const read = async file => JSON.parse(await readFile(join(directory, file)));
    assert.equal((await read(snapshot.reportIndexFile)).length, 7);
    assert.equal(snapshot.logs['pve-Light Shaft'].healer, 92.4);
    assert.equal((await read(snapshot.dashboardFile)).find(b => b.id === 2).healers[0].log, 92);
    const index = await read(snapshot.characterIndexFile);
    const profile = await read(index['PvE/Light Shaft']);
    assert.equal(profile.logHistory[0].reportCode, first.code);
    assert.deepEqual(profile.raidHistory[0].pulls[0].uses, ['Dark Rune']);
    assert.equal((await read(index['PvE/Crew'])).raidHistory.length, 7);

    const changed = await latest.run(roster(['Crew']), json(recap));
    assert.deepEqual(changed.firstDeaths, [{ name: 'Crew', count: 1 }]);
    assert.deepEqual(changed.details.receivedResurrections, []);
    assert.equal(changed.details.totalDeaths, 1);
    assert.ok(!latest.requested.includes(first.code));
});

test('an upload displaces older reports, but a removed, private or ineligible recent report is dropped', async () => {
    const uploads = range(7).reverse().map(n => ({
        ...raids[1], code: 'r' + n, startTime: n === 1 ? 90000 : n * 1000,
    }));
    const before = await fixture(uploads.slice(2)).run(members);
    const after = await fixture(uploads.slice(0, 5)).run(members, before);
    assert.deepEqual(after.uploadOrder, ['r7', 'r6', 'r5', 'r4', 'r3', 'r2', 'r1']);
    assert.equal(after.reports[0].code, 'r1', 'display order uses raid dates');
    const recent = [uploads[0], { ...uploads[1], visibility: 'private' }, { ...uploads[2], bosses: [] },
        uploads[3], uploads[5]];
    const api = fixture(recent);
    const revised = await api.run(members, after);
    assert.deepEqual(revised.uploadOrder, ['r7', 'r4', 'r2', 'r1']);
    assert.deepEqual([...new Set(api.requested)], ['r7', 'r5', 'r4', 'r2']);
    assert.equal(revised.pulls, 4);
    assert.equal((await fixture([]).run(members, revised)).reportCount, 0);
    assert.equal((await fixture(recent).run(members, { ...after, guild: 100 })).reportCount, 3);
    const filtered = await collectRaidRecap({ ...env, WARCRAFT_LOGS_ZONE_IDS: '3002' }, fixture(recent).fetch, members, after);
    assert.deepEqual(filtered.reports, []);
});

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

test('a new kill uses Today until its historical rankings arrive, even with older locked scores', async () => {
    const previous = await fixture(raids).run(members);
    const latest = { ...raids[1], code: 'new', startTime: 20000, bosses: [{ boss: 251084, today: 88, historical: null }] };
    const pending = fixture([latest, ...raids]);
    const recap = await pending.run(members, previous);
    const scores = guildRaidLogs(recap.reports, members, guild);
    assert.deepEqual(pending.profiles, []);
    assert.deepEqual(recap.reports[0].historicalBosses[0].healers, []);
    assert.deepEqual(scores.reports[0].bosses[0].healers, [{ name: light.name, realm: 'PvE', log: 88 }]);
    const history = scores.history.get('PvE/Light Shaft');
    assert.deepEqual(history.slice(0, -1), guildRaidLogs(previous.reports, members, guild).history.get('PvE/Light Shaft'));
    assert.equal(history.at(-1).cachedToday, true);
    assert.equal(history.at(-1).log, 88);
    assert.equal(scores.logs['pve-Light Shaft'].killedBosses, 3);
    assert.equal(scores.logs['pve-Light Shaft'].healer.toFixed(1), '79.5');
    assert.deepEqual(scores.logs['pve-Light Shaft'].bosses.find(b => b.bossId === 251084).provisional, { healer: true });
    assert.deepEqual(scores.dashboard[0].healers, [{ name: light.name, realm: 'PvE', log: 88, cachedToday: true }]);

    latest.bosses[0].historical = 65;
    const fresh = await fixture([latest, ...raids]).run(members, recap);
    const updated = guildRaidLogs(fresh.reports, members, guild);
    assert.deepEqual(updated.reports, scores.reports);
    const finalized = updated.history.get('PvE/Light Shaft');
    assert.deepEqual(finalized.map(entry => entry.log), [80, 70, 70, 65]);
    assert.ok(finalized.every(entry => !entry.cachedToday));
    assert.equal(updated.logs['pve-Light Shaft'].healer.toFixed(1), '73.8');
    assert.ok(updated.logs['pve-Light Shaft'].bosses.every(b => !b.provisional));
    assert.deepEqual(updated.dashboard[0].healers, [{ name: light.name, realm: 'PvE', log: 70 }]);

    // Even when the whole percentile stays the same, use the historical
    // fraction and retire the provisional marker.
    latest.bosses[0].historical = 88;
    latest.bosses[0].percent = 88.6;
    const matched = await fixture([latest, ...raids]).run(members, recap);
    const precise = guildRaidLogs(matched.reports, members, guild);
    assert.equal(precise.logs['pve-Light Shaft'].healer.toFixed(1), '79.7');
    assert.equal(precise.history.get('PvE/Light Shaft').at(-1).cachedToday, undefined);
    assert.equal(precise.dashboard[0].healers[0].cachedToday, undefined);
});

test('missing rankings fall back per player, role and kill, preserving historical zeros and ties', () => {
    const rank = (name, log) => ({ name, log, realm: 'Normal', region: 'EU' });
    const boss = (dps, tanks = [], healers = []) => ({ id: 1, name: 'Boss', difficulty: 3, dps, tanks, healers });
    const report = {
        code: 'partial', endTime: 1000, zoneId: 3001,
        bosses: [
            boss([rank('One', 95), rank('Two', 82), rank('Guest', 99)], [rank('Three', 73)]),
            boss([rank('One', 90)], [], [rank('Three', 85)]),
        ],
        historicalBosses: [
            boss([rank('ONE', 0), rank('Two', null), { ...rank('Two', 50), region: 'US' }]),
            boss([], [], [rank('Three', 61)]),
        ],
    };
    const players = roster(['One', 'Two', 'Three']);
    const first = guildRaidLogs([{ ...report, bosses: report.bosses.slice(0, 1) }], players, guild);
    assert.equal(first.logs['pve-One'].dps, 0);
    assert.equal(first.history.get('PvE/One')[0].cachedToday, undefined);
    assert.equal(first.logs['pve-Two'].dps, 82);
    assert.equal(first.history.get('PvE/Two')[0].cachedToday, true);
    assert.equal(first.history.size, 3);

    const partial = guildRaidLogs([report], players, guild);
    assert.equal(partial.history.get('PvE/One')[0].log, 90);
    assert.equal(partial.logs['pve-Three'].healer, 61);
    assert.equal(partial.logs['pve-Three'].tank, 73);
    assert.deepEqual(partial.logs['pve-Three'].bosses[0].provisional, { tank: true });
    assert.equal(partial.dashboard[0].tanks[0].cachedToday, true);

    report.historicalBosses[1].dps.push({ ...rank('Two', 82), percent: 82.4 });
    const tied = guildRaidLogs([report], players, guild);
    assert.equal(tied.logs['pve-Two'].dps, 82.4);
    assert.equal(tied.logs['pve-Two'].bosses[0].provisional, undefined);
    assert.equal(tied.history.get('PvE/Two')[0].cachedToday, undefined);
    assert.equal(tied.dashboard[0].dps.find(p => p.name === 'Two').cachedToday, undefined);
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
