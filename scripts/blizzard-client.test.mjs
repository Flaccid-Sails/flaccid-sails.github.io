import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlizzardClient } from './blizzard-client.mjs';
import { openLookupCache } from './lookup-cache.mjs';

const credentials = { clientId: 'fixture-id', clientSecret: 'fixture-secret', region: 'eu' };
const token = () => Response.json({ access_token: 'fixture-token' });
const roster = '/data/wow/guild/test/roster';
const media = '/data/wow/media/item/5';
const catalog = '/data/wow/item/5';
const pinnedCatalog = `${catalog}?namespace=static-1.60.1_70399-forever-eu`;
const missing = '/data/wow/item/6';
const icon = { assets: [{ key: 'icon', value: 'https://render.worldofwarcraft.com/icons/item.jpg' }] };
const dayMs = 86_400_000;

async function directory(t) {
    const path = await mkdtemp(join(tmpdir(), 'forever-blizzard-cache-'));
    t.after(() => rm(path, { recursive: true, force: true }));
    return path;
}

test('item lookups share a persistent cache without caching roster data or raw responses', async t => {
    const path = await directory(t);
    const calls = [];
    let now = Date.UTC(2026, 10, 1);
    const makeClient = async () => createBlizzardClient({
        ...credentials, sleep: async () => { }, now: () => now,
        cache: await openLookupCache(path, 'blizzard-forever'), fetchImpl: async url => {
            const route = new URL(url).pathname;
            calls.push(route);
            if (route === '/token') return token();
            if (route === roster) return Response.json({ members: [] });
            if (route === media) return Response.json({ ...icon, token: 'fixture-remote-secret' });
            if (route === catalog) return Response.json({ id: 5, level: { value: 60 }, token: 'fixture-remote-secret' });
            if (route === missing) return new Response(null, { status: 404 });
            assert.fail('Unexpected request');
        }
    });
    const first = await makeClient();
    await first.get(roster);
    assert.deepEqual(await first.get(media), icon);
    assert.deepEqual(await first.get(catalog), { id: 5, level: 60 });
    assert.deepEqual(await first.get(pinnedCatalog), { id: 5, level: 60 });
    await assert.rejects(first.get(missing), /404/);
    assert.deepEqual(await first.get(`https://eu.api.blizzard.com${media}?locale=en_GB&namespace=profile-forever-eu`), icon);
    assert.equal(first.stats.itemCacheHits, 1);
    assert.deepEqual(calls, ['/token', roster, media, catalog, catalog, missing]);

    const root = join(path, '.cache', 'blizzard-forever');
    const files = await readdir(root);
    assert.equal(files.length, 4);
    for (const file of files) assert.doesNotMatch(await readFile(join(root, file), 'utf8'), /fixture|members/);

    calls.length = 0;
    const warm = await makeClient();
    await warm.get(roster);
    await warm.get(media);
    await warm.get(catalog);
    await assert.rejects(warm.get(missing), /404/);
    assert.deepEqual(calls, ['/token', roster]);
    assert.equal(warm.stats.itemCacheHits, 3);

    calls.length = 0;
    now += dayMs;
    await warm.get(media);
    await assert.rejects(warm.get(missing), /404/);
    now += 6 * dayMs;
    await warm.get(media);
    assert.deepEqual(calls, [missing, media]);
});

test('a per-run budget counts authentication, failed calls, and retries before sending', async () => {
    let requests = 0;
    const client = createBlizzardClient({
        ...credentials, maxRequests: 3, sleep: async () => { }, fetchImpl: async url => {
            requests++;
            return new URL(url).pathname === '/token' ? token() : new Response(null, { status: 503 });
        }
    });
    await assert.rejects(client.get(roster), /request budget reached/);
    assert.equal(requests, 3);
    assert.deepEqual(client.stats, {
        requests: 3, retries: 1, itemCacheHits: 0,
        byOperation: { authentication: 1, 'guild roster': 2 }
    });
});

test('HTTP 429 stops calls immediately and persists Retry-After across refreshes', async t => {
    const path = await directory(t);
    let now = Date.UTC(2026, 10, 1);
    const calls = [];
    const sleeps = [];
    const makeClient = async rateLimited => createBlizzardClient({
        ...credentials, now: () => now,
        sleep: async ms => sleeps.push(ms), cache: await openLookupCache(path, 'blizzard-forever'), fetchImpl: async url => {
            const route = new URL(url).pathname;
            calls.push(route);
            if (route === '/token') return token();
            return rateLimited ? new Response(null, { status: 429, headers: { 'Retry-After': '2400' } }) : Response.json({ members: [] });
        }
    });
    await assert.rejects((await makeClient(true)).get(roster), /HTTP 429.*00:40:00/);
    assert.deepEqual(calls, ['/token', roster]);
    assert.deepEqual(sleeps, [500]);
    now += 2_399_000;
    await assert.rejects((await makeClient(false)).get(roster), /HTTP 429/);
    assert.deepEqual(calls, ['/token', roster]);
    now += 1000;
    assert.deepEqual(await (await makeClient(false)).get(roster), { members: [] });
    assert.deepEqual(calls, ['/token', roster, '/token', roster]);
});

test('Retry-After supports HTTP dates and defaults to one hour when absent', async () => {
    const now = Date.UTC(2026, 10, 1);
    for (const [headers, expected] of [
        [{ 'Retry-After': new Date(now + 600_000).toUTCString() }, '00:10:00'],
        [{}, '01:00:00'],
    ]) {
        const client = createBlizzardClient({
            ...credentials, now: () => now, sleep: async () => { },
            fetchImpl: async () => new Response(null, { status: 429, headers })
        });
        await assert.rejects(client.get(roster), new RegExp(`HTTP 429.*${expected}`));
        assert.equal(client.stats.requests, 1);
    }
});
