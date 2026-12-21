import type { PlayerDTO } from '@src/models/PlayerDTO';

const roles = ['dps', 'healer', 'tank'] as const;
type Role = typeof roles[number];
export const pointsPerMissingBoss = 0.5;

export interface RaidRank {
    player: PlayerDTO;
    bosses: number;
    maximum: number;
    minimum: number;
    qualified: boolean;
    average: number;
    score: number;
}

export function compareRaidRanks(a?: RaidRank, b?: RaidRank): number {
    if (!a) return b ? 1 : 0;
    if (!b) return -1;
    if (a.qualified !== b.qualified) return a.qualified ? -1 : 1;
    // Keep players below the cutoff on the roster, ordered by progress.
    if (!a.qualified) return b.bosses - a.bosses || b.average - a.average;
    return b.score - a.score || b.bosses - a.bosses;
}

// Use the whole guild for the benchmark, but only count parses in the
// selected role. The snapshot contains one entry per distinct boss.
export function raidRanks(players: PlayerDTO[], role?: Role): Map<PlayerDTO, RaidRank> {
    const maximum = Math.max(0, ...players.map(player => player.killedBosses ?? 0));
    const minimum = Math.ceil(maximum / 2);
    const ranks = new Map<PlayerDTO, RaidRank>();
    if (!maximum) return ranks;

    for (const player of players) {
        for (const field of role ? [role] : roles) {
            const average = player[field];
            if (average === undefined || !Number.isFinite(average) || average < 0) continue;
            const bosses = player.bosses?.filter(boss => (boss[field] ?? -1) >= 0).length ?? player.killedBosses;
            if (!bosses) continue;
            const score = Math.max(0, average - (maximum - bosses) * pointsPerMissingBoss);
            const rank = { player, bosses, maximum, minimum, qualified: bosses >= minimum, average, score };
            if (compareRaidRanks(rank, ranks.get(player)) < 0) ranks.set(player, rank);
        }
    }
    return ranks;
}

export function topRaidParses(players: PlayerDTO[], role: Role): RaidRank[] {
    return [...raidRanks(players, role).values()].filter(rank => rank.qualified)
        .sort(compareRaidRanks).slice(0, 5);
}
