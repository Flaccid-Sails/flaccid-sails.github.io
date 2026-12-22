import { EquipmentDTO } from '@src/models/EquipmentDTO';
import { EventEmitter } from '@src/utils/event-emitter';
import { gearKey } from '@src/utils/gear-history';
import { Images, imageUrl } from '@src/utils/images';
import { CSSProperties, lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { HoverElement } from '../Popups/HoverElement';
import { characterAsset, EquipmentSlot } from './equipment-slots';
import type { ItemTooltipProps, TooltipContext } from './ItemTooltipContent';
import type { RetainedItem } from './retained-equipment';
import './gear-history.scss';

const TooltipContent = lazy(() => import('./ItemTooltipContent').then(module => ({ default: module.ItemTooltipContent })));

export function CharacterItemTooltip(props: ItemTooltipProps) {
    return <div className='character-item-tooltip' role='tooltip'>
        <Suspense fallback={<div className='item-tooltip-pane'><p className='character-item-name'>{props.item.name}</p></div>}>
            <TooltipContent {...props} />
        </Suspense>
    </div>;
}

interface Props {
    item?: EquipmentDTO;
    slot: EquipmentSlot;
    side: 'LEFT' | 'UP' | 'RIGHT';
    tooltipContext?: TooltipContext;
    alternatives?: RetainedItem[];
    historyOpen: boolean;
    onHistoryChange(open: boolean): void;
    onOpenGuide(slot: string): void;
}

const qualityStyle = (item?: EquipmentDTO) => ({
    '--item-quality': `var(--quality-${item?.quality.toLowerCase() ?? 'common'}-color, #fff)`,
}) as CSSProperties;

function equipmentDescription(item?: EquipmentDTO) {
    if (!item) return undefined;
    return [item.itemLevel > 0 && `Item level ${item.itemLevel}`, item.enchant?.trim() && `Enchanted: ${item.enchant}`]
        .filter(Boolean).join('. ') || undefined;
}

function EquipmentIcon({ item, slot }: { item?: EquipmentDTO; slot: EquipmentSlot }) {
    const empty = characterAsset(`empty-slots/ui-paperdoll-slot-${slot.emptyIcon}.webp`);
    return <>
        {item && <span className='character-equipment-quality' aria-hidden='true' />}
        <img className='character-equipment-icon' src={item ? imageUrl(item.media) || Images.wowIcon : empty} alt=''
            onError={item ? event => {
                if (event.currentTarget.getAttribute('src') !== empty) event.currentTarget.src = empty;
            } : undefined} />
        {item?.enchant?.trim() && <span className='character-equipment-enchant-mark' aria-hidden='true' />}
        {item && item.itemLevel > 0 && <span className='character-equipment-overlays' aria-hidden='true'>
            <span className='character-equipment-item-level'>{item.itemLevel}</span>
        </span>}
    </>;
}

export function CharacterItem({ item, slot, side, tooltipContext, alternatives, historyOpen, onHistoryChange, onOpenGuide }: Props) {
    const historyId = useId();
    const historyRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const [guideLevels, setGuideLevels] = useState<Record<number, number>>({});
    const canShowHistory = Boolean(alternatives?.length && tooltipContext);
    const showHistory = canShowHistory && historyOpen;
    const equipped = item && { item, outfit: [], spec: null, points: 0 };
    const savedItems = alternatives ?? [];
    const historyItems = equipped ? (side === 'RIGHT' ? [equipped, ...savedItems] : [...savedItems, equipped]) : savedItems;
    useEffect(() => {
        if (!showHistory) return;
        const missing = alternatives?.filter(({ item }) => item.itemLevel <= 0);
        if (!missing?.length) return;

        let active = true;
        void import('@src/utils/item-tooltip-data').then(({ itemTooltipData }) => {
            if (!active) return;
            setGuideLevels(Object.fromEntries(missing.flatMap(({ item }) => {
                const level = itemTooltipData(item.id)?.level;
                return level ? [[item.id, level]] : [];
            })));
        }).catch(() => undefined);
        return () => { active = false; };
    }, [alternatives, showHistory]);

    useEffect(() => {
        if (!showHistory) return;
        const dismissOutside = (event: PointerEvent) => {
            if (event.target instanceof Node && !historyRef.current?.contains(event.target)) {
                EventEmitter.emit('CLOSE_POPUPS');
                onHistoryChange(false);
            }
        };
        document.addEventListener('pointerdown', dismissOutside);
        return () => document.removeEventListener('pointerdown', dismissOutside);
    }, [showHistory, onHistoryChange]);

    const frame = {
        className: `character-equipment-frame ${item ? '' : 'character-equipment-empty'}`,
        'data-equipment-slot': slot.key, 'aria-label': `${slot.label}: ${item?.name ?? 'Empty'}`,
        'aria-description': equipmentDescription(item),
        style: qualityStyle(item),
    };
    const icon = <EquipmentIcon item={item} slot={slot} />;

    return <div className={`character-equipment-slot character-equipment-info-${side.toLowerCase()}${tooltipContext ? ' has-gear-history' : ''}${showHistory ? ' gear-history-open' : ''}`}>
        {item && tooltipContext ? <HoverElement className='character-equipment-hover' side={side} focusWithin
            content={() => <CharacterItemTooltip {...tooltipContext} item={item} label={slot.label} />}>
            <button type='button' {...frame} aria-controls='character-stat-panel' onClick={() => onOpenGuide(item.slot)}>{icon}</button>
        </HoverElement> : <div {...frame} role='img'>{icon}</div>}
        {tooltipContext && <div ref={historyRef} className='gear-history-control'
            onBlur={event => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onHistoryChange(false);
            }}
            onKeyDown={event => {
                if (event.key !== 'Escape' || !showHistory) return;
                event.stopPropagation();
                event.preventDefault();
                EventEmitter.emit('CLOSE_POPUPS');
                onHistoryChange(false);
                toggleRef.current?.focus({ preventScroll: true });
            }}>
            <button type='button' ref={toggleRef} className='gear-history-toggle' aria-label={`Previously equipped ${slot.label.toLowerCase()} items`}
                disabled={!canShowHistory} title={canShowHistory ? undefined : 'No other items recorded for this slot'}
                aria-expanded={showHistory} aria-controls={historyId} onClick={() => {
                    EventEmitter.emit('CLOSE_POPUPS');
                    onHistoryChange(!showHistory);
                }}><span aria-hidden='true' /></button>
            <div className='gear-history-flyout' role='group' aria-label={`Previously equipped ${slot.label.toLowerCase()} items`}
                id={historyId} hidden={!showHistory}>
                {showHistory && <ul className='gear-history-items'>
                    {historyItems.map(({ item: saved, outfit, spec }) => {
                        const current = saved === item;
                        const status = tooltipContext.previewSpec ? 'in set preview' : 'currently equipped';
                        const displayItem = !current && saved.itemLevel <= 0 && guideLevels[saved.id]
                            ? { ...saved, itemLevel: guideLevels[saved.id] } : saved;
                        const tooltipSide = side === 'UP' ? 'UP' : side === 'LEFT' ? 'RIGHT' : 'LEFT';
                        const content = () => current
                            ? <CharacterItemTooltip {...tooltipContext} item={saved} label={slot.label} />
                            : <CharacterItemTooltip item={saved} label={slot.label} historical
                                player={{ ...tooltipContext.player, rankedEquippedSpec: spec }} equipment={outfit} />;
                        return <li key={gearKey(saved) + saved.slot}>
                            <HoverElement side={tooltipSide} focusWithin content={content}>
                                <button type='button' className='character-equipment-frame' style={qualityStyle(saved)}
                                    aria-label={current ? `${saved.name}, ${status}` : saved.name}
                                    aria-description={equipmentDescription(displayItem)}
                                    onClick={event => EventEmitter.emit('HOVER_ELEMENT', event.currentTarget.getBoundingClientRect(),
                                        tooltipSide, content, true, false)}>
                                    <EquipmentIcon item={displayItem} slot={slot} />
                                </button>
                            </HoverElement>
                        </li>;
                    })}
                </ul>}
            </div>
        </div>}
    </div>;
}
