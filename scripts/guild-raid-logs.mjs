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
    const historical = raidReports?.some(report => report.historicalBosses?.length);
    const scoreReports = [];
    const precise = new Map();
    function guildMembers(rankings, bossId, field) {
        const members = [];
        for (const ranking of rankings) {
            const player = findMember(ranking.name, ranking.realm, ranking.region);
            if (!player) continue;
            members.push({ name: player.name, realm: player.realm, log: ranking.log });
            if (field && Number.isFinite(ranking.percent) && ranking.percent <= 100 && Math.floor(ranking.percent) === ranking.log) {
                const key = `${player.realm}/${player.name}/${bossId}/${field}`;
                precise.set(key, Math.max(precise.get(key) ?? 0, ranking.percent));
            }
        }
        return members;
    }
    function guildBosses(bosses, historical = false) {
        return bosses.map(boss => {
            const result = { id: boss.id, difficulty: boss.difficulty };
            for (const [role, field] of Object.entries(roleFields)) {
                result[role] = guildMembers(boss[role], boss.id, historical && field);
            }
            return result;
        });
    }
    for (const report of raidReports ?? []) {
        if (!report.bosses) continue; // Cached recaps from before rankings were collected.
        const { code, title, endTime, zoneId } = report;
        const today = { code, title, endTime, zoneId, bosses: guildBosses(report.bosses) };
        reports.push(today);
        const bosses = historical ? report.historicalBosses : report.bosses;
        if (!bosses) continue;
        scoreReports.push(historical ? { ...today, bosses: guildBosses(bosses, true) } : today);
        if (!zoneMap.has(zoneId)) zoneMap.set(zoneId, { id: zoneId, name: report.zoneName || 'Unspecified raid', bosses: new Map() });
        for (const boss of bosses) zoneMap.get(zoneId).bosses.set(boss.id, { id: boss.id, name: boss.name });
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
            if (!historical) entry.cachedToday = true;
            const field = roleFields[entry.role];
            if (!best.has(entry.bossId)) best.set(entry.bossId, { bossId: entry.bossId, difficulty: entry.difficulty });
            const boss = best.get(entry.bossId);
            boss[field] = Math.max(boss[field] ?? 0, entry.log);
        }
        const bosses = [...best.values()];
        const summary = { bosses, killedBosses: bosses.length, difficulty: entries[0].difficulty };
        for (const field of Object.values(roleFields)) {
            const scores = bosses.filter(boss => boss[field] !== undefined).map(boss => {
                const percent = precise.get(`${player.realm}/${player.name}/${boss.bossId}/${field}`);
                return Math.floor(percent) === boss[field] ? percent : boss[field];
            });
            if (scores.length) summary[field] = scores.reduce((sum, score) => sum + score, 0) / scores.length;
        }
        logs[`${player.realm.toLowerCase().replaceAll(' ', '-')}-${player.name}`] = summary;
    }
    return { reports, logs, zones, history, dashboard };
}
