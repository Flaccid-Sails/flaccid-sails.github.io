import { EquipmentDTO } from '@src/models/EquipmentDTO';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { StatisticsDTO } from '@src/models/StatisticsDTO';
import { TalentBuild } from '@src/models/Talents';
import { EventEmitter } from '@src/utils/event-emitter';
import { readData } from '@src/utils/data';
import { currentRosterPlayer } from '@src/utils/helpers';
import { itemIcon } from '@src/utils/images';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { classPortrait, WindowFrame } from '../Frame/WindowFrame';
import { useDialogFade } from '../Frame/useDialogFade';
import { ScrollView } from '../ScrollView/ScrollView';
import { CharacterItem, CharacterItemTooltip } from './CharacterItem';
import type { ItemTooltipProps } from './ItemTooltipContent';
import { CharacterStatistics } from './CharacterStatistics';
import { CharacterModel } from './CharacterModel';
import { CloseButton } from '../Button/CloseButton';
import { Button } from '../Button/Button';
import { PlayerPortrait } from '../Portrait/PlayerPortrait';
import { characterAsset, EquipmentSlot, leftEquipmentSlots, rightEquipmentSlots, weaponEquipmentSlots } from './equipment-slots';
import './character.scss';
import './character-gear-guide.scss';

const CharacterGearGuide = lazy(() => import('./CharacterGearGuide').then(module => ({ default: module.CharacterGearGuide })));

interface CharacterDetails { equipment: EquipmentDTO[]; statistics: StatisticsDTO; talentBuilds?: TalentBuild[] }
interface Props { players?: PlayerDTO[] }

function ItemDetails({ onClose, onShowGuide, ...tooltip }: ItemTooltipProps & {
    onClose(): void; onShowGuide?(): void;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => { ref.current?.showModal(); }, []);
    return <dialog ref={ref} className='character-item-details' aria-label={tooltip.item.name} onClose={onClose}
        onClick={event => { if (event.target === ref.current) ref.current?.close(); }}>
        <CharacterItemTooltip {...tooltip} action={onShowGuide && (
            <Button className='gear-guide-item-action' onClick={() => {
                ref.current?.close();
                onShowGuide();
            }}>Find upgrades</Button>
        )} />
        <CloseButton aria-label='Close item details' onClick={() => ref.current?.close()} />
    </dialog>;
}

