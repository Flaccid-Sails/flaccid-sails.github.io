export interface RaidRecapLeader {
    name: string;
    count: number;
}

export interface RaidPullReference {
    name: string;
    reportCode: string;
    fightId: number;
}

export interface RaidReportSummary {
    code: string;
    title: string;
    startTime: number;
    zoneName?: string;
    pulls: number;
    kills: number;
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
