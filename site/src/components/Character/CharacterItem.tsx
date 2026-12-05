import { EquipmentDTO } from '@src/models/EquipmentDTO';
import { Images, imageUrl } from '@src/utils/images';
import { CSSProperties, lazy, Suspense } from 'react';
import { HoverElement } from '../Popups/HoverElement';
import { characterAsset, EquipmentSlot } from './equipment-slots';
import type { ItemTooltipProps, TooltipContext } from './ItemTooltipContent';

const TooltipContent = lazy(() => import('./ItemTooltipContent').then(module => ({ default: module.ItemTooltipContent })));

export function CharacterItemTooltip(props: ItemTooltipProps) {
    return <div className='character-item-tooltip'>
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
    onInspect(item: EquipmentDTO, label: string): void;
}

export function CharacterItem({ item, slot, side, tooltipContext, onInspect }: Props) {
    const frame = {
        className: `character-equipment-frame ${item ? '' : 'character-equipment-empty'}`,
        'data-equipment-slot': slot.key, 'aria-label': `${slot.label}: ${item?.name ?? 'Empty'}`,
        style: { '--item-quality': `var(--quality-${item?.quality.toLowerCase() ?? 'common'}-color, #fff)` } as CSSProperties,
    };
    const icon = <>
        {item && <span className='character-equipment-quality' aria-hidden='true' />}
        <img className='character-equipment-icon'
            src={item ? imageUrl(item.media) || Images.wowIcon : characterAsset(`empty-slots/ui-paperdoll-slot-${slot.emptyIcon}.webp`)} alt='' />
    </>;

    return <div className={`character-equipment-slot character-equipment-info-${side.toLowerCase()}`}>
        {item && tooltipContext ? <HoverElement className='character-equipment-hover' side={side} hoverWithin focusWithin
            content={() => <CharacterItemTooltip {...tooltipContext} item={item} label={slot.label} />}>
            <button type='button' {...frame} aria-haspopup='dialog' onClick={() => onInspect(item, slot.label)}>{icon}</button>
        </HoverElement> : <div {...frame} role='img'>{icon}</div>}
        {item && <div className='character-equipment-info'>
            <div className='character-equipment-info-line'>
                {item.itemLevel > 0 && <span className='character-equipment-level' aria-label={`Item Level ${item.itemLevel}`}
                    style={{ color: `var(--quality-${item.quality.toLowerCase()}-color)` }}>{item.itemLevel}</span>}
                {item.sockets.map((socket, index) => <img key={index} className='character-equipment-gem'
                    src={imageUrl(socket.media) || Images.wowIcon} alt={socket.display} title={socket.display} />)}
            </div>
            {item.enchant && <p className='character-equipment-enchant'>{item.enchant}</p>}
        </div>}
    </div>;
}
