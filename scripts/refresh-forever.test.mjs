import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BlizzardError, createBlizzardClient } from './blizzard-client.mjs';
import { refreshForever } from './refresh-forever.mjs';

const args = ['--allow-authenticated-blizzard', '--from-env', '--require-roster'];
const environment = {
    BLIZZARD_CLIENT_ID: 'synthetic-ci-client', BLIZZARD_CLIENT_SECRET: 'synthetic-ci-secret',
    BLIZZARD_REGION: 'eu', BLIZZARD_RULESET: 'pve', BLIZZARD_GUILD_ID: '42',
    BLIZZARD_GUILD_SLUG: 'test-guild', BLIZZARD_GUILD_NAME: 'Test Guild',
};
const member = {
    character: {
        id: 11, name: 'First', surname: 'Last', level: 10,
        playable_class: { id: 2 }, access_token: 'synthetic-remote-token'
    }, rank: 3
};
const clientFactory = () => ({
    async get(path) {
        if (path === '/data/wow/guild/test-guild') return { id: 42, name: 'Test Guild' };
        if (path === '/data/wow/guild/test-guild/roster') return { guild: { id: 42 }, members: [member] };
        if (path === '/profile/wow/character/first-last') return { id: 11, guild: { id: 42 }, last_login_timestamp: 1234567890000 };
        throw new Error('Unexpected fixture request');
    }
});

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'forever-ci-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'config'));
    await mkdir(join(directory, 'data'));
    await writeFile(join(directory, 'config/collection-policy.json'), JSON.stringify({
        detailedLevel: 60, detailsRefreshHours: 3, inactiveAfterDays: 14, inactiveRefreshHours: 168,
        maxCharactersPerRun: 40, blizzardRequestIntervalMs: 750, maxBlizzardRequestsPerRun: 1000, maxRetries: 2,
    }));
    await writeFile(join(directory, 'data/talents.json'), JSON.stringify({ schemaVersion: 1, classes: {} }));
    return directory;
}

test('CI collects from injected credentials without an env file and persists only public data', async t => {
    const directory = await fixture(t);
    const snapshot = await refreshForever({
        args, environment, directory, clientFactory: options => {
            assert.equal(options.clientId, environment.BLIZZARD_CLIENT_ID);
            assert.equal(options.clientSecret, environment.BLIZZARD_CLIENT_SECRET);
            assert.equal(options.intervalMs, 750);
            assert.equal(options.maxRequests, 1000);
            assert.equal(options.maxRetries, 2);
            return clientFactory();
        }
    });
    assert.equal(snapshot.sources.blizzard.roster, 'available');
    assert.equal(snapshot.sources.warcraftLogs.status, 'unavailable');
    assert.equal(snapshot.players[0].name, 'First Last');
    assert.equal(snapshot.players[0].class, 'Paladin');
    assert.equal(snapshot.players[0].lastLogin, 1234567890000);
    await assert.rejects(readFile(join(directory, '.env.local')), { code: 'ENOENT' });
    const output = join(directory, 'site/public/data');
    for (const file of await readdir(output, { recursive: true })) {
        if (!file.endsWith('.json')) continue;
        const content = await readFile(join(output, file), 'utf8');
        for (const secret of [environment.BLIZZARD_CLIENT_ID, environment.BLIZZARD_CLIENT_SECRET, 'synthetic-remote-token'])
            assert.ok(!content.includes(secret));
    }
});

