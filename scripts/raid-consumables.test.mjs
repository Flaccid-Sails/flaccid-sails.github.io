import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectConsumables } from './raid-consumables.mjs';
import { consumableInfo } from '../site/src/components/LogProgress/consumables.ts';
import { raidHistory, raidStats, raidStandings, coverage, elixirStats, buffsUrl } from '../site/src/utils/raid-history.ts';
import { publishForever } from './refresh-forever.mjs';
import { collectRaidRecap } from './warcraft-logs-recap.mjs';
import { WarcraftLogsQuotaError } from './warcraft-logs-quota.mjs';

const player = { name: 'Sailor', realm: 'PvE' };
const member = { id: 1, memberKey: 'PvE/Sailor' };
const guest = { id: 2 };
function input(code) {
    return {
        code, revision: 1, segments: 2, actors: new Map([[1, member], [2, guest]]),
        abilities: [{ gameID: 1251932, name: 'Major Spellblasting Potion' }, { gameID: 11730, name: 'Create Healthstone' }],
        fights: [1, 2, 3].map(id => ({
            id, encounterID: 12, name: 'Boss', kill: id === 3, startTime: id * 100, endTime: id * 100 + 50,
            friendlyPlayers: [1, 2],
        })),
        encounters: [{ deaths: [member, guest], utility: [
            { type: 'interrupt', source: member }, { type: 'dispel', source: guest },
            { type: 'resurrect', source: member, target: member },
        ] }, { deaths: [], utility: [] }, { deaths: [], utility: [] }],
    };
}
const cast = (timestamp, abilityGameID, sourceID = 1) => ({ type: 'cast', sourceID, timestamp, abilityGameID });
const info = (timestamp, auras) => ({ type: 'combatantinfo', sourceID: 1, timestamp, auras });
const page = (data, nextPageTimestamp = null) => ({ events: { data, nextPageTimestamp } });
const report = (code, consumables, startTime = 5000) => ({ code, consumables, title: 'Raid ' + code, startTime });

test('raid consumables link to Forever items or search by name for ambiguous and unknown effects', () => {
    const wowhead = 'https://www.wowhead.com/forever/';
    assert.deepEqual(consumableInfo('Elixir of Greater Strength'), {
        href: wowhead + 'item=9206', icon: 'consumables/inv_potion_59',
    });
    assert.equal(consumableInfo('Major Frenzy Potion').href, wowhead + 'item=250943');
    assert.equal(consumableInfo('First Aid').href, wowhead + 'item=14530');
    assert.equal(consumableInfo('Well Fed').href, wowhead + 'search?q=Well%20Fed');
    assert.equal(consumableInfo('Potion A & B').href, wowhead + 'search?q=Potion%20A%20%26%20B');
});

