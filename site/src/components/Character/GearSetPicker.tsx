import specIcons from '@src/data/spec-icons.json';
import { Images, itemIcon } from '@src/utils/images';
import { GearPicker } from './GearPicker';

const icons: Record<string, string> = specIcons;
interface SetChoice { id: string; name: string }

export function GearSetPicker({ sets, preview, onChange }: {
    sets: SetChoice[]; preview?: SetChoice; onChange(value: string): void;
}) {
    const choices = [
        { value: '', label: 'Equipped', icon: Images.gearIcon },
        ...sets.map(({ id, name }) => ({ value: id, label: name, icon: itemIcon(icons[id]) })),
    ];
    return <GearPicker label='Gear sets' value={preview?.id ?? ''} choices={choices} onChange={onChange}
        hint='Uses gear seen on this character. Gear Guide rank comes first, then stats for the spec.'
        trigger={<>
            <span className='gear-guide-icon'><img src={preview ? itemIcon(icons[preview.id]) : Images.gearIcon} alt='' /></span>
            <span className='gear-set-label'>{preview?.name ?? 'Sets'}</span>
        </>} />;
}
