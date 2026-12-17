import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBlizzardClient, BlizzardError, BlizzardLimitError } from './blizzard-client.mjs';
import { characterRender, characterTalents, collectForever, mapPlayer, mapEquipment, mapStatistics } from './forever-data.mjs';
import { publishForever } from './refresh-forever.mjs';
import { createCatalogItemLookup } from './item-levels.mjs';
import { recordEquipment, recordGearScore } from './gear-history.mjs';
import { scoreItem } from './gear-score.mjs';
import { openWowheadCache } from './wowhead-cache.mjs';

const configuration = { region: 'eu', ruleset: 'PvE', guildId: 42, guildSlug: 'test-guild', guildName: 'Test Guild' };
const policy = {
    detailedLevel: 60, maxCharactersPerRun: 2, detailsRefreshHours: 6, inactiveAfterDays: 14,
    inactiveRefreshHours: 168, wowheadItemLevelFallback: false
};
const summary = {
    id: 11, name: 'First', surname: 'Last', level: 60,
    character_class: { name: 'Paladin' }, guild: { id: 42 }, last_login_timestamp: Date.now(),
    access_token: 'fixture-token', client_secret: 'fixture-secret'
};
const roster = { guild: { id: 42 }, members: [{ character: summary, rank: 3 }] };
const equipment = {
    equipped_items: [{
        item: { id: 5 }, name: 'Test sword', slot: { type: 'MAIN_HAND' },
        quality: { type: 'COMMON' }, level: { value: 9 }, weapon: { damage: { display_string: '10 - 16 Damage' } }
    }]
};
const statistics = { health: 230, strength: { base: 30, effective: 31 }, melee_crit: { value: 4.616 }, power_type: { name: 'Mana' } };

function mockClient(routes) {
    const calls = [];
    return {
        calls, async get(path) {
            calls.push(path);
            if (!(path in routes)) throw new BlizzardError(404);
            if (routes[path] instanceof Error) throw routes[path];
            return structuredClone(routes[path]);
        }
    };
}

test('Blizzard-only collection uses realmless guild and character routes and publishes no log dependency', async () => {
    const client = mockClient({
        '/data/wow/guild/test-guild': { id: 42, name: 'Test Guild' },
        '/data/wow/guild/test-guild/roster': roster,
        '/profile/wow/character/first-last': summary,
        '/profile/wow/character/first-last/equipment': equipment,
        '/profile/wow/character/first-last/statistics': statistics,
    });
    const data = await collectForever({ client, configuration, policy });
    assert.equal(data.players[0].name, 'First Last');
    assert.equal(data.players[0].realm, 'PvE');
    assert.equal(data.players[0].equipmentAvailable, true);
    assert.equal(data.players[0].talentsAvailable, false);
    assert.equal(data.sources.blizzard.roster, 'available');
    assert.equal(data.sources.warcraftLogs.status, 'unavailable');
    assert.equal(data.profiles['PvE/First Last'].statistics.strength, 31);
    assert.ok(!JSON.stringify(data).includes('fixture-token'));
    assert.ok(!JSON.stringify(data).includes('fixture-secret'));
    assert.ok(client.calls.every(path => path.startsWith('/data/wow/guild/') || path.startsWith('/profile/wow/character/')));
    const directory = await mkdtemp(join(tmpdir(), 'forever-publish-'));
    try {
        const snapshot = await publishForever(data, { schemaVersion: 1, classes: {} }, directory);
        const index = JSON.parse(await readFile(join(directory, snapshot.reportIndexFile), 'utf8'));
        assert.deepEqual(index, []);
        assert.deepEqual(snapshot.logs, {});
        assert.deepEqual(snapshot.zones, []);
        assert.equal(snapshot.mode, 'live');
        assert.equal(JSON.parse(await readFile(join(directory, 'snapshot.json'), 'utf8')).guild.id, 42);
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a missing roster is unavailable, never demo players or evidence of an empty guild', async () => {
    const client = mockClient({});
    const previous = { mode: 'demo', players: [{ name: 'Demo player' }] };
    const data = await collectForever({ client, configuration, policy, previous });
    assert.deepEqual(data.players, []);
    assert.equal(data.sources.blizzard.roster, 'unavailable');
    assert.equal(data.parameters.lastUpdate, undefined);
    assert.deepEqual(client.calls, ['/data/wow/guild/test-guild', '/data/wow/guild/test-guild/roster']);
});

test('only characters at level 10 or higher join the roster, including after levelling up', async () => {
    const character = { ...summary, level: 9, average_item_level: 60 };
    const members = [{ character }, { character: { ...summary, id: 12, name: 'Other', level: 10 } }];
    const client = mockClient({ '/data/wow/guild/test-guild/roster': { ...roster, members } });
    const first = await collectForever({ client, configuration, policy });
    assert.deepEqual(first.players.map(player => player.id), [12]);
    character.level = 10;
    const next = await collectForever({ client, configuration, policy, previous: { ...first, mode: 'live' } });
    assert.deepEqual(next.players.map(player => player.id), [11, 12]);
});

test('a temporarily unavailable guild retains the matching live roster and details from level 10', async () => {
    const player = mapPlayer({ ...summary, level: 10 });
    const low = mapPlayer({ ...summary, id: 12, name: 'Low', level: 9 });
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE', name: 'Test Guild' },
        players: [player, low], parameters: { lastUpdate: 100 }
    };
    const saved = { equipment: [], statistics: {}, fetchedAt: Date.now() };
    const data = await collectForever({
        client: mockClient({}), configuration, policy, previous,
        profiles: { 'PvE/First Last': saved, 'PvE/Low Last': saved }
    });
    assert.deepEqual(data.players, [player]);
    assert.deepEqual(data.profiles, { 'PvE/First Last': saved });
    assert.equal(data.sources.blizzard.roster, 'cached');
    assert.equal(data.parameters.lastUpdate, 100);
    const changedGuild = await collectForever({ client: mockClient({}), configuration: { ...configuration, guildId: 43 }, policy, previous });
    assert.deepEqual(changedGuild.players, []);
});

