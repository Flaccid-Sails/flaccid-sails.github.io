import { useEffect, useState } from 'react';
import type { RaidRecap } from '@src/models/RaidRecap';
import type { Snapshot } from '@src/models/Snapshot';
import { loadRaidRecap } from '@src/utils/data';
import { reportRankingsUrl } from '@src/utils/log-progress';
import { ReportLinkIcon } from './ReportLinkIcon';

const reportDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function LiveRaidReports({ snapshot, searchQuery }: { snapshot: Snapshot; searchQuery?: string }) {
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

    if (!file) return <p role='status' className='leaderboard-message'>
        This guild’s raid logs are not connected.{' '}
        <a href='https://forever.warcraftlogs.com/' target='_blank' rel='noreferrer'>Browse Warcraft Logs Forever</a>
    </p>;
    if (result?.file !== file) return <p role='status' className='leaderboard-message'>Loading reports…</p>;

    const { recap } = result;
    if (!recap?.reports) return <p role='status' className='leaderboard-message'>
        The report list is unavailable.{' '}
        {recap?.guild && <a href={`https://forever.warcraftlogs.com/guild/id/${recap.guild}`}
            target='_blank' rel='noreferrer'>View guild logs on Warcraft Logs</a>}
    </p>;
    if (!recap.reports.length) return <p role='status' className='leaderboard-message'>No public raid reports found.</p>;

    const reports = searchQuery ? recap.reports.filter(report =>
        report.title.toLowerCase().includes(searchQuery) || report.zoneName?.toLowerCase().includes(searchQuery)
    ) : recap.reports;
    if (!reports.length) return <p role='status' className='leaderboard-message'>No reports match your search.</p>;

    return <ul className='reports-pair live-reports-list' aria-label='Public raid reports' role='list'>
        {reports.map(report => {
            const date = new Date(report.startTime);
            return <li className='reports-panel live-report' key={report.code}>
                <a className='reports-row' href={reportRankingsUrl(report.code, 'forever', 'dps')} target='_blank' rel='noreferrer'
                    title="Today's damage rankings on Warcraft Logs">
                    <span className='reports-identity'>
                        <strong className='reports-title'>{report.title}</strong>
                        <span className='reports-meta'>
                            {report.zoneName && report.zoneName !== report.title && <span>{report.zoneName}</span>}
                            {Number.isFinite(date.getTime()) && <time dateTime={date.toISOString()}>{reportDate.format(date)}</time>}
                        </span>
                    </span>
                    <span className='reports-bosses'>
                        <span className='reports-boss-label'>{report.pulls} boss {report.pulls === 1 ? 'pull' : 'pulls'}</span>
                        <span className='reports-boss-label'>{report.kills} {report.kills === 1 ? 'kill' : 'kills'}</span>
                    </span>
                    <span className='reports-toggle-label'>Damage<ReportLinkIcon /></span>
                </a>
                <a className='reports-toggle-label live-report-healing' href={reportRankingsUrl(report.code, 'forever', 'hps')}
                    title="Today's healing rankings on Warcraft Logs"
                    target='_blank' rel='noreferrer' aria-label={`${report.title} · Today's healing rankings on Warcraft Logs`}>
                    Healing<ReportLinkIcon />
                </a>
            </li>;
        })}
    </ul>;
}
