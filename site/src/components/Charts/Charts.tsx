import { PlayerDTO } from '@src/models/PlayerDTO';
import { Theme } from '@src/models/Theme';
import { themeToBackgroundImage } from '@src/utils/helpers';
import { ReactNode, useMemo } from 'react';
import { Frame } from '../Frame/Frame';
import { ScrollView } from '../ScrollView/ScrollView';
import { ClassDistribution } from './ClassDistribution';
import { HighestLog } from './HighestLog';

interface Props {
    players?: PlayerDTO[];
    maxLevel?: number;
    theme: Theme;
}

export function Charts({ players, maxLevel, theme }: Props): ReactNode {
    const image = useMemo(() => themeToBackgroundImage(theme), [theme]);

    return (
        <Frame theme={theme} className='charts-frame' contentClassName='charts-frame-content'>
            <aside style={{ backgroundImage: `url(${image})` }}>
                <ScrollView className='charts-scroll'>
                    <div className='charts-content'>
                        {players && <>
                            <ClassDistribution players={players}
                                maxLevel={maxLevel} />
                            <HighestLog players={players}
                                label='Top DPS parses'
                                overall='dps'
                                max={100}
                                valueLabel='DPS parse' />
                            <HighestLog players={players}
                                label='Top healing parses'
                                overall='healer'
                                max={100}
                                valueLabel='Healing parse' />
                        </>}
                    </div>
                </ScrollView>
            </aside>
        </Frame>
    );
}
