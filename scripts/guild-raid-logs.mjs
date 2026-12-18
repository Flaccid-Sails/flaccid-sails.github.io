import { collectPlayerLogHistory } from '../site/src/utils/log-progress.ts';
import { summarizeReports } from './report-summary.mjs';

const roleFields = { dps: 'dps', tanks: 'tank', healers: 'healer' };

export function guildMemberLookup(players, region) {
    const guildRegion = region?.toLowerCase();
    const roster = new Map(players.map(player => [player.name.normalize('NFC').toLowerCase(), player]));
    return (name, server, playerRegion) => {
        if (!server || !playerRegion || playerRegion.toLowerCase() !== guildRegion) return;
        const player = roster.get(name?.normalize('NFC').toLowerCase());
        const realm = server.toLowerCase() === 'normal' ? 'pve' : server.toLowerCase();
        if (player?.realm.toLowerCase() === realm) return player;
    };
}

export function guildRaidLogs(raidReports, players, guild) {
    const findMember = guildMemberLookup(players, guild?.region);
    const zoneMap = new Map();
    const reports = [];
    const scoreReports = [];
    const historicalBest = new Map();
    function guildMembers(rankings = [], bossId, field) {
        const members = [];
        for (const ranking of rankings) {
            if (!Number.isFinite(ranking.log) || ranking.log < 0 || ranking.log > 100) continue;
            const player = findMember(ranking.name, ranking.realm, ranking.region);
            if (!player) continue;
            members.push({ name: player.name, realm: player.realm, log: ranking.log });
            if (field) {
                const key = `${player.realm}/${player.name}/${bossId}/${field}`;
                const score = Number.isFinite(ranking.percent) && ranking.percent <= 100 && Math.floor(ranking.percent) === ranking.log
                    ? ranking.percent : ranking.log;
                historicalBest.set(key, Math.max(historicalBest.get(key) ?? 0, score));
            }
        }
        return members;
    }
    for (const report of raidReports ?? []) {
        if (!report.bosses) continue; // Cached recaps from before rankings were collected.
        const { code, title, endTime, zoneId } = report;
        const today = { code, title, endTime, zoneId, bosses: [] };
        const scores = { ...today, bosses: [] };
        reports.push(today);
        scoreReports.push(scores);
        if (!zoneMap.has(zoneId)) zoneMap.set(zoneId, { id: zoneId, name: report.zoneName || 'Unspecified raid', bosses: new Map() });
        for (const [index, boss] of report.bosses.entries()) {
            const { id, name, difficulty } = boss;
            zoneMap.get(zoneId).bosses.set(id, { id, name });
            // Both lists follow the same kills, including when WCL has only
            // published some of the historical rankings for a new kill.
            const candidate = report.historicalBosses?.[index];
            const historical = candidate?.id === id && candidate?.difficulty === difficulty ? candidate : undefined;
            const current = { id, difficulty };
            const scored = { id, difficulty };
            for (const [role, field] of Object.entries(roleFields)) {
                current[role] = guildMembers(boss[role], id);
                const ranked = guildMembers(historical?.[role], id, field);
                const known = new Set(ranked.map(player => player.name));
                for (const player of current[role]) {
                    if (!known.has(player.name)) ranked.push({ ...player, cachedToday: true });
                }
                scored[role] = ranked;
            }
            today.bosses.push(current);
            scores.bosses.push(scored);
        }
    }
    const zones = [...zoneMap.values()].map(zone => ({ ...zone, bosses: [...zone.bosses.values()] }));
    const dashboard = summarizeReports(scoreReports, zones);
    const history = collectPlayerLogHistory(scoreReports);
    const logs = {};
    for (const player of players) {
        const entries = history.get(`${player.realm}/${player.name}`);
        if (!entries?.length) continue;
        const best = new Map();
        for (const entry of entries) {
            const field = roleFields[entry.role];
            if (!best.has(entry.bossId)) best.set(entry.bossId, { bossId: entry.bossId, difficulty: entry.difficulty });
            const boss = best.get(entry.bossId);
            boss[field] = Math.max(boss[field] ?? 0, entry.log);
        }
        const bosses = [...best.values()];
        const summary = { bosses, killedBosses: bosses.length, difficulty: entries[0].difficulty };
        for (const field of Object.values(roleFields)) {
            const scores = bosses.filter(boss => boss[field] !== undefined).map(boss => {
                const historical = historicalBest.get(`${player.realm}/${player.name}/${boss.bossId}/${field}`);
                // A tied historical score wins and keeps its profile precision.
                if (historical === boss[field] || Math.floor(historical) === boss[field]) return historical;
                (boss.provisional ??= {})[field] = true;
                return boss[field];
            });
            if (scores.length) summary[field] = scores.reduce((sum, score) => sum + score, 0) / scores.length;
        }
        logs[`${player.realm.toLowerCase().replaceAll(' ', '-')}-${player.name}`] = summary;
    }
    return { reports, logs, zones, history, dashboard };
}
