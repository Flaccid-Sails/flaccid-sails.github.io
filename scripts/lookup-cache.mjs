import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Separate files let public item lookups and cooldowns survive later failures.
export async function openLookupCache(directory, name) {
    const root = join(directory, '.cache', name);
    await mkdir(root, { recursive: true });
    return {
        async get(key) {
            try { return JSON.parse(await readFile(join(root, `${key}.json`), 'utf8')); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
        },
        async set(key, value) {
            const file = join(root, `${key}.json`);
            const temporary = file + '.' + randomUUID() + '.tmp';
            try {
                await writeFile(temporary, JSON.stringify(value));
                await rename(temporary, file);
            } finally {
                await rm(temporary, { force: true });
            }
        },
    };
}
