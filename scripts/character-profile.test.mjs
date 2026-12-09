import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = await readFile(new URL('../site/src/utils/data.ts', import.meta.url), 'utf8');
const code = stripTypeScriptTypes(`import.meta.env = { BASE_URL: '/' };\n${source}`);
const moduleUrl = `data:text/javascript,${encodeURIComponent(code)}`;
const indexFile = `indexes/${'a'.repeat(64)}.json`;
const profileFile = `characters/${'b'.repeat(64)}.json`;
const key = 'PvE/Leather Sword';
const equipment = [{ slot: 'HEAD', id: 1 }];
const snapshot = {
    schemaVersion: 2, players: [], characterIndexFile: indexFile, reportIndexFile: indexFile,
    dashboardFile: indexFile, talentCatalogFile: `catalog/${'c'.repeat(64)}.json`,
};

function mockGuild(t, respondToProfile) {
    const profileRequests = [];
    t.mock.method(globalThis, 'fetch', async (url, { cache }) => {
        if (url === '/data/snapshot.json') return Response.json(snapshot);
        if (url === `/data/${indexFile}`) return Response.json({ [key]: profileFile });
        assert.equal(url, `/data/${profileFile}`);
        profileRequests.push(cache);
        return respondToProfile(cache);
    });
    return profileRequests;
}

test('reopening retries a cached 404 even if the snapshot and profile URLs are unchanged', async t => {
    let profileAvailable = false;
    const requests = mockGuild(t, cache => cache === 'reload' && profileAvailable
        ? Response.json({ equipment })
        : new Response(null, { status: 404 }));

    const firstPage = await import(`${moduleUrl}#initial`);
    await assert.rejects(firstPage.readData(`/equipment/${key}`), /404/);
    const reloadedPage = await import(`${moduleUrl}#reloaded`);
    await assert.rejects(reloadedPage.readData(`/equipment/${key}`), /404/);

    profileAvailable = true;
    assert.deepEqual(await reloadedPage.readData(`/equipment/${key}`), equipment);
    assert.deepEqual(await reloadedPage.readData(`/equipment/${key}`), equipment);
    assert.deepEqual(requests, ['force-cache', 'reload', 'force-cache', 'reload', 'force-cache', 'reload']);
});

test('a fresh profile replaces an incomplete response held in memory', async t => {
    const statistics = { health: 100 };
    const requests = mockGuild(t, cache => Response.json(cache === 'reload' ? { equipment, statistics } : { statistics }));
    const { readData } = await import(`${moduleUrl}#incomplete`);

    assert.deepEqual(await readData(`/statistics/${key}`), statistics);
    assert.deepEqual(await readData(`/equipment/${key}`), equipment);
    assert.deepEqual(await readData(`/equipment/${key}`), equipment);
    assert.deepEqual(requests, ['force-cache', 'reload']);
});
