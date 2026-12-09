import { createHash } from 'node:crypto';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const itemCacheTtl = 7 * dayMs;
const missingItemCacheTtl = dayMs;

export function itemIcon(data) {
    const icon = Array.isArray(data?.assets) && data.assets.find(asset => asset?.key === 'icon')?.value;
    // Cache only public image URLs, never response bodies or query strings.
    if (typeof icon === 'string' && /^https:\/\/(?:[\w.-]+\.blizzard\.com|render\.worldofwarcraft\.com)\/[\w./-]+$/i.test(icon))
        return icon;
}

function itemData(url, data) {
    if (url.pathname.startsWith('/data/wow/media/item/')) {
        const icon = itemIcon(data);
        if (icon) return { assets: [{ key: 'icon', value: icon }] };
    } else {
        const id = Number(url.pathname.split('/').at(-1));
        const level = data?.level?.value ?? data?.level;
        if (data?.id === id && Number.isSafeInteger(level) && level > 0) return { id, level };
    }
}

export class BlizzardError extends Error {
    constructor(status, operation = 'API request') {
        super(status ? `Blizzard ${operation} returned HTTP ${status}.`
            : `Blizzard ${operation} did not return a complete, valid response.`);
        this.status = status;
        this.operation = operation;
    }

    get transient() { return [0, 408, 500, 502, 503, 504].includes(this.status); }
}

export class BlizzardLimitError extends Error {}

function retryAfterTime(header, now) {
    const until = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
    // Without a usable Retry-After, leave a full hour for an hourly quota to reset.
    return Number.isSafeInteger(until) && until <= 8.64e15 ? Math.max(now, until) : now + hourMs;
}

function cooldownError(until) {
    return new BlizzardLimitError(`Blizzard rate limit (HTTP 429); requests paused until ${new Date(until).toISOString()}.`);
}

function apiOperation(url) {
    if (url.pathname.startsWith('/data/wow/media/item/')) return 'item media';
    if (url.pathname.startsWith('/data/wow/item/')) return 'item catalog';
    if (url.pathname.startsWith('/profile/wow/character/')) return 'character details';
    return url.pathname.endsWith('/roster') ? 'guild roster' : 'guild summary';
}

// Tokens remain inside this closure. Never include remote bodies or transport errors
// in diagnostics: either can contain authentication material.
export function createBlizzardClient({ clientId, clientSecret, region, fetchImpl = fetch,
    intervalMs = 500, maxRetries = 3, maxRequests = 1000, sleep = pause, now = Date.now,
    cache = new Map(), onProgress = () => {} }) {
    if (!['eu', 'us', 'tw', 'kr'].includes(region)) throw new Error('Invalid Blizzard region.');
    if (!clientId || !clientSecret) throw new Error('Blizzard client credentials are required.');
    if (!Number.isSafeInteger(maxRequests) || maxRequests < 1) throw new Error('Invalid Blizzard request budget.');
    const origin = `https://${region}.api.blizzard.com`;
    const namespace = `profile-forever-${region}`;
    let token;
    let cooldownUntil;
    const stats = { requests: 0, retries: 0, itemCacheHits: 0, byOperation: {} };

    function apiUrl(path) {
        const url = new URL(path, origin);
        const catalogItem = /^\/data\/wow\/item\/[1-9]\d*$/.test(url.pathname);
        if (url.origin !== origin || url.username || url.password || url.hash ||
            (!catalogItem && !/^\/(?:data\/wow\/(?:guild|media\/item)\/|profile\/wow\/character\/)/.test(url.pathname)) ||
            [...url.searchParams.keys()].some(key => !['namespace', 'locale'].includes(key)))
            throw new Error('Refusing an unexpected Blizzard API URL.');
        const defaultNamespace = catalogItem ? `static-forever-${region}` : namespace;
        const requestedNamespace = url.searchParams.get('namespace') ?? defaultNamespace;
        if (requestedNamespace !== defaultNamespace &&
            !new RegExp(`^static-[a-zA-Z0-9_.]+-forever-${region}$`).test(requestedNamespace))
            throw new Error('Refusing a namespace outside WoW Forever.');
        url.searchParams.set('namespace', requestedNamespace);
        url.searchParams.set('locale', region === 'eu' ? 'en_GB' : 'en_US');
        url.searchParams.sort();
        return url;
    }

    async function requestJson(url, options, operation) {
        for (let attempt = 0; ; attempt++) {
            cooldownUntil ??= await cache.get('retry-after') ?? 0;
            if (Number.isSafeInteger(cooldownUntil) && cooldownUntil > now() && cooldownUntil <= 8.64e15)
                throw cooldownError(cooldownUntil);
            if (stats.requests >= maxRequests)
                throw new BlizzardLimitError(`Blizzard request budget reached (${maxRequests} attempts, including retries).`);
            if (operation !== 'authentication') await sleep(intervalMs);
            stats.requests++;
            if (attempt > 0) stats.retries++;
            stats.byOperation[operation] = (stats.byOperation[operation] ?? 0) + 1;
            let response;
            let status = 0;
            try {
                response = await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) });
                if (response.ok) {
                    const data = await response.json();
                    if (data && typeof data === 'object') return data;
                } else {
                    status = response.status;
                    await response.body?.cancel();
                }
            } catch {
                // Fetch can also time out or lose the connection while reading the body.
            }
            if (status === 429) {
                cooldownUntil = retryAfterTime(response?.headers.get('retry-after'), now());
                await cache.set('retry-after', cooldownUntil);
                throw cooldownError(cooldownUntil);
            }
            const error = new BlizzardError(status, operation);
            if (!error.transient || attempt >= maxRetries) throw error;
            const retryAfterMs = Number(response?.headers.get('retry-after')) * 1000;
            const delay = Math.min(30_000, Math.max(1000 * 2 ** attempt, Number.isFinite(retryAfterMs) ? retryAfterMs : 0));
            onProgress(`${error.message} Retrying ${attempt + 1}/${maxRetries} in ${delay / 1000}s.`);
            await sleep(delay);
        }
    }

    async function authenticate() {
        const result = await requestJson('https://oauth.battle.net/token', {
            method: 'POST',
            headers: {
                Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({ grant_type: 'client_credentials' }),
        }, 'authentication');
        if (typeof result.access_token !== 'string' || !result.access_token)
            throw new BlizzardError(0, 'authentication');
        token = result.access_token;
    }

    async function get(path) {
        const url = apiUrl(path);
        const operation = apiOperation(url);
        const isItem = operation === 'item media' || operation === 'item catalog';
        const key = isItem && createHash('sha256').update(url.href).digest('hex');
        if (key) {
            const cached = await cache.get(key);
            if (Number.isSafeInteger(cached?.checkedAt) && cached.checkedAt <= now() &&
                now() - cached.checkedAt < (cached.data === null ? missingItemCacheTtl : itemCacheTtl)) {
                if (cached.data === null) {
                    stats.itemCacheHits++;
                    throw new BlizzardError(404, operation);
                }
                const data = itemData(url, cached.data);
                if (data) {
                    stats.itemCacheHits++;
                    return data;
                }
            }
        }
        if (!token) await authenticate();
        let data;
        try {
            data = await requestJson(url, { headers: { Authorization: `Bearer ${token}` } }, operation);
        } catch (error) {
            if (key && error instanceof BlizzardError && error.status === 404)
                await cache.set(key, { data: null, checkedAt: now() });
            throw error;
        }
        if (!key) return data;
        const publicData = itemData(url, data);
        if (publicData) await cache.set(key, { data: publicData, checkedAt: now() });
        return publicData ?? {};
    }

    return { get, stats };
}