test('rechecking a first unavailable snapshot does not invent a cached roster', async () => {
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE', name: 'Test Guild' },
        players: [], parameters: {}
    };
    const data = await collectForever({ client: mockClient({}), configuration, policy, previous });
    assert.equal(data.sources.blizzard.roster, 'unavailable');
    assert.equal(data.parameters.lastUpdate, undefined);
});

test('an actually empty roster clears old membership; a mismatched guild or transient failure is fatal', async () => {
    const data = await collectForever({ client: mockClient({ '/data/wow/guild/test-guild/roster': { guild: { id: 42 }, members: [] } }), configuration, policy });
    assert.equal(data.sources.blizzard.roster, 'available');
    assert.deepEqual(data.players, []);
    await assert.rejects(collectForever({ client: mockClient({ '/data/wow/guild/test-guild': { id: 99 } }), configuration, policy }), /does not match/);
    await assert.rejects(collectForever({ client: mockClient({ '/data/wow/guild/test-guild': new BlizzardError(503) }), configuration, policy }), /503/);
});

test('a roster login skips the lower-level summary, while unavailable details do not break the roster', async () => {
    const client = mockClient({
        '/data/wow/guild/test-guild/roster': {
            guild: { id: 42 }, members: [
                { character: { ...summary, level: 10 }, rank: 3 },
                { character: { ...summary, id: 12, name: 'Other' }, rank: 4 },
            ]
        }
    });
    const data = await collectForever({ client, configuration, policy });
    assert.equal(data.players.length, 2);
    assert.equal(data.sources.blizzard.roster, 'available');
    assert.ok(!client.calls.some(path => path.includes('first-last')));
    assert.ok(client.calls.some(path => path.endsWith('other-last')));
    assert.equal(data.players[1].equipmentAvailable, false);
});

test('lower levels cache just the login lookup and get full details immediately at level 60', async () => {
    const path = '/profile/wow/character/first-last';
    const character = { ...summary, level: 59, last_login_timestamp: undefined };
    const routes = {
        '/data/wow/guild/test-guild/roster': { ...roster, members: [{ character }] },
        [path]: { ...summary, level: 59 },
    };
    const client = mockClient(routes);
    const first = await collectForever({ client, configuration, policy });
    assert.equal(first.players[0].lastLogin, summary.last_login_timestamp);
    assert.deepEqual(client.calls.filter(url => url.startsWith('/profile/')), [path]);
    const cached = { previous: { ...first, mode: 'live' }, profiles: first.profiles };
    const next = mockClient(routes);
    const data = await collectForever({ client: next, configuration, policy, ...cached });
    assert.equal(data.players[0].lastLogin, summary.last_login_timestamp);
    assert.ok(!next.calls.includes(path));
    character.level = routes[path].level = 60;
    await collectForever({ client: next, configuration, policy, ...cached });
    assert.ok(next.calls.includes(path + '/equipment'));
});

test('reaching the Blizzard limit after fetching the roster defers remaining profiles without losing their saved data', async () => {
    const first = { ...summary, id: 21, name: 'A' };
    const second = { ...summary, id: 22, name: 'B' };
    const client = mockClient({
        '/data/wow/guild/test-guild/roster': {
            ...roster, members: [
                { character: first, rank: 1 }, { character: second, rank: 2 }, { character: summary, rank: 3 },
            ]
        }, '/profile/wow/character/a-last': first,
        '/profile/wow/character/b-last': new BlizzardLimitError('Blizzard request budget reached.')
    });
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' },
        players: [mapPlayer(second)], parameters: { lastUpdate: 1 }
    };
    const saved = { fetchedAt: 0, detailsVersion: 5, equipment: [], statistics: { health: 100 } };
    const logs = [];
    const data = await collectForever({
        client, configuration, policy: { ...policy, maxCharactersPerRun: 3 }, previous,
        profiles: { 'PvE/B Last': saved }, onProgress: message => logs.push(message)
    });
    assert.equal(data.sources.blizzard.roster, 'available');
    assert.ok(data.profiles['PvE/A Last'].fetchedAt > 0);
    assert.deepEqual(data.profiles['PvE/B Last'], saved);
    assert.ok(!client.calls.includes('/profile/wow/character/first-last'));
    assert.ok(logs.some(message => message.includes('Deferring 2 character profiles')));
});

