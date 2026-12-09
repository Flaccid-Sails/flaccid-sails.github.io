import { ParametersDTO } from './ParametersDTO';
import { PlayerApiDTO } from './PlayerApiDTO';
import { LogsDTO } from './LogsDTO';
import { ZoneDTO } from './ZoneDTO';

export interface Snapshot {
    schemaVersion: 2;
    generatedAt: string;
    parameters: ParametersDTO;
    players: PlayerApiDTO[];
    logs: Record<string, LogsDTO>;
    zones: ZoneDTO[];
    mode: 'demo' | 'live';
    guild?: { id: number; slug: string; name: string; region: string; ruleset: string };
    sources?: {
        blizzard: { roster: 'available' | 'cached' | 'unavailable'; checkedAt: string };
        warcraftLogs: { status: 'available' | 'unavailable' };
    };
    characterIndexFile: string;
    reportIndexFile: string;
    dashboardFile: string;
    raidRecapFile?: string;
    talentCatalogFile: string;
}
