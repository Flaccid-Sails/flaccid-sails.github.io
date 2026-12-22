import { EquipmentDTO } from '@src/models/EquipmentDTO';
import type { GearArchive, LegacyGearHistory } from '@src/models/GearArchive';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { StatisticsDTO } from '@src/models/StatisticsDTO';
import { TalentBuild } from '@src/models/Talents';
import { EventEmitter } from '@src/utils/event-emitter';
import { loadGearArchive, readCharacterProfile } from '@src/utils/data';
import { currentRosterPlayer } from '@src/utils/helpers';
import { itemIcon } from '@src/utils/images';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { classPortrait, WindowFrame } from '../Frame/WindowFrame';
import { useDialogFade } from '../Frame/useDialogFade';
import { ScrollView } from '../ScrollView/ScrollView';
import { CharacterItem } from './CharacterItem';
import { GearSetPicker } from './GearSetPicker';
import { CharacterStatistics } from './CharacterStatistics';
import { CharacterModel } from './CharacterModel';
import { CloseButton } from '../Button/CloseButton';
import { PlayerPortrait } from '../Portrait/PlayerPortrait';
import { characterAsset, EquipmentSlot, leftEquipmentSlots, rightEquipmentSlots, weaponEquipmentSlots } from './equipment-slots';
import './character.scss';
import './character-gear-guide.scss';

const CharacterGearGuide = lazy(() => import('./CharacterGearGuide').then(module => ({ default: module.CharacterGearGuide })));

interface CharacterDetails {
    equipment: EquipmentDTO[];
    statistics: StatisticsDTO;
    talentBuilds?: TalentBuild[];
    bestGear?: LegacyGearHistory;
    gearScoreHistory?: LegacyGearHistory;
    gearArchive?: GearArchive;
    gearArchiveFile?: string;
    gearArchiveHash?: string;
    gearTalentSpec?: string | null;
}
interface Props { players?: PlayerDTO[] }

