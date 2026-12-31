"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IsgProgramClient = exports.DEFAULT_PROGRAM = exports.DEFAULT_HOLIDAYS = exports.DEFAULT_HOLIDAY_URL = void 0;
exports.dayKey = dayKey;
exports.shiftDay = shiftDay;
exports.berlinMidnight = berlinMidnight;
exports.berlinSlot = berlinSlot;
exports.dateStateKey = dateStateKey;
exports.eventTitles = eventTitles;
exports.classifyDay = classifyDay;
exports.parseWindows = parseWindows;
exports.buildProgram = buildProgram;
exports.buildProfileProgram = buildProfileProgram;
exports.parseIsgProgram = parseIsgProgram;
exports.sameProgram = sameProgram;
exports.holidayFromIcs = holidayFromIcs;
exports.fetchHoliday = fetchHoliday;
exports.familyEventsFromIcs = familyEventsFromIcs;
exports.familyTitlesFromIcs = familyTitlesFromIcs;
exports.familyEventsFromState = familyEventsFromState;
exports.fetchFamilyTitles = fetchFamilyTitles;
exports.fetchFamilyEvents = fetchFamilyEvents;
const node_ical_1 = require("node-ical");
exports.DEFAULT_HOLIDAY_URL = 'https://calendar.google.com/calendar/ical/de.german%23holiday%40group.v.calendar.google.com/public/basic.ics';
exports.DEFAULT_HOLIDAYS = 'Neujahr;Neujahrstag;Heilige Drei Könige;Erscheinungsfest;Karfreitag;Ostermontag;Tag der Arbeit;1. Mai;Maifeiertag;Christi Himmelfahrt;Pfingstmontag;Fronleichnam;Tag der Deutschen Einheit;Allerheiligen;1. Weihnachtstag;2. Weihnachtstag;1. Weihnachtsfeiertag;2. Weihnachtsfeiertag;Erster Weihnachtstag;Zweiter Weihnachtstag;Erster Weihnachtsfeiertag;Zweiter Weihnachtsfeiertag;Weihnachten';
exports.DEFAULT_PROGRAM = {
    weekdays: '05:30-07:30, 16:00-22:00',
    friday: '05:30-07:30, 13:00-22:00',
    weekend: '07:00-22:00',
    atHome: '07:00-22:00',
    vacationTitle: 'Urlaub',
    absentTitle: 'Urlaub abwesend',
    holidayTitles: exports.DEFAULT_HOLIDAYS,
};
const berlin = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
function dayKey(date) {
    if (!Number.isFinite(date.getTime()))
        throw new Error('Invalid date');
    const parts = Object.fromEntries(berlin.formatToParts(date).map(p => [p.type, p.value]));
    return parts.year + '-' + parts.month + '-' + parts.day;
}
const berlinClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function clockParts(ms) {
    return Object.fromEntries(berlinClock.formatToParts(new Date(ms)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}
function shiftDay(day, offset) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
        throw new Error('Invalid calendar date');
    const d = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== day)
        throw new Error('Invalid calendar date');
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
}
// Berlin local midnight is unambiguous (DST changes occur later in the day).
function berlinMidnight(day) {
    const target = Date.parse(shiftDay(day, 0) + 'T00:00:00Z');
    const parts = clockParts(target);
    const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return target - (local - target);
}
function berlinSlot(ms) {
    const p = clockParts(ms);
    return p.hour * 4 + Math.floor(p.minute / 15);
}
function dateStateKey(value) {
    if (typeof value === 'string') {
        const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s|$)/.exec(value.trim());
        if (dmy)
            return dmy[3] + '-' + dmy[2].padStart(2, '0') + '-' + dmy[1].padStart(2, '0');
        const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
        if (ymd)
            return ymd[0];
    }
    const millis = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(millis) ? dayKey(new Date(millis)) : undefined;
}
function norm(value) {
    return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
}
function eventTitles(raw) {
    let events = raw;
    if (typeof events === 'string') {
        try {
            events = JSON.parse(events);
        }
        catch {
            throw new Error('Calendar events state is not valid JSON');
        }
    }
    if (!Array.isArray(events))
        throw new Error('Calendar events state must be a JSON array');
    return events.map(event => {
        if (typeof event !== 'object' || event === null)
            throw new Error('Invalid calendar event');
        const e = event;
        for (const key of ['summary', 'title', 'subject', 'name', 'event', 'text']) {
            if (typeof e[key] === 'string' && e[key].trim())
                return e[key];
        }
        throw new Error('Calendar event has no recognized title field');
    });
}
function classifyDay(titles, holiday, config) {
    const away = norm(config.absentTitle), vacation = norm(config.vacationTitle);
    if (!away || !vacation)
        throw new Error('Vacation and absence terms must not be empty');
    const entries = titles.map(norm);
    if (entries.some(title => title.includes(away)))
        return 'vacation-away';
    if (entries.some(title => title.includes(vacation)))
        return 'vacation-home';
    return holiday ? 'holiday' : 'normal';
}
function parseWindows(text) {
    const slots = text.trim().split(',').map(s => s.trim());
    if (!text.trim() || slots.length > 3)
        throw new Error('Configure one to three time ranges per day');
    let previousEnd = 0;
    const values = [];
    function step(h, m) {
        const hour = Number(h), minute = Number(m);
        if (hour < 0 || hour > 24 || minute < 0 || minute >= 60 || minute % 15 !== 0 || (hour === 24 && minute !== 0))
            throw new Error('Times must be on 15-minute boundaries');
        return hour * 4 + minute / 15;
    }
    for (const slot of slots) {
        const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(slot);
        if (!m)
            throw new Error('Time range format: HH:MM-HH:MM');
        const start = step(m[1], m[2]), end = step(m[3], m[4]);
        if (start >= end || start < previousEnd)
            throw new Error('Time ranges must be ordered and must not overlap');
        if (values.length && start === previousEnd)
            throw new Error('Combine directly adjacent time ranges');
        values.push(start + ';' + end);
        previousEnd = end;
    }
    while (values.length < 3)
        values.push('128;128');
    return values;
}
/** All seven days are reset to the configured standard profile. Only today's
 * weekday is overridden; tomorrow's evaluation automatically restores it. */
