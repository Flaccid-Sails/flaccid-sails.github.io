import { guildMemberLookup } from './guild-raid-logs.mjs';
import { saveEncounters, summarizeSavedRaids } from './raid-recap.mjs';
import { collectConsumables } from './raid-consumables.mjs';
import { profilePercentiles } from './warcraft-logs-percentiles.mjs';
import { isQuotaError, WarcraftLogsQuotaError } from './warcraft-logs-quota.mjs';

const host = 'https://forever.warcraftlogs.com';
const normalRaidDifficulty = 3;
const recentLimit = 5;
const reportList = `query RaidReports($guild: Int!) {
    reportData { reports(guildID: $guild, limit: ${recentLimit}) {
        data { code visibility startTime endTime zone { id name } }
    }}
}`;
const reportFights = `query RaidFights($code: String!) {
    reportData { report(code: $code) {
        title revision segments region { compactName }
        masterData { actors(type: "Player") { id name server } abilities { gameID name } }
        fights { id encounterID name difficulty startTime endTime inProgress kill bossPercentage friendlyPlayers }
    }}
}`;
const reportEvents = `query RaidEvents($code: String!, $fights: [Int]!, $start: Float, $end: Float!, $filter: String!) {
    reportData { report(code: $code) {
        events(dataType: All, filterExpression: $filter, fightIDs: $fights, startTime: $start, endTime: $end, limit: 1000) {
            data nextPageTimestamp
        }
    }}
}`;

const reportRankings = `query RaidRankings($code: String!, $kills: [Int]!) {
    reportData { report(code: $code) {
        damage: rankings(fightIDs: $kills, playerMetric: dps, compare: Rankings, timeframe: Today)
        healing: rankings(fightIDs: $kills, playerMetric: hps, compare: Rankings, timeframe: Today)
        historicalDamage: rankings(fightIDs: $kills, playerMetric: dps, compare: Rankings, timeframe: Historical)
        historicalHealing: rankings(fightIDs: $kills, playerMetric: hps, compare: Rankings, timeframe: Historical)
    }}
}`;

function rankedBosses(kills, damageRanks, healingRanks, onRank) {
    if (!Array.isArray(damageRanks?.data) || !Array.isArray(healingRanks?.data))
        throw new Error('Warcraft Logs returned invalid report rankings.');
    const damage = new Map(damageRanks.data.map(row => [row.fightID, row]));
    const healing = new Map(healingRanks.data.map(row => [row.fightID, row]));
    function characters(row, role) {
        return (row?.roles?.[role]?.characters ?? [])
            .filter(c => c.name && c.server?.name && c.server.region &&
                Number.isFinite(c.rankPercent) && c.rankPercent >= 0 && c.rankPercent <= 100)
            .map(c => {
                const rank = { name: c.name, realm: c.server.name, region: c.server.region, log: c.rankPercent };
                onRank?.(row, role, c, rank);
                return rank;
            });
    }
    return kills.map(fight => ({
        id: fight.encounterID, name: fight.name, difficulty: fight.difficulty,
        dps: characters(damage.get(fight.id), 'dps'), tanks: characters(damage.get(fight.id), 'tanks'),
        healers: characters(healing.get(fight.id), 'healers'),
    }));
}

const encounterEvents = 'type = "death" or type = "interrupt" or type = "dispel" or type = "resurrect"';

function olderReports(previous, recent, zoneIds) {
    // A short page covers the entire guild list. On a full page, a missing
    // report below the last overlap may simply have been displaced. Use the
    // API order, since uploads can arrive out of raid-date order.
    if (!previous?.reports?.length || recent.length < recentLimit) return [];
    const listed = new Set(recent.map(report => report.code));
    const saved = new Map(previous.reports.map(report => [report.code, report]));
    const before = previous.uploadOrder ?? [...saved.keys()];
    const lastOverlap = before.findLastIndex(code => listed.has(code));
    return before.slice(lastOverlap + 1).map(code => saved.get(code))
        .filter(report => report && (!zoneIds.size || zoneIds.has(report.zoneId)));
}

async function requestJson(fetch, url, init) {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (response.status === 429) throw new WarcraftLogsQuotaError();
    if (!response.ok) {
        if (isQuotaError(await response.text())) throw new WarcraftLogsQuotaError();
        throw new Error('Warcraft Logs request failed.');
    }
    const payload = await response.json();
    if (payload.errors?.some(isQuotaError) || isQuotaError(payload.error) || isQuotaError(payload))
        throw new WarcraftLogsQuotaError();
    return payload;
}

