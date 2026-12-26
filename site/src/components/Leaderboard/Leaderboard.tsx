import { PlayerDTO } from '@src/models/PlayerDTO';
import { ReportIndexEntry } from '@src/models/ReportIndexEntry';
import { DashboardBossDTO } from '@src/models/DashboardBossDTO';
import { Snapshot } from '@src/models/Snapshot';
import { Theme } from '@src/models/Theme';
import { ZoneDTO } from '@src/models/ZoneDTO';
import { loadDashboard, loadReportIndex } from '@src/utils/data';
import { sortComparers, themeToBackgroundImage } from '@src/utils/helpers';
import { raidRanks } from '@src/utils/raid-rankings';
import { Images } from '@src/utils/images';
import { FormEvent, ReactNode, lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { Button } from '../Button/Button';
import { Frame } from '../Frame/Frame';
import { ScrollView } from '../ScrollView/ScrollView';
import { TextInput } from '../TextInput/TextInput';
const Dashboard = lazy(() => import('./Dashboard').then(module => ({ default: module.Dashboard })));
import { Player } from './Player';
import { Reports } from './Reports';
import { LiveRaidReports } from './LiveRaidReports';
import './leaderboard.scss';

type TabType = 'PLAYERS' | 'REPORTS' | 'DASHBOARD';

interface Tab {
    type: TabType;
    title: string;
}

interface Props {
    players?: PlayerDTO[];
    zones?: ZoneDTO[];
    maxLevel?: number;
    theme: Theme;
    snapshot: Snapshot;
    hasLoaded: boolean;
}

export function Leaderboard({
    players: globalPlayers,
    snapshot,
    zones,
    hasLoaded,
    maxLevel,
    theme
}: Props): ReactNode {
    const logsAvailable = snapshot.sources?.warcraftLogs.status !== 'unavailable';
    const [searchQuery, setSearchQuery] = useState<string>();
    const [preferredSort, setPreferredSort] = useState<keyof typeof sortComparers>('LOG');
    const sortedCriteria = preferredSort === 'LOG' && !logsAvailable ? 'GEARSCORE' : preferredSort;
    const [selectedTab, setSelectedTab] = useState<TabType>('PLAYERS');
    const [sortDirection, setSortDirection] = useState<'ASC' | 'DESC'>('DESC');
    const [reportData, setReportData] = useState<{ file: string; reports: ReportIndexEntry[] }>();
    const [dashboardData, setDashboardData] = useState<{ file: string; bosses: DashboardBossDTO[] }>();
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (selectedTab === 'PLAYERS' || !logsAvailable || (selectedTab === 'REPORTS' && snapshot.mode === 'live')) return;
        let active = true;
        setLoadError(false);
        if (selectedTab === 'REPORTS') {
            void loadReportIndex(snapshot).then(reports => {
                if (active) setReportData({ file: snapshot.reportIndexFile, reports });
            }).catch(() => { if (active) setLoadError(true); });
        } else {
            void loadDashboard(snapshot).then(bosses => {
                if (active) setDashboardData({ file: snapshot.dashboardFile, bosses });
            }).catch(() => { if (active) setLoadError(true); });
        }
        return () => { active = false; };
    }, [selectedTab, snapshot, logsAvailable]);

    const globalReports = reportData?.file === snapshot.reportIndexFile ? reportData.reports : undefined;
    const dashboardBosses = dashboardData?.file === snapshot.dashboardFile ? dashboardData.bosses : undefined;

    const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);

    const tabs = useMemo((): Tab[] => [
        {
            type: 'PLAYERS',
            title: 'Players'
        },
        {
            type: 'REPORTS',
            title: 'Reports'
        },
        {
            type: 'DASHBOARD',
            title: 'Dashboard',
        }
    ], []);

    const ranks = useMemo(() => raidRanks(globalPlayers ?? []), [globalPlayers]);
    const sortedPlayers = useMemo(() => {
        const players = globalPlayers?.slice();
        if (sortedCriteria && players) {
            players.sort((a, b) => {
                const primary = sortComparers[sortedCriteria](a, b, sortDirection, ranks);
                if (primary) return primary;
                return a.name.localeCompare(b.name);
            });
        }
        return players;
    }, [globalPlayers, sortedCriteria, sortDirection, ranks]);

    const players = useMemo(() => {
        if (!searchQuery || !sortedPlayers) {
            return sortedPlayers;
        }

        return sortedPlayers.filter(player =>
            [player.name, player.class, player.realm]
                .map(f => f.toLowerCase())
                .some(f => f.includes(searchQuery))
        );
    }, [searchQuery, sortedPlayers]);

    const reports = useMemo(() => {
        if (!searchQuery || !globalReports) {
            return globalReports;
        }

        return globalReports.filter(report =>
            report.title.toLowerCase().includes(searchQuery)
        );
    }, [searchQuery, globalReports]);

    const backgroundImage = useMemo(() => themeToBackgroundImage(theme), [theme]);

    const sortClicked = (criteria: keyof typeof sortComparers): void => {
        if (!globalPlayers) {
            return;
        }
        setPreferredSort(criteria);
        setSortDirection(sortedCriteria === criteria && sortDirection === 'DESC' ? 'ASC' : 'DESC');
    };

    const search = (event: FormEvent<HTMLInputElement>): void => {
        setSearchQuery(event.currentTarget!.value.toLowerCase());
    };

    const tabTapped = (tab: TabType): void => {
        if (selectedTab === tab) {
            return;
        }

        setSelectedTab(tab);
        setSearchQuery('');

    };

    return (
        <section className='leaderboard-root'>
            <div className='leaderboard-toolbar'>
                {(selectedTab === 'PLAYERS' || logsAvailable || (selectedTab === 'REPORTS' && snapshot.raidRecapFile)) && <div className='leaderboard-search'>
                    <TextInput placeholder='Search' text={searchQuery} onInput={search} />

                </div>}
                <div className={`leaderboard-sort-controls${selectedTab === 'PLAYERS' ? '' : ' leaderboard-sort-controls-hidden'}`}
                    aria-hidden={selectedTab !== 'PLAYERS'}>
                    <p className='leaderboard-sort-label'>Sort by</p>
                    {Object.keys(sortComparers).filter(key => logsAvailable || key !== 'LOG').map(key => (
                        <Button key={key}
                            className='leaderboard-sort-button'
                            selected={key === sortedCriteria}
                            disabled={selectedTab !== 'PLAYERS'}
                            onClick={() => sortClicked(key as keyof typeof sortComparers)}
                        >
                            {key}
                            {key === sortedCriteria && (
                                <img className={`leaderboard-sort-arrow${sortDirection === 'ASC' ? ' ascending' : ''}`}
                                    src={Images.sortArrow}
                                    alt={sortDirection === 'ASC' ? 'Ascending' : 'Descending'} />
                            )}
                        </Button>
                    ))}
                </div>
            </div>
            <Frame theme={theme} className='leaderboard-frame' contentClassName='leaderboard-frame-content'
                style={{ backgroundImage: `url(${backgroundImage})` }}>
                <ScrollView ref={setScrollParent} className='leaderboard-scroll'>
                    {selectedTab === 'PLAYERS' && <>
                        {!players && (
                            <h1 className='leaderboard-message'>Loading...</h1>
                        )}
                        {players && scrollParent && (
                            <Virtuoso customScrollParent={scrollParent}
                                totalCount={Math.ceil(players.length / 2)}
                                itemContent={(index) => {
                                    const pair = players.slice(index * 2, index * 2 + 2);
                                    return <div className='player-roster-pair'>
                                        {pair.map(player => <Player key={`${player.realm}/${player.name}`}
                                            player={player} rank={ranks.get(player)} maxLevel={maxLevel}
                                            sortedCriteria={sortedCriteria} zones={zones} logsAvailable={logsAvailable} />)}
                                    </div>;
                                }}
                            />
                        )}
                        {players && players.length === 0 && (
                            <h1 className='leaderboard-message'>{snapshot.sources?.blizzard.roster === 'unavailable'
                                ? 'Waiting for the guild roster' : 'No players found'}</h1>
                        )}
                    </>}
                    {selectedTab === 'REPORTS' && snapshot.mode === 'live' && (
                        <LiveRaidReports snapshot={snapshot} searchQuery={searchQuery} />
                    )}
                    {selectedTab === 'REPORTS' && snapshot.mode === 'demo' && <>
                        {!logsAvailable && <p role='status' className='leaderboard-message'>This guild’s raid logs are not connected.{' '}
                            <a href='https://forever.warcraftlogs.com/' target='_blank' rel='noreferrer'>Browse Warcraft Logs Forever</a>
                        </p>}
                        {logsAvailable && !reports && (
                            <h1 className='leaderboard-message'>{loadError ? 'Reports are unavailable.' : 'Loading...'}</h1>
                        )}
                        {logsAvailable && reports && scrollParent && (
                            <Reports scrollParent={scrollParent} reports={reports} players={globalPlayers ?? []} zones={zones} />
                        )}
                    </>}
                    {selectedTab === 'DASHBOARD' && <>
                        {logsAvailable && (!dashboardBosses || !globalPlayers) && (
                            <h1 className='leaderboard-message'>{loadError ? 'Dashboard is unavailable.' : 'Loading...'}</h1>
                        )}
                        {snapshot.sources?.blizzard.roster === 'unavailable' && !logsAvailable
                            ? <p className='leaderboard-message'>Waiting for the guild roster</p>
                            : globalPlayers && (!logsAvailable || dashboardBosses) && (
                                <Suspense fallback={<p className='leaderboard-dashboard-loading'>Loading dashboard...</p>}><Dashboard
                                    maxLevel={maxLevel}
                                    players={globalPlayers}
                                    bosses={dashboardBosses ?? []}
                                    logsAvailable={logsAvailable}
                                    snapshot={snapshot}
                                    searchText={searchQuery} /></Suspense>
                            )}
                    </>}
                </ScrollView>
            </Frame>
            {players && (hasLoaded || snapshot.mode === 'live') && (
                <div className='leaderboard-bottom-tabs' aria-label='Guild data'>
                    {tabs.map((tab) => (
                        <button key={tab.type} type='button' aria-pressed={selectedTab === tab.type}
                            className={`button leaderboard-bottom-tab${selectedTab === tab.type ? ' active' : ''}`}
                            onClick={() => tabTapped(tab.type)}
                        >
                            <span>{tab.title}</span>
                        </button>
                    ))}
                </div>
            )}
        </section>
    );
}
