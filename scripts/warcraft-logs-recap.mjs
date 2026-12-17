import { guildMemberLookup } from './guild-raid-logs.mjs';
import { summarizeRaidRecap } from './raid-recap.mjs';
import { profilePercentiles } from './warcraft-logs-percentiles.mjs';
import { raidBudget, usageFields } from './warcraft-logs-quota.mjs';

const host = 'https://forever.warcraftlogs.com';
const normalRaidDifficulty = 3;
const reportList = `query RaidReports($guild: Int!) {
    ${usageFields}
    reportData { reports(guildID: $guild, limit: 5) {
        data { code visibility startTime endTime zone { id name } }
    }}
}`;
const reportFights = `query RaidFights($code: String!) {
    ${usageFields}
    reportData { report(code: $code) {
        title region { compactName }
        masterData { actors(type: "Player") { id name server } }
        fights { id encounterID name difficulty startTime endTime inProgress kill bossPercentage friendlyPlayers }
    }}
}`;
const reportEvents = `query RaidEvents($code: String!, $fights: [Int]!, $start: Float, $end: Float!, $filter: String!) {
    ${usageFields}
    reportData { report(code: $code) {
        events(dataType: All, filterExpression: $filter, fightIDs: $fights, startTime: $start, endTime: $end, limit: 1000) {
            data nextPageTimestamp
        }
    }}
}`;

const reportRankings = `query RaidRankings($code: String!, $kills: [Int]!) {
    ${usageFields}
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

async function requestJson(fetch, url, init) {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error('Warcraft Logs request failed.');
    return response.json();
}

export async function collectRaidRecap(environment, fetch = globalThis.fetch, players = [], previous, onProgress = console.log) {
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

    const budget = raidBudget();
    function requireBudget(points, database = 0) {
        if (budget.canSpend(points, database)) return;
        onProgress(`Warcraft Logs paused to preserve quota. ${budget.summary}`);
        throw new Error('Warcraft Logs collection budget reached.');
    }

    async function graphql(query, variables, field = 'reportData') {
        requireBudget(1);
        const payload = await requestJson(fetch, host + '/api/v2/client', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, variables }),
        });
        budget.record(payload.data?.rateLimitData);
        // A hidden character can fail independently of the rest of a batch.
        if (!payload.data?.[field] || (payload.errors?.length && field !== 'characterData'))
            throw new Error('Warcraft Logs query failed.');
        return payload.data[field];
    }

    const { reports } = await graphql(reportList, { guild });
    const publicReports = new Map(reports.data.filter(({ visibility, zone }) =>
        visibility === 'public' && (!zoneIds.size || zoneIds.has(zone?.id))).map(report => [report.code, report]));
    const findMember = guildMemberLookup(players, environment.BLIZZARD_REGION ?? 'eu');
    const percentiles = profilePercentiles(previous?.guild === guild ? previous.reports : [], findMember);
    const collected = [];
    for (const [code, { startTime, endTime, zone }] of publicReports) {
        const { report } = await graphql(reportFights, { code });
        if (!report) throw new Error('Warcraft Logs report became unavailable.');
        const fights = report.fights.filter(fight => fight.encounterID > 0 && fight.difficulty === normalRaidDifficulty && !fight.inProgress &&
            typeof fight.kill === 'boolean' && fight.endTime > fight.startTime).sort((a, b) => a.startTime - b.startTime);
        if (!fights.length) continue;
        const kills = fights.filter(fight => fight.kill);
        // Reserve room for four ranking fields before paging through events.
        const rankingPoints = kills.length ? 4 * (1 + 2 * kills.length) : 0;
        const rankingDatabasePoints = kills.length ? 12 : 0;
        const actors = new Map(report.masterData.actors.map(actor => {
            const member = findMember(actor.name, actor.server, report.region?.compactName);
            return [actor.id, { ...actor, name: member?.name ?? actor.name, guildMember: Boolean(member) }];
        }));
        const pulls = fights.map(fight => ({
            id: fight.id, encounterId: fight.encounterID, name: fight.name,
            kill: fight.kill, bossPercentage: fight.bossPercentage, difficulty: fight.difficulty,
            duration: fight.endTime - fight.startTime,
            players: (fight.friendlyPlayers ?? []).map(id => actors.get(id)).filter(Boolean),
            deaths: [], utility: [],
        }));
        const end = Math.max(...fights.map(fight => fight.endTime));
        let start = Math.min(...fights.map(fight => fight.startTime));
        const seenEvents = new Set();
        while (start <= end) {
            requireBudget(rankingPoints + 1, rankingDatabasePoints);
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
            requireBudget(rankingPoints, rankingDatabasePoints);
            const { report: ranks } = await graphql(reportRankings, { code, kills: kills.map(fight => fight.id) });
            bosses = rankedBosses(kills, ranks.damage, ranks.healing);
            historicalBosses = rankedBosses(kills, ranks.historicalDamage, ranks.historicalHealing,
                (row, role, character, rank) => percentiles.add(code, zone?.id, row, role, character, rank));
        }
        collected.push({ code, title: report.title || zone?.name || 'Raid report', startTime,
            endTime: endTime || startTime + end, zoneId: zone?.id ?? 0, zoneName: zone?.name, pulls, bosses, historicalBosses });
    }
    await percentiles.resolve(graphql, budget, onProgress);
    onProgress(`Warcraft Logs: ${budget.summary}`);
    const raidReports = collected.map(({ pulls, ...report }) => ({
        ...report, pulls: pulls.length, kills: pulls.filter(pull => pull.kill).length,
    })).sort((a, b) => b.startTime - a.startTime || a.code.localeCompare(b.code));
    return { ...summarizeRaidRecap(collected, actor => actor.guildMember), guild, reports: raidReports };
}