export async function collectRaidRecap(environment, fetch = globalThis.fetch, players = [], previous, onProgress = console.log,
    profileProgress) {
    const guild = Number(environment.WARCRAFT_LOGS_GUILD_ID);
    const id = environment.WARCRAFT_LOGS_CLIENT_ID;
    const secret = environment.WARCRAFT_LOGS_CLIENT_SECRET;
    if (!guild || !id || !secret) return undefined;
    if (!Number.isInteger(guild) || guild < 1) throw new Error('Invalid Warcraft Logs guild ID.');
    const configuredZones = environment.WARCRAFT_LOGS_ZONE_IDS?.trim();
    const zoneIds = new Set(configuredZones ? configuredZones.split(',').map(Number) : []);
    if ([...zoneIds].some(id => !Number.isSafeInteger(id) || id < 1))
        throw new Error('Invalid Warcraft Logs zone IDs.');
    const { access_token: token } = await requestJson(fetch, 'https://www.warcraftlogs.com/oauth/token', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64') },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    if (!token) throw new Error('Warcraft Logs did not return a token.');

    async function graphql(query, variables, field = 'reportData') {
        const payload = await requestJson(fetch, host + '/api/v2/client', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, variables }),
        });
        // A hidden character can fail independently of the rest of a batch.
        if (!payload.data?.[field] || (payload.errors?.length && field !== 'characterData'))
            throw new Error('Warcraft Logs query failed.');
        return payload.data[field];
    }

    const { reports } = await graphql(reportList, { guild });
    const recent = reports.data.slice(0, recentLimit);
    const publicReports = new Map(recent.filter(({ visibility, zone }) =>
        visibility === 'public' && (!zoneIds.size || zoneIds.has(zone?.id))).map(report => [report.code, report]));
    const region = environment.BLIZZARD_REGION ?? 'eu';
    const findMember = guildMemberLookup(players, region);
    const saved = previous?.guild === guild ? previous : undefined;
    const savedReports = (saved?.reports ?? []).filter(report => publicReports.has(report.code));
    const percentiles = profilePercentiles(savedReports, findMember, profileProgress);
    const collected = [];
    const consumableInputs = [];
    for (const [code, { startTime, endTime, zone }] of publicReports) {
        const { report } = await graphql(reportFights, { code });
        if (!report) throw new Error('Warcraft Logs report became unavailable.');
        const fights = report.fights.filter(fight => fight.encounterID > 0 && fight.difficulty === normalRaidDifficulty && !fight.inProgress &&
            typeof fight.kill === 'boolean' && fight.endTime > fight.startTime).sort((a, b) => a.startTime - b.startTime);
        if (!fights.length) continue;
        const kills = fights.filter(fight => fight.kill);
        const actors = new Map(report.masterData.actors.map(actor => {
            const member = findMember(actor.name, actor.server, report.region?.compactName);
            return [actor.id, { ...actor, name: member?.name ?? actor.name,
                memberKey: member && `${member.realm}/${member.name}` }];
        }));
        const pulls = fights.map(fight => ({
            id: fight.id, encounterId: fight.encounterID, name: fight.name,
            kill: fight.kill, bossPercentage: fight.bossPercentage, difficulty: fight.difficulty,
            duration: fight.endTime - fight.startTime,
            players: (fight.friendlyPlayers ?? []).map(id => actors.get(id)).filter(Boolean),
            deaths: [], utility: [],
        }));
        consumableInputs.push({ code, actors, fights, revision: report.revision, segments: report.segments,
            abilities: report.masterData.abilities, encounters: pulls });
        const end = Math.max(...fights.map(fight => fight.endTime));
        let start = Math.min(...fights.map(fight => fight.startTime));
        const seenEvents = new Set();
        while (start <= end) {
            const { report: page } = await graphql(reportEvents, {
                code, fights: fights.map(fight => fight.id), start, end, filter: encounterEvents,
            });
            if (!Array.isArray(page?.events?.data)) throw new Error('Warcraft Logs returned invalid encounter events.');
            for (const event of page.events.data) {
                const actorId = event.type === 'death' ? event.targetID : event.sourceID;
                const actor = actors.get(actorId);
                if (!actor) continue;
                const pullIndex = fights.findIndex(fight => event.timestamp >= fight.startTime && event.timestamp <= fight.endTime &&
                    fight.friendlyPlayers?.includes(actorId));
                if (pullIndex < 0) continue;
                const pull = pulls[pullIndex];
                const key = JSON.stringify([pull.id, event.type, event.timestamp, event.sourceID, event.targetID,
                event.abilityGameID, event.extraAbilityGameID]);
                if (seenEvents.has(key)) continue;
                seenEvents.add(key);
                if (event.type === 'death') {
                    pull.deaths.push({ ...actor, timestamp: event.timestamp });
                } else {
                    const target = pull.players.find(player => player.id === event.targetID);
                    pull.utility.push({ type: event.type, source: actor, target });
                }
            }
            const next = page.events.nextPageTimestamp;
            if (next == null) break;
            if (!Number.isFinite(next) || next <= start) throw new Error('Warcraft Logs event pagination did not advance.');
            start = next;
        }
        let bosses = [], historicalBosses = [];
        if (kills.length) {
            const { report: ranks } = await graphql(reportRankings, { code, kills: kills.map(fight => fight.id) });
            bosses = rankedBosses(kills, ranks.damage, ranks.healing);
            historicalBosses = rankedBosses(kills, ranks.historicalDamage, ranks.historicalHealing,
                (row, role, character, rank) => percentiles.add(code, zone?.id, row, role, character, rank));
        }
        collected.push({
            code, title: report.title || zone?.name || 'Raid report', startTime,
            endTime: endTime || startTime + end, zoneId: zone?.id ?? 0, zoneName: zone?.name, bosses, historicalBosses,
            pulls: pulls.length, kills: kills.length, encounters: saveEncounters(pulls, report.region?.compactName),
        });
    }
    await percentiles.resolve(graphql, onProgress);
    const consumables = await collectConsumables(consumableInputs, savedReports, graphql);
    for (const report of collected) {
        if (consumables.has(report.code)) report.consumables = consumables.get(report.code);
    }
    const raidReports = [...collected, ...olderReports(saved, recent, zoneIds)];
    const uploadOrder = raidReports.map(report => report.code);
    raidReports.sort((a, b) => b.startTime - a.startTime || a.code.localeCompare(b.code));
    return { ...summarizeSavedRaids(raidReports, findMember, region, saved?.closestWipe), guild, uploadOrder, reports: raidReports };
}