test('fresh cached details are reused within policy limits', async () => {
    const player = { ...mapPlayer(summary), equipmentAvailable: true };
    const previous = { mode: 'live', guild: { ...configuration, id: 42, name: 'Test Guild' }, players: [player], parameters: { lastUpdate: 100 } };
    const client = mockClient({ '/data/wow/guild/test-guild/roster': roster });
    const data = await collectForever({
        client, configuration, policy, previous,
        profiles: { 'PvE/First Last': { equipment: [], statistics: {}, fetchedAt: Date.now(), detailsVersion: 5 } }
    });
    assert.equal(data.players[0].equipmentAvailable, true);
    assert.ok(!client.calls.some(path => path.startsWith('/profile/')));
});

test('an exhausted character request preserves its last complete details and the next run retries it', async () => {
    const path = '/profile/wow/character/first-last';
    const key = 'PvE/First Last';
    const second = { ...summary, name: 'Second', id: 12 };
    const routes = {
        '/data/wow/guild/test-guild/roster': {
            ...roster, members: [
                { character: summary, rank: 1 }, { character: second, rank: 2 },
            ]
        },
        [path]: { ...summary, average_item_level: 60 },
        [path + '/equipment']: {
            equipped_items: [{
                ...equipment.equipped_items[0],
                media: { key: { href: '/data/wow/media/item/5' } }
            }]
        },
        [path + '/statistics']: statistics,
        '/data/wow/media/item/5': new BlizzardError(503),
        '/profile/wow/character/second-last': { ...second, average_item_level: 55 },
    };
    const player = { ...mapPlayer(summary), itemLevel: 50, characterPortrait: 'https://render.worldofwarcraft.com/old.jpg' };
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' },
        players: [player], parameters: { lastUpdate: 1 }
    };
    const saved = {
        equipment: [{ id: 9 }], statistics: { health: 100 }, talentBuilds: [{ name: 'Active' }],
        detailsVersion: 5, fetchedAt: 0
    };
    const failed = mockClient(routes);
    const data = await collectForever({ client: failed, configuration, policy, previous, profiles: { [key]: saved } });
    assert.ok(failed.calls.indexOf('/data/wow/media/item/5') < failed.calls.indexOf('/profile/wow/character/second-last'));
    assert.equal(data.sources.blizzard.roster, 'available');
    assert.deepEqual(data.profiles[key], saved);
    assert.deepEqual(data.players[0], { ...player, rank: 1, equipmentAvailable: true, talentsAvailable: true });
    assert.equal(data.players[1].itemLevel, 55);

    const client = mockClient({ ...routes, '/data/wow/media/item/5': { assets: [] } });
    const recovered = await collectForever({ client, configuration, policy, previous: { ...data, mode: 'live' }, profiles: data.profiles });
    assert.equal(recovered.players[0].itemLevel, 60);
    assert.equal(recovered.profiles[key].equipment[0].id, 5);
    assert.ok(recovered.profiles[key].fetchedAt > saved.fetchedAt);
    assert.ok(!client.calls.includes('/profile/wow/character/second-last'));
});

test('a new character with a timed-out profile remains on the roster and eligible for details', async () => {
    const path = '/profile/wow/character/first-last';
    const routes = { '/data/wow/guild/test-guild/roster': roster, [path]: new BlizzardError(408) };
    const partial = await collectForever({ client: mockClient(routes), configuration, policy });
    assert.deepEqual(partial.profiles, {});
    assert.equal(partial.players[0].itemLevel, -1);
    assert.equal(partial.players[0].equipmentAvailable, false);
    const recovered = await collectForever({
        client: mockClient({ ...routes, [path]: { ...summary, average_item_level: 52 } }),
        configuration, policy, previous: { ...partial, mode: 'live' }, profiles: partial.profiles
    });
    assert.equal(recovered.players[0].itemLevel, 52);
});

test('a level-60 profile backfills Blizzard media and talents, then serves both from cache', async () => {
    const path = '/profile/wow/character/first-last';
    const key = 'PvE/First Last';
    const group = {
        is_active: true, specializations: [{
            specialization: { name: 'Holy' }, spent_points: 2,
            talents: [{ talent: { name: 'Divine Strength' }, talent_rank: 2 }]
        }]
    };
    const specs = { character: { id: 11 }, specialization_groups: [group] };
    const render = 'https://render.worldofwarcraft.com/forever-eu/character/1/11-main-raw.png';
    const portrait = 'https://render.worldofwarcraft.com/forever-eu/character/1/11-avatar.jpg';
    const media = {
        character: { id: 11 }, assets: [
            { key: 'avatar-sd', value: portrait.replace('avatar.jpg', 'avatar-sd.jpg') },
            { key: 'main-raw', value: render }, { key: 'avatar', value: portrait },
        ]
    };
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' },
        players: [mapPlayer(summary)], parameters: { lastUpdate: 1 }
    };
    const routes = {
        '/data/wow/guild/test-guild/roster': roster, [path]: summary,
        [path + '/specializations']: specs, [path + '/character-media']: media,
        [path + '/statistics']: statistics, [path + '/equipment']: equipment
    };
    const collected = await collectForever({
        client: mockClient(routes), configuration, policy, previous,
        profiles: { [key]: { fetchedAt: Date.now(), detailsVersion: 2, equipment: [], statistics: {} } }
    });
    assert.equal(collected.players[0].characterRender, render);
    assert.equal(collected.players[0].characterPortrait, portrait);
    assert.equal(collected.players[0].talentsAvailable, true);
    assert.deepEqual(collected.profiles[key].talentBuilds, [{ name: 'Active', ranks: { 'Holy/Divine Strength': 2 } }]);
    const cachedClient = mockClient(routes);
    const cached = await collectForever({
        client: cachedClient, configuration, policy,
        previous: { ...collected, mode: 'live' }, profiles: collected.profiles
    });
    assert.equal(cached.players[0].talentsAvailable, true);
    assert.equal(cached.players[0].characterRender, render);
    assert.equal(cached.players[0].characterPortrait, portrait);
    assert.ok(cachedClient.calls.every(call => !call.startsWith('/profile/')));
    const partial = await collectForever({
        client: mockClient({ ...routes, [path + '/equipment']: new BlizzardError(404) }),
        configuration, policy
    });
    assert.equal(partial.players[0].equipmentAvailable, false);
    assert.equal(partial.players[0].talentsAvailable, true);
    assert.equal(characterRender(media, 12), undefined);
    assert.equal(characterRender({ ...media, assets: [{ key: 'main-raw', value: render + '?token=fixture' }] }, 11), undefined);
    assert.equal(characterTalents(specs, 12), undefined);
    group.specializations[0].spent_points = 5;
    assert.equal(characterTalents(specs, 11), undefined);
});

