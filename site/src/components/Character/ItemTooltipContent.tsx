import type { CSSProperties } from 'react';
import type { EquipmentDTO } from '@src/models/EquipmentDTO';
import type { PlayerDTO } from '@src/models/PlayerDTO';
import type { TalentBuild } from '@src/models/Talents';
import { Images, imageUrl, itemIcon } from '@src/utils/images';
import { activeBisSpec, bisTierLabel, bisTiers, itemGuideRanks } from '@src/utils/bis';
import { gearRating, projectedEquip } from '@src/utils/gear-rating';
import { itemSetFor, itemTooltipData, tooltipArmor, tooltipRequirements, tooltipStats, withGuideMetadata, withObservedTooltip } from '@src/utils/item-tooltip-data';
import { transmogName } from '@src/utils/item-text';
import specIcons from '@src/data/spec-icons.json';

export interface TooltipContext {
    player: PlayerDTO;
    equipment: EquipmentDTO[];
    talentBuilds?: TalentBuild[];
    guideSpec?: string;
    previewSpec?: string;
}

export interface ItemTooltipProps extends TooltipContext {
    item: EquipmentDTO;
    label: string;
    historical?: boolean;
}

function ItemSetBonuses({ item, equipment }: Pick<ItemTooltipProps, 'item' | 'equipment'>) {
    const set = itemSetFor(item, equipment);
    if (!set?.bonuses.length) return null;
    return <ul className='item-set-bonuses' aria-label={`${set.name} bonuses`}>
        {set.bonuses.map(([count, description], index) => {
            const active = set.equipped >= count;
            return <li key={index} className={active ? 'is-active' : ''} title={`Requires ${count} pieces`}>
                {active ? 'Set' : `(${count}) Set`}: {description}
            </li>;
        })}
    </ul>;
}

export function ItemTooltipContent({ item, label, player, equipment, talentBuilds, guideSpec, previewSpec, historical }: ItemTooltipProps) {
    const data = itemTooltipData(item.id);
    const transmog = transmogName(item.transmog);
    const { base, effects } = tooltipStats(guideSpec ? withObservedTooltip(item) : item);
    const matching = itemGuideRanks(player.class, item.id);
    const icons: Record<string, string> = specIcons;
    const projected = guideSpec ? projectedEquip(withGuideMetadata(item), equipment) : undefined;
    const spec = guideSpec ?? previewSpec ?? (player.rankedEquippedSpec === undefined
        ? activeBisSpec(player, talentBuilds) : player.rankedEquippedSpec ?? undefined);
    const contribution = gearRating(projected?.equipment ?? equipment, player.class, spec)?.byItem.get(projected?.item ?? item);
    const binding = item.binding ?? (guideSpec ? data?.binding
        : data?.binding?.startsWith('Binds when') ? 'Soulbound' : data?.binding);
    const itemLevel = item.itemLevel > 0 ? item.itemLevel : data?.level;
    const armor = tooltipArmor(item, base);
    const inventory = item.inventoryType || data?.inventory || label;
    const subtype = item.itemSubclass && item.itemSubclass !== 'Miscellaneous' ? item.itemSubclass : data?.type;
    const requirements = tooltipRequirements(item);

    return <>
        <div className='item-tooltip-pane'>
            <p className={`character-item-name item-quality-${item.quality.toLowerCase()}`}>{item.name}</p>
            {transmog && <div className='item-transmog'><p>Transmogrified to:</p><p>{transmog}</p></div>}
            {binding && <p>{binding}</p>}
            {data?.unique && <p>{data.unique}</p>}
            <div className='character-item-type'><span>{inventory}</span>{subtype && <span>{subtype}</span>}</div>
            {Boolean(armor) && <p>{armor} Armor</p>}
            {base.map((stat, index) => <p key={index}>{stat}</p>)}
            {item.enchant && <p className='item-attribute item-enchant'>{item.enchant}</p>}
            {item.sockets.map((socket, index) => <div key={index} className='character-item-socket'>
                <img src={imageUrl(socket.media) || Images.wowIcon} alt='' /><span>{socket.display}</span>
            </div>)}
            {item.socketBonus && <p className='item-attribute'>Socket Bonus: {item.socketBonus}</p>}
            {effects.map(effect => <p key={effect} className={effect.startsWith('Use:') ? 'item-attribute item-use-effect' : 'item-attribute'}>
                {effect}
            </p>)}
            <ItemSetBonuses item={item} equipment={equipment} />
            {item.durability && <p>{item.durability}</p>}
            {requirements.map(requirement => <p key={requirement}>{requirement}</p>)}
            {itemLevel !== undefined && itemLevel > 0 && <p className='item-level'>Item Level {itemLevel}</p>}
            {contribution !== undefined && <p className='item-tooltip-score' title={guideSpec ? 'Estimated for this guide specialization'
                : previewSpec ? 'Contribution to the set preview'
                : historical ? 'Contribution in the saved outfit' : 'Contribution to the equipped score'}>
                GearScore: {contribution.toFixed(1)}
            </p>}
        </div>
        {matching.length > 0 && <div className='item-tooltip-pane'>
            <table className='item-tooltip-bis' aria-label={`${player.class} BiS ranks`}
                style={{ '--rank-class-color': `var(--${player.class.toLowerCase().replaceAll(' ', '-')}-color)` } as CSSProperties}>
                <thead><tr>
                    <th scope='col'>Specialization</th>
                    {bisTiers.map(tier => <th scope='col' key={tier} aria-label={bisTierLabel(tier)}>
                        {tier === 'pre-raid' ? 'PR' : tier.toUpperCase()}
                    </th>)}
                </tr></thead>
                <tbody>{matching.map(match => <tr key={match.id}>
                    <th scope='row'>{icons[match.id] && <img src={itemIcon(icons[match.id])} alt='' />}{match.name}</th>
                    {match.ranks.map((rank, index) => <td key={bisTiers[index]} className={rank === 1 ? 'rank-first' : undefined}>
                        {rank ?? '-'}
                    </td>)}
                </tr>)}</tbody>
            </table>
        </div>}
    </>;
}
