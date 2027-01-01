"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_SHUTTER_RULES = exports.GROUPS = void 0;
exports.validTime = validTime;
exports.timeMinutes = timeMinutes;
exports.clockMinutes = clockMinutes;
exports.requestedTimes = requestedTimes;
exports.fieldKeys = fieldKeys;
exports.validateJournal = validateJournal;
exports.readFields = readFields;
exports.makePlan = makePlan;
const warmwater_1 = require("./warmwater");
/** Calendar exceptions for the three Shuttercontrol timer groups, not actuator commands. */
exports.GROUPS = ['Living', 'Sleep', 'Children'];
exports.DEFAULT_SHUTTER_RULES = [
    { enabled: true, titles: 'Ausschlafen', weekdaysOnly: false, living: '12:00', sleep: '12:00', children: '12:00' },
    { enabled: false, titles: 'Kind 1 krank;Kind 2 krank', weekdaysOnly: true, living: '', sleep: '', children: '10:00' },
    { enabled: false, titles: 'Elternteil 1 krank;Elternteil 2 krank', weekdaysOnly: true, living: '', sleep: '10:00', children: '' },
];
const normalize = (s) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
function validTime(v, optional = false) {
    if (optional && (v === undefined || v === ''))
        return '';
    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
        throw Error('Invalid shutter time (HH:MM)');
    return v;
}
function timeMinutes(s) { return Number(s.slice(0, 2)) * 60 + Number(s.slice(3)); }
function clockMinutes(date) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(p => [p.type, p.value]));
    return Number(parts.hour) * 60 + Number(parts.minute);
}
function weekday(day) { return new Date(day + 'T12:00:00Z').getUTCDay(); }
function later(a, b) { return a > b ? a : b; }
function requestedTimes(events, day, cfg, manualDate, manual) {
    const result = {};
    const set = (group, value) => {
        const v = validTime(value, true);
        if (!v)
            return;
        if (timeMinutes(v) < 360 || timeMinutes(v) > 840)
            throw Error('Special shutter times must be 06:00–14:00');
        result[group] = later(result[group] ?? '', v);
    };
    const start = (0, warmwater_1.berlinMidnight)(day), end = (0, warmwater_1.berlinMidnight)((0, warmwater_1.shiftDay)(day, 1));
    // All-day/multi-day entries and timed entries overlapping the morning.
    const titles = events.filter(e => e.end > start && e.start < end && (e.start <= start || clockMinutes(new Date(e.start)) < 600)).map(e => normalize(e.title));
    const rules = cfg.shuttersRules === undefined ? exports.DEFAULT_SHUTTER_RULES : cfg.shuttersRules;
    if (!Array.isArray(rules))
        throw Error('Invalid shutter rules table');
    for (const rule of rules) {
        if (!rule || typeof rule !== 'object')
            throw Error('Invalid shutter rule');
        if (rule.enabled === false)
            continue;
        if (typeof rule.titles !== 'string' || !rule.titles.trim())
            throw Error('Shutter rule requires calendar titles');
        if (rule.weekdaysOnly === true && [0, 6].includes(weekday(day)))
            continue;
        const names = rule.titles.split(';').map(normalize).filter(Boolean);
        if (!names.some((name) => titles.includes(name)))
            continue;
        set('Living', rule.living);
        set('Sleep', rule.sleep);
        set('Children', rule.children);
    }
    if (cfg.shuttersNewYear === true && day.slice(5) === '01-01')
        for (const g of exports.GROUPS)
            set(g, cfg.shuttersNewYearTime ?? '12:00');
    if (manualDate && (0, warmwater_1.shiftDay)(manualDate, 0) !== manualDate)
        throw Error('Invalid manual shutter date');
    if (manualDate === day)
        for (const g of exports.GROUPS)
            set(g, manual[g]);
    return result;
}
function fieldKeys(group) { return ['W', 'WE'].flatMap(p => ['Min', 'Max'].map(s => `${p}_shutterUp${group}${s}`)); }
const allowedKeys = new Set(exports.GROUPS.flatMap(fieldKeys));
function validateJournal(raw, instance) {
    if (raw == null || raw === '')
        return undefined;
    if (typeof raw !== 'string')
        throw Error('Invalid shutter backup');
    const j = JSON.parse(raw);
    if (!j || j.instance !== instance || !/^\d{4}-\d{2}-\d{2}$/.test(j.day) || !j.fields || typeof j.fields !== 'object' || Array.isArray(j.fields))
        throw Error('Invalid shutter backup or instance changed; restore previous instance first');
    for (const [k, e] of Object.entries(j.fields)) {
        if (!allowedKeys.has(k) || !e || typeof e !== 'object')
            throw Error('Invalid shutter backup entry');
        validTime(e.original);
        validTime(e.applied);
        if (e.previous !== undefined)
            validTime(e.previous);
    }
    return j;
}
function readFields(native) {
    const result = {};
    for (const g of exports.GROUPS) {
        for (const key of fieldKeys(g))
            result[key] = validTime(native[key]);
        for (const p of ['W', 'WE'])
            if (result[`${p}_shutterUp${g}Min`] > result[`${p}_shutterUp${g}Max`])
                throw Error('Invalid Shuttercontrol time range');
    }
    return result;
}
/** Write-ahead journal: store before the patch; accept only original/our last or pending values.
 * Never overwrite a value that was changed by another configuration writer. */