function buildProgram(date, reason, cfg) {
    return buildProfileProgram(date, reason === 'holiday' || reason === 'vacation-home' ? 'home' : 'standard', cfg);
}
/** Restore the complete seasonal baseline; an exception changes only today's weekday. */
function buildProfileProgram(date, profile, cfg) {
    const standard = [parseWindows(cfg.weekdays), parseWindows(cfg.friday), parseWindows(cfg.weekend)];
    const home = parseWindows(cfg.atHome);
    const weekday = (new Date(dayKey(date) + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const output = [];
    for (let d = 0; d < 7; d++) {
        const normal = standard[d < 4 ? 0 : d === 4 ? 1 : 2];
        const values = d === weekday && profile === 'home' ? home :
            d === weekday && profile === 'off' ? ['128;128', '128;128', '128;128'] : normal;
        for (let slot = 0; slot < 3; slot++)
            output.push({ name: 'val' + (298 + d * 3 + slot), value: values[slot] });
    }
    return output;
}
/** Parse the slider initialization data, not the hidden inputs (all 0;0 in source). */
function parseIsgProgram(html) {
    if (!/WARMWASSERPROGRAMM/i.test(html))
        throw new Error('ISG did not return the hot-water program page (check address and credentials)');
    const result = [];
    for (let d = 0; d < 7; d++) {
        const first = 298 + d * 3, slider = first + 2;
        const re = new RegExp('["\']#slider' + slider + '["\']\\s*\\)\\s*\\.slider\\s*\\(\\s*\\{', 'g');
        const matches = [...html.matchAll(re)];
        if (matches.length !== 1 || matches[0].index === undefined)
            throw new Error('Unexpected ISG slider ' + slider);
        const end = html.indexOf('</script>', matches[0].index);
        if (end < 0)
            throw new Error('Invalid ISG script');
        const block = html.slice(matches[0].index, end);
        const values = block.match(/\bvalues\s*:\s*\[([^\]]*)\]/);
        const buffer = block.match(/\bpuffer\s*:\s*\[([^\]]*)\]/);
        const ids = block.match(/\bids\s*:\s*\[([^\]]*)\]/);
        if (!values || !buffer || !ids || !/\bmin\s*:\s*0\b/.test(block) || !/\bmax\s*:\s*96\b/.test(block) || !/\bdefaultValue\s*:\s*128\b/.test(block))
            throw new Error('Unknown ISG slider format ' + slider);
        const names = ids[1].match(/val\d+/g) ?? [];
        if (names.join(',') !== ['val' + first, 'val' + (first + 1), 'val' + (first + 2)].join(','))
            throw new Error('Unexpected ISG field IDs');
        const numbers = (s) => {
            if (!s.trim())
                return [];
            if (!/^\s*\d+(?:\s*,\s*\d+)*\s*$/.test(s))
                throw new Error('Invalid ISG time values');
            return s.split(',').map(Number);
        };
        const items = numbers(values[1]);
        if (items.length > 6 || items.length % 2 || JSON.stringify(items) !== JSON.stringify(numbers(buffer[1])))
            throw new Error('Inconsistent ISG time values');
        for (let i = 0; i < items.length; i += 2) {
            if (items[i] < 0 || items[i + 1] > 96 || items[i] >= items[i + 1] || (i > 0 && items[i] < items[i - 1]))
                throw new Error('Invalid ISG time range');
        }
        for (let slot = 0; slot < 3; slot++)
            result.push({ name: names[slot], value: slot * 2 < items.length ? items[slot * 2] + ';' + items[slot * 2 + 1] : '128;128' });
    }
    return result;
}
function sameProgram(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
class IsgProgramClient {
    constructor(address, user, password) {
        this.user = user;
        this.password = password;
        this.cookie = '';
        this.base = new URL(address.includes('://') ? address : 'http://' + address);
        if (!['http:', 'https:'].includes(this.base.protocol) || this.base.username || this.base.password || this.base.pathname !== '/' || this.base.search || this.base.hash)
            throw new Error('Configure the ISG base URL only');
    }
    async post(path, data) {
        const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: '*/*' };
        if (this.cookie)
            headers.Cookie = this.cookie;
        let response;
        try {
            response = await fetch(new URL(path, this.base), {
                method: 'POST', headers, body: new URLSearchParams({ user: this.user, pass: this.password, ...data }),
                redirect: 'error', signal: AbortSignal.timeout(30000)
            });
        }
        catch {
            throw new Error('ISG request failed: ' + path);
        }
        if (!response.ok)
            throw new Error('ISG HTTP ' + response.status + ' at ' + path);
        const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') ?? ''];
        const pairs = cookies.filter(Boolean).map(c => c.split(';')[0]);
        if (pairs.length)
            this.cookie = pairs.join('; ');
        return response.text();
    }
    async read() {
        return parseIsgProgram(await this.post('/?s=3,1', {}));
    }
    async write(program) {
        const raw = await this.post('/save.php', { data: JSON.stringify(program) });
        let response;
        try {
            response = JSON.parse(raw);
        }
        catch {
            throw new Error('ISG save response was not JSON; verify manually');
        }
        if (!response || typeof response !== 'object' || response.success !== true)
            throw new Error('ISG did not confirm saving; verify manually');
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (!sameProgram(await this.read(), program))
            throw new Error('ISG read-back differs from requested program; verify manually');
    }
}
exports.IsgProgramClient = IsgProgramClient;
/** Ignore observances and holidays from other German states. The allow-list
 * is configurable because calendar providers may change event names. */
