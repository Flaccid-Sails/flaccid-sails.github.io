import { ReactNode } from 'react';
import { RaidPullReference, RaidRecapDetails, RaidRecapLeader } from '@src/models/RaidRecap';
import { itemIcon } from '@src/utils/images';
import { reportRankingsUrl } from '@src/utils/log-progress';
import { ReportLinkIcon } from './ReportLinkIcon';

export function RaidIcon({ icon }: { icon: string }) {
    return <span className='raid-recap-icon'>
        <img src={itemIcon(icon)} alt='' />
    </span>;
}

interface AwardProps {
    icon: string;
    label: string;
    name?: string;
    tiedNames?: string[];
    children?: ReactNode;
}

export function Award({ icon, label, name, tiedNames, children }: AwardProps) {
    return <li className='raid-recap-award'>
        <RaidIcon icon={icon} />
        <div>
            <h4>{label}</h4>
            <strong>{name ?? '-'}</strong>
            <p>{children}</p>
            {tiedNames && <details className='raid-recap-tie'>
                <summary>{tiedNames.length} tied</summary>
                <p>{tiedNames.join(' · ')}</p>
            </details>}
        </div>
    </li>;
}

type AwardData = Omit<AwardProps, 'children'> & { detail: string; link?: string };
type BossTime = RaidPullReference & { duration: number };

export const pullUrl = (pull: RaidPullReference) =>
    `https://forever.warcraftlogs.com/reports/${encodeURIComponent(pull.reportCode)}#fight=${pull.fightId}`;
export function awardLeaders(entries: RaidRecapLeader[]) {
    const names = entries.map(leader => leader.name);
    if (names.length <= 2) return { name: names.join(' · ') || undefined };
    return { name: names[0], tiedNames: names };
}

function timeLabel(value: number) {
    const seconds = Math.round(value / 1_000);
    const minutes = Math.floor(seconds / 60);
    return minutes >= 60
        ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
        : `${minutes}m ${seconds % 60}s`;
}

function leader(label: string, icon: string, entries: RaidRecapLeader[], singular: string, plural = singular + 's'): AwardData | undefined {
    if (!entries.length) return undefined;
    const count = entries[0].count;
    return { label, icon, ...awardLeaders(entries), detail: `${count.toLocaleString()} ${count === 1 ? singular : plural}` };
}

function timed(label: string, icon: string, pull?: BossTime): AwardData | undefined {
    return pull && { label, icon, name: pull.name, detail: timeLabel(pull.duration), link: pullUrl(pull) };
}

function countBadge(label: string, icon: string, count: number, detail: string): AwardData | undefined {
    return count > 0 ? { label, icon, name: count.toLocaleString(), detail } : undefined;
}

export function RaidRecapAwards({ details, demo }: { details: RaidRecapDetails; demo: boolean }) {
    const deathRecord = details.mostDeathsInPull;
    const biggest = details.busiestReport;
    const groups: { name: string; awards: (AwardData | undefined)[] }[] = [
        {
            name: 'Boss Records', awards: [
                timed('Fastest Kill', 'ability_rogue_sprint', details.fastestKill),
                timed('Longest Kill', 'inv_misc_pocketwatch_01', details.longestKill),
                timed('Longest Wipe', 'ability_warrior_shieldwall', details.longestWipe),
                leader('First-Pull Wins', 'ability_warrior_charge', details.openingKills, 'first-pull kill'),
                leader('Clean Kills', 'inv_shield_04', details.cleanKills, 'kill without a guild member death', 'kills without a guild member death'),
                biggest && {
                    label: 'Busiest Report', icon: 'inv_misc_book_09', name: biggest.name,
                    detail: `${biggest.count} boss ${biggest.count === 1 ? 'pull' : 'pulls'}`, link: reportRankingsUrl(biggest.reportCode)
                },
                details.combatTime > 0 ? {
                    label: 'Time in Combat', icon: 'inv_misc_pocketwatch_01',
                    name: timeLabel(details.combatTime), detail: 'Across all recorded boss pulls'
                } : undefined,
            ]
        },
        {
            name: 'Survival', awards: [
                leader('Last to Fall', 'inv_misc_bone_skull_01', details.lastDeaths, 'last death on a wipe', 'last deaths on wipes'),
                leader('Deathless Kills', 'ability_warrior_shieldwall', details.deathlessKills, 'kill without dying', 'kills without dying'),
                deathRecord && {
                    label: 'Most Deaths in One Pull', icon: 'inv_misc_bone_skull_01', name: deathRecord.player,
                    detail: `${deathRecord.count} deaths on ${deathRecord.name}`, link: pullUrl(deathRecord)
                },
                countBadge('Total Deaths', 'inv_misc_bone_skull_01', details.totalDeaths, 'Guild member deaths on boss pulls'),
            ]
        },
        {
            name: 'Attendance', awards: [
                leader('Most Boss Pulls', 'inv_sword_04', details.pullsPerPlayer, 'pull attended', 'pulls attended'),
                leader('Most Boss Kills', 'inv_hammer_02', details.killsPerPlayer, 'kill attended', 'kills attended'),
                leader('Most Raid Reports', 'inv_misc_book_09', details.reportsPerPlayer, 'report attended', 'reports attended'),
                leader('Most Different Bosses', 'ability_warrior_criticalblock', details.bossesPerPlayer, 'boss defeated', 'different bosses defeated'),
                details.timePerPlayer.length ? {
                    label: 'Most Time in Boss Fights', icon: 'inv_misc_pocketwatch_01',
                    ...awardLeaders(details.timePerPlayer), detail: timeLabel(details.timePerPlayer[0].count)
                } : undefined,
            ]
        },
        {
            name: 'Raid Utility', awards: [
                leader('Most Interrupts', 'ability_kick', details.interrupts, 'interrupt'),
                leader('Most Dispels', 'spell_holy_dispelmagic', details.dispels, 'dispel'),
                leader('Most Combat Resurrections', 'spell_holy_resurrection', details.resurrections, 'resurrection'),
                leader('Most Resurrections Received', 'spell_holy_resurrection', details.receivedResurrections, 'resurrection received', 'resurrections received'),
            ]
        },
    ];
    return <div className='raid-recap-collections'>
        {groups.map(group => {
            const awards = group.awards.filter((award): award is AwardData => Boolean(award));
            if (!awards.length) return null;
            return <details className='raid-recap-collection' key={group.name}>
                <summary>{group.name}<span>{awards.length}</span></summary>
                <ul className='raid-recap-awards' aria-label={group.name}>
                    {awards.map(award => <Award key={award.label} {...award}>
                        {award.detail}{award.link && !demo && <>{' · '}<a href={award.link} target='_blank' rel='noreferrer'>
                            View log<ReportLinkIcon />
                        </a></>}
                    </Award>)}
                </ul>
            </details>;
        })}
    </div>;
}
