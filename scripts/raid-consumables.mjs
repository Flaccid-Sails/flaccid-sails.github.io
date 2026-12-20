import { createHash } from 'node:crypto';
import { isElixir } from '../site/src/utils/raid-history.ts';

const effects = {
    17626: 'Flask of the Titans', 17627: 'Flask of Distilled Wisdom', 17628: 'Flask of Supreme Power',
    17629: 'Flask of Chromatic Resistance', 1293741: 'Flask of Natural Aggression',
    3166: 'Elixir of Lesser Intellect', 3222: "Lesser Troll's Blood Elixir", 3223: "Troll's Blood Elixir",
    3593: 'Elixir of Lesser Fortitude',
    7844: 'Elixir of Fire Power', 11334: 'Elixir of Greater Agility', 11348: 'Elixir of Greater Defense',
    11390: 'Arcane Elixir', 11396: 'Elixir of Greater Intellect', 11405: 'Elixir of Greater Strength',
    11474: 'Elixir of Shadow Power', 17538: 'Elixir of the Mongoose', 17539: 'Greater Arcane Elixir',
    17038: 'Winterfall Firewater', 15851: 'Dragonbreath Chili', 25804: 'Rumsey Rum Black Label',
    22789: 'Gordok Green Grog', 22790: "Kreeg's Stout Beatdown", 18141: 'Blessed Sunfruit Juice',
    4042: 'Healing Potion', 17534: 'Major Healing Potion', 11903: 'Greater Mana Potion',
    17530: 'Superior Mana Potion', 17531: 'Major Mana Potion', 9512: 'Thistle Tea',
    6613: 'Great Rage Potion', 17528: 'Mighty Rage Potion', 17540: 'Greater Stoneshield Potion',
    17543: 'Greater Fire Protection Potion', 17544: 'Greater Frost Protection Potion',
    17545: 'Greater Holy Protection Potion', 17546: 'Greater Nature Protection Potion',
    17548: 'Greater Shadow Protection Potion', 17549: 'Greater Arcane Protection Potion',
    11732: 'Major Healthstone', 15700: 'Whipper Root Tuber', 16666: 'Demonic Rune', 27869: 'Dark Rune',
    18610: 'First Aid', 13241: 'Goblin Sapper Charge', 23000: 'Ez-Thro Dynamite', 23063: 'Dense Dynamite',
    16640: 'Dense Weightstone', 16641: 'Dense Sharpening Stone', 25118: 'Minor Mana Oil',
    25120: 'Lesser Mana Oil', 25121: 'Wizard Oil',
};

function itemName(id, name) {
    if (effects[id]) return effects[id];
    if (!name || /^(Create|Conjure|Craft) /i.test(name)) return;
    if (/^Flask of |\b(Elixir|Potion|Healthstone|Bandage|Dynamite|Grenade)\b|^Well Fed$/.test(name)) return name;
}

function catalogue(abilities) {
    const items = new Map(Object.entries(effects).map(([id, name]) => [+id, name]));
    for (const { gameID, name } of abilities ?? []) {
        const item = itemName(gameID, name);
        if (item && Number.isSafeInteger(gameID) && gameID > 0) items.set(gameID, item);
    }
    return items;
}

function snapshot(auras, items, onElixir) {
    if (!Array.isArray(auras) || !auras.length || auras.some(a => !Number.isInteger(a?.ability))) return;
    const buffs = new Set();
    let flask = null;
    for (const { ability, name } of auras) {
        const item = items.get(ability) ?? itemName(ability, name);
        if (!item) continue;
        if (isElixir(item)) onElixir(ability, item);
        if (item.startsWith('Flask of ')) flask = item;
        else buffs.add(item);
    }
    return { flask, buffs: [...buffs].sort() };
}

function activeTime(intervals) {
    let total = 0, last = 0;
    for (const [start, end] of intervals.sort(([a], [b]) => a - b)) {
        total += Math.max(0, end - Math.max(start, last));
        last = Math.max(last, end);
    }
    return total;
}

function resolveBuffs(effects) {
    const elixirs = new Map();
    for (const { row, item, fight, events } of effects.values()) {
        events.sort((a, b) => a.timestamp - b.timestamp);
        const atPull = events[0].type === 'removebuff' || events[0].type === 'refreshbuff';
        if (atPull) {
            if (item.startsWith('Flask of ')) row.flask ??= item;
            else if (!row.buffs?.includes(item)) (row.buffs ??= []).push(item);
        }
        if (!isElixir(item)) continue;
        if (!elixirs.has(row)) elixirs.set(row, new Map());
        const byName = elixirs.get(row);
        if (!byName.has(item)) byName.set(item, []);
        const intervals = byName.get(item);
        let start = atPull ? fight.startTime : undefined;
        for (const { type, timestamp } of events) {
            if (type === 'applybuff' || type === 'refreshbuff') start ??= timestamp;
            if (type === 'removebuff' && start != null) {
                intervals.push([start, timestamp]);
                start = undefined;
            }
        }
        if (start != null) intervals.push([start, fight.endTime]);
    }
    for (const [row, byName] of elixirs) {
        for (const [name, intervals] of byName) {
            const duration = activeTime(intervals);
            if (duration > 0) (row.elixirUptime ??= {})[name] = duration;
        }
    }
}