function holidayFromIcs(text, today, titles) {
    if (!/^BEGIN:VCALENDAR\s*$/m.test(text) || !/^END:VCALENDAR\s*$/m.test(text))
        throw new Error('Holiday feed is not a valid VCALENDAR');
    const allowed = new Set(titles.split(';').map(norm).filter(Boolean));
    if (!allowed.size)
        throw new Error('Holiday title allow-list is empty');
    const events = Object.values(node_ical_1.sync.parseICS(text));
    const validEvents = events.filter(e => e.type === 'VEVENT');
    if (!validEvents.length)
        throw new Error('Holiday feed contains no events');
    for (const entry of validEvents) {
        if (entry.type !== 'VEVENT' || entry.status === 'CANCELLED' || !entry.start)
            continue;
        const title = norm(String(entry.summary ?? '').replace(/\s*\([^)]*\)\s*$/, ''));
        if (!allowed.has(title))
            continue;
        const start = dayKey(entry.start);
        const end = entry.end ? dayKey(entry.end) : start;
        if (start === today || (start < today && end > today))
            return true;
        if (entry.rrule) {
            const middle = new Date(today + 'T12:00:00Z');
            const occurrences = entry.rrule.between(new Date(middle.getTime() - 86400000), new Date(middle.getTime() + 86400000), true);
            if (occurrences.some(d => dayKey(d) === today))
                return true;
        }
    }
    return false;
}
async function fetchHoliday(url, today, titles) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
        throw new Error('Holiday URL must use HTTPS without credentials');
    let response;
    try {
        response = await fetch(parsed, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    }
    catch {
        throw new Error('Holiday feed could not be downloaded');
    }
    if (!response.ok)
        throw new Error('Holiday feed HTTP ' + response.status);
    const text = await response.text();
    if (text.length > 4000000)
        throw new Error('Holiday feed is too large');
    return holidayFromIcs(text, today, titles);
}
/** Family calendar events relevant to the Berlin day, including timed
 * returns at midnight and a bounded lookahead for return preparation. */