test('a refreshed portrait uses the SD avatar if needed and drops unavailable or mismatched avatars', async () => {
    const path = '/profile/wow/character/first-last';
    const base = 'https://render.worldofwarcraft.com/forever-eu/character/1/11';
    const sd = { key: 'avatar-sd', value: base + '-avatar-sd.jpg' };
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' }, parameters: { lastUpdate: 1 },
        players: [{ ...mapPlayer(summary), characterPortrait: base + '-avatar.jpg' }]
    };
    for (const [media, expected] of [
        [{ character: { id: 11 }, assets: [sd] }, sd.value],
        [{ character: { id: 12 }, assets: [sd] }, undefined],
        [{ character: { id: 11 }, assets: [{ key: 'avatar', value: base + '-avatar.jpg?token=fixture' }] }, undefined],
        [{ character: { id: 11 }, assets: [{ key: 'main-raw', value: base + '-main-raw.png' }] }, undefined],
    ]) {
        const client = mockClient({ '/data/wow/guild/test-guild/roster': roster, [path]: summary, [path + '/character-media']: media });
        const { players } = await collectForever({ client, configuration, policy, previous });
        assert.equal(players[0].characterPortrait, expected);
        assert.equal(players[0].image, 'icons/class_paladin.webp');
        assert.equal(client.calls.filter(url => url.endsWith('/character-media')).length, 1);
    }
});

test('both published image URLs follow gear changes even when Blizzard reuses its URLs and item level', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'forever-gear-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = '/profile/wow/character/first-last';
    const base = 'https://render.worldofwarcraft.com/forever-eu/character/1/11';
    const originals = [base + '-main-raw.png', base + '-avatar.jpg'];
    const media = {
        character: { id: 11 }, assets: [
            { key: 'main-raw', value: originals[0] }, { key: 'avatar', value: originals[1] },
        ]
    };
    const sword = equipment.equipped_items[0];
    const helm = { ...sword, slot: { type: 'HEAD' }, item: { id: 6 } };
    const otherHelm = { ...helm, item: { id: 7 } };
    let now = Date.now(), previous, profiles;
    async function refresh(items, stats = statistics) {
        now += 7 * 3_600_000;
        const client = mockClient({
            '/data/wow/guild/test-guild/roster': roster, [path]: summary,
            [path + '/character-media']: media, [path + '/statistics']: stats,
            [path + '/equipment']: items ? { equipped_items: items } : new BlizzardError(404)
        });
        const data = await collectForever({ client, configuration, policy, now, previous, profiles });
        profiles = data.profiles;
        previous = await publishForever(data, {}, directory);
        return [previous.players[0].characterRender, previous.players[0].characterPortrait];
    }
    const initial = await refresh([sword, helm]);
    assert.deepEqual(initial, originals.map(url => url + '?gear=' + now));
    assert.deepEqual(await refresh([helm, sword]), initial);
    assert.deepEqual(await refresh(undefined), initial);
    const swapped = await refresh([sword, otherHelm], new BlizzardError(404));
    assert.deepEqual(swapped, originals.map(url => url + '?gear=' + now));
    assert.deepEqual(await refresh([sword, otherHelm]), swapped);
    assert.deepEqual(await refresh([sword, { ...otherHelm, transmog: { item: { id: 8 } } }]),
        originals.map(url => url + '?gear=' + now));
    assert.deepEqual(await refresh([sword, helm]), originals.map(url => url + '?gear=' + now));
    assert.deepEqual(await refresh([]), originals.map(url => url + '?gear=' + now));
});

test('Forever equipment and statistics normalize nested values without inventing a model or talent build', () => {
    const item = mapEquipment(equipment)[0];
    assert.equal(item.itemLevel, 9);
    assert.deepEqual(item.stats, ['10 - 16 Damage']);
    assert.equal(item.appearance, undefined);
    assert.equal(mapStatistics(statistics).meleeCrit, 4.616);
    assert.equal(mapStatistics(statistics).powerType, 'Mana');
});

