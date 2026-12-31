"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.returnLead = returnLead;
exports.prepareTimeline = prepareTimeline;
exports.timelineDecision = timelineDecision;
exports.timelineHolidayCanChange = timelineHolidayCanChange;
exports.timelineProgram = timelineProgram;
/** A single calendar decision for both heating mode and the ISG day program. */
const rules_1 = require("./rules");
const warmwater_1 = require("./warmwater");
function returnLead(value) {
    if (value === undefined)
        return 120;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1440) {
        throw new Error('Return lead must be an integer from 0 to 1440 minutes');
    }
    return value;
}
function prepareTimeline(events, today, rules, lead) {
    const start = (0, warmwater_1.berlinMidnight)(today), end = (0, warmwater_1.berlinMidnight)((0, warmwater_1.shiftDay)(today, 1));
    const timed = [], returns = [];
    for (const event of events) {
        if (!Number.isFinite(event.start) || !Number.isFinite(event.end) || event.end <= event.start)
            throw new Error('Invalid calendar event interval');
        const match = (0, rules_1.findUnifiedRule)([event.title], false, rules);
        if (!match)
            continue;
        let effectiveEnd = event.end;
        // Only explicit timed absence rules receive a pre-return phase.
        // All-day absence is unchanged and ends at the next local midnight.
        if (!event.allDay && match.rule.profile === 'off') {
            effectiveEnd = Math.max(event.start, event.end - lead * 60000);
            const returnEnd = (0, warmwater_1.berlinMidnight)((0, warmwater_1.shiftDay)((0, warmwater_1.dayKey)(new Date(event.end)), 1));
            if (effectiveEnd < end && returnEnd > start)
                returns.push({ start: effectiveEnd, end: returnEnd, arrival: event.end, title: event.title });
        }
        if (event.start < end && effectiveEnd > start && effectiveEnd > event.start)
            timed.push({ start: event.start, end: effectiveEnd, match });
    }
    return { start, end, events: timed, returns, rules };
}
function activeRule(timeline, ms, holiday) {
    const titles = timeline.events.filter(e => e.start <= ms && ms < e.end).map(e => e.match.title);
    return (0, rules_1.findUnifiedRule)(titles, holiday, timeline.rules);
}
function timelineDecision(timeline, ms, holiday, defaultMode) {
    const winner = activeRule(timeline, ms, holiday);
    const arrival = timeline.returns.find(r => r.start <= ms && ms < r.end);
    const preparing = timeline.returns.some(r => r.start <= ms && ms < r.arrival);
    if (winner) {
        const { rule, title } = winner;
        return { profile: rule.profile, mode: rule.mode, title, ruleName: rule.pattern, preheat: rule.profile === 'home' && preparing,
            reason: rule.profile === 'off' ? 'vacation-away' : rule.profile === 'home' ?
                (title.trim().toLocaleLowerCase('de-DE') === 'feiertag' ? 'holiday' : 'vacation-home') : 'normal' };
    }
    if (arrival)
        return { profile: 'home', mode: defaultMode, title: arrival.title, ruleName: 'return', reason: 'return-home', preheat: preparing };
    return { profile: 'standard', mode: defaultMode, title: '', ruleName: 'default', reason: 'normal' };
}
function boundaries(t) {
    return [...new Set([t.start, t.end, ...[...[...t.events, ...t.returns].flatMap(e => [e.start, e.end]), ...t.returns.map(r => r.arrival)].filter(x => x > t.start && x < t.end)])].sort((a, b) => a - b);
}
function timelineHolidayCanChange(t) {
    return boundaries(t).slice(0, -1).some(ms => activeRule(t, ms, false)?.rule !== activeRule(t, ms, true)?.rule);
}
function slots(values) {
    const mask = Array(96).fill(false);
    for (const range of values) {
        if (range === '128;128')
            continue;
        const [start, end] = range.split(';').map(Number);
        for (let i = start; i < end; i++)
            mask[i] = true;
    }
    return mask;
}
function encode(mask) {
    const result = [];
    let i = 0;
    while (i < 96) {
        if (!mask[i]) {
            i++;
            continue;
        }
        const start = i;
        while (i < 96 && mask[i])
            i++;
        result.push(start + ';' + i);
    }
    if (result.length > 3)
        throw new Error('Today needs more than 3 ISG comfort windows; hot-water program unchanged');
    while (result.length < 3)
        result.push('128;128');
    return result;
}
/** Plan the entire current calendar day in 15-minute ISG wall-clock slots;
 * exact heating mode selection is independent of these rounded slots.
 * If any part of a slot is absence, mask it off; otherwise a home interval
 * may open its slot. Repeated DST slots are combined conservatively. */
function timelineProgram(date, t, holiday, defaultMode, cfg) {
    const program = (0, warmwater_1.buildProfileProgram)(date, 'standard', cfg);
    const weekday = (new Date((0, warmwater_1.dayKey)(date) + 'T12:00Z').getUTCDay() + 6) % 7;
    const standard = slots(program.slice(weekday * 3, weekday * 3 + 3).map(p => p.value));
    const home = slots((0, warmwater_1.parseWindows)(cfg.atHome));
    const decisionMask = Array(96).fill(-1); // -1 missing DST cell, 0 standard, 1 home, 2 preheat, 3 off
    const changes = boundaries(t);
    const profileAt = (ms) => {
        const decision = timelineDecision(t, ms, holiday, defaultMode);
        return decision.profile === 'off' ? 3 : decision.preheat ? 2 : decision.profile === 'home' ? 1 : 0;
    };
    for (let ms = t.start; ms < t.end; ms += 15 * 60000) {
        // Boundary times inside a quarter are included; away always masks the quarter.
        let profile = profileAt(ms);
        for (const change of changes) {
            if (change > ms && change < ms + 15 * 60000)
                profile = Math.max(profile, profileAt(change));
        }
        const slot = (0, warmwater_1.berlinSlot)(ms);
        decisionMask[slot] = Math.max(decisionMask[slot], profile);
    }
    // A spring-forward hour does not exist on this date; copy the prior
    // decision for those wall-clock cells instead of creating artificial gaps.
    for (let i = 0; i < 96; i++)
        if (decisionMask[i] === -1)
            decisionMask[i] = i ? decisionMask[i - 1] : 0;
    const result = encode(decisionMask.map((p, i) => p === 3 ? false : p === 2 ? true : p === 1 ? home[i] : standard[i]));
    for (let i = 0; i < 3; i++)
        program[weekday * 3 + i].value = result[i];
    return program;
}
//# sourceMappingURL=timeline.js.map