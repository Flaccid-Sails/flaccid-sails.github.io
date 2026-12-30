import { useLayoutEffect } from 'react';
import type { RaidNight, RaidPull } from '@src/models/RaidRecap';
import { buffsUrl, coverage, elixirStats, isElixir, pullUrl, raidDate, raidStats } from '@src/utils/raid-history';
import { itemIcon } from '@src/utils/images';
import { BossIcon } from '../Leaderboard/BossIcon';
import { ReportLinkIcon } from '../Leaderboard/ReportLinkIcon';
import { consumableInfo } from './consumables';
import './raid-nights.scss';

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

function ConsumableLink({ name }: { name: string }) {
    const { icon, href } = consumableInfo(name);
    return <a href={href} target='_blank' rel='noreferrer'>
        <img src={itemIcon(icon)} alt='' loading='lazy' />
        <span>{name}</span>
    </a>;
}

function ItemList({ items, known }: { items: string[]; known?: number }) {
    const counts = new Map<string, number>();
    for (const name of items) counts.set(name, (counts.get(name) ?? 0) + 1);
    const sorted = [...counts].sort(([a, x], [b, y]) =>
        Number(b.startsWith('Flask of ')) - Number(a.startsWith('Flask of ')) || y - x || a.localeCompare(b));
    if (!sorted.length) return <p className='raid-item-empty'>{known === 0 ? 'Buffs unknown' : 'None recorded'}</p>;
    return <ul className='raid-item-list'>
        {sorted.map(([name, count]) => <li key={name}>
            <ConsumableLink name={name} />
            <strong>{known === undefined ? `×${count}` : `${count}/${known}`}</strong>
        </li>)}
    </ul>;
}

function ItemBreakdown({ night, pull }: { night: RaidNight; pull?: RaidPull }) {
    const pulls = pull ? [pull] : night.pulls;
    const known = pulls.filter(p => p.flask !== undefined);
    const elixirs = elixirStats(pulls);
    const duration = pulls.reduce((total, p) => total + p.duration, 0);
    const buffs = known.flatMap(p => [...(p.flask ? [p.flask] : []), ...(p.buffs ?? []).filter(name => !isElixir(name))]);
    return <div className='raid-items'>
        {(elixirs.length > 0 || !pull) && <section className='wow-chart-panel raid-elixirs'>
            <header className='wow-chart-heading'>
                <h2>Elixirs{night.sourceId != null && <a href={buffsUrl(night, pull?.fightId)} target='_blank' rel='noreferrer'
                    aria-label='View player buffs on Warcraft Logs' title='View player buffs on Warcraft Logs'><ReportLinkIcon /></a>}</h2>
                <span>{pull ? 'Active' : 'Pulls'}</span>
                <span title='Percentage of boss fight time with the elixir active'>Uptime</span>
            </header>
            {elixirs.length ? <ul className='raid-item-list'>
                {elixirs.map(({ name, active, uptime }) => <li key={name}>
                    <ConsumableLink name={name} />
                    <strong>{pull ? `${(uptime / 1000).toFixed(1)}s` : `${active}/${pulls.length}`}</strong>
                    <strong>{(uptime / duration * 100).toFixed(2)}%</strong>
                </li>)}
            </ul> : <p className='raid-item-empty'>No elixirs recorded</p>}
        </section>}
        <section className='wow-chart-panel'>
            <header className='wow-chart-heading'><h2>Buffs at pull</h2><span>Pulls</span></header>
            <ItemList items={buffs} known={known.length} />
        </section>
        <section className='wow-chart-panel'>
            <header className='wow-chart-heading'><h2>Used in combat</h2><span>Uses</span></header>
            <ItemList items={pulls.flatMap(p => p.uses)} />
        </section>
    </div>;
}

function Utility({ pulls }: { pulls: RaidPull[] }) {
    const fields = [
        ['deaths', 'Deaths', 'inv_misc_bone_skull_01'],
        ['interrupts', 'Interrupts', 'ability_kick'],
        ['dispels', 'Dispels', 'spell_holy_dispelmagic'],
        ['resurrections', 'Resurrections', 'spell_holy_resurrection'],
    ] as const;
    return <dl className='raid-utility'>
        {fields.map(([field, label, icon]) => <div key={field}>
            <dt><img src={itemIcon(icon)} alt='' />{label}</dt>
            <dd>{pulls.reduce((sum, p) => sum + (p[field] ?? 0), 0)}</dd>
        </div>)}
    </dl>;
}

