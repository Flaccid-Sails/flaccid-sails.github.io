import type { PlayerDTO } from '@src/models/PlayerDTO';
import type { ZoneDTO } from '@src/models/ZoneDTO';
import { colorParse, transformParse } from '@src/utils/helpers';
import type { RaidRank, Role } from '@src/utils/raid-rankings';
import { BossIcon } from './BossIcon';

interface Props {
    player: PlayerDTO;
    zones?: ZoneDTO[];
    role: Role;
    label: string;
    rank?: RaidRank;
    value: number;
}

export function PlayerLogTooltip({ player, zones, role, label, rank, value }: Props) {
    // The same boss can appear in several zones. Only the player's results are distinct.
    const names = new Map(zones?.flatMap(zone => zone.bosses.map(boss => [boss.id, boss.name] as const)));
    const logs = player.bosses?.flatMap(boss => {
        const log = boss[role];
        return log !== undefined && log >= 0 ? [{ id: boss.bossId, log }] : [];
    }) ?? [];

    return <div className='player-log-tooltip item-tooltip-pane'>
        <div className='player-log-heading'>
            <span>{label} {rank?.qualified ? 'score' : 'average'}</span>
            {rank && <small>{rank.bosses}/{rank.maximum} bosses</small>}
            <strong className={colorParse(value)}>{transformParse(value)}</strong>
        </div>
        {!rank?.qualified && <div className='player-log-detail'>
            <span>Unranked</span>
            {rank && <span>{rank.minimum} bosses required</span>}
        </div>}
        {rank?.qualified && rank.penalty > 0 && <div className='player-log-detail'>
            <span>Average {transformParse(rank.average)}</span>
            <span>Boss penalty <span className='player-log-penalty'>−{rank.penalty}</span></span>
        </div>}
        {logs.length > 0 && <div className='player-log-list'>
            {logs.map(({ id, log }) => <div key={id} className='player-log-row'>
                <BossIcon className='player-log-icon' bossId={id} />
                <span className='player-log-name'>{names.get(id) ?? `Boss ${id}`}</span>
                <strong className={colorParse(log)}>{log.toFixed(0)}</strong>
            </div>)}
        </div>}
    </div>;
}