test('separate refreshes preserve each character’s best gear through swaps, renames and missing API levels', async t => {
    const directory = await fixture(t);
    const output = join(directory, 'site/public/data');
    const day = 86_400_000;
    let now = Date.UTC(2026, 10, 1);
    t.mock.timers.enable({ apis: ['Date'], now });
    const character = { id: 11, name: 'Ai', surname: 'Smash', level: 60, guild: { id: 42 } };
    const item = (slot, id, level, quality = 'RARE') => ({ slot: { type: slot }, item: { id }, level, quality: { type: quality } });
    let gear = [item('HEAD', 1, 60, 'EPIC'), item('CHEST', 2, 40)];
    let reported = { average_item_level: 58, equipped_item_level: 55 };
    let detailRequests = 0;
    const run = async (elapsed = day) => {
        now += elapsed;
        t.mock.timers.setTime(now);
        const snapshot = await refreshForever({
            args, environment, directory, clientFactory: () => ({
                async get(url) {
                    if (url.endsWith('/roster')) return { guild: character.guild, members: [{ character, rank: 1 }] };
                    if (url.endsWith('/equipment')) return { equipped_items: gear };
                    if (url.endsWith('/statistics')) return { health: 100 };
                    if (url === '/profile/wow/character/ai-' + character.surname.toLowerCase()) {
                        detailRequests++;
                        return { ...character, ...reported };
                    }
                    throw new BlizzardError(404);
                }
            })
        });
        const index = JSON.parse(await readFile(join(output, snapshot.characterIndexFile)));
        const profile = JSON.parse(await readFile(join(output, index['PvE/Ai ' + character.surname])));
        const archive = JSON.parse(await readFile(join(output, profile.gearArchiveFile)));
        return { player: snapshot.players[0], profile, archive, hash: snapshot.contentHash };
    };
    const first = await run();
    assert.equal(first.profile.bestGear.maximum, 50);
    assert.equal(first.profile.gearArchive, undefined);
    assert.equal(first.profile.gearArchiveFile, 'gear-history/11.json');
    assert.equal(first.archive.outfits.length, 1);
    assert.equal(first.player.gearScore, 108);
    reported = {};
    gear = [item('HEAD', 3, 61), item('CHEST', 4, 54)];
    // The gear alone gives 57. The last displayed Blizzard average was 58.
    const missing = await run();
    assert.equal(missing.player.itemLevel, -1);
    assert.equal(missing.player.equippedItemLevel, -1);
    assert.equal(missing.player.estimatedEquippedItemLevel, 58);
    assert.equal(missing.player.equippedGearScore, 117);
    assert.equal(missing.player.gearScore, 123);
    assert.equal(missing.profile.gearScoreHistory.slots.HEAD.id, 1);
    assert.equal(missing.archive.outfits.length, 2);
    assert.equal((await run()).profile.bestGear.maximum, 58);
    gear = [item('HEAD', 3, 40), item('CHEST', 4, 60)];
    const upgraded = await run();
    assert.equal(upgraded.player.estimatedEquippedItemLevel, 60);
    assert.equal(upgraded.player.itemLevel, -1);
    assert.equal(upgraded.profile.bestGear.slots.HEAD.id, 3);
    assert.deepEqual(upgraded.profile.equipment.map(i => i.id), [3, 4]);
    assert.equal((await run(1000)).hash, upgraded.hash);
    assert.equal(detailRequests, 4);

    character.surname = 'Renamed';
    gear = [item('HEAD', 3, 40)];
    const renamed = await run();
    assert.equal(renamed.player.estimatedEquippedItemLevel, 60);
    assert.equal(renamed.player.gearScore, 129);
    assert.equal(renamed.player.equippedGearScore, 40);
    assert.equal(renamed.profile.gearArchiveFile, 'gear-history/11.json');
    assert.ok(renamed.archive.items.some(item => item.id === 1));
    gear = [];
    const empty = await run();
    assert.equal(empty.player.estimatedEquippedItemLevel, 60);
    assert.equal(empty.player.gearScore, 129);
    assert.equal(empty.player.equippedGearScore, undefined);
    reported = { equipped_item_level: 42 };
    const official = await run();
    assert.equal(official.player.equippedItemLevel, 42);
    assert.equal(official.player.estimatedEquippedItemLevel, undefined);
    reported = {};
    assert.equal((await run()).player.estimatedEquippedItemLevel, 60);

    character.id = 13;
    gear = [item('HEAD', 3, 40)];
    const replacement = await run();
    assert.equal(replacement.player.estimatedEquippedItemLevel, 40);
    assert.equal(replacement.player.gearScore, 40);
    assert.equal(replacement.archive.outfits.length, 1);
    assert.equal(replacement.profile.gearArchiveFile, 'gear-history/13.json');
    await assert.rejects(readFile(join(output, first.profile.gearArchiveFile)), { code: 'ENOENT' });
});

