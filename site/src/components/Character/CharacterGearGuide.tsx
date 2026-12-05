import { useId, useRef, useState } from 'react';
import { EquipmentDTO } from '@src/models/EquipmentDTO';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { TalentBuild } from '@src/models/Talents';
import {
    activeBisSpec, BisItem, bisGuidesFor, bisList, compareGearToGuide, isTwoHanded,
} from '@src/utils/bis';
import { HoverElement } from '../Popups/HoverElement';
import { CharacterItemTooltip } from './CharacterItem';
import type { TooltipContext } from './ItemTooltipContent';
import { characterAsset, leftEquipmentSlots, rightEquipmentSlots, weaponEquipmentSlots } from './equipment-slots';

const localIcon = (name: string) => `${import.meta.env.BASE_URL}icons/${name}.webp`;
const qualities = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'];

interface PickerChoice { value: string; label: string }

function GearPicker({ label, value, choices, onChange }: {
    label: string; value: string; choices: PickerChoice[]; onChange(value: string): void;
}) {
    const ref = useRef<HTMLDetailsElement>(null);
    const summary = useRef<HTMLElement>(null);
    const id = useId();
    const current = choices.find(choice => choice.value === value)?.label;
    function close() {
        summary.current?.focus();
        if (ref.current) ref.current.open = false;
    }

    return <details ref={ref} className='gear-picker' onBlur={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
        if (event.key === 'Escape' && ref.current?.open) {
            event.preventDefault();
            event.stopPropagation();
            close();
        }
        if (event.key === 'ArrowDown' && event.target === summary.current && ref.current) {
            event.preventDefault();
            ref.current.open = true;
            ref.current.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
        }
    }}>
        <summary ref={summary} aria-label={`${label}: ${current}`} aria-controls={id} title={label}>
            <span>{current}</span><i aria-hidden='true' />
        </summary>
        <div id={id} className='gear-picker-options' role='group' aria-label={label}>
            {choices.map(choice => <button type='button' key={choice.value} aria-pressed={choice.value === value} onClick={() => {
                onChange(choice.value);
                close();
            }}>{choice.label}</button>)}
        </div>
    </details>;
}

interface Props {
    player: PlayerDTO;
    equipment: EquipmentDTO[];
    talentBuilds?: TalentBuild[];
    selection: { slot: string; fromEquipment?: boolean };
    onSlotChange(slot: string): void;
    onInspect(item: EquipmentDTO, label: string, guideSpec?: string): void;
}

function GearOption({ item, equipped, empty, slot, label, context, onInspect }: {
    item: BisItem; equipped: boolean; empty: string; slot: string; label: string;
    context: TooltipContext; onInspect: Props['onInspect'];
}) {
    const fallback = characterAsset(`empty-slots/ui-paperdoll-slot-${empty}.webp`);
    const candidate: EquipmentDTO = {
        id: item.id, name: item.name, slot, quality: qualities[item.quality]?.toUpperCase() ?? 'COMMON',
        media: item.icon ? localIcon(item.icon) : fallback, itemLevel: -1,
        itemClass: '', itemSubclass: '', inventoryType: '', stats: [], requirements: [], spells: [], bonusStats: [], sockets: [],
    };
    return <li className={`gear-guide-option${equipped ? ' gear-guide-option-equipped' : ''}`}>
        <HoverElement side='LEFT' hoverWithin focusWithin
            content={() => <CharacterItemTooltip {...context} item={candidate} label={label} />}>
            <button type='button' className={`gear-guide-item gear-guide-${qualities[item.quality]}`}
                aria-haspopup='dialog' onClick={() => onInspect(candidate, label, context.guideSpec)}>
                <span className='gear-guide-icon'>
                    <img src={candidate.media} alt='' onError={event => {
                        if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback;
                    }} />
                </span>
                <span>
                    <span className='gear-guide-item-name'>{item.name}</span>
                    {item.source && <span className='gear-guide-source'>{item.source}</span>}
                </span>
                <span className='gear-guide-rank'>
                    <span aria-label={`Rank ${item.rank}`}>{item.rank}</span>
                    {item.delta !== undefined && <small title="Difference reported by wowtbc.gg">{item.delta}%</small>}
                </span>
            </button>
        </HoverElement>
    </li>;
}

