import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { meetsRosterLevel } from './collection-policy.mjs';
import { rankedGearScores } from './ranked-gear-score.mjs';
import { recordEquipment } from './gear-history.mjs';
import { readGearArchive } from './gear-archive.mjs';
import { automaticSyncEnabled, syncLocalData } from './sync-production.mjs';

const directory = 'site/public/data/';
const snapshotPath = directory + 'snapshot.json';
const characterFile = /^characters\/[a-f0-9]{64}\.json$/;

const icons = '../site-assets/v1/icons/consumables';
if (!process.env.ARTWORK_BASE_URL && existsSync(icons))
    await cp(icons, 'site/public/icons/consumables', { recursive: true });

async function prepareRoster(snapshot) {
    if (!snapshot.players?.length || !snapshot.characterIndexFile) return;
    if (!/^indexes\/[a-f0-9]{64}\.json$/.test(snapshot.characterIndexFile)) throw new Error('Invalid character index.');
    const index = JSON.parse(await readFile(directory + snapshot.characterIndexFile, 'utf8'));
    const players = snapshot.players.filter(meetsRosterLevel);
    let changed = players.length !== snapshot.players.length;
    snapshot.players = players;
    for (const player of snapshot.players) {
        const profileFile = index[`${player.realm}/${player.name}`];
        if (!profileFile) continue;
        if (!characterFile.test(profileFile)) throw new Error('Invalid character data file.');
        const profile = JSON.parse(await readFile(directory + profileFile, 'utf8'));
        const values = {
            ...rankedGearScores(player, { ...profile, gearArchive: await readGearArchive(directory, profile) }, snapshot.parameters?.maxLevel),
            estimatedCurrentItemLevel: recordEquipment(undefined, profile.equipment)?.maximum,
        };
        if (Object.entries(values).every(([key, value]) => value === player[key])) continue;
        Object.assign(player, values);
        changed = true;
    }
    if (changed) {
        const next = directory + `snapshot.rank-${process.pid}.json`;
        await writeFile(next, JSON.stringify(snapshot));
        await rename(next, snapshotPath);
    }
}

const useProduction = process.argv.includes('--sync') && automaticSyncEnabled();
if (useProduction) await syncLocalData();

let snapshot;
try {
    snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
} catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await import('./generate-demo.mjs');
}
if (snapshot) {
    if (snapshot.schemaVersion !== 2 || !['demo', 'live'].includes(snapshot.mode))
        throw new Error('Unsupported guild snapshot.');
    // Pages uses the daily BiS cache. Recomputing its scores from the local
    // catalogue would change the published ranking, even when offline.
    if (!useProduction) await prepareRoster(snapshot);
    console.log(`Using the saved ${snapshot.mode} snapshot.`);
}
