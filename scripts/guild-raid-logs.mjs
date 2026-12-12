import { collectPlayerLogHistory } from '../site/src/utils/log-progress.ts';
import { summarizeReports } from './report-summary.mjs';

const roleFields = { dps: 'dps', tanks: 'tank', healers: 'healer' };

export function guildRaidLogs(raidReports, players, guild) {
    const roster = new Map(players.map(player => [player.name.normalize('NFC').toLowerCase(), player]));
    const zoneMap = new Map();
    const reports = [];
    function guildMembers(rankings) {
        const members = [];
        for (const ranking of rankings) {
            const player = roster.get(ranking.name.normalize('NFC').toLowerCase());
            const realm = ranking.realm.toLowerCase() === 'normal' ? 'pve' : ranking.realm.toLowerCase();
            if (player && player.realm.toLowerCase() === realm && ranking.region.toLowerCase() === guild.region.toLowerCase())
                members.push({ name: player.name, realm: player.realm, log: ranking.log });
        }
        return members;
    }
    for (const report of raidReports ?? []) {
        if (!report.bosses) continue; // Cached recaps from before rankings were collected.
        const { code, title, endTime, zoneId } = report;
        const bosses = report.bosses.map(boss => ({
            id: boss.id, difficulty: boss.difficulty,
            dps: guildMembers(boss.dps), tanks: guildMembers(boss.tanks), healers: guildMembers(boss.healers),
        }));
        reports.push({ code, title, endTime, zoneId, bosses });
        if (!zoneMap.has(zoneId)) zoneMap.set(zoneId, { id: zoneId, name: report.zoneName || 'Unspecified raid', bosses: new Map() });
        for (const boss of report.bosses) zoneMap.get(zoneId).bosses.set(boss.id, { id: boss.id, name: boss.name });
    }
    const zones = [...zoneMap.values()].map(zone => ({ ...zone, bosses: [...zone.bosses.values()] }));
    const dashboard = summarizeReports(reports, zones);
    const history = collectPlayerLogHistory(reports);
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
            const scores = bosses.flatMap(boss => boss[field] ?? []);
            if (scores.length) summary[field] = scores.reduce((sum, score) => sum + score, 0) / scores.length;
        }
        logs[`${player.realm.toLowerCase().replaceAll(' ', '-')}-${player.name}`] = summary;
    }
    return { reports, logs, zones, history, dashboard };
}
