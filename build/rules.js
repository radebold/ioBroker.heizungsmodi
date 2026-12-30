"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODES = exports.DEFAULT_RULES = void 0;
exports.normalizeUnifiedRules = normalizeUnifiedRules;
exports.findUnifiedRule = findUnifiedRule;
exports.holidayCanChangeRule = holidayCanChangeRule;
exports.chooseSeason = chooseSeason;
exports.validTemperature = validTemperature;
exports.DEFAULT_RULES = [
    { enabled: true, pattern: 'Urlaub abwesend', compare: 'contains', mode: '1', profile: 'off', priority: 300 },
    { enabled: true, pattern: 'Urlaub', compare: 'contains', mode: '11', profile: 'home', priority: 200 },
    { enabled: true, pattern: 'Feiertag', compare: 'equals', mode: '11', profile: 'home', priority: 100 },
];
exports.MODES = ['unchanged', '0', '1', '3', '4', '5', '11', '14'];
function normalize(text) {
    return text.trim().toLocaleLowerCase('de-DE');
}
function normalizeUnifiedRules(value) {
    if (value === undefined)
        return exports.DEFAULT_RULES;
    if (!Array.isArray(value))
        throw new Error('Invalid shared rules table');
    const rules = [];
    for (const raw of value) {
        if (!raw || typeof raw !== 'object')
            throw new Error('Invalid shared rule');
        if (raw.enabled === false)
            continue;
        const pattern = typeof raw.pattern === 'string' ? raw.pattern.trim() : '';
        const mode = String(raw.mode);
        const priority = Number(raw.priority);
        if (!pattern || !['equals', 'contains'].includes(raw.compare) || !exports.MODES.includes(mode) ||
            !['standard', 'home', 'off'].includes(raw.profile) || !Number.isFinite(priority) ||
            raw.priority === '' || raw.priority == null)
            throw new Error('Invalid shared rule: ' + pattern);
        rules.push({ enabled: true, pattern, compare: raw.compare, mode, profile: raw.profile, priority });
    }
    return rules.sort((a, b) => b.priority - a.priority);
}
function findUnifiedRule(titles, holiday, rules) {
    const candidates = holiday ? [...titles, 'Feiertag'] : titles;
    for (const rule of rules) {
        const pattern = normalize(rule.pattern);
        const title = candidates.find(t => rule.compare === 'equals' ? normalize(t) === pattern : normalize(t).includes(pattern));
        if (title !== undefined)
            return { rule, title };
    }
    return undefined;
}
/** Only download a holiday calendar if its synthetic event can change the winning rule. */
function holidayCanChangeRule(titles, rules) {
    return findUnifiedRule(titles, false, rules)?.rule !== findUnifiedRule(titles, true, rules)?.rule;
}
function chooseSeason(previous, temperature, enter, exit) {
    if (!Number.isFinite(enter) || !Number.isFinite(exit) || exit >= enter) {
        throw new Error('Summer activation temperature must exceed winter return temperature');
    }
    if (temperature === undefined)
        return previous;
    if (!Number.isFinite(temperature))
        throw new Error('Invalid outdoor temperature');
    if (temperature >= enter)
        return 'summer';
    if (temperature < exit)
        return 'winter';
    return previous;
}
function validTemperature(state, now, maxAgeMinutes) {
    if (!state || !state.ack || (state.q ?? 0) !== 0 || !Number.isFinite(state.ts) ||
        state.ts > now + 60000 || now - state.ts > maxAgeMinutes * 60000)
        return undefined;
    const value = typeof state.val === 'number' ? state.val :
        typeof state.val === 'string' && state.val.trim() ? Number(state.val) : NaN;
    return Number.isFinite(value) && value >= -60 && value <= 65 ? value : undefined;
}
//# sourceMappingURL=rules.js.map