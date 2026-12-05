export function cleanTransmogDisplay(display?: string) {
    if (!display) return undefined;
    return [...new Set(display.split(/\r?\n/).map(line => line.trim()).filter(Boolean))].join('\n') || undefined;
}

export function transmogName(display?: string) {
    return cleanTransmogDisplay(display)?.split('\n')
        .map(line => line.replace(/^Transmogrified to:?\s*/i, '').trim()).find(Boolean);
}