function familyEventsFromIcs(text, today, lookAheadMinutes = 0, includeMidnightReturns = false) {
    if (!/^BEGIN:VCALENDAR\s*$/m.test(text) || !/^END:VCALENDAR\s*$/m.test(text)) {
        throw new Error('Family calendar did not return valid iCal data; ISG unchanged');
    }
    const result = [];
    const lower = berlinMidnight(today);
    const upper = berlinMidnight(shiftDay(today, 1)) + lookAheadMinutes * 60000;
    const events = Object.values(node_ical_1.sync.parseICS(text));
    function titleOf(event) {
        if (typeof event.summary === 'string')
            return event.summary;
        if (event.summary && typeof event.summary === 'object') {
            const val = event.summary.val;
            if (typeof val === 'string')
                return val;
        }
        return '';
    }
    function dateNumber(date) {
        return Date.parse(dayKey(date) + 'T00:00:00Z') / 86400000;
    }
    function add(title, start, end, allDay, days) {
        if (!Number.isFinite(start.getTime()) || (end && !Number.isFinite(end.getTime())))
            throw new Error('Invalid family calendar event date');
        let from = start.getTime(), to = end?.getTime() ?? from;
        if (allDay) {
            const date = dayKey(start);
            const duration = days ?? Math.max(1, end ? dateNumber(end) - dateNumber(start) : 1);
            from = berlinMidnight(date);
            to = berlinMidnight(shiftDay(date, duration));
        }
        else if (to < from) {
            throw new Error('Invalid family calendar event end date');
        }
        else if (to === from) {
            // A point appointment has no duration: preserve the legacy day match,
            // but do not treat it as a timed absence with a return lead.
            if (includeMidnightReturns)
                return;
            to = from + 1;
        }
        if (from < upper && (to > lower || (includeMidnightReturns && !allDay && to === lower))) {
            result.push({ title, start: from, end: to, allDay });
        }
    }
    function sameOccurrence(value, date, allDay) {
        return value instanceof Date && Number.isFinite(value.getTime()) &&
            (allDay ? dayKey(value) === dayKey(date) : value.getTime() === date.getTime());
    }
    for (const event of events) {
        if (event.type !== 'VEVENT' || event.status === 'CANCELLED')
            continue;
        if (!event.start)
            throw new Error('Family calendar event has no start date');
        const allDay = event.datetype === 'date';
        if (!event.rrule) {
            add(titleOf(event), event.start, event.end, allDay);
            continue;
        }
        const duration = Math.max(0, (event.end?.getTime() ?? event.start.getTime()) - event.start.getTime());
        if (!Number.isFinite(duration))
            throw new Error('Invalid family calendar recurrence duration');
        const durationDays = allDay ? Math.max(1, event.end ? dateNumber(event.end) - dateNumber(event.start) : 1) : 0;
        const exceptions = event.exdate && typeof event.exdate === 'object' ? Object.values(event.exdate) : [];
        const overrides = Object.values(event.recurrences ?? {});
        const occurrences = event.rrule.between(new Date(lower - 2 * 86400000 - Math.max(duration, durationDays * 86400000)), new Date(upper + 86400000), true);
        for (const start of occurrences) {
            if (exceptions.some(date => sameOccurrence(date, start, allDay)) ||
                overrides.some(override => sameOccurrence(override.recurrenceid, start, allDay)))
                continue;
            add(titleOf(event), start, new Date(start.getTime() + duration), allDay, allDay ? durationDays : undefined);
        }
        for (const override of overrides) {
            if (override.status !== 'CANCELLED' && override.start) {
                add(titleOf(override), override.start, override.end, override.datetype === 'date');
            }
        }
    }
    return result;
}
/** Legacy separate rules intentionally use day overlap, not exact times. */
function familyTitlesFromIcs(text, today) {
    return familyEventsFromIcs(text, today).map(e => e.title);
}
/** Keep title-only calendar.0 states compatible with the legacy daily behavior.
 * Only use exact times when both dates are unambiguous. */
