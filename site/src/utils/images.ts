export function itemIcon(name: string) {
    const root = name.startsWith('consumables/') ? import.meta.env.VITE_CONSUMABLE_BASE_URL : import.meta.env.VITE_ARTWORK_BASE_URL;
    return `${root}icons/${name}.webp`;
}

export function imageUrl(path = '') {
    return /^\/?icons\//.test(path) ? import.meta.env.VITE_ARTWORK_BASE_URL + path.replace(/^\//, '') : path;
}

export class Images {
    public static readonly logo = import.meta.env.BASE_URL + 'logo.gif';
    public static readonly wowIcon = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/wow-icon.webp';
    public static readonly sortArrow = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-SortArrow.webp';

    public static readonly wowChatCursor = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/wow-chat-cursor.webp';
    public static readonly wowCursor = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/wow-cursor.webp';
    public static readonly wowEngiCursor = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/wow-engi-cursor.webp';
    public static readonly wowFlightCursor = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/wow-flight-cursor.webp';

    public static readonly logoBorder = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/Artifacts-Perk-Ring-Final-Mask.webp';
    public static readonly background = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Background-Marble.webp';
    public static readonly theme = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Barbershop-Banner.webp';
    public static readonly searchBorder = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Class-Trainer-Filter-Border.webp';
    public static readonly gearIcon = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Gear-Manager-Button.webp';
    public static readonly talentsIcon = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Micro-Button-Talents-Up.webp';
    public static readonly scrollKnob = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Scroll-Bar-Knob.webp';
    public static readonly scrollDown = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Scroll-Bar-Scroll-Down-Button-Up.webp';
    public static readonly scrollUp = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Scroll-Bar-Scroll-Up-Button-Up.webp';
    public static readonly panelButtonUp = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Panel-Bigger-Button-Up.webp';
    public static readonly panelButtonDown = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UI-Panel-Smaller-Button-Up.webp';

    public static readonly themeAlliance = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Alliance.webp';
    public static readonly themeAllianceVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Alliance-Vertical.webp';
    public static readonly themeAllianceBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Alliance-Background.webp';

    public static readonly themeHorde = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Horde.webp';
    public static readonly themeHordeVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Horde-Vertical.webp';
    public static readonly themeHordeBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Horde-Background.webp';

    public static readonly themeKyrian = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Kyrian.webp';
    public static readonly themeKyrianVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Kyrian-Vertical.webp';
    public static readonly themeKyrianBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Kyrian-Background.webp';

    public static readonly themeMarine = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Marine.webp';
    public static readonly themeMarineVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Marine-Vertical.webp';
    public static readonly themeMarineBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Marine-Background.webp';

    public static readonly themeMechagon = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Mechagon.webp';
    public static readonly themeMechagonVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Mechagon-Vertical.webp';
    public static readonly themeMechagonBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Mechagon-Background.webp';

    public static readonly themeNecrolord = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Necrolord.webp';
    public static readonly themeNecrolordVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Necrolord-Vertical.webp';
    public static readonly themeNecrolordBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Neutral-Background.webp';

    public static readonly themeNeutral = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Neutral.webp';
    public static readonly themeNeutralVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Neutral-Vertical.webp';
    public static readonly themeNeutralBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Neutral-Background.webp';

    public static readonly themeNightFae = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Night-Fae.webp';
    public static readonly themeNightFaeVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Night-Fae-Vertical.webp';
    public static readonly themeNightFaeBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Night-Fae-Background.webp';

    public static readonly themeVenthyr = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Venthyr.webp';
    public static readonly themeVenthyrVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Venthyr-Vertical.webp';
    public static readonly themeVenthyrBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Venthyr-Background.webp';

    public static readonly themeOribos = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Oribos.webp';
    public static readonly themeOribosVertical = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Oribos-Vertical.webp';
    public static readonly themeOribosBackground = import.meta.env.VITE_ARTWORK_BASE_URL + 'assets/UIFrame-Oribos-Background.webp';
}