export function CharacterGearGuide({ player, equipment, talentBuilds, selection, onSlotChange, onInspect }: Props) {
    const [spec, setSpec] = useState('');
    const guides = bisGuidesFor(player.class);
    const active = activeBisSpec(player, talentBuilds);
    const selected = guides.find(option => option.id === (spec || active)) ?? guides[0];
    const list = selected && bisList(selected.id);
    if (!selected || !list) return <p className='character-status' role='status'>Gear guide unavailable.</p>;

    const rows = compareGearToGuide(list, equipment);
    const slots = new Map([...leftEquipmentSlots, ...rightEquipmentSlots, ...weaponEquipmentSlots(player.class)]
        .map(slot => [slot.key, slot]));
    slots.set('TWO_HAND', { key: 'TWO_HAND', label: 'Two-Hand', emptyIcon: 'mainhand' });

    const mainHand = equipment.find(item => item.slot === 'MAIN_HAND');
    const requested = selection.fromEquipment && selection.slot === 'MAIN_HAND' && isTwoHanded(mainHand) ? 'TWO_HAND'
        : selection.slot === 'RELIC' ? 'RANGED' : selection.slot;
    const equippedSlot = selection.fromEquipment && [...rows.values()].find(row => row.equipped?.slot === requested)?.slot;
    const preferred = equippedSlot || requested;
    const slot = rows.has(preferred) ? preferred
        : preferred === 'MAIN_HAND' && rows.has('TWO_HAND') ? 'TWO_HAND'
        : preferred === 'TWO_HAND' && rows.has('MAIN_HAND') ? 'MAIN_HAND'
        : rows.keys().next().value!;
    const row = rows.get(slot)!;
    const label = slots.get(slot)?.label ?? slot;
    const empty = slots.get(slot)?.emptyIcon ?? 'mainhand';
    const currentItem = row.equipped;
    const tooltipContext = { player, equipment, talentBuilds };

    return <section className='character-stat-section gear-guide' aria-labelledby='gear-guide-title'>
        <h2 id='gear-guide-title'>Gear Guide</h2>
        <div className='gear-guide-fields'>
            <GearPicker label='Specialization' value={selected.id} onChange={setSpec}
                choices={guides.map(option => ({ value: option.id, label: option.name }))} />
            <GearPicker label='Equipment slot' value={slot} onChange={onSlotChange}
                choices={[...rows.keys()].map(key => ({ value: key, label: slots.get(key)?.label ?? key }))} />
        </div>
        {currentItem && <HoverElement side='LEFT' hoverWithin focusWithin
            content={() => <CharacterItemTooltip {...tooltipContext} item={currentItem} label={label} />}>
            <button type='button' className='gear-guide-current' aria-haspopup='dialog' onClick={() => onInspect(currentItem, label)}>
                <span className='gear-guide-icon'><img src={currentItem.media || characterAsset(`empty-slots/ui-paperdoll-slot-${empty}.webp`)} alt='' /></span>
                <span>
                    <small className='gear-guide-current-label'>{row.rank ? `Equipped · Rank ${row.rank}` : 'Equipped'}</small>
                    <strong className={`gear-guide-${currentItem.quality.toLowerCase()}`}>{currentItem.name}</strong>
                </span>
            </button>
        </HoverElement>}
        <div className='gear-guide-list-label'><span>Pre-Raid</span><span>{row.items.length} items</span></div>
        <ol className='gear-guide-options' aria-label='Ranked gear'>
            {row.items.map(item => <GearOption key={item.id} item={item} equipped={row.rank === item.rank && row.equipped?.id === item.id}
                empty={empty} slot={slot} label={label} context={{ ...tooltipContext, guideSpec: selected.id }} onInspect={onInspect} />)}
        </ol>
        <a className='gear-guide-attribution' href={selected.source} target='_blank' rel='noreferrer'>
            wowtbc.gg Pre-Raid
        </a>
    </section>;
}