export function CharacterDialog({ players }: Props) {
    const [selected, setSelected] = useState<PlayerDTO>();
    const player = selected && currentRosterPlayer(selected, players);
    const [details, setDetails] = useState<CharacterDetails>();
    const [historyTools, setHistoryTools] = useState<typeof import('./retained-equipment')>();
    const [failed, setFailed] = useState(false);
    const [guideSelection, setGuideSelection] = useState<{ slot: string; fromEquipment?: boolean }>();
    const [previewSpec, setPreviewSpec] = useState('');
    const [openHistory, setOpenHistory] = useState<string>();
    const windowRef = useRef<HTMLDivElement>(null);
    const gearToggleRef = useRef<HTMLButtonElement>(null);
    const sidebarViewportRef = useRef<HTMLDivElement>(null);
    const { isClosing, cancelClose, fadeOut } = useDialogFade();
    const isOpen = Boolean(player) && !isClosing;
    const close = useCallback(() => {
        EventEmitter.emit('CLOSE_POPUPS');
        fadeOut(() => {
            setSelected(undefined);
            setDetails(undefined);
            setOpenHistory(undefined);
        });
    }, [fadeOut]);

    useEffect(() => {
        return EventEmitter.subscribe('OPEN_CHARACTER_DIALOG', character => {
            EventEmitter.emit('CLOSE_POPUPS');
            cancelClose();
            setGuideSelection(undefined);
            setPreviewSpec('');
            setOpenHistory(undefined);
            setSelected({ ...character });
        });
    }, [cancelClose]);

    useLayoutEffect(() => {
        EventEmitter.emit('CLOSE_POPUPS');
        if (sidebarViewportRef.current) sidebarViewportRef.current.scrollTop = 0;
    }, [guideSelection, previewSpec]);

    const realm = player?.realm;
    const name = player?.name;
    useEffect(() => {
        if (!realm || !name) return;
        let active = true;
        setDetails(undefined);
        setFailed(false);
        // Keep the BiS catalog out of the roster's initial download.
        void import('./retained-equipment').then(setHistoryTools).catch(() => undefined);
        void readCharacterProfile(realm, name, (profile: CharacterDetails) => {
            if (!Array.isArray(profile?.equipment) || !profile.statistics) throw new Error('Missing character details');
            return profile;
        }).then(profile => {
            if (!active) return;
            const result = player?.talentsAvailable === false ? { ...profile, talentBuilds: undefined } : profile;
            setDetails(result);
            if (player?.id && profile.gearArchiveFile) {
                void loadGearArchive(player.id, profile.gearArchiveFile, profile.gearArchiveHash).then(gearArchive => {
                    if (gearArchive && active) setDetails({ ...result, gearArchive });
                }).catch(() => undefined);
            }
        }).catch(() => {
            if (active) setFailed(true);
        });
        return () => { active = false; };
    }, [selected, realm, name, player?.id, player?.characterRender, player?.characterPortrait, player?.talentsAvailable]);

    useEffect(() => {
        if (!isOpen) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const frame = windowRef.current!;
        frame.querySelector<HTMLButtonElement>('.wow-window-close')?.focus({ preventScroll: true });
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { close(); event.preventDefault(); }
            if (event.key !== 'Tab') return;
            const controls = Array.from(frame.querySelectorAll<HTMLElement>('button:not(:disabled), summary, a[href], [tabindex="0"]'))
                .filter(control => control.checkVisibility());
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { last?.focus(); event.preventDefault(); }
            else if (!event.shiftKey && document.activeElement === last) { first?.focus(); event.preventDefault(); }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => { document.removeEventListener('keydown', onKeyDown); previousFocus?.focus({ preventScroll: true }); };
    }, [isOpen, close]);

    const characterClass = player?.class;
    const history = useMemo(() => characterClass && details && historyTools
        ? historyTools.retainedEquipment(details.equipment, characterClass, details.gearArchive, details.bestGear, details.gearScoreHistory, details.gearTalentSpec)
        : undefined, [details, characterClass, historyTools]);

    const sets = history?.sets ?? [];
    const preview = sets.find(set => set.id === previewSpec);
    const equipment = preview?.equipment ?? details?.equipment;
    const alternatives = useMemo(() => historyTools && history && details
        ? historyTools.gearAlternatives(details.equipment, history.saved, preview?.equipment, player?.rankedEquippedSpec)
        : undefined, [historyTools, history, details, preview, player?.rankedEquippedSpec]);

    if (!player) return null;
    const classSlug = player.class.toLowerCase().replaceAll(' ', '-');
    const portrait = classPortrait(player.class);
    const tooltipContext = equipment && { player, equipment, talentBuilds: details?.talentBuilds, previewSpec: preview?.id };
    const showGuide = (slot: string) => {
        setOpenHistory(undefined);
        setGuideSelection({ slot, fromEquipment: true });
        const toggle = gearToggleRef.current;
        toggle?.scrollIntoView({ block: 'nearest' });
        toggle?.focus({ preventScroll: true });
    };
    const renderSlot = (slot: EquipmentSlot, side: 'LEFT' | 'RIGHT' | 'UP') => {
        const item = equipment?.find(item => item.slot === slot.key || slot.aliases?.includes(item.slot));
        return <CharacterItem key={slot.key} item={item} slot={slot} side={side} tooltipContext={tooltipContext} onOpenGuide={showGuide}
            alternatives={historyTools && alternatives?.get(historyTools.historySlot(slot.key))} historyOpen={openHistory === slot.key}
            onHistoryChange={open => setOpenHistory(current => open ? slot.key : current === slot.key ? undefined : current)} />;
    };

    return <div className={`character-overlay dialog-fade${isClosing ? ' dialog-fade-out' : ''}`} aria-hidden={isClosing}>
        <div className='character-backdrop' onClick={close} />
        <div ref={windowRef} className='character-window' role='dialog' aria-modal='true' aria-labelledby='character-heading'>
            <WindowFrame player={player} portrait={portrait} />
            <h1 id='character-heading' className='wow-window-title'>{player.name}</h1>
            <CloseButton className='wow-window-close' onClick={close} aria-label='Close character details' />
            <div className='character-viewport' tabIndex={0} aria-label='Equipment and character statistics'
                onScrollCapture={() => EventEmitter.emit('CLOSE_POPUPS')}>
                <div className='character-layout' aria-busy={!details && !failed}>
                    <section className='character-paperdoll' aria-label={preview ? preview.name + ' gear preview' : 'Equipped items'}>
                        {details && !isClosing && <CharacterModel key={`${player.realm}/${player.name}`} player={player} equipment={details.equipment} />}
                        <div className='character-equipment-column character-equipment-left'>
                            {leftEquipmentSlots.map(slot => renderSlot(slot, 'RIGHT'))}
                        </div>
                        <div className='character-equipment-column character-equipment-right'>
                            {rightEquipmentSlots.map(slot => renderSlot(slot, 'LEFT'))}
                        </div>
                        <div className='character-weapons'>
                            {weaponEquipmentSlots(player.class).map(slot => renderSlot(slot, 'UP'))}
                        </div>
                    </section>
                    <section className='character-sidebar' aria-label={guideSelection ? 'Gear recommendations' : 'Character statistics'}>
                        <header className='character-sidebar-header'>
                            {sets.length > 0 && <GearSetPicker sets={sets} preview={preview} onChange={id => {
                                setOpenHistory(undefined);
                                setPreviewSpec(id);
                            }} />}
                            <PlayerPortrait className='character-stat-portrait' player={player} fallback={player.image || portrait}>
                                <img className='character-stat-portrait-frame' src={characterAsset('character-details/ui-character-info-stattab-selected-c60-2x.webp')} alt='' />
                            </PlayerPortrait>
                            {details?.equipment.length ? <button type='button' ref={gearToggleRef} className='character-gear-toggle'
                                aria-expanded={Boolean(guideSelection)} aria-controls='character-stat-panel'
                                title={guideSelection ? 'Show character statistics' : 'Show gear recommendations'}
                                onClick={() => setGuideSelection(guideSelection ? undefined : { slot: 'HEAD' })}>
                                <span className='gear-guide-icon'><img src={itemIcon('inv_misc_book_09')} alt='' /></span>
                                Gear Guide
                            </button> : null}
                            <p>Level {player.level} <span style={{ color: `var(--${classSlug}-color)` }}>{player.class}</span></p>
                        </header>
                        <div className='character-stats-panel' id='character-stat-panel'
                            style={{ backgroundImage: `url(${characterAsset(`backgrounds/ui-character-info-${classSlug}-bg-c60-2x.webp`)})` }}>
                            <ScrollView ref={sidebarViewportRef} className='character-stat-scroll character-scroll-art' proportionalThumb
                                viewportLabel={guideSelection ? 'Gear guide options' : undefined}>
                                {equipment && guideSelection && <Suspense fallback={<p className='character-status' role='status'>Loading gear guide…</p>}>
                                    <CharacterGearGuide key={`${player.realm}/${player.name}/${previewSpec}`} player={player}
                                        equipment={equipment} talentBuilds={details?.talentBuilds} previewSpec={preview?.id} selection={guideSelection}
                                        onSlotChange={slot => setGuideSelection({ slot })} />
                                </Suspense>}
                                {details && !guideSelection && <CharacterStatistics player={player} statistics={details.statistics} preview={preview} />}
                                {!details && <p className='character-status' role='status'>{failed ? 'Character details are unavailable.' : 'Loading character details…'}</p>}
                            </ScrollView>
                            <div className='character-stats-border' aria-hidden='true' />
                        </div>
                    </section>
                </div>
            </div>
        </div>
    </div>;
}
