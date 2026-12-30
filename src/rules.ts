/** Shared calendar rules and temperature hysteresis. No device I/O here. */
export type Season = 'winter' | 'summer';
export type Profile = 'standard' | 'home' | 'off';
export interface UnifiedRule {
    enabled?: boolean;
    pattern: string;
    compare: 'equals' | 'contains';
    mode: string;
    profile: Profile;
    priority: number;
}
export interface UnifiedMatch { rule: UnifiedRule; title: string }
export const DEFAULT_RULES: UnifiedRule[] = [
    { enabled: true, pattern: 'Urlaub abwesend', compare: 'contains', mode: '1', profile: 'off', priority: 300 },
    { enabled: true, pattern: 'Urlaub', compare: 'contains', mode: '11', profile: 'home', priority: 200 },
    { enabled: true, pattern: 'Feiertag', compare: 'equals', mode: '11', profile: 'home', priority: 100 },
];
export const MODES = ['unchanged', '0', '1', '3', '4', '5', '11', '14'];
function normalize(text: string): string {
    return text.trim().toLocaleLowerCase('de-DE');
}
export function normalizeUnifiedRules(value: unknown): UnifiedRule[] {
    if (value === undefined) return DEFAULT_RULES;
    if (!Array.isArray(value)) throw new Error('Invalid shared rules table');
    const rules: UnifiedRule[] = [];
    for (const raw of value) {
        if (!raw || typeof raw !== 'object') throw new Error('Invalid shared rule');
        if (raw.enabled === false) continue;
        const pattern = typeof raw.pattern === 'string' ? raw.pattern.trim() : '';
        const mode = String(raw.mode);
        const priority = Number(raw.priority);
        if (!pattern || !['equals','contains'].includes(raw.compare) || !MODES.includes(mode) ||
            !['standard','home','off'].includes(raw.profile) || !Number.isFinite(priority) ||
            raw.priority === '' || raw.priority == null) throw new Error('Invalid shared rule: ' + pattern);
        rules.push({enabled:true, pattern, compare:raw.compare, mode, profile:raw.profile, priority});
    }
    return rules.sort((a,b)=>b.priority-a.priority);
}
export function findUnifiedRule(titles: string[], holiday: boolean, rules: UnifiedRule[]): UnifiedMatch | undefined {
    const candidates = holiday ? [...titles, 'Feiertag'] : titles;
    for (const rule of rules) {
        const pattern = normalize(rule.pattern);
        const title = candidates.find(t=>rule.compare === 'equals' ? normalize(t) === pattern : normalize(t).includes(pattern));
        if (title !== undefined) return {rule,title};
    }
    return undefined;
}
/** Only download a holiday calendar if its synthetic event can change the winning rule. */
export function holidayCanChangeRule(titles: string[], rules: UnifiedRule[]): boolean {
    return findUnifiedRule(titles, false, rules)?.rule !== findUnifiedRule(titles, true, rules)?.rule;
}
export function chooseSeason(previous: Season, temperature: number | undefined, enter: number, exit: number): Season {
    if (!Number.isFinite(enter) || !Number.isFinite(exit) || exit >= enter) {
        throw new Error('Summer activation temperature must exceed winter return temperature');
    }
    if (temperature === undefined) return previous;
    if (!Number.isFinite(temperature)) throw new Error('Invalid outdoor temperature');
    if (temperature >= enter) return 'summer';
    if (temperature < exit) return 'winter';
    return previous;
}
export interface TemperatureState { val: unknown; ack?: boolean; q?: number; ts?: number }
export function validTemperature(state: TemperatureState | null | undefined, now: number, maxAgeMinutes: number): number | undefined {
    if (!state || !state.ack || (state.q ?? 0) !== 0 || !Number.isFinite(state.ts) ||
        state.ts! > now + 60_000 || now - state.ts! > maxAgeMinutes * 60_000) return undefined;
    const value = typeof state.val === 'number' ? state.val :
        typeof state.val === 'string' && state.val.trim() ? Number(state.val) : NaN;
    return Number.isFinite(value) && value >= -60 && value <= 65 ? value : undefined;
}