test('separate refreshes share one week of Wowhead results across characters, including missing items', async t => {
    const directory = await fixture(t);
    const start = Date.UTC(2026, 10, 1);
    const week = 7 * 24 * 60 * 60 * 1000;
    t.mock.timers.enable({ apis: ['Date'], now: start });
    const requested = [];
    t.mock.method(globalThis, 'fetch', async url => {
        requested.push(url);
        return url.endsWith('/9') ? new Response(null, { status: 404 }) :
            Response.json({ tooltip: `Item Level <!--ilvl-->${Date.now() < start + week ? 53 : 55}</span>` });
    });
    let character;
    const gear = [8, 9].map(id => ({ item: { id }, name: 'Fixture item', slot: { type: id === 8 ? 'HEAD' : 'SHIRT' } }));
    const policyPath = join(directory, 'config/collection-policy.json');
    const policy = JSON.parse(await readFile(policyPath, 'utf8'));
    await writeFile(policyPath, JSON.stringify({ ...policy, detailsRefreshHours: 0 }));
    const refresh = async (time, id) => {
        t.mock.timers.setTime(time);
        character = { id, name: 'Sailor' + id, level: 60, guild: { id: 42 } };
        const path = '/profile/wow/character/sailor' + id;
        const snapshot = await refreshForever({
            args, environment, directory, clientFactory: () => ({
                async get(url) {
                    if (url.endsWith('/roster')) return { guild: character.guild, members: [{ character, rank: 1 }] };
                    if (url === path) return character;
                    if (url === path + '/equipment') return { equipped_items: gear };
                    if (url === path + '/statistics') return { health: 100 };
                    throw new BlizzardError(404);
                }
            })
        });
        return snapshot.players[0].estimatedEquippedItemLevel;
    };
    assert.equal(await refresh(start, 11), 53);
    assert.equal(requested.length, 2);
    assert.equal(await refresh(start + week - 1, 12), 53);
    assert.equal(requested.length, 2);
    assert.equal(await refresh(start + week, 12), 55);
    assert.deepEqual(requested.map(url => url.split('/').at(-1)), ['8', '9', '8', '9']);
});

test('consent is checked before injected credentials can be read', async () => {
    const unreadable = new Proxy({}, { get() { throw new Error('Credentials were read without consent'); } });
    await assert.rejects(refreshForever({ args: ['--from-env'], environment: unreadable }), /Explicit consent/);
});

test('missing CI credentials never fall back to a local credential file', async t => {
    const directory = await fixture(t);
    await writeFile(join(directory, '.env.local'), Object.entries(environment).map(([key, value]) => `${key}=${value}`).join('\n'));
    await assert.rejects(refreshForever({
        args, directory,
        environment: { ...environment, BLIZZARD_CLIENT_SECRET: '' },
        clientFactory() { throw new Error('Client must not be created'); },
    }), /credentials are required from the selected source/);
});

test('local collection uses its selected env file without reading injected credentials', async t => {
    const directory = await fixture(t);
    await writeFile(join(directory, '.env.local'), Object.entries(environment).map(([key, value]) => `${key}=${value}`).join('\n'));
    const unreadable = new Proxy({}, { get() { throw new Error('Unselected credential source was read'); } });
    const snapshot = await refreshForever({
        args: ['--allow-authenticated-blizzard'], directory,
        environment: unreadable, clientFactory
    });
    assert.equal(snapshot.players.length, 1);
});

