import { useState } from 'react';
import { Images } from '@src/utils/images';
import { bossIconUrl } from '@src/utils/log-progress';

export function BossIcon({ bossId, className, alt = '' }: { bossId: number; className?: string; alt?: string }) {
    const [failedBoss, setFailedBoss] = useState<number>();
    const fallback = bossId <= 0 || failedBoss === bossId;
    return <img className={className} alt={alt}
        src={fallback ? Images.wowIcon : bossIconUrl(bossId)}
        onError={fallback ? undefined : () => setFailedBoss(bossId)} />;
}