function PullDetails({ pull, night }: { pull: RaidPull; night: RaidNight }) {
    const seconds = Math.round(pull.duration / 1000);
    return <details className='raid-attempt'>
        <summary>
            <BossIcon bossId={pull.bossId} />
            <span className='raid-attempt-title'>{pull.name}
                <small>{clock.format(pull.startTime)}, {Math.floor(seconds / 60)}m {seconds % 60}s</small>
            </span>
            <span className={pull.kill ? 'log-progress-gain' : 'log-progress-loss'}>{pull.kill ? 'Kill' : 'Wipe'}</span>
            <span className={pull.flask === null ? 'log-progress-loss' : ''} title={pull.flask ?? undefined}>
                {pull.flask ? 'Flasked' : pull.flask === null ? 'No flask' : 'Unknown'}
            </span>
            <span>{pull.uses.length} {pull.uses.length === 1 ? 'use' : 'uses'}</span>
        </summary>
        <ItemBreakdown night={night} pull={pull} />
        <Utility pulls={[pull]} />
        <a href={pullUrl({ ...pull, reportCode: night.reportCode })} target='_blank' rel='noreferrer'>View pull<ReportLinkIcon /></a>
    </details>;
}

function NightSummary({ night, matches }: { night: RaidNight; matches: RaidPull[] }) {
    const { pulls, reportCode } = night;
    const { flasked, missed, fed, known, total, kills } = raidStats(pulls);
    const unknown = pulls.length - known;
    const stats = [
        ['Boss kills', kills, `${pulls.length} pulls`],
        ['Flask coverage', coverage(flasked, known), `${flasked}/${known} pulls`],
        ['Well Fed', coverage(fed, known), `${fed}/${known} pulls`],
        ['Items used', total, 'In combat'],
    ];
    return <div className='log-progress-main raid-night'>
        <header className='log-progress-encounter'>
            <h2>{night.zone ?? night.title}</h2>
            <a href={`https://forever.warcraftlogs.com/reports/${encodeURIComponent(reportCode)}`}
                target='_blank' rel='noreferrer'>{night.title}<ReportLinkIcon /></a>
        </header>
        <dl className='log-progress-summary' aria-label='Raid summary'>
            {stats.map(([label, count, detail]) => <div key={label} className='log-progress-summary-stat'>
                <dt>{label}</dt><dd>{count}</dd><span>{detail}</span>
            </div>)}
        </dl>
        <Utility pulls={pulls} />
        <ItemBreakdown night={night} />
        <section className='raid-attempts'>
            <header className='wow-chart-heading'>
                <h2>Boss pulls</h2>
                <span>{missed} without flask{unknown > 0 && `, ${unknown} unknown`}</span>
            </header>
            {matches.map(pull => <PullDetails key={pull.fightId} pull={pull} night={night} />)}
        </section>
    </div>;
}

export function RaidNights({ nights, query, selected, onSelect, onChange }: {
    nights: RaidNight[]; query: string; selected?: string; onSelect: (code: string) => void; onChange: () => void;
}) {
    const search = query.trim().toLowerCase();
    const filtered = nights.map(night => {
        const match = [night.title, night.zone, raidDate.format(night.startTime)].some(s => s?.toLowerCase().includes(search));
        return { night, matches: match ? night.pulls : night.pulls.filter(p => p.name.toLowerCase().includes(search)) };
    }).filter(row => row.matches.length);
    const active = filtered.find(row => row.night.reportCode === selected) ?? filtered[0];
    useLayoutEffect(() => onChange(), [active?.night.reportCode, search, onChange]);
    if (!active) return <p role='status' className='log-progress-status'>No raids match {query.trim()}.</p>;
    return <div className='log-progress-layout'>
        <nav className='log-progress-bosses' aria-label='Choose a raid night'>
            <div className='log-progress-boss-heading'>Raid nights</div>
            <div className='log-progress-boss-list'>
                {filtered.map(({ night }) => <button type='button' key={night.reportCode}
                    className='legacy-category-button log-progress-boss-choice raid-night-choice'
                    aria-pressed={night === active.night} onClick={() => onSelect(night.reportCode)}>
                    <BossIcon bossId={night.pulls[0].bossId} />
                    <span>{night.zone ?? night.title}<small>{raidDate.format(night.startTime)}</small></span>
                </button>)}
            </div>
        </nav>
        <NightSummary key={active.night.reportCode} {...active} />
    </div>;
}