function makePlan(instance, day, nowMinutes, current, desired, old, holiday = false, satIsWeek = false, restoreOnly = false) {
    const base = { ...current }, patch = {}, entries = {}, retained = {}, skipped = [];
    for (const [key, e] of Object.entries(old?.fields ?? {})) {
        if (![e.original, e.applied, e.previous].includes(current[key]))
            throw Error('Shuttercontrol configuration changed externally: ' + key + '; manual verification required');
        base[key] = e.original;
    }
    const weekend = holiday || weekday(day) === 0 || (weekday(day) === 6 && !satIsWeek);
    for (const g of exports.GROUPS) {
        const keys = fieldKeys(g);
        const effectiveMin = `${weekend ? 'WE' : 'W'}_shutterUp${g}Min`;
        const wasToday = old?.day === day && keys.some(k => old?.fields[k] && old.fields[k].applied !== old.fields[k].original);
        // No new exception once the area's earliest regular/previously delayed time has passed.
        const canChange = nowMinutes < timeMinutes(wasToday ? (old.fields[effectiveMin]?.applied ?? base[effectiveMin]) : base[effectiveMin]);
        let requested = desired[g] ?? '';
        if (!restoreOnly && requested && !canChange) {
            if (!wasToday || requested > (old.fields[effectiveMin]?.applied ?? base[effectiveMin]))
                skipped.push(g);
            requested = '';
        }
        for (const k of keys) {
            const previous = old?.fields[k];
            let value = base[k];
            if (!restoreOnly && requested)
                value = later(value, requested);
            // Once applied, don't shorten a delay later the same day. Restore on the next day.
            if (!restoreOnly && wasToday && previous)
                value = later(value, previous.applied);
            if (current[k] !== value)
                patch[k] = value;
            if (previous || value !== base[k])
                entries[k] = { original: base[k], applied: value, previous: current[k] };
            if (value !== base[k])
                retained[k] = { original: base[k], applied: value };
        }
    }
    for (const g of exports.GROUPS)
        for (const p of ['W', 'WE'])
            if ((patch[`${p}_shutterUp${g}Min`] ?? current[`${p}_shutterUp${g}Min`]) > (patch[`${p}_shutterUp${g}Max`] ?? current[`${p}_shutterUp${g}Max`]))
                throw Error('Invalid planned shutter range');
    const journal = (fields) => Object.keys(fields).length ? { instance, day, fields } : undefined;
    return { patch, next: journal(entries), final: journal(retained), skipped, effective: { ...current, ...patch } };
}
//# sourceMappingURL=shutters.js.map