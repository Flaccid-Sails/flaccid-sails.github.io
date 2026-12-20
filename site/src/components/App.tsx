import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Snapshot } from '@src/models/Snapshot';
import { Theme } from '@src/models/Theme';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { loadSnapshot } from '@src/utils/data';
import { currentRosterPlayer, realmToSlug } from '@src/utils/helpers';
import { EventEmitter } from '@src/utils/event-emitter';
import { Images } from '@src/utils/images';
import { CharacterDialog } from './Character/CharacterDialog';
const Charts = lazy(() => import('./Charts/Charts').then(module => ({ default: module.Charts })));
const LogProgressDialog = lazy(() => import('./LogProgress/LogProgressDialog').then(module => ({ default: module.LogProgressDialog })));
import { Frame } from './Frame/Frame';
import { Header } from './Header/Header';
import { JoinInfo } from './JoinInfo/JoinInfo';
import { Leaderboard } from './Leaderboard/Leaderboard';
import { Popups } from './Popups/Popups';
import { SpecializationsDialog } from './Specializations/SpecializationsDialog';

export function App() {
    const [wide, setWide] = useState(() => matchMedia('(min-width: 1280px)').matches);
    useEffect(() => {
        const query = matchMedia('(min-width: 1280px)');
        const update = () => setWide(query.matches);
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);
    const [snapshot, setSnapshot] = useState<Snapshot>();
    const [theme, setTheme] = useState<Theme>('HORDE');
    const [requestFailed, setRequestFailed] = useState(false);
    const [raidProgress, setRaidProgress] = useState<{ player: PlayerDTO; reportCode?: string }>();
    const parameters = snapshot?.parameters ?? {};
    const transformedPlayers = useMemo(() => snapshot?.players.map(player => ({
        ...player,
        ...(snapshot.logs[`${realmToSlug(player.realm)}-${player.name}`] ?? {}),
    } as PlayerDTO)), [snapshot]);

    useEffect(() => {
        let disposed = false;
        let fetching = false;
        async function refresh(force = false) {
            if (fetching) return;
            fetching = true;
            try {
                const data = await loadSnapshot(force);
                if (!disposed) { setSnapshot(data); setRequestFailed(false); }
            } catch {
                if (!disposed) setRequestFailed(true);
            } finally { fetching = false; }
        }
        void refresh();
        const onVisible = () => { if (!document.hidden) void refresh(true); };
        const timer = window.setInterval(onVisible, 5 * 60 * 1000);
        document.addEventListener('visibilitychange', onVisible);
        return () => { disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, []);

    useEffect(() => {
        try { setTheme((localStorage.getItem('flaccid-sails:theme') as Theme) || 'HORDE'); } catch { }
        return EventEmitter.subscribe('CHANGE_THEME', theme => {
            setTheme(theme);
            try { localStorage.setItem('flaccid-sails:theme', theme); } catch { }
        });
    }, []);

    useEffect(() => EventEmitter.subscribe('OPEN_RAID_PROGRESS', (player, reportCode) => {
        EventEmitter.emit('CLOSE_POPUPS');
        setRaidProgress({ player, reportCode });
    }), []);

    const color = useMemo(() => {
        switch (theme) {
            case 'ALLIANCE':
                return '#0f4062';
            case 'HORDE':
                return '#49080a';
            case 'KYRIAN':
                return '#1f2638';
            case 'MARINE':
                return '#231d16';
            case 'MECHAGON':
                return '#393c37';
            case 'NECROLORD':
                return '#3d5849';
            case 'NEUTRAL':
                return '#432217';
            case 'NIGHT_FAE':
                return '#052033';
            case 'VENTHYR':
                return '#540a0b';
            case 'ORIBOS':
                return '#252d43';
        }
    }, [theme]);

    useEffect(() => {
        document.body.style.setProperty('--background-color', color);
    }, [color]);

    return <>
        <div className='app-backdrop' style={{ backgroundColor: color }} />
        <div className='app-backdrop' style={{ backgroundImage: `url(${Images.background})`, backgroundBlendMode: 'multiply', opacity: .85 }} />

        <Frame theme={theme} className='app-frame'
            contentClassName='app-frame-content'>
            <Header parameters={parameters} theme={theme} requestFailed={requestFailed} />
            {snapshot?.sources?.blizzard.roster === 'unavailable'
                ? <p role='status' className='app-status'>Blizzard has not made the guild roster available yet.</p>
                : snapshot?.sources?.blizzard.roster === 'cached'
                    ? <p role='status' className='app-status'>Showing the last saved roster while Blizzard's guild data is unavailable.</p>
                    : snapshot && !parameters.lastUpdate && <p role='status' className='app-status'>Waiting for the first guild update.</p>}
            <main className='app-main'>
                {!snapshot && !requestFailed && <p role='status' className='app-loading'>Loading guild data...</p>}
                {requestFailed && !snapshot && (
                    <div className='app-error'>
                        Guild data is not available yet. Please try again later.
                    </div>
                )}
                {snapshot && <>
                    <Leaderboard players={transformedPlayers}
                        snapshot={snapshot}
                        zones={snapshot?.zones}
                        maxLevel={parameters.maxLevel}
                        theme={theme}
                        hasLoaded={Boolean(parameters.lastUpdate)} />

                    {wide && snapshot.sources?.blizzard.roster !== 'unavailable' && <Suspense fallback={null}><Charts players={transformedPlayers}
                        maxLevel={parameters.maxLevel}
                        theme={theme} /></Suspense>}
                </>}
            </main>
        </Frame>

        <JoinInfo theme={theme} color={color} />
        <CharacterDialog players={transformedPlayers} />
        <SpecializationsDialog players={snapshot?.players} />
        {raidProgress && snapshot && <Suspense fallback={null}>
            <LogProgressDialog key={`${raidProgress.player.realm}/${raidProgress.player.name}`}
                historyVersion={snapshot.characterIndexFile} initialReport={raidProgress.reportCode}
                player={currentRosterPlayer(raidProgress.player, transformedPlayers)} zones={snapshot.zones} isDemo={snapshot.mode === 'demo'}
                onClose={() => setRaidProgress(undefined)} />
        </Suspense>}
        <Popups />
    </>;
}
