import { PlayerLogTooltip } from './PlayerLogTooltip';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { ZoneDTO } from '@src/models/ZoneDTO';
import { calculateTimeDifference, colorParse, getGearScore, sortComparers, toRoman, transformParse } from '@src/utils/helpers';
import { Images } from '@src/utils/images';
import { raidRankForRole, type RaidRank } from '@src/utils/raid-rankings';
import { ReactNode } from 'react';
import { EventEmitter } from '@src/utils/event-emitter';
import { HoverElement } from '../Popups/HoverElement';
import { PlayerPortrait } from '../Portrait/PlayerPortrait';

interface Props {
    player: PlayerDTO;
    rank?: RaidRank;
    maxLevel?: number;
    sortedCriteria?: keyof typeof sortComparers;
    zones?: ZoneDTO[];
    logsAvailable?: boolean;
}

const roles = [['dps', 'DPS'], ['healer', 'Heal'], ['tank', 'Tank DPS']] as const;

export function Player({ player, rank, maxLevel, sortedCriteria, zones, logsAvailable = true }: Props): ReactNode {
    const gearScore = getGearScore(player);
    const lastLogin = calculateTimeDifference(player.lastLogin, true);
    const classSlug = player.class.toLowerCase().replaceAll(' ', '-');
    const rankTitle = player.rank === 0 ? 'Guild master' : player.rank > 0 && player.rank <= 2 ? 'Captain' : player.class;
    const scores = !logsAvailable || player.level !== maxLevel ? [] : roles.flatMap(([role, label]) => {
        const average = player[role];
        if (average === undefined || !Number.isFinite(average) || average < 0) return [];
        const roleRank = rank && (rank.role === role ? rank : raidRankForRole(player, role, rank.maximum));
        return [{ role, label, rank: roleRank, value: roleRank?.qualified ? roleRank.score : average }];
    });
    const showLastLogin = player.lastLogin > 0 && lastLogin !== 'Today' && (sortedCriteria === 'LOGGED IN' || !scores.length);
    const showProgress = player.level === maxLevel && player.difficulty !== undefined && player.difficulty !== -1 && scores.length > 0;
    const canViewEquipment = player.equipmentAvailable ?? player.level === maxLevel;
    const canViewTalents = player.talentsAvailable ?? player.level === 60;
    const canViewLogs = player.hasRaidHistory || (logsAvailable && player.level === maxLevel && scores.length > 0);

    const openPlayerCharacter = (): void => {
        if (!canViewEquipment) return;
        EventEmitter.emit('OPEN_CHARACTER_DIALOG', player);
    };

    const openPlayerTalents = (): void => {
        if (!canViewTalents) return;
        EventEmitter.emit('OPEN_SPECIALIZATIONS_DIALOG', player);
    };

    return (
        <article className='player-card'>
            <div className='player-avatar-column'>
                <PlayerPortrait className='player-avatar-link' player={player} fallback={player.image || Images.wowIcon}
                    alt={`${player.name}, ${player.class}`} />
                <span className='player-avatar-rank' style={{ color: `var(--rank-${player.rank}-color)` }}>
                    {player.rank < 0 ? 'Member' : `Rank ${toRoman(player.rank)}`}
                </span>
            </div>

            <div className='player-identity'>
                <div className='player-name-line'>
                    <strong className='player-name' style={{ color: `var(--${classSlug}-color)` }} title={rankTitle}>{player.name}</strong>
                    {(canViewEquipment || canViewTalents || canViewLogs) && <div className='player-actions'>
                        {canViewEquipment && <button type='button' className='player-action player-equipment-button'
                            style={{ backgroundImage: `url(${Images.gearIcon})` }}
                            title='Check equipment' onClick={openPlayerCharacter}
                            aria-label={`View ${player.name}'s gear`} />}
                        {canViewTalents && <button type='button' className='player-action player-talents-button'
                            style={{ backgroundImage: `url(${Images.talentsIcon})` }}
                            title='Check talents' onClick={openPlayerTalents}
                            aria-label={`View ${player.name}'s talents`} />}
                        {canViewLogs && <button type='button' className='player-action player-log-progress-button'
                            title='Raid progress' onClick={() => EventEmitter.emit('OPEN_RAID_PROGRESS', player)}
                            aria-label={`View ${player.name}'s raid progress`} />}
                    </div>}
                </div>
            </div>

            <div className='player-metrics'>
                {player.level !== (maxLevel ?? 60) && <div className='player-stat'>
                    <span className='player-stat-label'>Level</span>
                    <span className='player-stat-value'>{player.level}</span>
                </div>}
                {gearScore !== undefined && <div className='player-stat' title='Highest observed GearScore out of 1,000 across saved equipped sets.'>
                    <span className='player-stat-label'>GearScore</span>
                    <span className='player-stat-value'>{gearScore}</span>
                </div>}
                {scores.map(score => <div key={score.role} className='player-stat'>
                    <span className='player-stat-label'>{score.label}</span>
                    <HoverElement className={`player-stat-value player-score ${colorParse(score.value)}`}
                        side='LEFT' content={() => <PlayerLogTooltip player={player} zones={zones} {...score} />}>
                        {transformParse(score.value)}
                        {!score.rank?.qualified && <small className='player-log-unranked'> (unranked)</small>}
                    </HoverElement>
                </div>)}
                {showProgress && <div className='player-stat'>
                    <span className='player-stat-label'>Progress</span>
                    <span className='player-stat-value'>{player.killedBosses ?? 0} {player.killedBosses === 1 ? 'boss' : 'bosses'}</span>
                </div>}
                {showLastLogin && <div className='player-stat'>
                    <span className='player-stat-label'>Last login</span>
                    <span className='player-stat-value'>{lastLogin}</span>
                </div>}
            </div>
        </article>
    );
}
