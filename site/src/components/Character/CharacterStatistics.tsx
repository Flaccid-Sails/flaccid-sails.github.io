import { ReactNode } from 'react';
import { PlayerDTO } from '@src/models/PlayerDTO';
import { StatisticsDTO } from '@src/models/StatisticsDTO';
import { formatWithCommas, getGearScore } from '@src/utils/helpers';

type StatRow = [label: string, value: ReactNode];
const percent = (value: number | undefined) => value === undefined ? undefined : `${value.toFixed(2)}%`;
const damage = (min: number, max: number) => `${formatWithCommas(Math.floor(min))} - ${formatWithCommas(Math.floor(max))}`;
const available = (value: number | undefined) => value !== undefined && value >= 0 ? value : undefined;
const gearPair = (current?: number, best?: number) => {
    if (current === undefined && best === undefined) return undefined;
    return <span aria-label={`Current ${current ?? 'unknown'}, best ${best ?? current}`}>
        {current === undefined ? '-' : formatWithCommas(current)} / {formatWithCommas(best ?? current!)}
    </span>;
};

function StatSection({ title, rows }: { title: string; rows: StatRow[] }) {
    return <section className='character-stat-section' aria-label={title}>
        <h2>{title}</h2>
        <dl>{rows.filter(([, value]) => value !== undefined && value !== null && value !== false).map(([label, value]) =>
            <div className='character-stat-row' key={label}><dt>{label}:</dt><dd>{value}</dd></div>)}</dl>
    </section>;
}

export function CharacterStatistics({ player, statistics: s, preview }: {
    player: PlayerDTO; statistics: StatisticsDTO; preview?: { name: string; itemLevel?: number; score?: number };
}) {
    const castsSpells = !['Warrior', 'Rogue', 'Hunter'].includes(player.class);
    const usesRangedWeapon = ['Warrior', 'Rogue', 'Hunter'].includes(player.class);
    const equipped = getGearScore(player, true);
    const best = getGearScore(player);
    const equippedLevel = available(player.equippedItemLevel) ?? available(player.estimatedCurrentItemLevel);
    const knownBestLevel = available(player.itemLevel) ?? available(player.estimatedEquippedItemLevel);
    const bestLevel = knownBestLevel === undefined ? equippedLevel : Math.max(knownBestLevel, equippedLevel ?? knownBestLevel);
    return <div>
        {preview && <div className='gear-set-preview' role='status'>
            <StatSection title={preview.name + ' preview'} rows={[
                ['Item Level', preview.itemLevel], ['GearScore', preview.score],
            ]} />
            <p>The character image and stats below show equipped gear.</p>
        </div>}
        <StatSection title={preview ? 'Equipped gear' : 'General'} rows={[
            ['Health', formatWithCommas(s.health)],
            [s.powerType ?? 'Power', s.powerType ? formatWithCommas(s.power) : undefined],
            ['Movement Speed', s.movementSpeed === undefined ? undefined : `${s.movementSpeed}%`],
            ['Item Level', gearPair(equippedLevel, bestLevel)],
            ['GearScore', gearPair(equipped, best)],
        ]} />
        <StatSection title='Primary Attributes' rows={[
            ['Strength', formatWithCommas(s.strength)], ['Agility', formatWithCommas(s.agility)],
            ['Stamina', formatWithCommas(s.stamina)], ['Intellect', formatWithCommas(s.intellect)],
            ['Spirit', formatWithCommas(s.spirit)],
        ]} />
        <StatSection title='Weapons' rows={[
            ['Main Hand', damage(s.mainHandDamageMin, s.mainHandDamageMax)],
            ['Off Hand', s.offHandDamageMax > 0 ? damage(s.offHandDamageMin, s.offHandDamageMax) : undefined],
            ['Attack Power', formatWithCommas(s.attackPower)],
            ['Ranged Attack Power', s.rangedAttackPower === undefined ? undefined : formatWithCommas(s.rangedAttackPower)],
            ['Damage per Second', s.mainHandDps.toFixed(1)],
            ['Attack Speed', `${s.mainHandSpeed.toFixed(2)}${s.offHandDamageMax > 0 && s.offHandSpeed > 0 ? ` / ${s.offHandSpeed.toFixed(2)}` : ''}`],
        ]} />
        <StatSection title='Modifiers' rows={[
            ['Melee Hit Chance', percent(s.meleeHit ?? s.hitChance)],
            ['Ranged Hit Chance', usesRangedWeapon ? percent(s.rangedHit) : undefined],
            ['Spell Hit Chance', castsSpells ? percent(s.spellHit) : undefined],
            ['Critical Strike', percent(s.meleeCrit)],
            ['Haste', percent(s.meleeHaste)],
            ['Expertise', percent(s.expertise)],
            ['Ranged Critical Strike', usesRangedWeapon ? percent(s.rangedCrit) : undefined],
            ['Ranged Haste', usesRangedWeapon ? percent(s.rangedHaste) : undefined],
            ['Spell Power', castsSpells ? formatWithCommas(s.spellPower) : undefined],
            ['Spell Critical Strike', castsSpells ? percent(s.spellCrit) : undefined],
            ['Spell Haste', castsSpells ? percent(s.spellHaste) : undefined],
            ['Spell Penetration', castsSpells ? formatWithCommas(s.spellPenetration) : undefined],
            ['Mana Regen', castsSpells ? formatWithCommas(s.manaRegen) : undefined],
            ['Combat Regen', castsSpells ? formatWithCommas(s.manaRegenCombat) : undefined],
        ]} />
        <StatSection title='Defense' rows={[
            ['Armor', formatWithCommas(s.armor)], ['Dodge', percent(s.dodge)],
            ['Parry', percent(s.parry)], ['Block', percent(s.block)],
        ]} />
    </div>;
}
