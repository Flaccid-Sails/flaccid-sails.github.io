import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import type { EquipmentDTO } from './src/models/EquipmentDTO.ts';

const base = process.env.SITE_BASE_PATH || '/';
const artworkBase = process.env.ARTWORK_BASE_URL;
const snapshotDirectory = new URL('./public/data/', import.meta.url);
const consumableBase = artworkBase || (existsSync(new URL('./public/icons/consumables/', import.meta.url))
    ? base : 'https://flaccid-sails.github.io/site-assets/v1/');

type ObservedTooltip = Pick<EquipmentDTO, 'name' | 'stats' | 'spells'>;

// Actions pushes the catalogue before Pages goes live. Follow the app's normal
// snapshot refreshes so a running preview also catches the later deployment.
const syncOnRefresh: Plugin = {
    name: 'sync-published-guild',
    configureServer(server) {
        let lastCheck = Date.now();
        server.middlewares.use(`${server.config.base}data/snapshot.json`, (_request, _response, next) => {
            if (Date.now() - lastCheck < 60_000) return next();
            lastCheck = Date.now();
            execFile(process.execPath, ['scripts/sync-production.mjs', '--auto'],
                { cwd: new URL('../', import.meta.url) }, (error, output, warning) => {
                    if (error || warning) server.config.logger.warn(error?.message ?? warning.trim());
                    else if (output) server.config.logger.info(output.trim());
                    next();
                });
        });
    },
};

async function readObservedTooltips() {
    const snapshotText = await readFile(new URL('snapshot.json', snapshotDirectory), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    });
    if (!snapshotText) return {};
    const snapshot = JSON.parse(snapshotText);
    if (snapshot.mode !== 'live') return {};
    if (!/^indexes\/[a-f0-9]{64}\.json$/.test(snapshot.characterIndexFile)) throw new Error('Invalid character index.');

    const index: Record<string, string> = JSON.parse(await readFile(new URL(snapshot.characterIndexFile, snapshotDirectory), 'utf8'));
    const profiles = await Promise.all([...new Set(Object.values(index))].sort().map(async path => {
        if (!/^characters\/[a-f0-9]{64}\.json$/.test(path)) throw new Error('Invalid character data file.');
        return JSON.parse(await readFile(new URL(path, snapshotDirectory), 'utf8')) as { fetchedAt?: number; equipment?: EquipmentDTO[] };
    }));

    const tooltips: Record<number, ObservedTooltip> = {};
    for (const profile of profiles.sort((a, b) => (b.fetchedAt ?? 0) - (a.fetchedAt ?? 0))) {
        for (const item of profile.equipment ?? []) {
            if ((!item.spells?.length && !item.stats?.length) || item.bonusIds?.length || tooltips[item.id]) continue;
            tooltips[item.id] = { name: item.name, stats: item.stats ?? [], spells: item.spells ?? [] };
        }
    }
    return tooltips;
}

export default defineConfig(async (): Promise<UserConfig> => ({
    base,
    define: {
        'import.meta.env.VITE_ARTWORK_BASE_URL': JSON.stringify(artworkBase || base),
        'import.meta.env.VITE_CONSUMABLE_BASE_URL': JSON.stringify(consumableBase),
        __OBSERVED_ITEM_TOOLTIPS__: JSON.stringify(await readObservedTooltips()),
    },
    experimental: {
        renderBuiltUrl(filename, { type }) {
            if (artworkBase && type === 'public' && /^(assets|icons)\//.test(filename))
                return new URL(filename, artworkBase).href;
        },
    },
    plugins: [react(), syncOnRefresh],
    resolve: { alias: { '@src': fileURLToPath(new URL('./src', import.meta.url)) } },
}));
