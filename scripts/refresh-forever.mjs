import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BlizzardError, BlizzardLimitError, createBlizzardClient } from './blizzard-client.mjs';
import { openLookupCache } from './lookup-cache.mjs';
import { collectForever, sameGuild } from './forever-data.mjs';
import { guildContentHash } from './deployment-plan.mjs';
import { recordEquipment, recordGearScore } from './gear-history.mjs';
import { openWowheadCache } from './wowhead-cache.mjs';
import { guildRaidLogs } from './guild-raid-logs.mjs';
import { collectRaidRecap } from './warcraft-logs-recap.mjs';
import { raidHistory } from '../site/src/utils/raid-history.ts';
import { WarcraftLogsQuotaError } from './warcraft-logs-quota.mjs';
import { rankedGearScores, recordObservedGear } from './ranked-gear-score.mjs';
import { readGearArchive, removeDepartedGearArchives } from './gear-archive.mjs';

// Use only fixed local messages here. These errors are shown in Actions logs.
class RefreshError extends Error { }

const validIndex = /^indexes\/[a-f0-9]{64}\.json$/;

// An expired Actions cache loses the reports beyond the five-upload query.
// Recover just the recap referenced by the last successful deployment.
async function publishedRaidRecap(configuration, guild) {
    const base = 'https://flaccid-sails.github.io/data/';
    async function download(file) {
        const response = await fetch(base + file, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
        if (!response.ok) throw new RefreshError('Could not restore the published raid history.');
        return response.text();
    }
    const snapshot = JSON.parse(await download('snapshot.json'));
    if (!sameGuild(snapshot, configuration) || !snapshot.raidRecapFile) return;
    if (!validIndex.test(snapshot.raidRecapFile)) throw new RefreshError('Invalid published raid recap path.');
    const contents = await download(snapshot.raidRecapFile);
    const hash = createHash('sha256').update(contents).digest('hex');
    if (snapshot.raidRecapFile !== `indexes/${hash}.json`) throw new RefreshError('Invalid published raid recap contents.');
    const recap = JSON.parse(contents);
    if (recap.guild === guild) return recap;
}

function versionCharacterImages(player, profile) {
    const version = profile?.gearChangedAt ?? (profile?.equipment && profile.fetchedAt);
    if (version == null) return player;
    const result = { ...player };
    for (const field of ['characterRender', 'characterPortrait']) {
        if (!player[field]) continue;
        const url = new URL(player[field]);
        url.searchParams.set('gear', String(version));
        result[field] = url.href;
    }
    return result;
}

export async function publishForever(data, catalog, output) {
    async function dataset(directory, value) {
        const contents = JSON.stringify(value);
        const filename = `${directory}/${createHash('sha256').update(contents).digest('hex')}.json`;
        await mkdir(resolve(output, directory), { recursive: true });
        await writeFile(resolve(output, filename), contents);
        return filename;
    }
    const profiles = { ...data.profiles };
    const players = await Promise.all(data.players.map(async player => {
        const key = `${player.realm}/${player.name}`;
        const profile = profiles[key];
        const equipped = recordGearScore(undefined, profile?.equipment, player.class);
        const equippedItemLevel = recordEquipment(undefined, profile?.equipment)?.maximum;
        const gearScoreHistory = profile?.gearScoreHistory ?? equipped;
        const reported = player.itemLevel >= 0 || player.equippedItemLevel >= 0;
        const bestGear = profile?.bestGear ?? recordEquipment(undefined, profile?.equipment);
        const gearArchive = recordObservedGear(player, profile, data.parameters?.maxLevel);
        if (profile) {
            const saved = { ...profile, gearScoreHistory, bestGear, gearArchive: undefined };
            if (gearArchive && Number.isSafeInteger(player.id) && player.id > 0) {
                const directory = 'gear-history';
                const file = `${directory}/${player.id}.json`;
                const contents = JSON.stringify(gearArchive);
                const temporary = resolve(output, file + `.${process.pid}.tmp`);
                await mkdir(resolve(output, directory), { recursive: true });
                await writeFile(temporary, contents);
                await rename(temporary, resolve(output, file));
                saved.gearArchiveFile = file;
                saved.gearArchiveHash = createHash('sha256').update(contents).digest('hex');
                delete saved.rankedGearSets;
            }
            profiles[key] = saved;
        }
        return {
            ...versionCharacterImages(player, profile),
            gearScore: gearScoreHistory?.maximum,
            equippedGearScore: equipped?.maximum,
            ...rankedGearScores(player, { ...profile, gearArchive }, data.parameters?.maxLevel),
            estimatedCurrentItemLevel: equippedItemLevel,
            estimatedEquippedItemLevel: reported ? undefined : bestGear?.maximum,
        };
    }));
    const raid = guildRaidLogs(data.raidRecap?.reports, players, data.guild);
    const history = raidHistory(data.raidRecap?.reports ?? [], players);
    for (const player of players) player.hasRaidHistory = history.has(`${player.realm}/${player.name}`) || undefined;
    for (const key of new Set([...Object.keys(profiles), ...raid.history.keys(), ...history.keys()])) {
        profiles[key] = { ...profiles[key], logHistory: raid.history.get(key) ?? [], raidHistory: history.get(key) };
    }
    const sources = Object.keys(raid.logs).length || history.size
        ? { ...data.sources, warcraftLogs: { status: 'available' } } : data.sources;
    const reportIndex = [];
    for (const report of raid.reports) {
        reportIndex.push({
            ...report, bosses: report.bosses.map(({ id, difficulty }) => ({ id, difficulty })),
            file: await dataset('reports', report)
        });
    }
    const characterIndex = {};
    for (const [key, profile] of Object.entries(profiles)) characterIndex[key] = await dataset('characters', profile);
    const snapshot = {
        schemaVersion: 2, mode: 'live', generatedAt: new Date().toISOString(),
        contentHash: guildContentHash({ ...data, players, profiles }, catalog),
        guild: data.guild, players, parameters: data.parameters, sources,
        logs: raid.logs, zones: raid.zones,
        characterIndexFile: await dataset('indexes', characterIndex),
        reportIndexFile: await dataset('indexes', reportIndex), dashboardFile: await dataset('indexes', raid.dashboard),
        raidRecapFile: data.raidRecap && await dataset('indexes', data.raidRecap),
        talentCatalogFile: await dataset('catalog', catalog),
    };
    // Publish the pointer last. A failed fetch or write leaves the previous snapshot usable.
    const temporary = resolve(output, 'snapshot.next.json');
    await writeFile(temporary, JSON.stringify(snapshot));
    await rename(temporary, resolve(output, 'snapshot.json'));
    if (data.sources?.blizzard?.roster === 'available') {
        await removeDepartedGearArchives(output, players).catch(error => {
            console.warn(`Could not remove gear archives for former guild members (${error.code ?? 'unknown error'}).`);
        });
    }
    return snapshot;
}

export async function refreshForever({ args = process.argv.slice(2), environment = process.env,
    directory = process.cwd(), clientFactory = createBlizzardClient, onProgress = console.log } = {}) {
    // Building and importing these modules never reads credentials or authenticates.
    // The caller must obtain human consent before invoking this explicit command.
    if (!args.includes('--allow-authenticated-blizzard'))
        throw new RefreshError('Explicit consent is required. Run with --allow-authenticated-blizzard only after authorization.');
    // CI injects the two approved Actions secrets into this step's environment.
    // Never write them to a file or fall back to a different credential source.
    const env = args.includes('--from-env') ? environment : parseEnv(await readFile(resolve(directory, '.env.local'), 'utf8'));
    const configuration = {
        region: env.BLIZZARD_REGION ?? 'eu', guildId: Number(env.BLIZZARD_GUILD_ID),
        guildSlug: env.BLIZZARD_GUILD_SLUG, guildName: env.BLIZZARD_GUILD_NAME ?? 'The Flaccid Sails',
        ruleset: env.BLIZZARD_RULESET?.toLowerCase() === 'pvp' ? 'PvP' : 'PvE',
    };
    if (!configuration.guildSlug || !/^[\p{L}\p{N}-]+$/u.test(configuration.guildSlug) ||
        !Number.isSafeInteger(configuration.guildId) || configuration.guildId <= 0)
        throw new RefreshError('Configure BLIZZARD_GUILD_ID and BLIZZARD_GUILD_SLUG first.');
    if (!env.BLIZZARD_CLIENT_ID || !env.BLIZZARD_CLIENT_SECRET)
        throw new RefreshError('Blizzard client credentials are required from the selected source.');
    const started = performance.now();
    const output = resolve(directory, 'site/public/data');
    let previous;
    try { previous = JSON.parse(await readFile(resolve(output, 'snapshot.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new RefreshError('The current snapshot could not be read.'); }
    const profiles = {};
    if (sameGuild(previous, configuration)) {
        if (!validIndex.test(previous.characterIndexFile)) throw new RefreshError('Invalid saved character index.');
        const index = JSON.parse(await readFile(resolve(output, previous.characterIndexFile), 'utf8'));
        for (const [key, file] of Object.entries(index)) {
            if (!/^characters\/[a-f0-9]{64}\.json$/.test(file)) throw new RefreshError('Invalid saved character file.');
            const profile = JSON.parse(await readFile(resolve(output, file), 'utf8'));
            profiles[key] = { ...profile, gearArchive: await readGearArchive(output, profile) };
        }
    }
    const policy = JSON.parse(await readFile(resolve(directory, 'config/collection-policy.json'), 'utf8'));
    const catalog = JSON.parse(await readFile(resolve(directory, 'data/talents.json'), 'utf8'));
    const cache = await openLookupCache(directory, 'blizzard-forever');
    const log = message => onProgress(`[${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`);
    log(`Loaded ${Object.keys(profiles).length} saved character profiles.`);
    const client = clientFactory({
        clientId: env.BLIZZARD_CLIENT_ID,
        clientSecret: env.BLIZZARD_CLIENT_SECRET, region: configuration.region, cache, onProgress: log,
        intervalMs: policy.blizzardRequestIntervalMs, maxRetries: policy.maxRetries,
        maxRequests: policy.maxBlizzardRequestsPerRun
    });
    const wowheadCache = policy.wowheadItemLevelFallback === false ? undefined : await openWowheadCache(directory, profiles);
    const requireRoster = args.includes('--require-roster');
    let data;
    try {
        data = await collectForever({ client, configuration, policy, previous, profiles, wowheadCache, requireRoster, onProgress: log });
    } finally {
        if (client.stats) {
            const { requests, retries, itemCacheHits, byOperation } = client.stats;
            const breakdown = Object.entries(byOperation).map(([operation, count]) => `${operation}: ${count}`).join(', ');
            log(`Blizzard usage: ${requests} requests (${retries} retries); ${itemCacheHits} item cache hits. ${breakdown}`.trimEnd());
        }
    }
    if (requireRoster && data.sources.blizzard.roster !== 'available')
        throw new RefreshError('A fresh guild roster is required for deployment.');
    const rosterKeys = data.players.map(player => `${player.realm}/${player.name}`).sort();
    const rosterHash = createHash('sha256').update(JSON.stringify(rosterKeys)).digest('hex');
    const guild = Number(env.WARCRAFT_LOGS_GUILD_ID);
    let cached;
    if (guild && sameGuild(previous, configuration) && previous.raidRecapFile) {
        if (!validIndex.test(previous.raidRecapFile)) throw new RefreshError('Invalid saved raid recap path.');
        try {
            const recap = JSON.parse(await readFile(resolve(output, previous.raidRecapFile), 'utf8'));
            if (recap.guild === guild) cached = recap;
        } catch (error) {
            if (error.code !== 'ENOENT' || env.GITHUB_ACTIONS !== 'true') throw error;
        }
    }
    if (guild && !cached && env.GITHUB_ACTIONS === 'true') {
        log('Restoring raid history from the published guild snapshot.');
        cached = await publishedRaidRecap(configuration, guild);
    }
    const profileCache = guild ? await openLookupCache(directory, 'warcraft-logs-forever') : undefined;
    const pending = await profileCache?.get('profiles');
    const progress = new Map(pending?.guild === guild && pending.snapshot === previous?.generatedAt ? pending.entries : []);
    try {
        data.raidRecap = await collectRaidRecap(env, globalThis.fetch, data.players, cached, log, progress);
        if (!data.raidRecap && cached) throw new RefreshError('Warcraft Logs credentials are unavailable.');
        if (data.raidRecap) data.raidRecap.rosterHash = rosterHash;
    } catch (error) {
        if (error instanceof WarcraftLogsQuotaError) {
            if (progress.size) {
                await profileCache.set('profiles', { guild, snapshot: previous?.generatedAt, entries: [...progress] });
                log(`Saved ${progress.size} Warcraft Logs ranking results for retry.`);
            }
            throw error;
        }
        console.warn('Warcraft Logs recap refresh failed. Retaining the last available recap.');
        if (cached?.guild === guild) {
            if (cached.rosterHash === rosterHash) data.raidRecap = cached;
            else {
                // Older or differently scoped awards cannot be recomputed from winners alone.
                const { guild, reports, uploadOrder, reportCount, pulls, kills, nemesis, closestWipe } = cached;
                data.raidRecap = {
                    guild, reports, uploadOrder, reportCount, pulls, kills, nemesis, closestWipe,
                    mostDeaths: [], firstDeaths: []
                };
            }
        }
    }
    const snapshot = await publishForever(data, catalog, output);
    log(`Saved guild snapshot: ${snapshot.players.length} players; guild roster ${snapshot.sources.blizzard.roster}; ` +
        `${data.raidRecap?.pulls ?? 0} raid pulls; ${Object.keys(snapshot.logs).length} players with logs.`);
    return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    refreshForever().catch(error => {
        // Do not print arbitrary exceptions from filesystem, fetch, or remote JSON.
        const reason = error instanceof BlizzardError || error instanceof BlizzardLimitError ||
            error instanceof WarcraftLogsQuotaError || error instanceof RefreshError
            ? error.message : 'Check the configuration, saved data, and Blizzard response format.';
        console.error(`Forever refresh failed. ${reason} The previous snapshot was retained.`);
        process.exitCode = 1;
    });
}
