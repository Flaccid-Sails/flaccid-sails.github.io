import { useMemo, useState } from 'react';
import type { PlayerDTO } from '@src/models/PlayerDTO';
import type { RaidReportSummary } from '@src/models/RaidRecap';
import { EventEmitter } from '@src/utils/event-emitter';
import { coverage, pullUrl, raidDate, raidStandings } from '@src/utils/raid-history';
import { classPortrait } from '../Frame/WindowFrame';
import { Award, awardLeaders } from './RaidRecapAwards';
import { ReportLinkIcon } from './ReportLinkIcon';

const categories = [
    ['peak', 'Most Uses in One Pull', 'consumables/inv_potione_4'],
    ['total', 'Most Consumables Used', 'inv_misc_bag_10_black'],
    ['flasked', 'Most Pulls with a Flask', 'consumables/inv_potion_41'],
    ['missed', 'Most Pulls without a Flask', 'consumables/inv_potion_52'],
] as const;
type Metric = typeof categories[number][0] | 'elixirs';

export function RaidConsumables({ reports, players }: { reports: RaidReportSummary[]; players: PlayerDTO[] }) {
    const [selected, setSelected] = useState('');
    const [sort, setSort] = useState<Metric>('total');
    const nights = reports.filter(r => r.consumables?.pulls.length);
    const report = nights.find(r => r.code === selected);
    const rows = useMemo(() => raidStandings(report ? [report] : reports, players), [report, reports, players]);
    if (!nights.length) return null;
    const columns = [['total', 'Used'], ['peak', 'Peak'], ['elixirs', 'Elixirs'], ['flasked', 'Flasked'], ['missed', 'Missed']] as const;
    return <details className='raid-recap-collection raid-consumables'>
        <summary>Consumables<span>{rows.length} {rows.length === 1 ? 'player' : 'players'}</span></summary>
        <div className='raid-consumables-tools'>
            <div className='raid-consumables-picker'>
                <select aria-label='Raid for consumable statistics' value={report?.code ?? ''}
                    onChange={event => setSelected(event.target.value)}>
                    <option value=''>All raid nights</option>
                    {nights.map(night => <option key={night.code} value={night.code}>
                        {night.zoneName ?? night.title}, {raidDate.format(night.startTime)}
                    </option>)}
                </select>
            </div>
            <span>Pulls with elixirs during combat or a flask at the start.</span>
        </div>
        <ul className='raid-recap-awards' aria-label='Consumable awards'>
            {categories.map(([field, label, icon]) => {
                const count = Math.max(0, ...rows.map(row => row[field]));
                if (!count) return null;
                const winners = rows.filter(row => row[field] === count);
                const { best } = winners[0];
                const unit = field === 'peak' || field === 'total' ? 'use' : 'pull';
                return <Award key={field} label={label} icon={icon}
                    {...awardLeaders(winners.map(({ name }) => ({ name, count })))}>
                    {count} {unit}{count !== 1 && 's'}
                    {field === 'peak' && winners.length === 1 && <> on <a href={pullUrl(best)} target='_blank' rel='noreferrer'>
                        {best.name}<ReportLinkIcon /></a></>}
                </Award>;
            })}
        </ul>
        <table aria-label='Consumables by guild member'>
            <thead><tr>
                <th scope='col'>Player</th>
                {columns.map(([field, label]) => <th scope='col' key={field} aria-sort={sort === field ? 'descending' : undefined}>
                    <button type='button' onClick={() => setSort(field)}
                        title={field === 'elixirs' ? 'Pulls with at least one active elixir during combat' : categories.find(([key]) => key === field)?.[1]}>{label}</button>
                </th>)}
                <th scope='col' aria-label='Flask coverage'><span>Coverage</span><abbr title='Flask coverage'>%</abbr></th>
            </tr></thead>
            <tbody>{rows.toSorted((a, b) => b[sort] - a[sort]).map(({ player, total, peak, best, elixirs, flasked, missed, known, attended }) =>
                <tr key={player.realm + '/' + player.name}>
                    <th scope='row'><button type='button' onClick={() => EventEmitter.emit('OPEN_RAID_PROGRESS', player, report?.code)}
                        style={{ color: `var(--${player.class.toLowerCase()}-color)` }} aria-label={`View ${player.name}'s raid progress`}>
                        <img src={classPortrait(player.class)} alt='' />{player.name}
                    </button></th>
                    <td>{total}</td>
                    <td>{peak ? <a href={pullUrl(best)} target='_blank' rel='noreferrer'
                        aria-label={`${peak} uses on ${best.name}, view pull`}>{peak}<ReportLinkIcon /></a> : 0}</td>
                    <td title={`${elixirs} of ${attended} pulls with recorded elixirs`}>{elixirs}</td>
                    <td>{known ? flasked : '-'}</td>
                    <td>{known ? missed : '-'}</td>
                    <td title={`${known} known, ${attended - known} unknown`}>{coverage(flasked, known)}</td>
                </tr>)}</tbody>
        </table>
    </details>;
}