test('missing item levels use the matching Forever catalog record once and keep equipped levels authoritative', async () => {
    const path = '/profile/wow/character/first-last';
    const href = 'https://eu.api.blizzard.com/data/wow/item/8?namespace=static-1.60.1_70399-forever-eu';
    const ring = { item: { id: 8, key: { href } }, name: 'Ring', slot: { type: 'FINGER_1' } };
    const client = mockClient({
        '/data/wow/guild/test-guild/roster': roster, [path]: summary,
        [path + '/equipment']: {
            equipped_items: [
                equipment.equipped_items[0], ring, { ...ring, slot: { type: 'FINGER_2' } },
                { ...ring, level: { value: 62 }, slot: { type: 'TRINKET_1' } },
            ]
        }, [path + '/statistics']: statistics, [href]: { id: 8, level: 51, required_level: 46 },
    });
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' },
        players: [mapPlayer(summary)], parameters: { lastUpdate: 1 }
    };
    const key = 'PvE/First Last';
    const { players, profiles } = await collectForever({
        client, configuration, policy, previous,
        profiles: { [key]: { fetchedAt: Date.now(), detailsVersion: 4 } }
    });
    assert.deepEqual(profiles[key].equipment.map(item => [item.itemLevel, item.itemLevelSource]), [
        [9, undefined], [51, 'blizzard-catalog'], [51, 'blizzard-catalog'], [62, undefined],
    ]);
    assert.deepEqual(client.calls.filter(p => p.includes('/data/wow/item/')), [href]);
    assert.equal(players[0].itemLevel, -1);
});

test('an incomplete or unavailable item catalog still publishes the character equipment', async () => {
    const path = '/profile/wow/character/first-last';
    const items = [1, 2, 3, 4, 5].map(id => ({ ...equipment.equipped_items[0], item: { id }, level: undefined }));
    const client = mockClient({
        '/data/wow/guild/test-guild/roster': roster, [path]: summary,
        [path + '/equipment']: { equipped_items: items }, [path + '/statistics']: statistics,
        '/data/wow/item/1': { id: 99, level: 10 }, '/data/wow/item/2': { id: 2, required_level: 20 },
        '/data/wow/item/4': new BlizzardError(503, 'item catalog'),
    });
    const data = await collectForever({ client, configuration, policy });
    assert.equal(data.players[0].equipmentAvailable, true);
    assert.deepEqual(data.profiles['PvE/First Last'].equipment.map(i => i.itemLevel), [-1, -1, -1, -1, -1]);
    assert.ok(!client.calls.includes('/data/wow/item/5'));
});

test('equipped estimates count combat slots and require a known level for every equipped combat item', () => {
    const estimateEquippedItemLevel = gear => recordEquipment(undefined, gear)?.maximum;
    const helm = { id: 1, slot: 'HEAD', itemLevel: 50 };
    const weapon = { id: 2, slot: 'MAIN_HAND', inventoryType: 'Two-Hand', itemLevel: 60 };
    const relic = { id: 3, slot: 'RELIC', itemLevel: 55 };
    const cosmetic = ['SHIRT', 'TABARD', 'AMMO'].map(slot => ({ slot, itemLevel: -1 }));
    assert.equal(estimateEquippedItemLevel([helm, weapon, relic, ...cosmetic]), 56);
    assert.equal(estimateEquippedItemLevel([helm, weapon, { id: 4, slot: 'OFF_HAND', itemLevel: 43 }]), 51);
    assert.equal(estimateEquippedItemLevel([helm, { slot: 'RANGED', itemLevel: -1 }]), undefined);
    assert.equal(estimateEquippedItemLevel(cosmetic), undefined);
    assert.equal(estimateEquippedItemLevel(undefined), undefined);
});

test('publication recalculates the roster estimate from cached gear and clears it when Blizzard reports a level', async t => {
    const output = await mkdtemp(join(tmpdir(), 'forever-equipped-level-'));
    t.after(() => rm(output, { recursive: true, force: true }));
    const player = { ...mapPlayer(summary), estimatedEquippedItemLevel: 30 };
    const gear = [{ id: 1, slot: 'HEAD', itemLevel: 52, quality: 'EPIC', itemLevelSource: 'wowhead' },
    { id: 2, slot: 'CHEST', itemLevel: 55, quality: 'RARE', itemLevelSource: 'blizzard-catalog' }];
    const data = { players: [player], profiles: { 'PvE/First Last': { equipment: gear } } };
    const published = async () => (await publishForever(data, {}, output)).players[0];
    assert.equal((await published()).estimatedEquippedItemLevel, 53);
    const snapshot = JSON.parse(await readFile(join(output, 'snapshot.json')));
    assert.equal(snapshot.players[0].gearScore, 115);
    assert.equal(snapshot.players[0].equippedGearScore, 115);
    const index = JSON.parse(await readFile(join(output, snapshot.characterIndexFile)));
    const saved = JSON.parse(await readFile(join(output, index['PvE/First Last'])));
    assert.deepEqual(saved.bestGear.slots.HEAD, { id: 1, itemLevel: 52 });
    assert.equal(saved.gearScoreHistory.maximum, 115);
    gear[0].itemLevel = -1;
    assert.equal((await published()).estimatedEquippedItemLevel, undefined);
    gear[0].itemLevel = 56;
    player.equippedItemLevel = 54;
    assert.equal((await published()).estimatedEquippedItemLevel, undefined);
    player.equippedItemLevel = -1;
    player.itemLevel = 60;
    assert.equal((await published()).estimatedEquippedItemLevel, undefined);
});

