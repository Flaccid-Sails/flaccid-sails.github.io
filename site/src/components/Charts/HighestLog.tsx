import { PlayerDTO } from '@src/models/PlayerDTO';
import { pointsPerMissingBoss, topRaidParses } from '@src/utils/raid-rankings';
import { useMemo } from 'react';
import { ChartBar } from './ChartBar';

type Props = {
    players: PlayerDTO[];
    label?: string;
    max?: number;
    valueLabel: string;
} & (
    | { overall: 'dps' | 'healer'; selector?: never }
    | { overall?: never; selector: (player: PlayerDTO) => number }
);

export function HighestLog({ players, label, max = 100, valueLabel, overall, selector }: Props) {
    const highestLogs = useMemo(() => {
        if (overall) return topRaidParses(players, overall).map(({ player, bosses, maximum, minimum, average, score }) => ({
            player, value: average,
            title: `${bosses}/${maximum} bosses in this role (${minimum} required). Ranking score ${score.toFixed(1)} after deducting ${pointsPerMissingBoss} points per missing boss.`,
        }));
        const maxDifficulty = Math.max(0, ...players.map(player => player.difficulty ?? 0));
        let eligible = players.filter(player => selector(player) > 0);
        const highestDifficulty = eligible.filter(player => player.difficulty === maxDifficulty);
        if (highestDifficulty.length >= 5) eligible = highestDifficulty;
        return eligible.sort((a, b) => selector(b) - selector(a)).slice(0, 5)
            .map(player => ({ player, value: selector(player), title: undefined }));
    }, [players, overall, selector]);

    if (overall && !highestLogs.length) return null;

    return <section className='wow-chart-panel highest-log' aria-label={label ?? valueLabel}>
        {label && <div className='wow-chart-heading'><h2>{label}</h2></div>}
        <div className='wow-chart-rows'>
            {highestLogs.length === 0
                ? <p className='wow-chart-empty'>No logs yet</p>
                : highestLogs.map(({ player, value, title }) => {
                    return <ChartBar key={`${player.realm}/${player.name}`}
                        characterClass={player.class} label={player.name} value={value} max={max}
                        displayValue={`${value.toFixed(overall ? 1 : 0)}%`}
                        valueLabel={valueLabel} valueTitle={title} />;
                })}
        </div>
    </section>;
}
