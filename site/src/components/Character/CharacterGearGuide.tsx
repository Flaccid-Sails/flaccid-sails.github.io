import { useState } from 'react';
import { GearPicker } from './GearPicker';
import { EquipmentDTO } from '@src/models/EquipmentDTO';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { TalentBuild } from '@src/models/Talents';
import { imageUrl } from '@src/utils/images';
import {
    activeBisSpec, BisItem, bisGuidesFor, bisList, bisTierLabel, bisTiers, compareGearToGuide, isTwoHanded,
} from '@src/utils/bis';
import { HoverElement } from '../Popups/HoverElement';
import { CharacterItemTooltip } from './CharacterItem';
import type { TooltipContext } from './ItemTooltipContent';
import { characterAsset, leftEquipmentSlots, rightEquipmentSlots, weaponEquipmentSlots } from './equipment-slots';

const qualities = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'];
const tierChoices = bisTiers.map(value => ({ value, label: bisTierLabel(value) }));
const wowheadItem = (id: number) => `https://www.wowhead.com/forever/item=${id}`;

interface Props {
    player: PlayerDTO;
    equipment: EquipmentDTO[];
    talentBuilds?: TalentBuild[];
    previewSpec?: string;
    selection: { slot: string; fromEquipment?: boolean };
    onSlotChange(slot: string): void;
}

function GearOption({ item, equipped, empty, slot, label, context }: {
    item: BisItem; equipped: boolean; empty: string; slot: string; label: string;
    context: TooltipContext;
}) {
    const fallback = characterAsset(`empty-slots/ui-paperdoll-slot-${empty}.webp`);
    const candidate: EquipmentDTO = {
        id: item.id, name: item.name, slot, quality: qualities[item.quality]?.toUpperCase() ?? 'COMMON',
        media: imageUrl(item.icon) || fallback, itemLevel: -1,
        itemClass: '', itemSubclass: '', inventoryType: '', stats: [], requirements: [], spells: [], bonusStats: [], sockets: [],
    };
    return <li className={`gear-guide-option${equipped ? ' gear-guide-option-equipped' : ''}`}>
        <HoverElement side='LEFT' focusWithin
            content={() => <CharacterItemTooltip {...context} item={candidate} label={label} />}>
            <a className={`gear-guide-item gear-guide-${qualities[item.quality]}`}
                href={wowheadItem(item.id)} target='_blank' rel='noreferrer'>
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
            </a>
        </HoverElement>
    </li>;
}

export function CharacterGearGuide({ player, equipment, talentBuilds, previewSpec, selection, onSlotChange }: Props) {
    const [spec, setSpec] = useState(previewSpec ?? '');
    const [tier, setTier] = useState(bisTiers[0]);
    const guides = bisGuidesFor(player.class);
    const active = activeBisSpec(player, talentBuilds);
    const selected = guides.find(option => option.id === (spec || active)) ?? guides[0];
    const list = selected && bisList(selected.id, tier);
    if (!selected || !list) return <p className='character-status' role='status'>Gear guide unavailable.</p>;

    const rows = compareGearToGuide(list, equipment);
    const slots = new Map([...leftEquipmentSlots, ...rightEquipmentSlots, ...weaponEquipmentSlots(player.class)]
        .map(slot => [slot.key, slot]));
    slots.set('TWO_HAND', { key: 'TWO_HAND', label: 'Two-Hand', emptyIcon: 'mainhand' });

    const clickedItem = selection.fromEquipment ? equipment.find(item => item.slot === selection.slot) : undefined;
    const slot = clickedItem?.slot === 'MAIN_HAND' && isTwoHanded(clickedItem) ? 'TWO_HAND'
        : selection.slot === 'RELIC' ? 'RANGED' : selection.slot;
    const row = rows.get(slot);
    const options = row?.items ?? [];
    const label = slots.get(slot)?.label ?? slot;
    const empty = slots.get(slot)?.emptyIcon ?? 'mainhand';
    const currentItem = clickedItem ?? row?.equipped;
    const currentRank = options.find(item => item.id === currentItem?.id)?.rank;
    const availableSlots = rows.has(slot) ? [...rows.keys()] : [slot, ...rows.keys()];
    const tooltipContext = { player, equipment, talentBuilds, previewSpec };
    const currentLabel = previewSpec ? 'Set preview' : 'Equipped';

    return <section className='character-stat-section gear-guide' aria-labelledby='gear-guide-title'>
        <h2 id='gear-guide-title'>Gear Guide</h2>
        <div className='gear-guide-fields'>
            <GearPicker label='Specialization' value={selected.id} onChange={setSpec}
                choices={guides.map(option => ({ value: option.id, label: option.name }))} />
            <GearPicker label='Equipment slot' value={slot} onChange={onSlotChange}
                choices={availableSlots.map(key => ({ value: key, label: slots.get(key)?.label ?? key }))} />
        </div>
        {currentItem && <HoverElement side='LEFT' focusWithin
            content={() => <CharacterItemTooltip {...tooltipContext} item={currentItem} label={label} />}>
            <a className='gear-guide-current' href={currentItem.id > 0 ? wowheadItem(currentItem.id) : undefined}
                target='_blank' rel='noreferrer'>
                <span className='gear-guide-icon'><img src={imageUrl(currentItem.media) || characterAsset(`empty-slots/ui-paperdoll-slot-${empty}.webp`)} alt='' /></span>
                <span>
                    <small className='gear-guide-current-label'>{currentLabel}{currentRank && ` (rank ${currentRank})`}</small>
                    <strong className={`gear-guide-${currentItem.quality.toLowerCase()}`}>{currentItem.name}</strong>
                </span>
            </a>
        </HoverElement>}
        <div className='gear-guide-list-label'>
            <GearPicker label='Gear tier' value={tier} onChange={setTier} choices={tierChoices} />
            <span>{options.length} items</span>
        </div>
        {options.length ? <ol className='gear-guide-options' aria-label='Ranked gear'>
            {options.map(item => <GearOption key={item.id} item={item} equipped={currentItem?.id === item.id}
                empty={empty} slot={slot} label={label} context={{ ...tooltipContext, guideSpec: selected.id }} />)}
        </ol> : <p className='character-status' role='status'>No recommendations for this slot.</p>}
        <a className='gear-guide-attribution' href={selected.source} target='_blank' rel='noreferrer'>
            wowtbc.gg {bisTierLabel(tier)}
        </a>
    </section>;
}