test('Forever GearScore follows TacoTip rarity, slot and Hunter weighting', () => {
    const head = { id: 1, slot: 'HEAD', itemLevel: 58, quality: 'EPIC' };
    const chest = { id: 2, slot: 'CHEST', itemLevel: 62, quality: 'RARE' };
    const weapon = { id: 3, slot: 'MAIN_HAND', itemLevel: 54, quality: 'EPIC', inventoryType: 'Two-Hand' };
    const bow = { id: 4, slot: 'RANGED', itemLevel: 60, quality: 'RARE' };
    const trinket = { id: 5, slot: 'TRINKET_1', itemLevel: 51, quality: 'RARE' };
    const gear = [head, chest, weapon, bow, trinket];
    assert.deepEqual(gear.map(scoreItem), [66, 63, 122, 19, 29]);
    assert.equal(recordGearScore(undefined, gear, 'Warrior').maximum, 299);
    assert.equal(recordGearScore(undefined, gear, 'Hunter').maximum, 297);
    assert.equal(recordGearScore(undefined, [weapon], 'Hunter').maximum, 122);
    assert.equal(recordGearScore(undefined, [weapon, { ...bow, itemLevel: -1 }], 'Hunter').maximum, undefined);
    assert.equal(recordGearScore(undefined, [head, { ...bow, slot: 'SHIRT', itemLevel: -1 }]).maximum, 66);
});

test('an unavailable gear fallback preserves the last API level until a fresh level is available', async () => {
    const oldPlayer = { ...mapPlayer(summary), itemLevel: 52 };
    const previous = {
        mode: 'live', guild: { id: 42, region: 'eu', ruleset: 'PvE' },
        players: [oldPlayer], parameters: { lastUpdate: 1 }
    };
    const routes = { '/data/wow/guild/test-guild/roster': roster, '/profile/wow/character/first-last': summary };
    const result = await collectForever({ client: mockClient(routes), configuration, policy, previous });
    assert.equal(result.players[0].itemLevel, 52);
    const member = { ...summary, equipped_item_level: 41 };
    routes['/data/wow/guild/test-guild/roster'] = { ...roster, members: [{ character: member, rank: 1 }] };
    const fromRoster = await collectForever({ client: mockClient(routes), configuration, policy: { ...policy, maxCharactersPerRun: 0 }, previous });
    assert.equal(fromRoster.players[0].itemLevel, -1);
    assert.equal(fromRoster.players[0].equippedItemLevel, 41);
});

test('swapping rings and trinkets does not duplicate a piece, and two observed copies can count', () => {
    const ring = (position, id, itemLevel) => ({ slot: 'FINGER_' + position, id, itemLevel });
    const trinket = (position, id, itemLevel) => ({ slot: 'TRINKET_' + position, id, itemLevel });
    let history = recordEquipment(undefined, [ring(1, 1, 60), ring(2, 2, 40), trinket(1, 3, 55)]);
    history = recordEquipment(history, [ring(2, 1, 60), trinket(2, 3, 55)]);
    assert.equal(history.maximum, 51);
    history = recordEquipment(history, [ring(1, 4, 56), trinket(2, 5, 55)]);
    assert.equal(history.maximum, 56);
    assert.deepEqual(history.FINGER.map(i => i.id), [1, 4]);
    history = recordEquipment(history, [ring(1, 1, 60), ring(2, 1, 60)]);
    assert.equal(history.maximum, 57);
    assert.deepEqual(history.FINGER.map(i => i.id), [1, 1]);
});

test('weapon history compares a two-hander with the best compatible main and off hand', () => {
    const main = (id, itemLevel, inventoryType = 'One-Hand') => ({ slot: 'MAIN_HAND', id, itemLevel, inventoryType });
    const off = (id, itemLevel) => ({ slot: 'OFF_HAND', id, itemLevel });
    let history = recordEquipment(undefined, [main(1, 58, 'Two-Hand')]);
    history = recordEquipment(history, [main(2, 40), off(3, 70)]);
    assert.equal(history.maximum, 58);
    history = recordEquipment(history, [main(3, 70), off(4, 48)]);
    assert.equal(history.maximum, 59);
    history = recordEquipment(history, [main(5, 60)]);
    assert.equal(history.maximum, 65);
    history = recordEquipment(history, [main(3, 70), off(3, 70)]);
    assert.equal(history.maximum, 70);
});

test('unresolved gear preserves upgrades and the previous maximum until all observed slots can be filled', () => {
    const head = { slot: 'HEAD', id: 1, itemLevel: 60 };
    const neck = { slot: 'NECK', id: 2, itemLevel: -1 };
    let history = recordEquipment(undefined, [head, neck]);
    assert.equal(history.maximum, undefined);
    history = recordEquipment(history, [head]);
    assert.equal(history.maximum, undefined);
    history = recordEquipment(history, [{ ...neck, itemLevel: 50 }]);
    assert.equal(history.maximum, 55);
    history = recordEquipment(history, [{ slot: 'FEET', id: 3, itemLevel: 7 }, { ...head, itemLevel: -1 }]);
    assert.equal(history.maximum, 55);
    assert.deepEqual(recordEquipment(history, []), history);
});

