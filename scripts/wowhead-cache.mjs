import { openLookupCache } from './lookup-cache.mjs';

export async function openWowheadCache(directory, profiles) {
    const cache = await openLookupCache(directory, 'wowhead-forever');

    // Older snapshots already contain successful Wowhead lookups. Use their
    // profile timestamps only to seed missing entries, never to renew a hit.
    const legacy = new Map();
    for (const profile of Object.values(profiles)) {
        if (!Number.isSafeInteger(profile.fetchedAt) || profile.fetchedAt <= 0) continue;
        for (const item of profile.equipment ?? []) {
            if (item.itemLevelSource !== 'wowhead' || !Number.isSafeInteger(item.id) || item.id <= 0 ||
                !Number.isSafeInteger(item.itemLevel) || item.itemLevel <= 0) continue;
            if (profile.fetchedAt > (legacy.get(item.id)?.checkedAt ?? 0))
                legacy.set(item.id, { level: item.itemLevel, checkedAt: profile.fetchedAt });
        }
    }
    for (const [id, entry] of legacy) {
        if (await cache.get(id) === undefined) await cache.set(id, entry);
    }
    return cache;
}