export function CharacterDialog({ players }: Props) {
    const [selected, setSelected] = useState<PlayerDTO>();
    const player = selected && currentRosterPlayer(selected, players);
    const [details, setDetails] = useState<CharacterDetails>();
    const [failed, setFailed] = useState(false);
    const [guideSelection, setGuideSelection] = useState<{ slot: string; fromEquipment?: boolean }>();
    const [inspected, setInspected] = useState<{ item: EquipmentDTO; label: string; guideSpec?: string }>();
    const windowRef = useRef<HTMLDivElement>(null);
    const gearToggleRef = useRef<HTMLButtonElement>(null);
    const sidebarViewportRef = useRef<HTMLDivElement>(null);
    const { isClosing, cancelClose, fadeOut } = useDialogFade();
    const isOpen = Boolean(player) && !isClosing;
    const close = useCallback(() => {
        setInspected(undefined);
        EventEmitter.emit('CLOSE_POPUPS');
        fadeOut(() => {
            setSelected(undefined);
            setDetails(undefined);
        });
    }, [fadeOut]);

    useEffect(() => {
        return EventEmitter.subscribe('OPEN_CHARACTER_DIALOG', character => {
            EventEmitter.emit('CLOSE_POPUPS');
            cancelClose();
            setGuideSelection(undefined);
            setSelected(character);
        });
    }, [cancelClose]);

    useLayoutEffect(() => {
        EventEmitter.emit('CLOSE_POPUPS');
        if (sidebarViewportRef.current) sidebarViewportRef.current.scrollTop = 0;
    }, [guideSelection]);

    const realm = player?.realm;
    const name = player?.name;
    useEffect(() => {
        if (!realm || !name) return;
        let active = true;
        setDetails(undefined);
        setFailed(false);
        setInspected(undefined);
        void Promise.all([
            readData<EquipmentDTO[]>(`/equipment/${realm}/${name}`),
            readData<StatisticsDTO>(`/statistics/${realm}/${name}`),
            player?.talentsAvailable === false ? undefined : readData<TalentBuild[]>(`/talentBuilds/${realm}/${name}`).catch(() => undefined),
        ]).then(([equipment, statistics, talentBuilds]) => {
            if (!active) return;
            if (!equipment || !statistics) throw new Error('Missing character details');
            setDetails({ equipment, statistics, talentBuilds });
        }).catch(() => {
            if (active) setFailed(true);
        });
        return () => { active = false; };
    }, [selected, realm, name, player?.characterRender, player?.characterPortrait, player?.talentsAvailable]);

    useEffect(() => {
        if (!isOpen) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const frame = windowRef.current!;
        frame.querySelector<HTMLButtonElement>('.wow-window-close')?.focus({ preventScroll: true });
        const onKeyDown = (event: KeyboardEvent) => {
            if (frame.querySelector('dialog[open]')) return;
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

    if (!player) return null;
    const classSlug = player.class.toLowerCase().replaceAll(' ', '-');
    const portrait = classPortrait(player.class);
    const tooltipContext = details && { player, equipment: details.equipment, talentBuilds: details.talentBuilds };
    const inspect = (item: EquipmentDTO, label: string, guideSpec?: string) => {
        EventEmitter.emit('CLOSE_POPUPS');
        setInspected({ item, label, guideSpec });
    };
    const renderSlot = (slot: EquipmentSlot, side: 'LEFT' | 'RIGHT' | 'UP') => {
        const item = details?.equipment.find(item => item.slot === slot.key || slot.aliases?.includes(item.slot));
        return <CharacterItem key={slot.key} item={item} slot={slot} side={side} tooltipContext={tooltipContext} onInspect={inspect} />;
    };

    return <div className={`character-overlay dialog-fade${isClosing ? ' dialog-fade-out' : ''}`} aria-hidden={isClosing}>
        <div className='character-backdrop' onClick={close} />
        <div ref={windowRef} className='character-window' role='dialog' aria-modal='true' aria-labelledby='character-heading'>
            <WindowFrame player={player} portrait={portrait} />
            <h1 id='character-heading' className='wow-window-title'>{player.name}</h1>
            <CloseButton className='wow-window-close' onClick={close} aria-label='Close character details' />
            {inspected && tooltipContext && <ItemDetails {...tooltipContext} {...inspected} onClose={() => setInspected(undefined)}
                onShowGuide={inspected.guideSpec || ['SHIRT', 'TABARD'].includes(inspected.item.slot) ? undefined : () => {
                    setGuideSelection({ slot: inspected.item.slot, fromEquipment: true });
                    requestAnimationFrame(() => {
                        gearToggleRef.current?.scrollIntoView({ block: 'nearest' });
                        gearToggleRef.current?.focus({ preventScroll: true });
                    });
                }} />}
            <div className='character-viewport' tabIndex={0} aria-label='Equipment and character statistics'
                onScrollCapture={() => EventEmitter.emit('CLOSE_POPUPS')}>
                <div className='character-layout' aria-busy={!details && !failed}>
                    <section className='character-paperdoll' aria-label='Equipped items'>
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
                                {details && guideSelection && <Suspense fallback={<p className='character-status' role='status'>Loading gear guide…</p>}>
                                    <CharacterGearGuide key={`${player.realm}/${player.name}`} player={player}
                                        equipment={details.equipment} talentBuilds={details.talentBuilds} selection={guideSelection}
                                        onSlotChange={slot => setGuideSelection({ slot })} onInspect={inspect} />
                                </Suspense>}
                                {details && !guideSelection && <CharacterStatistics player={player} statistics={details.statistics} />}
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