test('the default public fallback reads Forever base levels by ID and ignores required levels', async () => {
    const requested = [];
    const lookup = createCatalogItemLookup({
        region: 'eu',
        optional: async path => path.endsWith('/6') ? { id: 6, level: 52 } : undefined,
        fetchImpl: async (url, options) => {
            requested.push(url);
            assert.equal(options.credentials, 'omit');
            assert.equal(options.redirect, 'error');
            assert.equal(options.headers, undefined);
            if (url.endsWith('/7')) return Response.json({ tooltip: '<br>Requires Level <!--rlvl-->45' });
            if (url.endsWith('/8')) return new Response(null, { status: 429 });
            return Response.json({ tooltip: 'Item Level <!--ilvl-->53</span><br>Requires Level <!--rlvl-->45' });
        },
    });
    assert.deepEqual(await lookup({ id: 6 }), { itemLevel: 52, itemLevelSource: 'blizzard-catalog' });
    for (let i = 0; i < 2; i++) assert.deepEqual(await lookup({ id: 5 }), { itemLevel: 53, itemLevelSource: 'wowhead' });
    for (const id of [7, 8, 9, '../other']) assert.equal(await lookup({ id }), undefined);
    assert.deepEqual(requested, [5, 7, 8].map(id => `https://nether.wowhead.com/forever/tooltip/item/${id}`));
});

test('existing Wowhead gear seeds the disk cache and rate-limited runs serve last-known levels across restarts', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'forever-wowhead-cache-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const start = Date.UTC(2026, 10, 1);
    const week = 7 * 24 * 60 * 60 * 1000;
    t.mock.timers.enable({ apis: ['Date'], now: start });
    const profiles = {
        'PvE/Sailor': {
            fetchedAt: start, equipment: [
                { id: 5, itemLevel: 53, itemLevelSource: 'wowhead' },
                { id: 6, itemLevel: 62, itemLevelSource: 'blizzard-catalog' },
            ]
        }
    };
    const requested = [];
    const newLookup = async () => createCatalogItemLookup({
        region: 'eu', optional: async () => undefined, wowheadCache: await openWowheadCache(directory, profiles),
        fetchImpl: async url => {
            requested.push(url);
            if (requested.length === 1) return new Response(null, { status: 429, headers: { 'retry-after': '7200' } });
            return Response.json({ tooltip: 'Item Level <!--ilvl-->54</span>' });
        },
    });
    const before = await newLookup();
    const saved = { itemLevel: 53, itemLevelSource: 'wowhead' };
    assert.deepEqual(await before({ id: 5 }), saved);
    assert.equal(requested.length, 0);
    t.mock.timers.setTime(start + week);
    assert.deepEqual(await (await newLookup())({ id: 5 }), saved);
    assert.equal(requested.length, 1);
    t.mock.timers.setTime(start + week + 7_200_000 - 1);
    const during = await newLookup();
    assert.deepEqual(await during({ id: 5 }), saved);
    assert.equal(await during({ id: 6 }), undefined);
    assert.equal(requested.length, 1);
    t.mock.timers.setTime(start + week + 7_200_000);
    assert.equal((await (await newLookup())({ id: 5 })).itemLevel, 54);
    assert.equal(requested.length, 2);
});

test('Undead characters use the standard model when Blizzard provides both renders', () => {
    const base = 'https://render.worldofwarcraft.com/forever-eu/character/1/11';
    const hd = { key: 'main-raw', value: base + '-main-raw.png' };
    const sd = { key: 'main-sd-raw', value: base + '-main-sd-raw.png' };
    const media = { character: { id: 11 }, assets: [hd, sd] };
    assert.equal(characterRender(media, 11, 5), sd.value);
    assert.equal(characterRender(media, 11, 1), hd.value);
    assert.equal(characterRender({ ...media, assets: [hd] }, 11, 5), hd.value);
});

test('specializations keep alternate builds, unspent points, and the active group first', () => {
    const group = (is_active, spent_points) => ({
        is_active, specializations: [{
            specialization_name: 'Holy',
            spent_points, talents: spent_points ? [{ talent: { name: 'Divine Strength' }, talent_rank: spent_points }] : []
        }]
    });
    assert.deepEqual(characterTalents({
        character: { id: 11 },
        specialization_groups: [group(false, 0), group(true, 3)]
    }, 11), [
        { name: 'Active', ranks: { 'Holy/Divine Strength': 3 } }, { name: 'Alternate', ranks: {} },
    ]);
});

test('additional Forever modifiers preserve zero and distinguish melee, ranged and spell hit', () => {
    const stats = mapStatistics({
        movement_speed: 100, melee_hit: { value: 4 }, ranged_hit: { value: 3 },
        spell_hit: { value: 5 }, expertise: 0
    });
    assert.deepEqual([stats.movementSpeed, stats.meleeHit, stats.rangedHit, stats.spellHit, stats.expertise],
        [100, 4, 3, 5, 0]);
    assert.equal(stats.rangedAttackPower, undefined);
});

test('canonical character URLs and legacy equipment tooltip details survive normalization', () => {
    const player = mapPlayer({ ...summary, key: { href: 'https://eu.api.blizzard.com/profile/wow/character/canonical-name?namespace=profile-forever-eu' } });
    assert.equal(player.slug, 'canonical-name');
    const item = mapEquipment({
        equipped_items: [{
            ...equipment.equipped_items[0],
            transmog: { display_string: 'Transmogrified to Test sword' }, enchantments: [
                { display_string: 'Enchanted: +5 Strength', enchantment_slot: { id: 0 } },
                { display_string: 'Socket Bonus: +2 Stamina', enchantment_slot: { id: 5 } },
                { display_string: '+3 Strength', source_item: { id: 8 }, enchantment_slot: { id: 2 } },
            ]
        }]
    }, new Map([[8, 'icons/test.webp']]))[0];
    assert.equal(item.enchant, '+5 Strength');
    assert.equal(item.socketBonus, '+2 Stamina');
    assert.equal(item.transmog, 'Transmogrified to Test sword');
    assert.deepEqual(item.sockets, [{ id: 8, display: '+3 Strength', media: 'icons/test.webp' }]);
});