function prepare(input) {
    const { code, fights, actors, revision, segments, abilities, encounters } = input;
    const items = catalogue(abilities);
    const pulls = fights.map((fight, index) => {
        const players = {};
        for (const id of fight.friendlyPlayers ?? []) {
            const member = actors.get(id)?.memberKey;
            if (member) players[member] = { uses: [] };
        }
        function increment(actor, field) {
            const row = players[actor.memberKey];
            if (row) row[field] = (row[field] ?? 0) + 1;
        }
        for (const actor of encounters[index].deaths) increment(actor, 'deaths');
        for (const { type, source, target } of encounters[index].utility) {
            if (type === 'interrupt') increment(source, 'interrupts');
            if (type === 'dispel') increment(source, 'dispels');
            if (type === 'resurrect' && target && target.id !== source.id) increment(source, 'resurrections');
        }
        return {
            fightId: fight.id, bossId: fight.encounterID, name: fight.name, kill: fight.kill,
            startTime: fight.startTime, duration: fight.endTime - fight.startTime, players
        };
    });
    const members = [...actors].filter(([, actor]) => actor.memberKey).map(([id, actor]) => [id, actor.memberKey]);
    const byId = ([a], [b]) => a - b;
    const key = createHash('sha256').update(JSON.stringify([
        4, code, revision, segments, members.sort(byId), [...items].sort(byId),
        fights.map(f => [f.id, f.encounterID, f.name, f.startTime, f.endTime, f.friendlyPlayers?.toSorted((a, b) => a - b), f.kill]),
    ])).digest('hex');
    const seen = new Set();
    const timelines = new Map();
    function record(event) {
        const aura = ['applybuff', 'refreshbuff', 'removebuff'].includes(event.type);
        const actorId = aura ? event.targetID : event.sourceID;
        const member = actors.get(actorId)?.memberKey;
        if (!member) return;
        const index = fights.findIndex(f => (event.fight == null || event.fight === f.id) &&
            event.timestamp >= f.startTime && event.timestamp <= f.endTime);
        const row = pulls[index]?.players[member];
        if (!row) return;
        function track(id, item, type, timestamp) {
            const key = [index, actorId, id].join('/');
            if (!timelines.has(key)) timelines.set(key, { row, item, fight: fights[index], events: [] });
            timelines.get(key).events.push({ type, timestamp });
        }
        if (event.type === 'combatantinfo') {
            const info = snapshot(event.auras, items, (id, name) => track(id, name, 'applybuff', event.timestamp));
            if (info && row.flask == null) Object.assign(row, info);
            return;
        }
        const item = items.get(event.abilityGameID);
        if (!item || (!aura && event.type !== 'cast')) return;
        track(event.abilityGameID, item, event.type, event.timestamp);
        if (aura) return;
        const id = [index, event.sourceID, event.timestamp, event.abilityGameID].join('/');
        if (seen.has(id)) return;
        seen.add(id);
        row.uses.push(item);
    }

    function finish() {
        resolveBuffs(timelines);
        return { key, pulls, sources: Object.fromEntries(members.map(([id, name]) => [name, id])) };
    }
    return {
        code, key, finish, record, items,
        ids: fights.map(f => f.id), start: fights[0].startTime, end: Math.max(...fights.map(f => f.endTime)),
    };
}

export async function collectConsumables(inputs, previous, graphql) {
    const cached = new Map((previous ?? []).map(report => [report.code, report.consumables]));
    const pending = [];
    const results = new Map();
    for (const input of inputs) {
        if (!input.fights.some(f => f.friendlyPlayers?.some(id => input.actors.get(id)?.memberKey))) continue;
        const job = prepare(input);
        const saved = cached.get(job.code);
        if (Number.isInteger(input.revision) && saved?.key === job.key && Array.isArray(saved.pulls)) {
            results.set(job.code, saved);
        } else pending.push(job);
    }

    while (pending.length) {
        const batch = pending.splice(0, 2);
        const declarations = [], fields = [], variables = {};
        for (const [i, job] of batch.entries()) {
            declarations.push(`$code${i}: String!, $filter${i}: String!, $ids${i}: [Int]!, $start${i}: Float!, $end${i}: Float!`);
            fields.push(`r${i}: report(code: $code${i}) {
                events(dataType: All, fightIDs: $ids${i}, startTime: $start${i}, endTime: $end${i},
                    filterExpression: $filter${i}, limit: 10000) { data nextPageTimestamp }
            }`);
            const filter = 'type = "combatantinfo" or (type in ("cast","applybuff","refreshbuff","removebuff")' +
                ` and ability.id in (${[...job.items.keys()].join(',')}))`;
            for (const field of ['code', 'ids', 'start', 'end']) variables[field + i] = job[field];
            variables['filter' + i] = filter;
        }
        const data = await graphql(`query RaidConsumables(${declarations.join(',')}) { reportData { ${fields.join('\n')} } }`, variables);
        for (const [i, job] of batch.entries()) {
            const page = data['r' + i]?.events;
            if (!Array.isArray(page?.data)) throw new Error('Warcraft Logs returned invalid consumable events.');
            for (const event of page.data) job.record(event);
            const next = page.nextPageTimestamp;
            if (next == null || next > job.end) results.set(job.code, job.finish());
            else {
                if (!Number.isFinite(next) || next <= job.start) throw new Error('Consumable pagination did not advance.');
                job.start = next;
                pending.push(job);
            }
        }
    }
    return results;
}
