import { WarcraftLogsQuotaError } from './warcraft-logs-quota.mjs';

// Report rankings supply the whole percentile for each kill. Only look up
// decimals for the combined average, and only for the same player and kill.
export function profilePercentiles(previousReports, findMember, progress = new Map()) {
    const saved = new Map();
    for (const report of previousReports ?? []) {
        for (const boss of report.historicalBosses ?? []) {
            for (const rank of [...boss.dps, ...boss.tanks, ...boss.healers]) {
                if (rank.key) saved.set(rank.key, rank);
            }
        }
    }

    const lookups = new Map();
    const bestScores = new Map();
    function add(code, zone, row, role, character, rank) {
        const id = character.id, boss = row.encounter?.id;
        if (![id, zone, boss].every(value => Number.isSafeInteger(value) && value > 0) ||
            !findMember(rank.name, rank.realm, rank.region)) return;
        const metric = role === 'healers' ? 'hps' : 'dps';
        const scoreKey = [zone, id, role, boss].join('/');
        bestScores.set(scoreKey, Math.max(rank.log, bestScores.get(scoreKey) ?? 0));
        const key = [code, row.fightID, zone, boss, id, role, character.spec, character.amount, rank.log].join('/');
        const cached = progress.get(key) ?? saved.get(key);
        if (cached) {
            rank.key = key;
            if (Number.isFinite(cached.percent) && Math.floor(cached.percent) === rank.log) {
                rank.percent = cached.percent;
                if (cached.lockedIn) rank.lockedIn = true;
            }
            if (rank.lockedIn || progress.has(key)) return;
        }
        const group = [zone, id, metric].join('/');
        if (!lookups.has(group)) lookups.set(group, { zone, id, metric, kills: [] });
        lookups.get(group).kills.push({ boss, key, scoreKey, character, rank });
    }

    function apply(lookup, profile) {
        const valid = profile?.zone === lookup.zone && profile.metric === lookup.metric && Array.isArray(profile.rankings);
        for (const { boss, key, character, rank } of lookup.kills) {
            // Mark this attempt even for a hidden profile so it cannot starve the next batch.
            rank.key = key;
            if (!valid) continue;
            const best = profile.rankings.find(b => b.encounter?.id === boss);
            if (!Number.isFinite(best?.rankPercent) || best.rankPercent > 100 ||
                Math.floor(best.rankPercent) !== rank.log || best.bestSpec !== character.spec) continue;
            // WCL can select another upload of a single kill. When there are
            // multiple kills, never borrow a different performance's fraction.
            if (best.totalKills !== 1 && (!Number.isFinite(character.amount) || best.bestAmount !== character.amount)) continue;
            rank.percent = best.rankPercent;
            if (best.lockedIn === true) rank.lockedIn = true;
        }
    }

    async function resolve(graphql, onProgress) {
        // A lower kill cannot affect the average. Give every player a turn
        // before rechecking provisional results or unmatched personal bests.
        const pending = [];
        for (const lookup of lookups.values()) {
            lookup.kills = lookup.kills.filter(kill => kill.rank.log === bestScores.get(kill.scoreKey));
            if (!lookup.kills.length) continue;
            lookup.priority = Math.min(...lookup.kills.map(({ rank }) => !rank.key ? 0 : rank.percent !== undefined ? 1 : 2));
            pending.push(lookup);
        }
        pending.sort((a, b) => a.priority - b.priority);
        while (pending.length) {
            const batch = pending.splice(0, 5);
            const fields = batch.map(({ id, zone, metric }, i) => `p${i}: character(id: ${id}) {
                scores: zoneRankings(zoneID: ${zone}, difficulty: 3, metric: ${metric}, compare: Rankings, timeframe: Historical)
            }`);
            try {
                const profiles = await graphql(`query RaidProfiles {
                    characterData { ${fields.join('\n')} }
                }`, {}, 'characterData');
                batch.forEach((lookup, i) => {
                    apply(lookup, profiles[`p${i}`]?.scores);
                    for (const { key, rank } of lookup.kills) {
                        progress.set(key, { percent: rank.percent, lockedIn: rank.lockedIn });
                    }
                });
            } catch (error) {
                if (error instanceof WarcraftLogsQuotaError) throw error;
                onProgress('Warcraft Logs profile lookup failed. Keeping historical report scores for remaining averages.');
                break;
            }
        }
    }
    return { add, resolve };
}
