import type { TalentBuild } from '../models/Talents.ts';

export function isShockadinBuild(build?: TalentBuild) {
    const ranks = build?.ranks;
    // The published build combines Holy Shock with offensive Seal and Judgement talents.
    return Boolean(ranks?.['Holy/Holy Shock'] &&
        (ranks['Holy/Improved Seals'] || ranks['Holy/Purifying Power']) &&
        ranks['Retribution/Seal of Command'] && ranks['Retribution/Sacred Arbiter'] && !ranks["Holy/Light's Vigil"]);
}