test('deployment requires a fresh roster and never replaces the saved snapshot on failure', async t => {
    for (const priorSnapshot of [false, true]) {
        await t.test(priorSnapshot ? 'existing live snapshot' : 'first deployment', async t => {
            const directory = await fixture(t);
            const path = join(directory, 'site/public/data/snapshot.json');
            if (priorSnapshot) await refreshForever({ args, environment, directory, clientFactory });
            const before = priorSnapshot ? await readFile(path, 'utf8') : undefined;
            await assert.rejects(refreshForever({
                args, environment, directory,
                clientFactory: () => ({ async get() { throw new BlizzardError(404); } }),
            }), /fresh guild roster is required/);
            if (priorSnapshot) assert.equal(await readFile(path, 'utf8'), before);
            else await assert.rejects(readFile(path), { code: 'ENOENT' });
        });
    }
});

test('refresh logs progress and request counts without logging credentials or remote bodies', async t => {
    const directory = await fixture(t);
    const logs = [];
    await refreshForever({
        args, environment, directory, onProgress: message => logs.push(message),
        clientFactory: options => createBlizzardClient({
            ...options, sleep: async () => { }, fetchImpl: async url => {
                if (new URL(url).pathname === '/token') return Response.json({ access_token: 'fixture-private-token' });
                return Response.json(await clientFactory().get(new URL(url).pathname));
            }
        })
    });
    const output = logs.join('\n');
    assert.match(output, /Blizzard roster available: 1 players; 1 character profiles queued/);
    assert.match(output, /Blizzard usage: 4 requests \(0 retries\); 0 item cache hits/);
    assert.match(output, /Saved guild snapshot/);
    for (const secret of [environment.BLIZZARD_CLIENT_SECRET, 'fixture-private-token', 'synthetic-remote-token'])
        assert.ok(!output.includes(secret));
});

