import { pullUrl } from '@src/utils/raid-history';
import { useEffect, useState } from 'react';
import { RaidRecap } from '@src/models/RaidRecap';
import { Snapshot } from '@src/models/Snapshot';
import { loadRaidRecap } from '@src/utils/data';
import './raid-recap.scss';

import { Award, awardLeaders, RaidIcon, RaidRecapAwards } from './RaidRecapAwards';
import { ReportLinkIcon } from './ReportLinkIcon';
import { RaidConsumables } from './RaidConsumables';

export function RaidRecapPanel({ snapshot }: { snapshot: Snapshot }) {
    const [result, setResult] = useState<{ file: string; recap?: RaidRecap }>();
    const file = snapshot.raidRecapFile;
    useEffect(() => {
        if (!file) return;
        let active = true;
        void loadRaidRecap(snapshot).then(recap => {
            if (active) setResult({ file, recap });
        }).catch(() => {
            if (active) setResult({ file });
        });
        return () => { active = false; };
    }, [file, snapshot]);

    const recap = result?.file === file ? result?.recap : undefined;
    const demo = snapshot.mode === 'demo';
    const closest = recap?.closestWipe;
    const mostDeaths = recap?.mostDeaths[0]?.count;
    const firstDeaths = recap?.firstDeaths[0]?.count;
    const nemesisWipes = recap?.nemesis[0]?.count;

    return <section className='dashboard-boss-panel raid-recap' aria-labelledby='raid-recap-heading'>
        <header className='raid-recap-header'>
            <RaidIcon icon='inv_misc_book_09' />
            <div>
                <h2 id='raid-recap-heading'>Raid Recap</h2>
                {Boolean(recap?.pulls) && <p>{demo && 'Demo data, '}{recap?.reportCount} raid reports, {recap?.pulls} boss pulls
                    {', '}{recap?.kills} kills, {(recap?.pulls ?? 0) - (recap?.kills ?? 0)} wipes</p>}
            </div>
            {recap?.guild && <a className='raid-recap-source' href={`https://forever.warcraftlogs.com/guild/id/${recap.guild}`}
                target='_blank' rel='noreferrer'>Warcraft Logs</a>}
        </header>
        {recap?.pulls && !demo && !recap.rosterHash ? <p className='raid-recap-empty' role='status'>
            Guild member awards are awaiting a successful Warcraft Logs refresh.
        </p> : recap?.pulls ? <><ul className='raid-recap-awards' aria-label='Raid highlights'>
            <Award icon='inv_misc_bone_skull_01' label='Most Deaths' {...awardLeaders(recap.mostDeaths)}>
                {mostDeaths ? `${mostDeaths} ${mostDeaths === 1 ? 'death' : 'deaths'}` : 'No guild member deaths'}
            </Award>
            <Award icon='spell_holy_resurrection' label='First to Fall' {...awardLeaders(recap.firstDeaths)}>
                {firstDeaths ? `${firstDeaths} first ${firstDeaths === 1 ? 'death' : 'deaths'}` : 'No guild member deaths'}
            </Award>
            <Award icon='ability_warrior_criticalblock' label='Raid Nemesis' {...awardLeaders(recap.nemesis)}>
                {nemesisWipes ? `${nemesisWipes} ${nemesisWipes === 1 ? 'wipe' : 'wipes'}` : 'No wipes'}
            </Award>
            <Award icon='inv_misc_pocketwatch_01' label='Closest Wipe' name={closest?.name}>
                {closest ? <>
                    {closest.health.toLocaleString(undefined, { maximumFractionDigits: 2 })}% health left
                    {!demo && <>{' '}<a href={pullUrl(closest)}
                        target='_blank' rel='noreferrer'>View pull<ReportLinkIcon /></a></>}
                </> : 'No boss health recorded'}
            </Award>
        </ul>{recap.details && <RaidRecapAwards details={recap.details} demo={demo}>
            {recap.reports && !demo && <RaidConsumables reports={recap.reports} players={snapshot.players} />}
        </RaidRecapAwards>}</> : <p className='raid-recap-empty' role='status'>
            {!file ? 'Raid statistics will appear here once the guild’s public raid logs are connected.'
                : result?.file !== file ? 'Loading raid recap…'
                    : recap ? 'No raid boss pulls in the latest public guild reports.' : 'The raid recap is temporarily unavailable.'}
        </p>}
    </section>;
}
