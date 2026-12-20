import type { PlayerDTO } from '../models/PlayerDTO';
import type { RaidNight, RaidPullReference, RaidReportSummary, RaidPull } from '../models/RaidRecap';

// Wipes and unranked players have no parse history. Use the actual pull roster
// for both published character files and the dashboard's raid selection.
export function raidHistory(reports: RaidReportSummary[], players: Pick<PlayerDTO, 'name' | 'realm'>[]) {
    const roster = new Set(players.map(p => p.realm + '/' + p.name));
    const history = new Map<string, RaidNight[]>();
    for (const report of reports.toSorted((a, b) => b.startTime - a.startTime)) {
        const participants = new Map<string, RaidPull[]>();
        for (const { players: rows, ...pull } of report.consumables?.pulls ?? []) {
            for (const [key, row] of Object.entries(rows)) {
                if (!roster.has(key)) continue;
                let pulls = participants.get(key);
                if (!pulls) participants.set(key, pulls = []);
                pulls.push({ ...pull, startTime: report.startTime + pull.startTime, ...row });
            }
        }
        for (const [key, pulls] of participants) {
            let nights = history.get(key);
            if (!nights) history.set(key, nights = []);
            nights.push({ reportCode: report.code, sourceId: report.consumables?.sources?.[key], title: report.title, zone: report.zoneName,
                startTime: report.startTime, pulls });
        }
    }
    return history;
}

export const isElixir = (name: string) => /\bElixir\b/i.test(name);

export function elixirStats(pulls: RaidPull[]) {
    const items = new Map<string, { name: string; active: number; uptime: number }>();
    for (const pull of pulls) {
        for (const [name, duration] of Object.entries(pull.elixirUptime ?? {})) {
            const row = items.get(name) ?? { name, active: 0, uptime: 0 };
            row.active++;
            row.uptime += duration;
            items.set(name, row);
        }
    }
    return [...items.values()].sort((a, b) => b.active - a.active || b.uptime - a.uptime || a.name.localeCompare(b.name));
}

export function buffsUrl(night: RaidNight, fightId?: number) {
    const scope = fightId == null ? 'boss=-2&difficulty=0' : 'fight=' + fightId;
    return `https://forever.warcraftlogs.com/reports/${encodeURIComponent(night.reportCode)}?type=auras&${scope}&source=${night.sourceId}`;
}

export function raidStats(pulls: RaidPull[]) {
    const flasked = pulls.filter(p => p.flask).length;
    const missed = pulls.filter(p => p.flask === null).length;
    const fed = pulls.filter(p => p.buffs?.includes('Well Fed')).length;
    return {
        flasked, missed, fed, known: flasked + missed,
        total: pulls.reduce((n, p) => n + p.uses.length, 0),
        kills: pulls.filter(p => p.kill).length,
    };
}

export const raidDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Paris',
});

export const coverage = (count: number, known: number) => known ? Math.round(count / known * 100) + '%' : '-';

export const pullUrl = (pull: RaidPullReference) =>
    `https://forever.warcraftlogs.com/reports/${encodeURIComponent(pull.reportCode)}#fight=${pull.fightId}`;

export function raidStandings(reports: RaidReportSummary[], players: PlayerDTO[]) {
    const history = raidHistory(reports, players);
    return players.flatMap(player => {
        const nights = history.get(player.realm + '/' + player.name);
        if (!nights?.length) return [];
        const pulls = nights.flatMap(night => night.pulls.map(pull => ({ ...pull, reportCode: night.reportCode })));
        const best = pulls.reduce((a, b) => a.uses.length >= b.uses.length ? a : b);
        const elixirs = pulls.filter(p => p.elixirUptime).length;
        return [{ ...raidStats(pulls), player, name: player.name, attended: pulls.length, peak: best.uses.length, best, elixirs }];
    }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