function familyEventsFromState(raw, today) {
    const titles = eventTitles(raw);
    const array = (typeof raw === 'string' ? JSON.parse(raw) : raw);
    const dayStart = berlinMidnight(today), dayEnd = berlinMidnight(shiftDay(today, 1));
    function parse(value) {
        if (typeof value === 'number' && Number.isFinite(value))
            return value < 1e12 ? value * 1000 : value;
        if (typeof value !== 'string')
            return undefined;
        if (/^\d{4}-\d{2}-\d{2}$/.test(value))
            return berlinMidnight(value);
        if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value))
            return undefined;
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : undefined;
    }
    return array.map((event, i) => {
        const startRaw = event.start ?? event.startDate ?? event.begin;
        const endRaw = event.end ?? event.endDate;
        if (startRaw == null && endRaw == null)
            return { title: titles[i], start: dayStart, end: dayEnd, allDay: true };
        const start = parse(startRaw), end = parse(endRaw);
        if (start === undefined || end === undefined || end <= start)
            throw new Error('Calendar state has incomplete or ambiguous event times; use the family iCal URL');
        const allDay = event.allDay === true || (typeof startRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startRaw));
        if (allDay) {
            const first = berlinMidnight(dayKey(new Date(start)));
            const last = berlinMidnight(dayKey(new Date(end)));
            if (last <= first)
                throw new Error('Calendar state has invalid all-day end date');
            return { title: titles[i], start: first, end: last, allDay };
        }
        return { title: titles[i], start, end, allDay };
    });
}
async function downloadFamilyCalendar(url) {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        throw new Error('Family calendar iCal URL is invalid');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw new Error('Family calendar iCal URL must use HTTPS without embedded credentials');
    }
    let response;
    try {
        response = await fetch(parsed, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    }
    catch {
        throw new Error('Family calendar could not be downloaded; ISG unchanged');
    }
    if (!response.ok)
        throw new Error('Family calendar HTTP ' + response.status + '; ISG unchanged');
    const text = await response.text();
    if (text.length > 4000000)
        throw new Error('Family calendar is too large; ISG unchanged');
    return text;
}
/** Do not log or persist the family's potentially private iCal URL or events. */
async function fetchFamilyTitles(url, today) {
    const text = await downloadFamilyCalendar(url);
    try {
        return familyTitlesFromIcs(text, today);
    }
    catch {
        throw new Error('Family calendar could not be parsed; ISG unchanged');
    }
}
async function fetchFamilyEvents(url, today, leadMinutes) {
    const text = await downloadFamilyCalendar(url);
    try {
        return familyEventsFromIcs(text, today, leadMinutes, true);
    }
    catch {
        throw new Error('Family calendar could not be parsed; ISG unchanged');
    }
}
//# sourceMappingURL=warmwater.js.map