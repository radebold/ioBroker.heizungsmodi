"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const utils = __importStar(require("@iobroker/adapter-core"));
const node_crypto_1 = require("node:crypto");
const warmwater_1 = require("./warmwater");
const rules_1 = require("./rules");
const timeline_1 = require("./timeline");
const shutters_1 = require("./shutters");
class Heizungsmodi extends utils.Adapter {
    constructor(options = {}) {
        super({
            ...options,
            name: 'heizungsmodi',
        });
        this.shareFamilyEvents = false;
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }
    async onReady() {
        try {
            await this.ensureRuntimeObjects();
            await this.setStateAsync('info.connection', { val: true, ack: true });
            await this.setStateAsync('result.dryRun', { val: this.getConfig().dryRun, ack: true });
            await this.evaluateAll('scheduled-start');
        }
        finally {
            await this.finishScheduledRun();
        }
    }
    async onUnload(callback) {
        try {
            await this.setStateAsync('info.connection', { val: false, ack: true });
        }
        finally {
            callback();
        }
    }
    async finishScheduledRun() {
        await this.setStateAsync('info.connection', { val: false, ack: true });
        this.log.debug('Scheduled evaluation finished. Stopping adapter until next cron start.');
        const adapterWithTerminate = this;
        if (typeof adapterWithTerminate.terminate === 'function') {
            adapterWithTerminate.terminate('Scheduled evaluation finished', 0);
            return;
        }
        setTimeout(() => process.exit(0), 250);
    }
    async onStateChange(id, state) {
        if (!state) {
            return;
        }
        if (id === `${this.namespace}.control.forceEvaluation` && state.val === true) {
            await this.setStateAsync('control.forceEvaluation', { val: false, ack: true });
            await this.evaluateAll('manual');
            return;
        }
        const sourceStateIds = this.getConfig()
            .calendars
            .filter(source => source.enabled && source.sourceType === 'state' && source.stateId)
            .map(source => source.stateId);
        if (!this.config.unifiedEnabled && sourceStateIds.includes(id)) {
            await this.evaluateHeatingMode(`state-change:${id}`);
        }
    }
    async evaluateAll(trigger) {
        this.familyEventsCache = undefined;
        this.shareFamilyEvents = true;
        try {
            try {
                await this.evaluateShutters();
            }
            catch (error) {
                this.log.warn('Shuttercontrol evaluation failed: ' + this.errorToString(error));
            }
            if (this.config.unifiedEnabled === true) {
                await this.evaluateWarmwater(true, trigger);
            }
            else {
                await this.evaluateHeatingMode(trigger);
                await this.evaluateWarmwater();
            }
        }
        finally {
            this.shareFamilyEvents = false;
            this.familyEventsCache = undefined;
        }
    }
    async evaluateShutters() {
        const native = this.config;
        const labels = { status: 'Status', lastError: 'Last error', lastEvaluation: 'Last evaluation', desired: 'Desired times (JSON)', backup: 'Internal temporary configuration backup', manualDate: 'Manual override date (YYYY-MM-DD)', manualLiving: 'Manual living opening time (HH:MM)', manualSleep: 'Manual sleeping opening time (HH:MM)', manualChildren: 'Manual children opening time (HH:MM)' };
        for (const [id, label] of Object.entries(labels)) {
            await this.setObjectNotExistsAsync('shutters.' + id, { type: 'state', common: { name: label, type: 'string', role: 'text', read: true, write: id.startsWith('manual'), def: '' }, native: {} });
        }
        const set = async (id, value) => { await this.setStateChangedAsync('shutters.' + id, { val: value, ack: true }); };
        const get = async (id) => String((await this.getStateAsync('shutters.' + id))?.val ?? '');
        try {
            const now = new Date(), today = (0, warmwater_1.dayKey)(now);
            await set('lastEvaluation', now.toISOString());
            await set('lastError', '');
            const backup = await get('backup');
            if (native.shuttersEnabled !== true && !backup) {
                await set('status', 'disabled');
                return;
            }
            const instance = native.shuttersInstance?.trim() || 'shuttercontrol.0';
            if (!/^shuttercontrol\.\d+$/.test(instance))
                throw Error('Select a Shuttercontrol instance (shuttercontrol.N)');
            const id = 'system.adapter.' + instance;
            const journal = (0, shutters_1.validateJournal)(backup, instance);
            const obj = await this.getForeignObjectAsync(id);
            if (!obj || obj.type !== 'instance' || !obj.native || obj.common.enabled !== true)
                throw Error('Shuttercontrol instance not running/enabled or not readable');
            if (!String(obj.common.version ?? '').startsWith('3.0.'))
                throw Error('Shuttercontrol 3.0.x required; revalidate time fields before another version');
            const scNative = obj.native;
            const current = (0, shutters_1.readFields)(scNative);
            let desired = {};
            let calendarError = '';
            if (native.shuttersEnabled === true) {
                let events = [];
                try {
                    const lead = native.unifiedEnabled === true ? (0, timeline_1.returnLead)(native.unifiedReturnLead) : 0;
                    events = await this.readFamilyEvents(native, today, lead);
                }
                catch {
                    calendarError = 'Family calendar unavailable; calendar exceptions not changed';
                }
                desired = (0, shutters_1.requestedTimes)(events, today, native, await get('manualDate'), { Living: await get('manualLiving'), Sleep: await get('manualSleep'), Children: await get('manualChildren') });
                // On an unavailable calendar, retain today's existing restriction; a stale prior-day override
                // can still be restored without trusting missing calendar data.
            }
            const holiday = await this.getForeignStateAsync(instance + '.control.Holiday');
            if (typeof holiday?.val !== 'boolean' || (holiday.q ?? 0) !== 0)
                throw Error('Shuttercontrol holiday state unavailable');
            const plan = (0, shutters_1.makePlan)(instance, today, (0, shutters_1.clockMinutes)(now), current, desired, journal, holiday.val, scNative.satIsWeek === true, native.shuttersEnabled !== true);
            await set('desired', JSON.stringify({ date: today, requested: desired, effective: plan.effective, skipped: plan.skipped }));
            if (calendarError)
                await set('lastError', calendarError);
            const dry = native.dryRun !== false || native.shuttersDryRun !== false;
            const keys = Object.keys(plan.patch);
            if (dry) {
                await set('status', `DRY-RUN: ${keys.length} time fields would change${calendarError ? ' (calendar unavailable)' : ''}`);
                return;
            }
            if (keys.length) {
                // Never restart/reconfigure Shuttercontrol during a known safety alarm (or when an alarm state is unknown).
                for (const key of ['alarmFrost', 'alarmFire', 'alarmRain', 'alarmWind1', 'alarmWind2']) {
                    const stateId = scNative[key];
                    if (typeof stateId !== 'string' || !stateId.trim())
                        continue;
                    const state = await this.getForeignStateAsync(stateId);
                    if (!state || state.val !== false || state.ack !== true || (state.q ?? 0) !== 0)
                        throw Error('Shuttercontrol alarm active or unavailable: ' + key + '; time settings unchanged');
                }
                const protectedKeys = [...(obj.protectedNative ?? []), ...(obj.encryptedNative ?? [])];
                if (keys.some(k => protectedKeys.includes(k)))
                    throw Error('Protected time field; configuration unchanged');
                // Write only the specific scalar time fields. Never replace the complete instance object.
                const latest = await this.getForeignObjectAsync(id);
                if (!latest || Object.keys(current).some(k => latest.native[k] !== current[k]))
                    throw Error('Shuttercontrol settings changed during evaluation; retry');
                if ((0, warmwater_1.dayKey)(new Date()) !== today)
                    throw Error('Date changed during evaluation; retry');
                const serialized = JSON.stringify(plan.next);
                await set('backup', serialized);
                if (await get('backup') !== serialized)
                    throw Error('Could not persist shutter time backup');
                await this.extendForeignObjectAsync(id, { native: plan.patch });
                const check = await this.getForeignObjectAsync(id);
                if (!check || keys.some(k => check.native[k] !== plan.patch[k]))
                    throw Error('Shuttercontrol configuration read-back differs; backup retained');
            }
            await set('backup', plan.final ? JSON.stringify(plan.final) : '');
            await set('status', `${keys.length ? 'Time settings updated and verified' : 'No time settings changed'}${plan.skipped.length ? '; too late: ' + plan.skipped.join(', ') : ''}${calendarError ? '; calendar unavailable' : ''}`);
        }
        catch (error) {
            const message = this.errorToString(error);
            await set('lastError', message);
            await set('status', 'error; see lastError');
            this.log.warn('Shuttercontrol special times: ' + message);
        }
    }
    getConfig() {
        const native = this.config;
        return {
            pollInterval: this.toNumber(native.pollInterval, 60),
            calendarSourceType: native.calendarSourceType === 'state' ? 'state' : 'ical',
            calendarId: this.toStringSafe(native.calendarId),
            calendarName: this.toStringSafe(native.calendarName),
            calendarStateId: this.toStringSafe(native.calendarStateId),
            calendarIcsUrl: this.toStringSafe(native.calendarIcsUrl),
            dryRun: native.dryRun !== false,
            targetState: this.toStringSafe(native.targetState),
            writeAck: native.writeAck === true,
            setDefaultWhenNoMatch: native.setDefaultWhenNoMatch === true,
            defaultMode: native.defaultMode ?? 'AUTOMATIK',
            preStartMinutes: Math.max(0, this.toNumber(native.preStartMinutes, 60)),
            postEndMinutes: Math.min(1440, Math.max(-1440, this.toNumber(native.postEndMinutes, 0))),
            calendars: this.getCalendarSources(native),
            rules: Array.isArray(native.rules) ? native.rules : [],
        };
    }
    getCalendarSources(native) {
        const additionalCalendars = Array.isArray(native.calendars)
            ? native.calendars.filter(source => source && (this.toStringSafe(source.id).trim() || this.toStringSafe(source.icsUrl).trim() || this.toStringSafe(source.stateId).trim()))
            : [];
        const id = this.toStringSafe(native.calendarId).trim();
        if (!id) {
            return additionalCalendars;
        }
        const sourceType = native.calendarSourceType === 'state' ? 'state' : 'ical';
        const primaryCalendar = {
            enabled: true,
            id,
            name: this.toStringSafe(native.calendarName).trim() || id,
            sourceType,
            stateId: this.toStringSafe(native.calendarStateId).trim(),
            icsUrl: this.toStringSafe(native.calendarIcsUrl).trim(),
        };
        return [primaryCalendar, ...additionalCalendars];
    }
    async ensureRuntimeObjects() {
        await this.setObjectNotExistsAsync('info.connection', {
            type: 'state',
            common: {
                name: 'Adapter connection state',
                type: 'boolean',
                role: 'indicator.connected',
                read: true,
                write: false,
                def: false,
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('control.forceEvaluation', {
            type: 'state',
            common: {
                name: 'Force calendar evaluation',
                type: 'boolean',
                role: 'button',
                read: true,
                write: true,
                def: false,
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.currentMode', {
            type: 'state',
            common: {
                name: 'Current calculated heating mode',
                type: 'string',
                role: 'text',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.activeRule', {
            type: 'state',
            common: {
                name: 'Active rule',
                type: 'string',
                role: 'text',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.matchedEvent', {
            type: 'state',
            common: {
                name: 'Matched calendar event',
                type: 'string',
                role: 'text',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.lastEvaluation', {
            type: 'state',
            common: {
                name: 'Last evaluation timestamp',
                type: 'number',
                role: 'date',
                read: true,
                write: false,
                def: 0,
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.lastWrite', {
            type: 'state',
            common: {
                name: 'Last write result',
                type: 'string',
                role: 'text',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.dryRun', {
            type: 'state',
            common: {
                name: 'Dry-run mode active',
                type: 'boolean',
                role: 'indicator',
                read: true,
                write: false,
                def: true,
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('result.lastError', {
            type: 'state',
            common: {
                name: 'Last error',
                type: 'string',
                role: 'text',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
    }
    async setWarmwaterResult(name, value) {
        await this.setStateChangedAsync('warmwater.' + name, { val: value, ack: true });
    }
    async ensureWarmwaterObjects() {
        for (const [id, label] of Object.entries({
            season: 'Current seasonal hot-water profile (summer/winter)',
            outdoorTemperature: 'Last valid outdoor temperature (°C)',
            temperatureStatus: 'Outdoor temperature validity and fallback',
            seasonLastChange: 'Last seasonal profile change (ISO UTC)',
            profile: 'Selected hot-water profile (standard/home/off)',
            status: 'Hot-water program status',
            reason: 'Reason for current program',
            currentProgram: 'Last read ISG program (JSON)',
            desiredProgram: 'Desired ISG program (JSON)',
            originalProgram: 'Original ISG program before first write (JSON)',
            lastError: 'Last hot-water program error',
            holidayCache: 'Daily holiday detection cache',
            lastEvaluation: 'Last evaluation (local date/time)',
        })) {
            await this.setObjectNotExistsAsync('warmwater.' + id, {
                type: 'state',
                common: { name: label, type: 'string', role: 'text', read: true, write: false, def: '' },
                native: {},
            });
        }
    }
    async getSeason(native, now) {
        const previous = await this.getStateAsync('warmwater.season');
        const last = previous?.val === 'summer' ? 'summer' : 'winter';
        let season = 'winter';
        if (native.wwSummerEnabled === true) {
            const on = native.wwSummerOn ?? 20, off = native.wwSummerOff ?? 18;
            const maxAge = native.wwTemperatureMaxAge ?? 120;
            if (!Number.isFinite(maxAge) || maxAge <= 0)
                throw new Error('Invalid outdoor temperature maximum age');
            const id = this.toStringSafe(native.wwTemperatureState).trim();
            let temperature;
            try {
                temperature = (0, rules_1.validTemperature)(id ? await this.getForeignStateAsync(id) : undefined, now.getTime(), maxAge);
            }
            catch { /* Missing/unavailable sensor: retain persisted season. */ }
            // Validate thresholds even when the sensor is unavailable.
            season = (0, rules_1.chooseSeason)(last, temperature, on, off);
            if (temperature === undefined) {
                await this.setWarmwaterResult('temperatureStatus', 'unavailable; retaining ' + last);
            }
            else {
                await this.setWarmwaterResult('outdoorTemperature', String(temperature));
                await this.setWarmwaterResult('temperatureStatus', 'valid');
            }
        }
        else {
            await this.setWarmwaterResult('temperatureStatus', 'disabled');
        }
        if (previous?.val !== season) {
            await this.setWarmwaterResult('season', season);
            await this.setWarmwaterResult('seasonLastChange', now.toISOString());
        }
        return season;
    }
    async readFamilyState(native, today) {
        const id = this.toStringSafe(native.wwCalendarState).trim();
        if (!/^calendar\.0\..+\.events$/.test(id))
            throw new Error('Select the family calendar iCal URL or calendar.0 events state for today');
        const state = await this.getForeignStateAsync(id);
        if (!state || !state.ack || (state.q ?? 0) !== 0 || state.val == null)
            throw new Error('Today’s calendar data is unavailable or invalid; ISG unchanged');
        const dateState = await this.getForeignStateAsync(id.replace(/\.events$/, '.date'));
        const reportedDate = dateState && dateState.ack && (dateState.q ?? 0) === 0 ? (0, warmwater_1.dateStateKey)(dateState.val) : undefined;
        if (reportedDate ? reportedDate !== today : (!/\.(?:1|today)\.events$/i.test(id) || (0, warmwater_1.dayKey)(new Date(state.ts)) !== today)) {
            throw new Error('Calendar state does not identify today; ISG unchanged');
        }
        return state.val;
    }
    async readFamilyTitles(native, today) {
        const url = this.toStringSafe(native.wwFamilyIcsUrl).trim();
        return url ? (0, warmwater_1.fetchFamilyTitles)(url, today) : (0, warmwater_1.eventTitles)(await this.readFamilyState(native, today));
    }
    async readFamilyEvents(native, today, lead) {
        const key = today + ':' + lead;
        if (this.shareFamilyEvents && this.familyEventsCache?.key === key)
            return this.familyEventsCache.value;
        const url = this.toStringSafe(native.wwFamilyIcsUrl).trim();
        const value = url ? (0, warmwater_1.fetchFamilyEvents)(url, today, lead) : this.readFamilyState(native, today).then(raw => (0, warmwater_1.familyEventsFromState)(raw, today));
        if (this.shareFamilyEvents)
            this.familyEventsCache = { key, value };
        return value;
    }
    async isHoliday(native, today, holidayTitles) {
        const url = native.wwHolidayUrl?.trim() || warmwater_1.DEFAULT_HOLIDAY_URL;
        const signature = (0, node_crypto_1.createHash)('sha256').update(url + '\n' + holidayTitles).digest('hex');
        const previous = await this.getStateAsync('warmwater.holidayCache');
        if (typeof previous?.val === 'string') {
            try {
                const cache = JSON.parse(previous.val);
                if (cache.date === today && cache.signature === signature && typeof cache.holiday === 'boolean')
                    return cache.holiday;
            }
            catch { /* Invalid cache is replaced by a fresh download. */ }
        }
        const holiday = await (0, warmwater_1.fetchHoliday)(url, today, holidayTitles);
        await this.setWarmwaterResult('holidayCache', JSON.stringify({ date: today, signature, holiday }));
        return holiday;
    }
    async evaluateWarmwater(unified = false, trigger = 'scheduled-start') {
        const native = this.config;
        await this.ensureWarmwaterObjects();
        if (native.wwEnabled !== true && !unified) {
            await this.setWarmwaterResult('status', 'disabled');
            return;
        }
        let sharedDecisionReady = false;
        try {
            const now = new Date();
            const today = (0, warmwater_1.dayKey)(now);
            const dryRun = native.dryRun !== false || (native.wwEnabled === true && native.wwDryRun !== false) || (unified && native.unifiedDryRun !== false);
            const config = {
                weekdays: native.wwWeekdays ?? warmwater_1.DEFAULT_PROGRAM.weekdays,
                friday: native.wwFriday ?? warmwater_1.DEFAULT_PROGRAM.friday,
                weekend: native.wwWeekend ?? warmwater_1.DEFAULT_PROGRAM.weekend,
                atHome: native.wwAtHome ?? warmwater_1.DEFAULT_PROGRAM.atHome,
                vacationTitle: native.wwVacationTitle ?? warmwater_1.DEFAULT_PROGRAM.vacationTitle,
                absentTitle: native.wwAbsentTitle ?? warmwater_1.DEFAULT_PROGRAM.absentTitle,
                holidayTitles: native.wwHolidayTitles ?? warmwater_1.DEFAULT_PROGRAM.holidayTitles,
            };
            await this.setWarmwaterResult('lastEvaluation', now.toISOString());
            await this.setWarmwaterResult('lastError', '');
            if (unified) {
                await this.setStateChangedAsync('result.dryRun', { val: dryRun, ack: true });
                await this.setStateChangedAsync('result.lastEvaluation', { val: now.getTime(), ack: true });
                await this.setStateChangedAsync('result.lastError', { val: '', ack: true });
            }
            let reason;
            let desired;
            let season = 'winter';
            if (native.wwEnabled === true) {
                season = await this.getSeason(native, now);
                if (season === 'summer') {
                    config.weekdays = native.wwSummerWeekdays ?? '16:00-22:00';
                    config.friday = native.wwSummerFriday ?? '16:00-22:00';
                    config.weekend = native.wwSummerWeekend ?? '16:00-22:00';
                }
            }
            if (unified) {
                const rules = (0, rules_1.normalizeUnifiedRules)(native.unifiedRules);
                const lead = (0, timeline_1.returnLead)(native.unifiedReturnLead);
                const events = await this.readFamilyEvents(native, today, lead);
                const timeline = (0, timeline_1.prepareTimeline)(events, today, rules, lead);
                const holiday = native.wwHolidayEnabled !== false && (0, timeline_1.timelineHolidayCanChange)(timeline)
                    ? await this.isHoliday(native, today, config.holidayTitles) : false;
                const defaultMode = String(native.unifiedDefaultMode ?? '11');
                if (!rules_1.MODES.includes(defaultMode))
                    throw new Error('Invalid default heating mode in shared rules');
                const decisionTime = new Date();
                if ((0, warmwater_1.dayKey)(decisionTime) !== today)
                    throw new Error('Date changed during evaluation; retry next run');
                const decision = (0, timeline_1.timelineDecision)(timeline, decisionTime.getTime(), holiday, defaultMode);
                const { mode, profile } = decision;
                reason = decision.reason;
                await this.setWarmwaterResult('profile', profile);
                await this.setStateChangedAsync('result.activeRule', { val: decision.ruleName, ack: true });
                await this.setStateChangedAsync('result.matchedEvent', { val: decision.title, ack: true });
                await this.setStateChangedAsync('result.currentMode', { val: mode, ack: true });
                sharedDecisionReady = true;
                // Both actions use the same validated calendar decision. A device failure
                // on one output must not prevent the other (e.g. return to AUTOMATIK).
                try {
                    const heating = this.getConfig();
                    heating.dryRun = dryRun;
                    if (mode === 'unchanged') {
                        await this.setStateChangedAsync('result.lastWrite', { val: 'Heating mode unchanged by shared rule', ack: true });
                    }
                    else if (!heating.targetState) {
                        throw new Error('Configure the heating operating mode state');
                    }
                    else {
                        await this.writeHeatingMode(heating.targetState, mode, heating, trigger);
                    }
                }
                catch (error) {
                    const message = this.errorToString(error);
                    this.log.error('Shared heating mode: ' + message);
                    await this.setStateChangedAsync('result.lastError', { val: message, ack: true });
                }
                // A valid calendar may produce more than three hot-water intervals.
                // Still restore the correct heating mode; do not write an approximate
                // ISG program that could enable comfort during an absence.
                if (native.wwEnabled === true) {
                    try {
                        desired = (0, timeline_1.timelineProgram)(now, timeline, holiday, defaultMode, config);
                    }
                    catch (error) {
                        await this.setWarmwaterResult('desiredProgram', '');
                        await this.setWarmwaterResult('reason', reason);
                        throw error;
                    }
                }
            }
            else {
                const titles = await this.readFamilyTitles(native, today);
                let legacyReason = (0, warmwater_1.classifyDay)(titles, false, config);
                if (legacyReason === 'normal' && native.wwHolidayEnabled !== false) {
                    legacyReason = (0, warmwater_1.classifyDay)(titles, await this.isHoliday(native, today, config.holidayTitles), config);
                }
                reason = legacyReason;
                desired = (0, warmwater_1.buildProgram)(now, legacyReason, config);
                await this.setWarmwaterResult('profile', legacyReason === 'holiday' || legacyReason === 'vacation-home' ? 'home' : 'standard');
            }
            await this.setWarmwaterResult('reason', reason);
            if (!desired) {
                await this.setWarmwaterResult('status', 'disabled');
                return;
            }
            await this.setWarmwaterResult('desiredProgram', JSON.stringify(desired));
            const address = this.toStringSafe(native.wwIsgAddress).trim();
            if (!address)
                throw new Error('Configure the ISG base URL');
            const client = new warmwater_1.IsgProgramClient(address, native.wwIsgUser ?? '', native.wwIsgPassword ?? '');
            const current = await client.read();
            await this.setWarmwaterResult('currentProgram', JSON.stringify(current));
            if ((0, warmwater_1.sameProgram)(current, desired)) {
                await this.setWarmwaterResult('status', 'already set');
                return;
            }
            if (dryRun) {
                await this.setWarmwaterResult('status', 'DRY-RUN: would update');
                this.log.info('Hot-water program DRY-RUN: ' + reason + ' (no write)');
                return;
            }
            const original = await this.getStateAsync('warmwater.originalProgram');
            if (!original?.val) {
                const serialized = JSON.stringify(current);
                await this.setWarmwaterResult('originalProgram', serialized);
                const stored = await this.getStateAsync('warmwater.originalProgram');
                if (stored?.val !== serialized)
                    throw new Error('Could not store original program; ISG unchanged');
            }
            if ((0, warmwater_1.dayKey)(new Date()) !== today)
                throw new Error('Date changed during evaluation; retry next run');
            await client.write(desired);
            await this.setWarmwaterResult('currentProgram', JSON.stringify(desired));
            await this.setWarmwaterResult('status', 'updated and verified');
            this.log.info('Hot-water program updated and verified: ' + reason);
        }
        catch (error) {
            const message = this.errorToString(error);
            this.log.error('Hot-water program: ' + message);
            await this.setWarmwaterResult('lastError', message);
            await this.setWarmwaterResult('status', 'error');
            if (unified && !sharedDecisionReady) {
                await this.setStateChangedAsync('result.lastError', { val: message, ack: true });
            }
        }
    }
    async evaluateHeatingMode(trigger) {
        const config = this.getConfig();
        const now = new Date();
        try {
            await this.setStateChangedAsync('result.dryRun', { val: config.dryRun, ack: true });
            await this.setStateChangedAsync('result.lastEvaluation', { val: now.getTime(), ack: true });
            await this.setStateChangedAsync('result.lastError', { val: '', ack: true });
            const calendars = this.normalizeCalendars(config.calendars);
            const rules = this.normalizeRules(config.rules);
            if (!config.targetState) {
                const message = 'No target state configured. Evaluation skipped.';
                this.log.warn(message);
                await this.setStateChangedAsync('result.lastWrite', { val: message, ack: true });
                return;
            }
            if (!rules.length) {
                const message = 'No active rules configured. Evaluation skipped.';
                this.log.info(message);
                await this.setStateChangedAsync('result.lastWrite', { val: message, ack: true });
                return;
            }
            const eventsByCalendar = new Map();
            for (const calendar of calendars.values()) {
                if (!this.isCalendarUsed(calendar.id, rules)) {
                    continue;
                }
                const events = await this.loadCalendarEvents(calendar, config, now);
                eventsByCalendar.set(calendar.id, events);
                this.log.debug(`Loaded ${events.length} active event(s) from calendar ${(calendar.name || calendar.id)}`);
            }
            const match = this.findMatch(rules, eventsByCalendar);
            let modeToWrite;
            let activeRule = '';
            let matchedEvent = '';
            if (match) {
                modeToWrite = match.mode;
                activeRule = this.describeRule(match.rule);
                matchedEvent = this.describeEvent(match.event);
            }
            else if (config.setDefaultWhenNoMatch) {
                modeToWrite = config.defaultMode;
                activeRule = 'default';
                matchedEvent = 'no matching active calendar entry';
            }
            await this.setStateChangedAsync('result.currentMode', { val: modeToWrite === undefined ? '' : String(modeToWrite), ack: true });
            await this.setStateChangedAsync('result.activeRule', { val: activeRule, ack: true });
            await this.setStateChangedAsync('result.matchedEvent', { val: matchedEvent, ack: true });
            if (modeToWrite === undefined) {
                const message = `No matching rule and default writing disabled. Trigger: ${trigger}`;
                this.log.debug(message);
                await this.setStateChangedAsync('result.lastWrite', { val: message, ack: true });
                return;
            }
            await this.writeHeatingMode(config.targetState, modeToWrite, config, trigger);
        }
        catch (error) {
            const message = this.errorToString(error);
            this.log.error(`Evaluation failed: ${message}`);
            await this.setStateChangedAsync('result.lastError', { val: message, ack: true });
        }
    }
    normalizeCalendars(calendars) {
        const normalized = new Map();
        for (const calendar of calendars) {
            if (!calendar.enabled) {
                continue;
            }
            const id = this.toStringSafe(calendar.id).trim();
            if (!id) {
                this.log.warn('Ignoring calendar source without Calendar ID');
                continue;
            }
            const sourceType = calendar.sourceType === 'ical' ? 'ical' : 'state';
            normalized.set(id, {
                ...calendar,
                id,
                sourceType,
                name: this.toStringSafe(calendar.name) || id,
            });
        }
        return normalized;
    }
    normalizeRules(rules) {
        return rules
            .filter(rule => rule.enabled !== false)
            .filter(rule => this.toStringSafe(rule.calendarId).trim() && this.toStringSafe(rule.pattern).trim())
            .sort((left, right) => this.toNumber(right.priority, 0) - this.toNumber(left.priority, 0));
    }
    isCalendarUsed(calendarId, rules) {
        return rules.some(rule => this.toStringSafe(rule.calendarId).trim() === calendarId);
    }
    async loadCalendarEvents(calendar, config, now) {
        if (calendar.sourceType === 'ical') {
            return this.loadIcalEvents(calendar, config, now);
        }
        return this.loadStateEvents(calendar, config, now);
    }
    async loadStateEvents(calendar, config, now) {
        const stateId = this.toStringSafe(calendar.stateId).trim();
        if (!stateId) {
            this.log.warn(`Calendar ${calendar.id} is configured as state source but no stateId was set`);
            return [];
        }
        const state = await this.getForeignStateAsync(stateId);
        if (!state || state.val === null || state.val === undefined || state.val === '') {
            return [];
        }
        const parsedValue = this.parsePossibleJson(state.val);
        const events = this.extractEventsFromUnknown(parsedValue, calendar);
        return events.filter(event => this.isEventRelevantNow(event, config, now));
    }
    async loadIcalEvents(calendar, config, now) {
        const url = this.toStringSafe(calendar.icsUrl).trim();
        if (!url) {
            this.log.warn(`Calendar ${calendar.id} is configured as iCal source but no URL was set`);
            return [];
        }
        const ical = require('node-ical');
        const parsedCalendar = await ical.async.fromURL(url);
        const windowStart = new Date(now.getTime() - config.postEndMinutes * 60000 - 60 * 60000);
        const windowEnd = new Date(now.getTime() + Math.max(config.preStartMinutes, config.pollInterval / 60, 60) * 60000 + 24 * 60 * 60000);
        const events = [];
        for (const value of Object.values(parsedCalendar)) {
            const record = value;
            if (record.type !== 'VEVENT') {
                continue;
            }
            events.push(...this.expandIcalEvent(record, calendar, windowStart, windowEnd));
        }
        return events.filter(event => this.isEventRelevantNow(event, config, now));
    }
    expandIcalEvent(record, calendar, windowStart, windowEnd) {
        const base = this.createEventFromObject(record, calendar);
        const rrule = record.rrule;
        if (!rrule || typeof rrule.between !== 'function' || !base.start || !base.end) {
            return [base];
        }
        const duration = base.end.getTime() - base.start.getTime();
        const occurrences = rrule.between(windowStart, windowEnd, true);
        const exDates = this.getIcalExceptionDates(record);
        const expanded = [];
        for (const occurrenceStart of occurrences) {
            const occurrenceKey = this.dateKey(occurrenceStart);
            if (exDates.has(occurrenceKey)) {
                continue;
            }
            expanded.push({
                ...base,
                start: occurrenceStart,
                end: new Date(occurrenceStart.getTime() + duration),
            });
        }
        const recurrences = record.recurrences;
        if (recurrences && typeof recurrences === 'object') {
            for (const recurrence of Object.values(recurrences)) {
                const recurrenceEvent = this.createEventFromObject(recurrence, calendar);
                if (recurrenceEvent.start && recurrenceEvent.start >= windowStart && recurrenceEvent.start <= windowEnd) {
                    expanded.push(recurrenceEvent);
                }
            }
        }
        return expanded.length ? expanded : [base];
    }
    getIcalExceptionDates(record) {
        const result = new Set();
        const exdate = record.exdate;
        if (!exdate || typeof exdate !== 'object') {
            return result;
        }
        for (const value of Object.values(exdate)) {
            const date = this.toDate(value);
            if (date) {
                result.add(this.dateKey(date));
            }
        }
        return result;
    }
    extractEventsFromUnknown(value, calendar) {
        if (Array.isArray(value)) {
            return value.map(item => this.createEventFromObject(item, calendar));
        }
        if (value && typeof value === 'object') {
            const objectValue = value;
            for (const key of ['events', 'data', 'items', 'table', 'result']) {
                const maybeArray = objectValue[key];
                if (Array.isArray(maybeArray)) {
                    return maybeArray.map(item => this.createEventFromObject(item, calendar));
                }
            }
            return [this.createEventFromObject(objectValue, calendar)];
        }
        const text = this.stripHtml(this.toStringSafe(value));
        return [
            {
                calendarId: calendar.id,
                calendarName: this.toStringSafe(calendar.name) || calendar.id,
                title: text,
                description: '',
                location: '',
                raw: text,
            },
        ];
    }
    createEventFromObject(value, calendar) {
        if (!value || typeof value !== 'object') {
            const text = this.stripHtml(this.toStringSafe(value));
            return {
                calendarId: calendar.id,
                calendarName: this.toStringSafe(calendar.name) || calendar.id,
                title: text,
                description: '',
                location: '',
                raw: text,
            };
        }
        const record = value;
        const title = this.firstString(record, ['summary', 'title', 'subject', 'name', 'event', 'text']);
        const description = this.firstString(record, ['description', 'desc', 'body', 'comment', 'message']);
        const location = this.firstString(record, ['location', 'place', 'where']);
        const start = this.firstDate(record, ['start', 'startDate', 'dateStart', 'begin', 'from', 'dtstart']);
        const end = this.firstDate(record, ['end', 'endDate', 'dateEnd', 'finish', 'to', 'dtend']);
        return {
            calendarId: calendar.id,
            calendarName: this.toStringSafe(calendar.name) || calendar.id,
            title: this.stripHtml(title),
            description: this.stripHtml(description),
            location: this.stripHtml(location),
            start,
            end,
            raw: this.safeJsonStringify(record),
        };
    }
    isEventRelevantNow(event, config, now) {
        const startWithBuffer = event.start ? new Date(event.start.getTime() - config.preStartMinutes * 60000) : undefined;
        const endWithBuffer = event.end ? new Date(event.end.getTime() + config.postEndMinutes * 60000) : undefined;
        if (!startWithBuffer && !endWithBuffer) {
            return true;
        }
        if (startWithBuffer && now < startWithBuffer) {
            return false;
        }
        if (endWithBuffer && now > endWithBuffer) {
            return false;
        }
        return true;
    }
    findMatch(rules, eventsByCalendar) {
        for (const rule of rules) {
            const calendarId = this.toStringSafe(rule.calendarId).trim();
            const events = eventsByCalendar.get(calendarId) ?? [];
            for (const event of events) {
                if (this.eventMatchesRule(event, rule)) {
                    return {
                        rule,
                        event,
                        mode: rule.targetValue ?? '',
                    };
                }
            }
        }
        return undefined;
    }
    eventMatchesRule(event, rule) {
        const pattern = this.toStringSafe(rule.pattern).trim();
        if (!pattern) {
            return false;
        }
        const field = rule.field ?? 'all';
        const compare = rule.compare ?? 'contains';
        const text = this.getEventText(event, field);
        switch (compare) {
            case 'equals':
                return text.trim().toLocaleLowerCase() === pattern.toLocaleLowerCase();
            case 'startsWith':
                return text.trim().toLocaleLowerCase().startsWith(pattern.toLocaleLowerCase());
            case 'endsWith':
                return text.trim().toLocaleLowerCase().endsWith(pattern.toLocaleLowerCase());
            case 'regex':
                try {
                    return new RegExp(pattern, 'iu').test(text);
                }
                catch (error) {
                    this.log.warn(`Invalid RegEx "${pattern}": ${this.errorToString(error)}`);
                    return false;
                }
            case 'contains':
            default:
                return text.toLocaleLowerCase().includes(pattern.toLocaleLowerCase());
        }
    }
    getEventText(event, field) {
        switch (field) {
            case 'title':
                return event.title;
            case 'description':
                return event.description;
            case 'location':
                return event.location;
            case 'raw':
                return event.raw;
            case 'all':
            default:
                return [event.title, event.description, event.location, event.raw].filter(Boolean).join('\n');
        }
    }
    async writeHeatingMode(targetStateId, requestedValue, config, trigger) {
        const targetObject = await this.getForeignObjectAsync(targetStateId);
        if (!targetObject || targetObject.type !== 'state') {
            const message = `Target state ${targetStateId} does not exist or is not a state.`;
            this.log.warn(message);
            await this.setStateChangedAsync('result.lastWrite', { val: message, ack: true });
            return;
        }
        const convertedValue = this.convertToTargetType(requestedValue, targetObject.common);
        const currentState = await this.getForeignStateAsync(targetStateId);
        const lastWriteText = `${config.dryRun ? 'DRY-RUN ' : ''}${targetStateId} <= ${String(convertedValue)} (requested: ${String(requestedValue)}, trigger: ${trigger})`;
        if (currentState && currentState.val === convertedValue) {
            await this.setStateChangedAsync('result.lastWrite', { val: `${lastWriteText}; already set`, ack: true });
            return;
        }
        if (config.dryRun) {
            this.log.info(lastWriteText);
            await this.setStateChangedAsync('result.lastWrite', { val: lastWriteText, ack: true });
            return;
        }
        await this.setForeignStateAsync(targetStateId, { val: convertedValue, ack: config.writeAck });
        this.log.info(lastWriteText);
        await this.setStateChangedAsync('result.lastWrite', { val: lastWriteText, ack: true });
    }
    convertToTargetType(value, common) {
        const targetType = this.toStringSafe(common.type);
        const states = common.states;
        const original = String(value).trim();
        if (states && typeof states === 'object') {
            const stateMap = states;
            if (Object.prototype.hasOwnProperty.call(stateMap, original)) {
                return this.convertPrimitive(original, targetType);
            }
            for (const [key, label] of Object.entries(stateMap)) {
                if (String(label).trim().toLocaleLowerCase() === original.toLocaleLowerCase()) {
                    return this.convertPrimitive(key, targetType);
                }
            }
        }
        return this.convertPrimitive(value, targetType);
    }
    convertPrimitive(value, targetType) {
        if (targetType === 'number') {
            const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
            if (Number.isFinite(parsed)) {
                return parsed;
            }
            this.log.warn(`Cannot convert "${String(value)}" to number. Writing as string fallback.`);
            return String(value);
        }
        if (targetType === 'boolean') {
            if (typeof value === 'boolean') {
                return value;
            }
            return ['true', '1', 'on', 'ein', 'ja', 'yes'].includes(String(value).trim().toLocaleLowerCase());
        }
        return String(value);
    }
    parsePossibleJson(value) {
        if (typeof value !== 'string') {
            return value;
        }
        const trimmed = value.trim();
        if (!trimmed) {
            return '';
        }
        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
            try {
                return JSON.parse(trimmed);
            }
            catch {
                return value;
            }
        }
        return value;
    }
    firstString(record, keys) {
        for (const key of keys) {
            const value = record[key];
            if (value !== undefined && value !== null && value !== '') {
                return this.toStringSafe(value);
            }
        }
        return '';
    }
    firstDate(record, keys) {
        for (const key of keys) {
            const date = this.toDate(record[key]);
            if (date) {
                return date;
            }
        }
        return undefined;
    }
    toDate(value) {
        if (!value) {
            return undefined;
        }
        if (value instanceof Date && !Number.isNaN(value.getTime())) {
            return value;
        }
        if (typeof value === 'number') {
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? undefined : date;
        }
        if (typeof value === 'string') {
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? undefined : date;
        }
        if (typeof value === 'object') {
            const record = value;
            for (const key of ['dateTime', 'date', 'value']) {
                const date = this.toDate(record[key]);
                if (date) {
                    return date;
                }
            }
        }
        return undefined;
    }
    toNumber(value, fallback) {
        const number = typeof value === 'number' ? value : Number(value);
        return Number.isFinite(number) ? number : fallback;
    }
    toStringSafe(value) {
        if (value === undefined || value === null) {
            return '';
        }
        if (typeof value === 'string') {
            return value;
        }
        if (typeof value === 'number' || typeof value === 'boolean') {
            return String(value);
        }
        return this.safeJsonStringify(value);
    }
    stripHtml(value) {
        return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
    }
    safeJsonStringify(value) {
        try {
            return JSON.stringify(value);
        }
        catch {
            return String(value);
        }
    }
    describeRule(rule) {
        return `${this.toStringSafe(rule.calendarId)}:${rule.field ?? 'all'} ${rule.compare ?? 'contains'} ${this.toStringSafe(rule.pattern)} => ${this.toStringSafe(rule.targetValue)}`;
    }
    describeEvent(event) {
        const start = event.start ? event.start.toISOString() : 'no-start';
        const end = event.end ? event.end.toISOString() : 'no-end';
        return `${event.calendarName}: ${event.title || event.description || event.location || 'event'} (${start} - ${end})`;
    }
    dateKey(date) {
        return date.toISOString().slice(0, 19);
    }
    errorToString(error) {
        if (error instanceof Error) {
            return error.message;
        }
        return String(error);
    }
}
if (require.main !== module) {
    module.exports = (options) => new Heizungsmodi(options ?? {});
}
else {
    void new Heizungsmodi();
}
//# sourceMappingURL=main.js.map