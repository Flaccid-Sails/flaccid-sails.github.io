export interface LogsBossDTO {
    bossId: number;
    difficulty: number;
    healer?: number;
    dps?: number;
    tank?: number;
    provisional?: Partial<Record<'healer' | 'dps' | 'tank', boolean>>;
}
