import type { PlayerDTO } from '@src/models/PlayerDTO';

const roles = ['dps', 'healer', 'tank'] as const;
export type Role = typeof roles[number];
export const pointsPerMissingBoss = 1;

export interface RaidRank {
    player: PlayerDTO;
    role: Role;
    bosses: number;
    maximum: number;
    minimum: number;
    qualified: boolean;
    average: number;
    penalty: number;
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

// The snapshot contains one entry per distinct boss, including zero percentiles.
export function raidRankForRole(player: PlayerDTO, role: Role, maximum: number): RaidRank | undefined {
    const average = player[role];
    if (average === undefined || !Number.isFinite(average) || average < 0) return;
    const bosses = player.bosses?.filter(boss => (boss[role] ?? -1) >= 0).length ?? player.killedBosses;
    if (!bosses) return;
    const minimum = Math.ceil(maximum / 2);
    const penalty = (maximum - bosses) * pointsPerMissingBoss;
    const score = Math.max(0, average - penalty);
    return { player, role, bosses, maximum, minimum, qualified: bosses >= minimum, average, penalty, score };
}

// Use the whole guild for the benchmark, even when searching for a single player.
export function raidRanks(players: PlayerDTO[], role?: Role): Map<PlayerDTO, RaidRank> {
    const maximum = Math.max(0, ...players.map(player => player.killedBosses ?? 0));
    const ranks = new Map<PlayerDTO, RaidRank>();
    if (!maximum) return ranks;

    for (const player of players) {
        for (const field of role ? [role] : roles) {
            const rank = raidRankForRole(player, field, maximum);
            if (rank && compareRaidRanks(rank, ranks.get(player)) < 0) ranks.set(player, rank);
        }
    }
    return ranks;
}

export function topRaidParses(players: PlayerDTO[], role: Role): RaidRank[] {
    return [...raidRanks(players, role).values()].filter(rank => rank.qualified)
        .sort(compareRaidRanks).slice(0, 5);
}