test('the CLI reports a rejected token request safely and keeps the published snapshot', async t => {
    const directory = await fixture(t);
    await refreshForever({ args, environment, directory, clientFactory });
    const pointer = join(directory, 'site/public/data/snapshot.json');
    const before = await readFile(pointer, 'utf8');
    const preload = join(directory, 'mock-fetch.mjs');
    await writeFile(preload, `globalThis.fetch = async () => Response.json(
        { error: 'synthetic-private-response' }, { status: 403 });`);
    const script = fileURLToPath(new URL('./refresh-forever.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', preload, script, ...args], { cwd: directory, env: environment, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Blizzard authentication returned HTTP 403/);
    for (const secret of [environment.BLIZZARD_CLIENT_ID, environment.BLIZZARD_CLIENT_SECRET, 'synthetic-private-response'])
        assert.ok(!(result.stdout + result.stderr).includes(secret));
    assert.equal(await readFile(pointer, 'utf8'), before);
});

test('a fresh empty guild roster is a valid deployment', async t => {
    const directory = await fixture(t);
    const snapshot = await refreshForever({
        args, environment, directory,
        clientFactory: () => ({
            async get(path) {
                return path.endsWith('/roster') ? { guild: { id: 42 }, members: [] } : { id: 42, name: 'Test Guild' };
            }
        }),
    });
    assert.equal(snapshot.sources.blizzard.roster, 'available');
    assert.deepEqual(snapshot.players, []);
});

test('Actions recovers older reports from Pages only on a cache miss, then reuses the saved guild snapshot', async t => {
    const directory = await fixture(t);
    const output = join(directory, 'site/public/data');
    const config = {
        directory, args, clientFactory, environment: {
            ...environment, GITHUB_ACTIONS: 'true',
            WARCRAFT_LOGS_GUILD_ID: '99', WARCRAFT_LOGS_CLIENT_ID: 'fixture', WARCRAFT_LOGS_CLIENT_SECRET: 'fixture',
        }
    };
    const closestWipe = { reportCode: 'old', name: 'Boss', fightId: 7, health: 1.5 };
    const contents = JSON.stringify({ guild: 99, closestWipe, reports: [{
        code: 'old', startTime: 123, pulls: 1, kills: 0, bosses: [],
        consumables: { pulls: [{
            bossId: 2, fightId: 7, name: 'Boss', kill: false, duration: 1234, startTime: 10,
            players: { 'PvE/First Last': { uses: [], deaths: 2, interrupts: 5 }, 'PvE/Guest': { uses: [], deaths: 4 } }
        }] },
    }, { code: 'older', startTime: 10, pulls: 3, kills: 1, bosses: [] }] });
    const raidRecapFile = 'indexes/' + createHash('sha256').update(contents).digest('hex') + '.json';
    const base = 'https://flaccid-sails.github.io/data/';
    const downloads = [], requested = [];
    let damaged = true;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (url.startsWith(base)) {
            assert.equal(init.headers, undefined);
            downloads.push(url);
            if (url === base + 'snapshot.json') return Response.json({
                mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' }, raidRecapFile,
            });
            return new Response(damaged ? '{}' : contents);
        }
        if (url.endsWith('oauth/token')) return Response.json({ access_token: 'fixture' });
        const { query, variables } = JSON.parse(init.body);
        if (query.includes('query RaidReports')) return Response.json({ data: { reportData: { reports: {
            data: [1, 2, 3, 4, 5].map(n => ({ code: 'new' + n, visibility: 'public' })),
        } } } });
        requested.push(variables.code);
        return Response.json({ data: { reportData: { report: { fights: [] } } } });
    });
    await assert.rejects(refreshForever(config), /Invalid published raid recap/);
    await assert.rejects(readFile(join(output, 'snapshot.json')), { code: 'ENOENT' });
    damaged = false;
    downloads.length = 0;
    const first = await refreshForever(config);
    const recap = JSON.parse(await readFile(join(output, first.raidRecapFile)));
    assert.deepEqual(recap.uploadOrder, ['old', 'older']);
    assert.deepEqual([recap.reportCount, recap.pulls, recap.kills], [2, 4, 1]);
    assert.deepEqual(recap.mostDeaths, [{ name: 'First Last', count: 2 }]);
    assert.deepEqual(recap.details.interrupts, [{ name: 'First Last', count: 5 }]);
    assert.deepEqual(recap.closestWipe, closestWipe);
    assert.deepEqual(recap.firstDeaths, []);
    assert.deepEqual(recap.details.lastDeaths, []);
    const second = await refreshForever(config);
    assert.equal(second.raidRecapFile, first.raidRecapFile);
    assert.deepEqual(downloads, [base + 'snapshot.json', base + raidRecapFile]);
    assert.deepEqual([...new Set(requested)], ['new1', 'new2', 'new3', 'new4', 'new5']);
});

test('a failed Warcraft Logs refresh retains reports without publishing awards from an old or different roster', async t => {
    const directory = await fixture(t);
    const output = join(directory, 'site/public/data');
    const config = { args, environment, directory, clientFactory };
    const previous = await refreshForever(config);
    const raidRecapFile = 'indexes/' + 'a'.repeat(64) + '.json';
    const reports = [{ code: 'raid', title: 'Mixed raid' }];
    for (const rosterHash of [undefined, 'different-roster']) {
        await writeFile(join(output, raidRecapFile), JSON.stringify({
            guild: 99, rosterHash, reports,
            reportCount: 1, pulls: 2, kills: 1, nemesis: [], mostDeaths: [{ name: 'Guest', count: 10 }]
        }));
        await writeFile(join(output, 'snapshot.json'), JSON.stringify({ ...previous, raidRecapFile }));
        const snapshot = await refreshForever({
            ...config, environment: {
                ...environment, WARCRAFT_LOGS_GUILD_ID: '99',
                WARCRAFT_LOGS_CLIENT_ID: 'fixture', WARCRAFT_LOGS_CLIENT_SECRET: 'fixture', WARCRAFT_LOGS_ZONE_IDS: 'invalid'
            }
        });
        const cached = JSON.parse(await readFile(join(output, snapshot.raidRecapFile), 'utf8'));
        assert.deepEqual(cached.reports, reports);
        assert.equal(cached.pulls, 2);
        assert.equal(cached.rosterHash, undefined);
        assert.deepEqual(cached.mostDeaths, []);
    }
});
