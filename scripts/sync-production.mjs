import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = 'https://flaccid-sails.github.io/data/';
const digest = text => createHash('sha256').update(text).digest('hex');
const hashedPath = /^(indexes|catalog|characters|reports)\/([a-f0-9]{64})\.json$/;

async function localFile(path) {
    try { return await readFile(path, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Follow only the files reachable from the published snapshot. No collector
// credentials, API requests or changes to version-controlled data are needed.
export async function syncProduction(directory = 'site/public/data', request = fetch) {
    const pending = new Map();
    const deadline = AbortSignal.timeout(45_000);
    async function download(path) {
        const signal = AbortSignal.any([deadline, AbortSignal.timeout(12_000)]);
        const response = await request(base + path, { cache: 'no-store', redirect: 'error', signal });
        if (!response.ok) throw new Error(`Could not download ${path} (HTTP ${response.status}).`);
        return response.text();
    }

    const text = await download('snapshot.json');
    const snapshot = JSON.parse(text);
    if (snapshot.schemaVersion !== 2 || snapshot.mode !== 'live' || snapshot.guild?.id !== 80523 ||
        snapshot.guild.region !== 'eu' || snapshot.guild.ruleset !== 'PvE' || !Array.isArray(snapshot.players) ||
        !snapshot.logs || !Array.isArray(snapshot.zones))
        throw new Error('Unexpected published guild snapshot.');

    async function verified(path, hash, url = path) {
        let contents = await localFile(resolve(directory, path));
        if (!contents || digest(contents) !== hash) {
            contents = await download(url);
            if (digest(contents) !== hash) throw new Error(`Published file failed verification: ${path}`);
            pending.set(path, contents);
        }
        return JSON.parse(contents);
    }

    function dataset(kind, path) {
        const match = typeof path === 'string' && hashedPath.exec(path);
        if (!match || match[1] !== kind) throw new Error(`Invalid published ${kind} path.`);
        return verified(path, match[2]);
    }

    const [characters, reports] = await Promise.all([
        dataset('indexes', snapshot.characterIndexFile),
        dataset('indexes', snapshot.reportIndexFile),
        dataset('indexes', snapshot.dashboardFile),
        dataset('catalog', snapshot.talentCatalogFile),
        snapshot.raidRecapFile && dataset('indexes', snapshot.raidRecapFile),
    ]);

    if (!characters || typeof characters !== 'object' || Array.isArray(characters) || !Array.isArray(reports))
        throw new Error('Invalid published guild indexes.');
    const jobs = reports.map(report => () => dataset('reports', report.file));
    for (const file of new Set(Object.values(characters))) {
        jobs.push(async () => {
            const profile = await dataset('characters', file);
            const { gearArchiveFile: path, gearArchiveHash: hash } = profile;
            if (!path) return;
            if (typeof path !== 'string' || !/^gear-history\/[1-9]\d*\.json$/.test(path) ||
                typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
                throw new Error('Invalid published gear archive.');
            await verified(path, hash, `${path}?v=${hash}`);
        });
    }
    // Limit parallel downloads on a fresh checkout.
    for (let i = 0; i < jobs.length; i += 6)
        await Promise.all(jobs.slice(i, i + 6).map(job => job()));

    // Do not touch the previous snapshot (including mutable gear archives)
    // until every download has succeeded. Switch the pointer last.
    if (await localFile(resolve(directory, 'snapshot.json')) !== text) pending.set('snapshot.json', text);
    for (const [path, contents] of pending) {
        const target = resolve(directory, path);
        const temporary = `${target}.${process.pid}.tmp`;
        await mkdir(dirname(target), { recursive: true });
        await writeFile(temporary, contents);
        await rename(temporary, target);
    }
    return { generatedAt: snapshot.generatedAt, updated: pending.size };
}

export function automaticSyncEnabled(env = process.env) {
    return !env.CI && !env.GITHUB_ACTIONS && env.SYNC_PRODUCTION !== '0';
}

export async function syncLocalData() {
    try {
        const { generatedAt, updated } = await syncProduction();
        console.log(`Production snapshot ${generatedAt}. Updated ${updated} local files.`);
        return true;
    } catch (error) {
        console.warn(`Production sync failed (${error.cause?.code ?? error.message}). Keeping local data.`);
        return false;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const automatic = process.argv.includes('--auto');
    if (!automatic || automaticSyncEnabled()) {
        if (!await syncLocalData() && !automatic) process.exitCode = 1;
    }
}
