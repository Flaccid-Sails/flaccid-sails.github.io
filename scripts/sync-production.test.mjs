import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { automaticSyncEnabled, syncProduction } from './sync-production.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const base = 'https://flaccid-sails.github.io/data/';

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'guild-sync-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const files = new Map();
    const requests = [];
    function dataset(kind, data) {
        const content = JSON.stringify(data);
        const file = `${kind}/${digest(content)}.json`;
        files.set(file, content);
        return file;
    }
    const gearArchiveFile = 'gear-history/42.json';
    const profile = { gearArchiveFile, gearArchiveHash: digest('{"outfits":[]}') };
    files.set(gearArchiveFile, '{"outfits":[]}');
    const character = dataset('characters', profile);
    const report = dataset('reports', { code: 'abc' });
    const snapshot = {
        generatedAt: '2026-12-21T08:47:05.281Z', schemaVersion: 2, mode: 'live',
        guild: { id: 80523, region: 'eu', ruleset: 'PvE' },
        players: [{ id: 42, name: 'Test', realm: 'PvE', level: 60, rankedGearScore: 709 }], logs: {}, zones: [],
        characterIndexFile: dataset('indexes', { 'PvE/Test': character }),
        reportIndexFile: dataset('indexes', [{ code: 'abc', file: report }]),
        dashboardFile: dataset('indexes', []),
        raidRecapFile: dataset('indexes', { guild: 834136 }),
        talentCatalogFile: dataset('catalog', { classes: {} }),
    };
    const sync = () => syncProduction(directory, async (url, options) => {
        assert.ok(url.startsWith(base));
        assert.equal(options.redirect, 'error');
        const path = url.slice(base.length);
        requests.push(path);
        if (path === 'snapshot.json') return Response.json(snapshot);
        const file = path.split('?')[0];
        if (file === gearArchiveFile) assert.equal(path, `${file}?v=${profile.gearArchiveHash}`);
        return files.has(file) ? new Response(files.get(file)) : new Response(null, { status: 404 });
    });
    return { directory, sync, snapshot, files, requests, dataset, profile, character };
}

test('sync follows every published reference, reuses verified files and repairs corrupt cached data', async t => {
    const { directory, sync, snapshot, files, requests, character } = await fixture(t);
    assert.equal((await sync()).updated, files.size + 1);
    for (const [file, content] of files) assert.equal(await readFile(join(directory, file), 'utf8'), content);
    assert.equal(await readFile(join(directory, 'snapshot.json'), 'utf8'), JSON.stringify(snapshot));
    requests.length = 0;
    assert.equal((await sync()).updated, 0);
    assert.deepEqual(requests, ['snapshot.json']);
    await writeFile(join(directory, character), '{}');
    requests.length = 0;
    assert.equal((await sync()).updated, 1);
    assert.deepEqual(requests, ['snapshot.json', character]);
    assert.equal(await readFile(join(directory, character), 'utf8'), files.get(character));
});

test('a failed download or mismatched gear archive leaves the previous snapshot and gear intact', async t => {
    const { directory, sync, snapshot, files, dataset, profile } = await fixture(t);
    await sync();
    const previous = JSON.stringify(snapshot);
    const oldGear = files.get(profile.gearArchiveFile);
    const newGear = '{"outfits":[{}]}';
    profile.gearArchiveHash = digest(newGear);
    snapshot.characterIndexFile = dataset('indexes', { 'PvE/Test': dataset('characters', profile) });
    await assert.rejects(sync(), /failed verification/);
    files.set(profile.gearArchiveFile, newGear);
    const missing = dataset('reports', { code: 'new' });
    snapshot.reportIndexFile = dataset('indexes', [{ file: missing }]);
    files.delete(missing);
    await assert.rejects(sync(), /HTTP 404/);
    assert.equal(await readFile(join(directory, 'snapshot.json'), 'utf8'), previous);
    assert.equal(await readFile(join(directory, profile.gearArchiveFile), 'utf8'), oldGear);
    files.set(missing, '{"code":"new"}');
    await sync();
    assert.equal(await readFile(join(directory, profile.gearArchiveFile), 'utf8'), newGear);
});

test('sync rejects other guilds, non-live data and paths outside the published dataset', async t => {
    const { sync, snapshot, requests, dataset } = await fixture(t);
    snapshot.guild.id = 42;
    await assert.rejects(sync(), /Unexpected/);
    snapshot.guild.id = 80523;
    snapshot.mode = 'demo';
    await assert.rejects(sync(), /Unexpected/);
    snapshot.mode = 'live';
    snapshot.characterIndexFile = dataset('indexes', { 'PvE/Test': '../bad.json' });
    await assert.rejects(sync(), /Invalid published characters path/);
    assert.ok(!requests.some(path => path.includes('..')));
});

test('automatic sync stays out of CI and deliberately offline work', () => {
    assert.equal(automaticSyncEnabled({}), true);
    assert.equal(automaticSyncEnabled({ CI: 'true' }), false);
    assert.equal(automaticSyncEnabled({ GITHUB_ACTIONS: 'true' }), false);
    assert.equal(automaticSyncEnabled({ SYNC_PRODUCTION: '0' }), false);
});

test('synced startup preserves published GearScores and can reuse the same snapshot offline', async t => {
    const { directory, snapshot, files } = await fixture(t);
    files.set('snapshot.json', JSON.stringify(snapshot));
    const mock = join(directory, 'pages.mjs');
    await writeFile(mock, `const files = ${JSON.stringify(Object.fromEntries(files))};
        globalThis.fetch = async url => new Response(files[new URL(url).pathname.slice('/data/'.length)]);`);
    const prepare = () => execFileSync(process.execPath, ['--import', mock, resolve('scripts/prepare-data.mjs'), '--sync'], {
        cwd: directory, env: { ...process.env, CI: '', GITHUB_ACTIONS: '', SYNC_PRODUCTION: '1' },
        encoding: 'utf8', stdio: 'pipe',
    });
    const pointer = join(directory, 'site/public/data/snapshot.json');
    assert.match(prepare(), /Production snapshot/);
    assert.equal(await readFile(pointer, 'utf8'), files.get('snapshot.json'));
    await writeFile(mock, "globalThis.fetch = async () => { throw new Error('offline'); };");
    assert.match(prepare(), /saved live snapshot/);
    assert.equal(await readFile(pointer, 'utf8'), files.get('snapshot.json'));
});
