import type { Snapshot } from '@src/models/Snapshot';
import type { ReportIndexEntry } from '@src/models/ReportIndexEntry';
import type { ReportDTO } from '@src/models/ReportDTO';
import type { DashboardBossDTO } from '@src/models/DashboardBossDTO';
import type { TalentCatalog } from '@src/models/Talents';
import type { RaidRecap } from '@src/models/RaidRecap';
import type { GearArchive } from '@src/models/GearArchive';

let snapshot: Promise<Snapshot> | undefined;
const files = new Map<string, Promise<unknown>>();
const hashedFile = /^(?:characters|reports|indexes|catalog)\/[a-f0-9]{64}\.json$/;

async function json<T>(path: string, cache: RequestCache = 'no-cache'): Promise<T> {
    const response = await fetch(`${import.meta.env.BASE_URL}data/${path}`, { cache });
    if (!response.ok) throw new Error(`Unable to load guild data (${response.status})`);
    return response.json();
}

function readFile<T>(filename: string, reload = false): Promise<T> {
    if (!hashedFile.test(filename)) throw new Error('Invalid guild data file');
    const cached = files.get(filename);
    if (cached && !reload) return cached as Promise<T>;
    const pending = json<T>(filename, reload ? 'reload' : 'force-cache').catch(error => {
        if (files.get(filename) === pending) files.delete(filename);
        throw error;
    });
    files.set(filename, pending);
    return pending;
}

export function loadSnapshot(refresh = false): Promise<Snapshot> {
    if (!snapshot || refresh) {
        const previous = snapshot;
        const pending = json<Snapshot>('snapshot.json').then(data => {
            if (data.schemaVersion !== 2 || !Array.isArray(data.players) ||
                !hashedFile.test(data.characterIndexFile) || !hashedFile.test(data.reportIndexFile) ||
                !hashedFile.test(data.dashboardFile) || !hashedFile.test(data.talentCatalogFile))
                throw new Error('Unsupported guild data snapshot');
            return data;
        }).catch(error => {
            if (snapshot === pending) snapshot = previous;
            throw error;
        });
        snapshot = pending;
    }
    return snapshot;
}

async function fromSnapshot<T>(data: Snapshot | undefined, filename: (current: Snapshot) => string): Promise<T> {
    const current = data ?? await loadSnapshot();
    const previousFile = filename(current);
    try {
        return await readFile<T>(previousFile);
    } catch (error) {
        const latest = await loadSnapshot(true);
        const latestFile = filename(latest);
        if (latestFile === previousFile) throw error;
        return readFile<T>(latestFile);
    }
}

export async function loadReportIndex(data?: Snapshot): Promise<ReportIndexEntry[]> {
    return fromSnapshot(data, current => current.reportIndexFile);
}

export async function loadDashboard(data?: Snapshot): Promise<DashboardBossDTO[]> {
    return fromSnapshot(data, current => current.dashboardFile);
}

export async function loadRaidRecap(snapshot: Snapshot): Promise<RaidRecap | undefined> {
    if (snapshot.raidRecapFile) return readFile<RaidRecap>(snapshot.raidRecapFile);
}

export async function loadTalentCatalog(data?: Snapshot): Promise<TalentCatalog> {
    return fromSnapshot(data, current => current.talentCatalogFile);
}

export async function loadReport(report: ReportIndexEntry): Promise<ReportDTO> {
    try {
        return await readFile<ReportDTO>(report.file);
    } catch (error) {
        const latest = await loadSnapshot(true);
        const index = await readFile<ReportIndexEntry[]>(latest.reportIndexFile);
        const replacement = index.find(entry => entry.code === report.code);
        if (!replacement || replacement.file === report.file) throw error;
        return readFile<ReportDTO>(replacement.file);
    }
}

export async function readData<T>(url: string): Promise<T> {
    const [, section, realm, name] = url.split('/');
    return readCharacterProfile(realm, name, profile => {
        if (!(section in profile)) throw new Error('Character details are unavailable');
        return profile[section] as T;
    });
}

export async function readCharacterProfile<T, Profile = Record<string, unknown>>(
    realm: string, name: string, select: (profile: Profile) => T,
): Promise<T> {
    if (!realm || !name) throw new Error('Character details are unavailable');
    async function from(data: Snapshot, reload = false): Promise<T> {
        const index = await readFile<Record<string, string>>(data.characterIndexFile, reload);
        const filename = index[`${realm}/${name}`];
        if (!filename || !/^characters\/[a-f0-9]{64}\.json$/.test(filename))
            throw new Error('Character details are unavailable');
        return select(await readFile<Profile>(filename, reload));
    }
    const current = await loadSnapshot();
    try {
        return await from(current);
    } catch {
        const latest = await loadSnapshot(true).catch(() => current);
        return from(latest, true);
    }
}

export async function loadGearArchive(playerId: number, filename?: string, hash?: string): Promise<GearArchive | undefined> {
    if (!Number.isSafeInteger(playerId) || playerId < 1 || filename !== `gear-history/${playerId}.json`) return;
    const versioned = Boolean(hash && /^[a-f0-9]{64}$/.test(hash));
    return json<GearArchive>(versioned ? `${filename}?v=${hash}` : filename, versioned ? 'force-cache' : 'no-cache');
}
