const byCount = (a, b) => b.count - a.count || a.name.localeCompare(b.name);
const leaders = totals => {
    const sorted = [...totals.values()].sort(byCount);
    return sorted.filter(entry => entry.count === sorted[0]?.count);
};
const increment = (totals, key, name, amount = 1) => {
    const current = totals.get(key);
    totals.set(key, { name, count: (current?.count ?? 0) + amount });
};
const playerKey = actor => `${actor.server ?? ''}/${actor.name}`;

export function summarizeRaidRecap(reports, includePlayer = () => true) {
    const deaths = new Map(), firstDeaths = new Map(), lastDeaths = new Map(), wipes = new Map();
    const cleanKills = new Map(), openingKills = new Map(), pullsPerPlayer = new Map(), killsPerPlayer = new Map();
    const reportsPerPlayer = new Map(), deathlessKills = new Map(), bossesPerPlayer = new Map(), timePerPlayer = new Map();
    const utility = { interrupts: new Map(), dispels: new Map(), resurrections: new Map(), receivedResurrections: new Map() };
    const seen = new Set(), included = new Set();
    let kills = 0, combatTime = 0, totalDeaths = 0;
    let closestWipe, fastestKill, longestKill, longestWipe, mostDeathsInPull, busiestReport;

    for (const report of reports) {
        const firstAttempts = new Set(), participants = new Map();
        let reportPulls = 0;
        for (const pull of report.pulls) {
            const key = `${report.code}/${pull.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            included.add(report.code);
            reportPulls++;
            const encounter = `${pull.encounterId}/${pull.difficulty ?? ''}`;
            const newEncounter = !firstAttempts.has(encounter);
            firstAttempts.add(encounter);

            const link = { name: pull.name, reportCode: report.code, fightId: pull.id };
            const timed = Number.isFinite(pull.duration) && pull.duration > 0;
            if (timed) {
                const record = { ...link, duration: pull.duration };
                combatTime += pull.duration;
                if (pull.kill && (!fastestKill || record.duration < fastestKill.duration)) fastestKill = record;
                if (pull.kill && (!longestKill || record.duration > longestKill.duration)) longestKill = record;
                if (!pull.kill && (!longestWipe || record.duration > longestWipe.duration)) longestWipe = record;
            }
            const eligibleDeaths = pull.deaths.filter(includePlayer);
            const eligiblePlayers = pull.players?.filter(includePlayer);
            if (pull.kill) {
                kills++;
                if (newEncounter) increment(openingKills, pull.encounterId, pull.name);
                if (eligibleDeaths.length === 0 && eligiblePlayers?.length) increment(cleanKills, pull.encounterId, pull.name);
            } else {
                increment(wipes, pull.encounterId, pull.name);
                const health = pull.bossPercentage;
                if (Number.isFinite(health) && health >= 0 && health <= 100 && (!closestWipe || health < closestWipe.health)) {
                    closestWipe = { ...link, health };
                }
            }

            const first = Math.min(...eligibleDeaths.map(death => death.timestamp));
            const last = Math.max(...eligibleDeaths.map(death => death.timestamp));
            const counted = new Set(), fallen = new Set(), deathsThisPull = new Map();
            for (const death of eligibleDeaths) {
                const player = playerKey(death);
                const event = `${player}/${death.timestamp}`;
                if (counted.has(event)) continue;
                counted.add(event);
                fallen.add(player);
                totalDeaths++;
                increment(deaths, player, death.name);
                increment(deathsThisPull, player, death.name);
                if (death.timestamp === first) increment(firstDeaths, player, death.name);
                if (!pull.kill && death.timestamp === last) increment(lastDeaths, player, death.name);
            }
            const [worst] = leaders(deathsThisPull);
            if (worst?.count > 1 && (!mostDeathsInPull || worst.count > mostDeathsInPull.count)) {
                mostDeathsInPull = { ...link, player: worst.name, count: worst.count };
            }

            const pullPlayers = new Map(eligiblePlayers?.map(actor => [playerKey(actor), actor]));
            for (const [player, actor] of pullPlayers) {
                participants.set(player, actor);
                increment(pullsPerPlayer, player, actor.name);
                if (timed) increment(timePerPlayer, player, actor.name, pull.duration);
                if (!pull.kill) continue;
                increment(killsPerPlayer, player, actor.name);
                if (!fallen.has(player)) increment(deathlessKills, player, actor.name);
                if (!bossesPerPlayer.has(player)) bossesPerPlayer.set(player, { name: actor.name, bosses: new Set() });
                bossesPerPlayer.get(player).bosses.add(pull.encounterId);
            }
            for (const { type, source, target } of pull.utility ?? []) {
                if (type === 'interrupt' && includePlayer(source)) increment(utility.interrupts, playerKey(source), source.name);
                if (type === 'dispel' && includePlayer(source)) increment(utility.dispels, playerKey(source), source.name);
                if (type === 'resurrect' && target && playerKey(source) !== playerKey(target)) {
                    if (includePlayer(source)) increment(utility.resurrections, playerKey(source), source.name);
                    if (includePlayer(target)) increment(utility.receivedResurrections, playerKey(target), target.name);
                }
            }
        }
        for (const [player, actor] of participants) increment(reportsPerPlayer, player, actor.name);
        if (reportPulls && (!busiestReport || reportPulls > busiestReport.count) && report.title) {
            busiestReport = { name: report.title, count: reportPulls, reportCode: report.code };
        }
    }

    return {
        reportCount: included.size, pulls: seen.size, kills,
        mostDeaths: leaders(deaths), firstDeaths: leaders(firstDeaths),
        nemesis: leaders(wipes), closestWipe,
        details: {
            combatTime, totalDeaths, fastestKill, longestKill, longestWipe, busiestReport, mostDeathsInPull,
            lastDeaths: leaders(lastDeaths), cleanKills: leaders(cleanKills), openingKills: leaders(openingKills),
            pullsPerPlayer: leaders(pullsPerPlayer), killsPerPlayer: leaders(killsPerPlayer),
            reportsPerPlayer: leaders(reportsPerPlayer), deathlessKills: leaders(deathlessKills),
            bossesPerPlayer: leaders(new Map([...bossesPerPlayer].map(([key, { name, bosses }]) =>
                [key, { name, count: bosses.size }]))),
            timePerPlayer: leaders(timePerPlayer),
            ...Object.fromEntries(Object.entries(utility).map(([key, value]) => [key, leaders(value)])),
        },
    };
}