test('transport never forwards authentication to an untrusted URL, redirect or wrong namespace', async () => {
    const calls = [];
    const client = createBlizzardClient({
        clientId: 'fixture-id', clientSecret: 'fixture-secret', region: 'eu', sleep: async () => { },
        fetchImpl: async (url, options) => {
            calls.push({ url: String(url), options });
            if (String(url).includes('/token')) return Response.json({ access_token: 'fixture-token' });
            return Response.json({ id: 42 });
        }
    });
    for (const path of ['https://example.com/data/wow/guild/test',
        'https://us.api.blizzard.com/data/wow/guild/test', '/data/wow/guild/test?access_token=anything',
        '/data/wow/guild/test?namespace=profile-eu', '/data/wow/item/index', '/data/wow/item/42/extra',
        '/data/wow/item/42?namespace=static-forever-us', '/data/wow/item/42?namespace=profile-forever-eu',
        'https://example.com/data/wow/item/42']) await assert.rejects(client.get(path));
    assert.equal(calls.length, 0);
    await client.get('/data/wow/guild/test');
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.options.redirect === 'error'));
    assert.ok(calls.every(call => !call.url.includes('fixture-secret') && !call.url.includes('fixture-token')));
    assert.ok(calls[1].url.includes('namespace=profile-forever-eu'));
    assert.ok(calls[1].options.headers.Authorization === 'Bearer fixture-token');
    await client.get('/data/wow/item/42');
    assert.equal(new URL(calls[2].url).searchParams.get('namespace'), 'static-forever-eu');
});

test('authentication, remote and network errors cannot echo fixture secrets or tokens', async () => {
    for (const scenario of ['auth', 'remote', 'network']) {
        const client = createBlizzardClient({
            clientId: 'fixture-id', clientSecret: 'fixture-secret', region: 'eu', sleep: async () => { },
            fetchImpl: async url => {
                if (scenario === 'network') throw new Error('fixture-secret fixture-token');
                if (String(url).includes('/token')) return scenario === 'auth'
                    ? Response.json({ error: 'fixture-secret fixture-token' }, { status: 400 })
                    : Response.json({ access_token: 'fixture-token' });
                return Response.json({ error: 'fixture-secret fixture-token' }, { status: 404 });
            }
        });
        await assert.rejects(client.get('/data/wow/guild/test'), error =>
            !String(error).includes('fixture-secret') && !String(error).includes('fixture-token'));
    }
});

test('the client recovers from a temporary token failure, a timeout and an interrupted API response', async () => {
    const replies = [
        Response.json({}, { status: 503 }), Response.json({ access_token: 'fixture-token' }),
        new Error('fixture network failure'), new Response('{"members":'), Response.json(roster),
    ];
    const calls = [];
    const client = createBlizzardClient({
        clientId: 'fixture-id', clientSecret: 'fixture-secret', region: 'eu',
        sleep: async () => { }, maxRetries: 2, fetchImpl: async url => {
            calls.push(new URL(url).pathname);
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return reply;
        }
    });
    const path = '/data/wow/guild/test-guild/roster';
    assert.deepEqual(await client.get(path), roster);
    assert.deepEqual(calls, ['/token', '/token', path, path, path]);
});

test('offline preparation drops characters below level 10 from older snapshots', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'forever-roster-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const players = [9, 10, 60].map(level => mapPlayer({ ...summary, id: level, name: `Player${level}`, level }));
    await publishForever({ players }, {}, join(directory, 'site/public/data'));
    const prepared = spawnSync(process.execPath, [resolve('scripts/prepare-data.mjs')], { cwd: directory, encoding: 'utf8' });
    assert.equal(prepared.status, 0, prepared.stderr);
    const result = JSON.parse(await readFile(join(directory, 'site/public/data/snapshot.json'), 'utf8'));
    assert.deepEqual(result.players.map(player => player.level), [10, 60]);
});

test('offline preparation preserves live data and a credential-free invocation requires consent', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'forever-prepare-'));
    try {
        const { mkdir } = await import('node:fs/promises');
        await mkdir(join(directory, 'site/public/data'), { recursive: true });
        const contents = JSON.stringify({ schemaVersion: 2, mode: 'live', players: [] });
        await writeFile(join(directory, 'site/public/data/snapshot.json'), contents);
        const prepared = spawnSync(process.execPath, [resolve('scripts/prepare-data.mjs')], { cwd: directory, encoding: 'utf8' });
        assert.equal(prepared.status, 0);
        assert.equal(await readFile(join(directory, 'site/public/data/snapshot.json'), 'utf8'), contents);
        const guarded = spawnSync(process.execPath, [resolve('scripts/refresh-forever.mjs')], { cwd: directory, encoding: 'utf8' });
        assert.equal(guarded.status, 1);
        assert.ok(!guarded.stderr.includes('ENOENT'));
    } finally { await rm(directory, { recursive: true, force: true }); }
});
