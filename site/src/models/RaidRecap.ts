export interface RaidRecapLeader {
    name: string;
    count: number;
}

export interface RaidPullReference {
    name: string;
    reportCode: string;
    fightId: number;
}

interface RaidEncounter {
    fightId: number;
    bossId: number;
    name: string;
    kill: boolean;
    startTime: number;
    duration: number;
}

interface PullStats {
    // null means no flask, undefined means no usable combatant snapshot.
    flask?: string | null;
    buffs?: string[];
    // Milliseconds active during this encounter, including mid-fight buffs.
    elixirUptime?: Record<string, number>;
    uses: string[];
    deaths?: number;
    interrupts?: number;
    dispels?: number;
    resurrections?: number;
}

export type RaidPull = RaidEncounter & PullStats;

export interface RaidNight {
    reportCode: string;
    sourceId?: number;
    title: string;
    zone?: string;
    startTime: number;
    pulls: RaidPull[];
}

export interface RaidReportSummary {
    code: string;
    title: string;
    startTime: number;
    zoneName?: string;
    pulls: number;
    kills: number;
    consumables?: { pulls: (RaidEncounter & { players: Record<string, PullStats> })[]; sources?: Record<string, number> };
}

export interface RaidRecapDetails {
    combatTime: number;
    totalDeaths: number;
    fastestKill?: RaidPullReference & { duration: number };
    longestKill?: RaidPullReference & { duration: number };
    longestWipe?: RaidPullReference & { duration: number };
    busiestReport?: RaidRecapLeader & { reportCode: string };
    mostDeathsInPull?: RaidPullReference & { player: string; count: number };
    lastDeaths: RaidRecapLeader[];
    cleanKills: RaidRecapLeader[];
    openingKills: RaidRecapLeader[];
    pullsPerPlayer: RaidRecapLeader[];
    killsPerPlayer: RaidRecapLeader[];
    reportsPerPlayer: RaidRecapLeader[];
    deathlessKills: RaidRecapLeader[];
    bossesPerPlayer: RaidRecapLeader[];
    timePerPlayer: RaidRecapLeader[];
    interrupts: RaidRecapLeader[];
    dispels: RaidRecapLeader[];
    resurrections: RaidRecapLeader[];
    receivedResurrections: RaidRecapLeader[];
}

export interface RaidRecap {
    rosterHash?: string;
    reportCount: number;
    pulls: number;
    kills: number;
    mostDeaths: RaidRecapLeader[];
    firstDeaths: RaidRecapLeader[];
    nemesis: RaidRecapLeader[];
    closestWipe?: RaidPullReference & { health: number };
    details?: RaidRecapDetails;
    guild?: number;
    reports?: RaidReportSummary[];
}