test('consumable snapshots, in-combat uses and utility remain separate for wipes and kills', async () => {
    const calls = [];
    const result = await collectConsumables([input('a'), input('b')], [], async (query, variables) => {
        calls.push(variables);
        assert.match(query, /limit: 10000/);
        assert.match(variables.filter0, /combatantinfo/);
        assert.match(variables.filter0, /1251932/);
        assert.doesNotMatch(variables.filter0, /11730/);
        if (calls.length === 2) return { r0: page([
            cast(115, 17531), cast(129, 17531), cast(133, 1251932), cast(134, 11730),
            info(200, [{ ability: 21564, name: 'Prayer of Fortitude' }]), cast(210, 17628),
            info(300, []), cast(315, 11732), cast(316, 11732, 2), cast(370, 17531),
        ]) };
        return {
            r0: page([
                info(100, [{ ability: 17629 }, { ability: 17538 }, { ability: 17538 },
                    { ability: 1249520, name: 'Well Fed' }, { ability: 1243969, name: 'Well Fed XP Boost' }]),
                cast(115, 17531), { ...cast(120, 17531), type: 'heal' }, { ...cast(125, 17531), fight: 2 },
            ], 115),
            r1: page([info(100, [{ ability: 99999, name: 'Flask of Natural Swiftness' }]), info(201, [null])]),
        };
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map(c => [c.code0, c.code1, c.start0]), [['a', 'b', 100], ['a', undefined, 115]]);
    const reports = [report('a', result.get('a')), report('b', result.get('b'), 8000)];
    const nights = raidHistory(reports, [player]).get(member.memberKey);
    assert.deepEqual(nights.map(n => n.reportCode), ['b', 'a']);
    const [first, second, third] = nights[1].pulls;
    assert.equal(first.startTime, 5100);
    assert.equal(first.deaths, 1);
    assert.equal(first.interrupts, 1);
    assert.equal(first.resurrections, undefined);
    assert.equal(first.dispels, undefined);
    assert.equal(first.flask, 'Flask of Chromatic Resistance');
    assert.deepEqual(first.buffs, ['Elixir of the Mongoose', 'Well Fed']);
    assert.deepEqual(first.uses, ['Major Mana Potion', 'Major Mana Potion', 'Major Spellblasting Potion']);
    assert.equal(second.flask, null);
    assert.deepEqual(second.uses, ['Flask of Supreme Power']);
    assert.equal(third.flask, undefined);
    assert.deepEqual(third.uses, ['Major Healthstone']);
    assert.deepEqual(raidStats(nights[1].pulls), { flasked: 1, missed: 1, known: 2, fed: 1, total: 5, kills: 1 });
    const [row] = raidStandings(reports, [player]);
    assert.deepEqual([row.peak, row.best.reportCode, row.best.fightId, row.known, row.flasked], [3, 'a', 1, 3, 2]);
    assert.equal(coverage(row.flasked, row.known), '67%');
    assert.equal(coverage(0, 0), '-');
    assert.equal(raidHistory(reports, []).size, 0);
    assert.deepEqual(Object.keys(result.get('a').pulls[0].players), [member.memberKey]);
});

test('elixirs omitted from the pull snapshot can be confirmed by their first buff event without counting extra drinks', async () => {
    const cleric = 1250926, mageblood = 1250948;
    const job = input('hyjal');
    job.abilities.push({ gameID: cleric, name: "Greater Cleric's Elixir" }, { gameID: mageblood, name: 'Greater Mageblood Elixir' });
    const buff = (timestamp, type, abilityGameID, targetID = 1) => ({ timestamp, type, abilityGameID, targetID, sourceID: 2 });
    const result = await collectConsumables([job], [], async (_, variables) => {
        assert.match(variables.filter0, /removebuff/);
        return { r0: page([
            info(100, [{ ability: 17627 }, { ability: 1249927, name: 'Well Fed' }]),
            buff(125, 'removebuff', mageblood), buff(128, 'removebuff', cleric), buff(129, 'removebuff', cleric),
            info(200, [{ ability: 17627 }]), buff(210, 'applybuff', mageblood), buff(215, 'removebuff', mageblood),
            cast(220, cleric), buff(230, 'removebuff', cleric),
            info(300, [{ ability: cleric }]), buff(305, 'refreshbuff', cleric), buff(315, 'removebuff', mageblood, 2),
            buff(316, 'refreshbuff', 17538),
        ]) };
    });
    const reports = [report('hyjal', result.get('hyjal'))];
    const [night] = raidHistory(reports, [player]).get(member.memberKey);
    const { pulls } = night;
    assert.equal(buffsUrl(night), 'https://forever.warcraftlogs.com/reports/hyjal?type=auras&boss=-2&difficulty=0&source=1');
    assert.equal(buffsUrl(night, 2), 'https://forever.warcraftlogs.com/reports/hyjal?type=auras&fight=2&source=1');
    assert.deepEqual(pulls[0].buffs, ['Well Fed', 'Greater Mageblood Elixir', "Greater Cleric's Elixir"]);
    assert.deepEqual(pulls[0].uses, []);
    assert.deepEqual(pulls[1].buffs, []);
    assert.deepEqual(pulls[1].elixirUptime, { 'Greater Mageblood Elixir': 5 });
    assert.deepEqual(pulls[1].uses, ["Greater Cleric's Elixir"]);
    assert.deepEqual(pulls[2].buffs, ["Greater Cleric's Elixir", 'Elixir of the Mongoose']);
    assert.deepEqual(elixirStats(pulls), [
        { name: "Greater Cleric's Elixir", active: 2, uptime: 78 },
        { name: 'Greater Mageblood Elixir', active: 2, uptime: 30 },
        { name: 'Elixir of the Mongoose', active: 1, uptime: 50 },
    ]);
    const [row] = raidStandings(reports, [player]);
    assert.deepEqual([row.total, row.elixirs, row.flasked, row.missed], [1, 3, 2, 1]);
});

test('elixir uptime merges overlaps, counts gaps and refreshes once and stops at each pull boundary', async () => {
    const job = input('overlap');
    job.abilities.push(...[16591, 16593].map(gameID => ({ gameID, name: 'Noggenfogger Elixir' })));
    const buff = (timestamp, type, abilityGameID) => ({ timestamp, type, abilityGameID, targetID: 1 });
    const result = await collectConsumables([job], [], async () => ({ r0: page([
        info(100, [{ ability: 16591 }]), buff(115, 'applybuff', 16593), buff(120, 'removebuff', 16591),
        buff(118, 'refreshbuff', 16593), buff(130, 'removebuff', 16593), buff(140, 'applybuff', 16593),
        buff(140, 'applybuff', 16593), buff(212, 'applybuff', 16591), buff(219, 'refreshbuff', 16591),
        cast(320, 16591),
    ]) }));
    const reports = [report('overlap', result.get('overlap'))];
    const [{ pulls }] = raidHistory(reports, [player]).get(member.memberKey);
    assert.deepEqual(pulls.map(p => p.elixirUptime?.['Noggenfogger Elixir']), [40, 38, undefined]);
    assert.deepEqual(elixirStats(pulls), [{ name: 'Noggenfogger Elixir', active: 2, uptime: 78 }]);
    assert.equal(raidStandings(reports, [player])[0].elixirs, 2);
});

test('four reports take two batches, unchanged reports take none and only changed reports refresh', async () => {
    const inputs = ['a', 'b', 'c', 'd'].map(input);
    inputs[0].actors.set(2, { ...guest, memberKey: 'PvE/Second' });
    inputs[0].abilities.push({ gameID: 1250948, name: 'Greater Mageblood Elixir' });
    const calls = [];
    const request = async (_, { code0, code1 }) => {
        calls.push([code0, code1]);
        return { r0: page([]), r1: page([]) };
    };
    const first = await collectConsumables(inputs, [], request);
    assert.deepEqual(calls, [['a', 'b'], ['c', 'd']]);
    const previous = JSON.parse(JSON.stringify([...first].map(([code, value]) => report(code, value))));
    inputs[0].actors = new Map([...inputs[0].actors].reverse());
    inputs[0].abilities.reverse();
    inputs[0].fights[0].friendlyPlayers.reverse();
    const guestsOnly = input('guests');
    for (const fight of guestsOnly.fights) fight.friendlyPlayers = [2];
    const reused = await collectConsumables([...inputs, guestsOnly], previous, request);
    assert.deepEqual(reused, first);
    assert.equal(calls.length, 2);
    inputs[1].revision++;
    inputs[2].segments++;
    inputs[3].actors.set(2, { ...guest, memberKey: 'PvE/Joined' });
    await collectConsumables(inputs, previous, request);
    assert.deepEqual(calls.slice(2), [['b', 'c'], ['d', undefined]]);
    await assert.rejects(collectConsumables([inputs[0]], [], async () => ({ r0: page([], 100) })), /did not advance/);
    await assert.rejects(collectConsumables([inputs[0]], [], async () => ({})), /invalid consumable/);
});

test('an unranked player gets per-report history, which clears if the report is removed from the recap', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'raid-history-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const first = await collectConsumables([input('a')], [], async () => ({ r0: page([cast(120, 27869)]) }));
    const data = { players: [player], guild: { region: 'eu' }, profiles: {}, raidRecap: { reports: [report('a', first.get('a'))] } };
    const read = async file => JSON.parse(await readFile(join(directory, file)));
    const snapshot = await publishForever(data, {}, directory);
    const profile = await read((await read(snapshot.characterIndexFile))[member.memberKey]);
    assert.equal(snapshot.players[0].hasRaidHistory, true);
    assert.deepEqual(profile.logHistory, []);
    assert.deepEqual(profile.raidHistory[0].pulls[0].uses, ['Dark Rune']);
    const next = await publishForever({ ...data, players: snapshot.players, profiles: { [member.memberKey]: profile },
        raidRecap: { reports: [] } }, {}, directory);
    assert.equal(next.players[0].hasRaidHistory, undefined);
    assert.equal((await read((await read(next.characterIndexFile))[member.memberKey])).raidHistory, undefined);
});

test('a quota failure during consumable collection aborts the recap, even with partial data', async () => {
    const env = { WARCRAFT_LOGS_GUILD_ID: 1, WARCRAFT_LOGS_CLIENT_ID: 'test', WARCRAFT_LOGS_CLIENT_SECRET: 'test' };
    const fetch = async (url, init) => {
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture' });
        const { query } = JSON.parse(init.body);
        const success = reportData => Response.json({ data: { reportData } });
        if (query.includes('query RaidReports')) return success({ reports: { data: [{ code: 'a', visibility: 'public' }] } });
        if (query.includes('query RaidFights')) return success({ report: {
            region: { compactName: 'EU' }, masterData: { actors: [{ id: 1, name: player.name, server: 'Normal' }] },
            fights: [{ ...input('a').fights[0], difficulty: 3 }],
        } });
        if (query.includes('query RaidEvents')) return success({ report: page([]) });
        assert.match(query, /query RaidConsumables/);
        return Response.json({ data: { reportData: { r0: page([]) } }, errors: [{ extensions: { code: 'RATE_LIMITED' } }] });
    };
    await assert.rejects(collectRaidRecap(env, fetch, [player]), WarcraftLogsQuotaError);
});
