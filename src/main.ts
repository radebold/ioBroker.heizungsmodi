import * as utils from '@iobroker/adapter-core';
import { createHash } from 'node:crypto';
import { buildProgram, classifyDay, dateStateKey, dayKey, DEFAULT_HOLIDAY_URL, DEFAULT_PROGRAM, eventTitles, FamilyEvent, shiftDay, familyEventsFromState, fetchFamilyEvents, fetchFamilyTitles, fetchHoliday, IsgProgramClient, sameProgram, WarmwaterConfig } from './warmwater';

import { chooseSeason, MODES, normalizeUnifiedRules, Season, validTemperature } from './rules';
import { prepareTimeline, returnLead, timelineDecision, timelineHolidayCanChange, timelineProgram } from './timeline';
import { clockMinutes, makePlan, readFields, requestedTimes, ShutterConfig, Times, validateJournal } from './shutters';

interface CalendarSourceConfig {
    enabled?: boolean;
    id?: string;
    name?: string;
    sourceType?: 'state' | 'ical';
    stateId?: string;
    icsUrl?: string;
}

interface HeatingRuleConfig {
    enabled?: boolean;
    calendarId?: string;
    field?: 'all' | 'title' | 'description' | 'location' | 'raw';
    compare?: 'contains' | 'equals' | 'startsWith' | 'endsWith' | 'regex';
    pattern?: string;
    targetValue?: string | number | boolean;
    priority?: number;
}

interface HeatingAdapterConfig {
    pollInterval?: number;
    calendarSourceType?: 'ical' | 'state';
    calendarId?: string;
    calendarName?: string;
    calendarStateId?: string;
    calendarIcsUrl?: string;
    dryRun?: boolean;
    targetState?: string;
    writeAck?: boolean;
    setDefaultWhenNoMatch?: boolean;
    defaultMode?: string | number | boolean;
    preStartMinutes?: number;
    postEndMinutes?: number;
    calendars?: CalendarSourceConfig[];
    rules?: HeatingRuleConfig[];
}

interface WarmwaterNativeConfig {
    wwEnabled?: boolean;
    wwDryRun?: boolean;
    wwCalendarState?: string;
    wwFamilyIcsUrl?: string;
    wwIsgAddress?: string;
    wwIsgUser?: string;
    wwIsgPassword?: string;
    wwHolidayEnabled?: boolean;
    wwHolidayUrl?: string;
    wwHolidayTitles?: string;
    wwVacationTitle?: string;
    wwAbsentTitle?: string;
    wwWeekdays?: string;
    wwFriday?: string;
    wwWeekend?: string;
    wwAtHome?: string;
    unifiedEnabled?: boolean;
    unifiedDryRun?: boolean;
    unifiedRules?: unknown;
    unifiedDefaultMode?: string;
    unifiedReturnLead?: number;
    wwSummerEnabled?: boolean;
    wwTemperatureState?: string;
    wwSummerOn?: number;
    wwSummerOff?: number;
    wwTemperatureMaxAge?: number;
    wwSummerWeekdays?: string;
    wwSummerFriday?: string;
    wwSummerWeekend?: string;
}

interface CalendarEvent {
    calendarId: string;
    calendarName: string;
    title: string;
    description: string;
    location: string;
    start?: Date;
    end?: Date;
    raw: string;
}

interface MatchResult {
    rule: HeatingRuleConfig;
    event: CalendarEvent;
    mode: string | number | boolean;
}

class Heizungsmodi extends utils.Adapter {
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'heizungsmodi',
        });

        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        try {
            await this.ensureRuntimeObjects();
            await this.setStateAsync('info.connection', { val: true, ack: true });
            await this.setStateAsync('result.dryRun', { val: this.getConfig().dryRun, ack: true });

            // The adapter runs as a scheduled one-shot process. A manual trigger may
            // have been set while it was stopped, so acknowledge it at startup.
            // Every startup evaluates the calendar anyway.
            const pendingForce = await this.getStateAsync('control.forceEvaluation');
            if (pendingForce?.val === true) {
                await this.setStateAsync('control.forceEvaluation', { val: false, ack: true });
            }
            await this.evaluateAll(pendingForce?.val === true ? 'manual-pending' : 'scheduled-start');
        } finally {
            await this.finishScheduledRun();
        }
    }

    private async onUnload(callback: () => void): Promise<void> {
        try {
            await this.setStateAsync('info.connection', { val: false, ack: true });
        } finally {
            callback();
        }
    }

    private async finishScheduledRun(): Promise<void> {
        await this.setStateAsync('info.connection', { val: false, ack: true });
        this.log.debug('Scheduled evaluation finished. Stopping adapter until next cron start.');

        const adapterWithTerminate = this as unknown as {
            terminate?: (reason: string, exitCode?: number) => void;
        };

        if (typeof adapterWithTerminate.terminate === 'function') {
            adapterWithTerminate.terminate('Scheduled evaluation finished', 0);
            return;
        }

        setTimeout(() => process.exit(0), 250);
    }

    private async onStateChange(id: string, state: { val: unknown; ack: boolean } | null | undefined): Promise<void> {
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
            .map(source => source.stateId as string);

        if (!(this.config as WarmwaterNativeConfig).unifiedEnabled && sourceStateIds.includes(id)) {
            await this.evaluateHeatingMode(`state-change:${id}`);
        }
    }

    private async evaluateAll(trigger: string): Promise<void> {
        this.familyEventsCache = undefined;
        this.shareFamilyEvents = true;
        try {
            try { await this.evaluateShutters(); } catch(error) { this.log.warn('Shuttercontrol evaluation failed: ' + this.errorToString(error)); }
            if ((this.config as WarmwaterNativeConfig).unifiedEnabled === true) {
                await this.evaluateWarmwater(true, trigger);
            } else {
                await this.evaluateHeatingMode(trigger);
                await this.evaluateWarmwater();
            }
        } finally {
            this.shareFamilyEvents = false;
            this.familyEventsCache = undefined;
        }
    }

    private async evaluateShutters(): Promise<void> {
        const native = this.config as WarmwaterNativeConfig & HeatingAdapterConfig & ShutterConfig;
        const labels:Record<string,string> = {tomorrow:'Tomorrow preview (JSON)',nextUpdate:'Next scheduled evaluation (informational)',status:'Status',lastError:'Last error',lastEvaluation:'Last evaluation',desired:'Desired times (JSON)',backup:'Internal temporary configuration backup',manualDate:'Manual override date (YYYY-MM-DD)',manualLiving:'Manual living opening time (HH:MM)',manualSleep:'Manual sleeping opening time (HH:MM)',manualChildren:'Manual children opening time (HH:MM)'};
        for (const [id,label] of Object.entries(labels)) {
            await this.setObjectNotExistsAsync('shutters.'+id,{type:'state',common:{name:label,type:'string',role:'text',read:true,write:id.startsWith('manual'),def:''},native:{}});
        }
        const set = async (id:string,value:string):Promise<void>=>{await this.setStateChangedAsync('shutters.'+id,{val:value,ack:true});};
        const get = async (id:string):Promise<string>=>String((await this.getStateAsync('shutters.'+id))?.val??'');
        try {
            const now=new Date(),today=dayKey(now);
            await set('lastEvaluation',now.toISOString());await set('lastError','');
            const backup=await get('backup');
            if(native.shuttersEnabled!==true && !backup){await set('status','disabled');return;}
            const instance=native.shuttersInstance?.trim()||'shuttercontrol.0';
            if(!/^shuttercontrol\.\d+$/.test(instance))throw Error('Select a Shuttercontrol instance (shuttercontrol.N)');
            const id='system.adapter.'+instance;
            const journal=validateJournal(backup,instance);
            const obj=await this.getForeignObjectAsync(id);
            if(!obj||obj.type!=='instance'||!obj.native||obj.common.enabled!==true)throw Error('Shuttercontrol instance not running/enabled or not readable');
            if(!String(obj.common.version??'').startsWith('3.0.'))throw Error('Shuttercontrol 3.0.x required; revalidate time fields before another version');
            const scNative=obj.native as Record<string,unknown>;
            const current=readFields(scNative);
            let desired:Times={};let calendarError='';
            const tomorrow=shiftDay(today,1);
            const manualDate=await get('manualDate');
            const manual:Times={Living:await get('manualLiving'),Sleep:await get('manualSleep'),Children:await get('manualChildren')};
            const lead=native.unifiedEnabled===true?returnLead(native.unifiedReturnLead):0;
            let tomorrowTimes:Times={};
            let tomorrowAvailable=false;
            if(native.shuttersEnabled===true){
                try {
                    const events=await this.readFamilyEvents(native,today,lead);
                    desired=requestedTimes(events,today,native,manualDate,manual);
                } catch {calendarError='Family calendar unavailable; calendar exceptions not changed';}
                try {
                    const futureEvents=await this.readFamilyEvents(native,tomorrow,lead);
                    tomorrowTimes=requestedTimes(futureEvents,tomorrow,native,manualDate,manual);
                    tomorrowAvailable=true;
                } catch(error) {
                    await set('tomorrow',JSON.stringify({date:tomorrow,status:'calendar-unavailable',error:this.errorToString(error)}));
                }
            }
            if(tomorrowAvailable) await set('tomorrow',JSON.stringify({date:tomorrow,status:'ready',requested:tomorrowTimes}));
            // The adapter runs on a cron schedule. This is informational, not a timer.
            await set('nextUpdate','Next configured adapter cron execution; refresh manually via control.forceEvaluation');
            const holiday=await this.getForeignStateAsync(instance+'.control.Holiday');
            if(typeof holiday?.val!=='boolean'||(holiday.q??0)!==0)throw Error('Shuttercontrol holiday state unavailable');
            // Prepare the next day only after all permitted opening windows have elapsed.
            // If tomorrow's calendar is unavailable, do not erase an already prepared delay.
            const prepareTomorrow=clockMinutes(now)>=840 && tomorrowAvailable && !calendarError && native.shuttersEnabled===true;
            const targetDay=prepareTomorrow?tomorrow:today;
            const targetTimes=prepareTomorrow?tomorrowTimes:desired;
            const plan=makePlan(instance,targetDay,prepareTomorrow?0:clockMinutes(now),current,targetTimes,journal,
                prepareTomorrow?false:holiday.val,scNative.satIsWeek===true,native.shuttersEnabled!==true);
            await set('desired',JSON.stringify({date:targetDay,requested:targetTimes,effective:plan.effective,skipped:plan.skipped,preparedForTomorrow:prepareTomorrow}));
            if(calendarError) await set('lastError',calendarError);
            const dry=native.dryRun!==false||native.shuttersDryRun!==false;
            const keys=Object.keys(plan.patch);
            if(dry){await set('status',`DRY-RUN: ${keys.length} time fields would change${calendarError?' (calendar unavailable)':''}`);return;}
            if(keys.length){
                // Never restart/reconfigure Shuttercontrol during a known safety alarm (or when an alarm state is unknown).
                for(const key of ['alarmFrost','alarmFire','alarmRain','alarmWind1','alarmWind2']){
                    const stateId=scNative[key]; if(typeof stateId!=='string'||!stateId.trim())continue;
                    const state=await this.getForeignStateAsync(stateId);
                    if(!state||state.val!==false||state.ack!==true||(state.q??0)!==0)throw Error('Shuttercontrol alarm active or unavailable: '+key+'; time settings unchanged');
                }
                const protectedKeys=[...(obj.protectedNative??[]),...(obj.encryptedNative??[])];
                if(keys.some(k=>protectedKeys.includes(k)))throw Error('Protected time field; configuration unchanged');
                // Write only the specific scalar time fields. Never replace the complete instance object.
                const latest=await this.getForeignObjectAsync(id);
                if(!latest||Object.keys(current).some(k=>latest.native[k]!==current[k]))throw Error('Shuttercontrol settings changed during evaluation; retry');
                if(dayKey(new Date())!==today)throw Error('Date changed during evaluation; retry');
                const serialized=JSON.stringify(plan.next);
                await set('backup',serialized);
                if(await get('backup')!==serialized)throw Error('Could not persist shutter time backup');
                await this.extendForeignObjectAsync(id,{native:plan.patch});
                const check=await this.getForeignObjectAsync(id);
                if(!check||keys.some(k=>check.native[k]!==plan.patch[k]))throw Error('Shuttercontrol configuration read-back differs; backup retained');
            }
            await set('backup',plan.final?JSON.stringify(plan.final):'');
            await set('status',`${keys.length?'Time settings updated and verified':'No time settings changed'}${plan.skipped.length?'; too late: '+plan.skipped.join(', '):''}${calendarError?'; calendar unavailable':''}`);
        } catch(error) {
            const message=this.errorToString(error);
            await set('lastError',message);await set('status','error; see lastError');
            this.log.warn('Shuttercontrol special times: '+message);
        }
    }

    private getConfig(): Required<HeatingAdapterConfig> {
        const native = this.config as HeatingAdapterConfig;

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

    private getCalendarSources(native: HeatingAdapterConfig): CalendarSourceConfig[] {
        const additionalCalendars = Array.isArray(native.calendars)
            ? native.calendars.filter(source => source && (this.toStringSafe(source.id).trim() || this.toStringSafe(source.icsUrl).trim() || this.toStringSafe(source.stateId).trim()))
            : [];

        const id = this.toStringSafe(native.calendarId).trim();
        if (!id) {
            return additionalCalendars;
        }

        const sourceType = native.calendarSourceType === 'state' ? 'state' : 'ical';
        const primaryCalendar: CalendarSourceConfig = {
            enabled: true,
            id,
            name: this.toStringSafe(native.calendarName).trim() || id,
            sourceType,
            stateId: this.toStringSafe(native.calendarStateId).trim(),
            icsUrl: this.toStringSafe(native.calendarIcsUrl).trim(),
        };

        return [primaryCalendar, ...additionalCalendars];
    }

    private async ensureRuntimeObjects(): Promise<void> {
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

    private async setWarmwaterResult(name: string, value: string): Promise<void> {
        await this.setStateChangedAsync('warmwater.' + name, { val: value, ack: true });
    }

    private async ensureWarmwaterObjects(): Promise<void> {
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

    private async getSeason(native: WarmwaterNativeConfig, now: Date): Promise<Season> {
        const previous = await this.getStateAsync('warmwater.season');
        const last: Season = previous?.val === 'summer' ? 'summer' : 'winter';
        let season: Season = 'winter';
        if (native.wwSummerEnabled === true) {
            const on = native.wwSummerOn ?? 20, off = native.wwSummerOff ?? 18;
            const maxAge = native.wwTemperatureMaxAge ?? 120;
            if (!Number.isFinite(maxAge) || maxAge <= 0) throw new Error('Invalid outdoor temperature maximum age');
            const id = this.toStringSafe(native.wwTemperatureState).trim();
            let temperature: number | undefined;
            try {
                temperature = validTemperature(id ? await this.getForeignStateAsync(id) : undefined, now.getTime(), maxAge);
            } catch { /* Missing/unavailable sensor: retain persisted season. */ }
            // Validate thresholds even when the sensor is unavailable.
            season = chooseSeason(last, temperature, on, off);
            if (temperature === undefined) {
                await this.setWarmwaterResult('temperatureStatus', 'unavailable; retaining ' + last);
            } else {
                await this.setWarmwaterResult('outdoorTemperature', String(temperature));
                await this.setWarmwaterResult('temperatureStatus', 'valid');
            }
        } else {
            await this.setWarmwaterResult('temperatureStatus', 'disabled');
        }
        if (previous?.val !== season) {
            await this.setWarmwaterResult('season', season);
            await this.setWarmwaterResult('seasonLastChange', now.toISOString());
        }
        return season;
    }

    private async readFamilyState(native:WarmwaterNativeConfig,today:string):Promise<unknown> {
        const id = this.toStringSafe(native.wwCalendarState).trim();
        if (!/^calendar\.0\..+\.events$/.test(id)) throw new Error('Select the family calendar iCal URL or calendar.0 events state for today');
        const state = await this.getForeignStateAsync(id);
        if (!state || !state.ack || (state.q ?? 0) !== 0 || state.val == null) throw new Error('Today’s calendar data is unavailable or invalid; ISG unchanged');
        const dateState = await this.getForeignStateAsync(id.replace(/\.events$/, '.date'));
        const reportedDate = dateState && dateState.ack && (dateState.q ?? 0) === 0 ? dateStateKey(dateState.val) : undefined;
        if (reportedDate ? reportedDate !== today : (!/\.(?:1|today)\.events$/i.test(id) || dayKey(new Date(state.ts)) !== today)) {
            throw new Error('Calendar state does not identify today; ISG unchanged');
        }
        return state.val;
    }

    private async readFamilyTitles(native:WarmwaterNativeConfig,today:string):Promise<string[]> {
        const url=this.toStringSafe(native.wwFamilyIcsUrl).trim();
        return url?fetchFamilyTitles(url,today):eventTitles(await this.readFamilyState(native,today));
    }

    private shareFamilyEvents = false;
    private familyEventsCache?: {key:string; value:Promise<FamilyEvent[]>};
    private async readFamilyEvents(native:WarmwaterNativeConfig,today:string,lead:number):Promise<FamilyEvent[]> {
        const key=today+':'+lead;
        if(this.shareFamilyEvents && this.familyEventsCache?.key===key)return this.familyEventsCache.value;
        const url=this.toStringSafe(native.wwFamilyIcsUrl).trim();
        const value=url?fetchFamilyEvents(url,today,lead):this.readFamilyState(native,today).then(raw=>familyEventsFromState(raw,today));
        if(this.shareFamilyEvents)this.familyEventsCache={key,value};
        return value;
    }

    private async isHoliday(native: WarmwaterNativeConfig, today: string, holidayTitles: string): Promise<boolean> {
        const url = native.wwHolidayUrl?.trim() || DEFAULT_HOLIDAY_URL;
        const signature = createHash('sha256').update(url + '\n' + holidayTitles).digest('hex');
        const previous = await this.getStateAsync('warmwater.holidayCache');
        if (typeof previous?.val === 'string') {
            try {
                const cache = JSON.parse(previous.val) as { date?: string; signature?: string; holiday?: boolean };
                if (cache.date === today && cache.signature === signature && typeof cache.holiday === 'boolean') return cache.holiday;
            } catch { /* Invalid cache is replaced by a fresh download. */ }
        }
        const holiday = await fetchHoliday(url, today, holidayTitles);
        await this.setWarmwaterResult('holidayCache', JSON.stringify({ date: today, signature, holiday }));
        return holiday;
    }

    private async evaluateWarmwater(unified = false, trigger = 'scheduled-start'): Promise<void> {
        const native = this.config as WarmwaterNativeConfig & HeatingAdapterConfig;
        await this.ensureWarmwaterObjects();
        if (native.wwEnabled !== true && !unified) {
            await this.setWarmwaterResult('status', 'disabled');
            return;
        }
        let sharedDecisionReady = false;
        try {
            const now = new Date();
            const today = dayKey(now);
            const dryRun = native.dryRun !== false || (native.wwEnabled === true && native.wwDryRun !== false) || (unified && native.unifiedDryRun !== false);
            const config: WarmwaterConfig = {
                weekdays: native.wwWeekdays ?? DEFAULT_PROGRAM.weekdays,
                friday: native.wwFriday ?? DEFAULT_PROGRAM.friday,
                weekend: native.wwWeekend ?? DEFAULT_PROGRAM.weekend,
                atHome: native.wwAtHome ?? DEFAULT_PROGRAM.atHome,
                vacationTitle: native.wwVacationTitle ?? DEFAULT_PROGRAM.vacationTitle,
                absentTitle: native.wwAbsentTitle ?? DEFAULT_PROGRAM.absentTitle,
                holidayTitles: native.wwHolidayTitles ?? DEFAULT_PROGRAM.holidayTitles,
            };
            await this.setWarmwaterResult('lastEvaluation', now.toISOString());
            await this.setWarmwaterResult('lastError', '');
            if (unified) {
                await this.setStateChangedAsync('result.dryRun', {val:dryRun,ack:true});
                await this.setStateChangedAsync('result.lastEvaluation', {val:now.getTime(),ack:true});
                await this.setStateChangedAsync('result.lastError', {val:'',ack:true});
            }
            let reason: string;
            let desired: ReturnType<typeof buildProgram> | undefined;
            let season: Season = 'winter';
            if (native.wwEnabled === true) {
                season = await this.getSeason(native, now);
                if (season === 'summer') {
                    config.weekdays = native.wwSummerWeekdays ?? '16:00-22:00';
                    config.friday = native.wwSummerFriday ?? '16:00-22:00';
                    config.weekend = native.wwSummerWeekend ?? '16:00-22:00';
                }
            }
            if (unified) {
                const rules = normalizeUnifiedRules(native.unifiedRules);
                const lead=returnLead(native.unifiedReturnLead);
                const events=await this.readFamilyEvents(native,today,lead);
                const timeline=prepareTimeline(events,today,rules,lead);
                const holiday = native.wwHolidayEnabled !== false && timelineHolidayCanChange(timeline)
                    ? await this.isHoliday(native, today, config.holidayTitles) : false;
                const defaultMode=String(native.unifiedDefaultMode ?? '11');
                if (!MODES.includes(defaultMode)) throw new Error('Invalid default heating mode in shared rules');
                const decisionTime=new Date();
                if (dayKey(decisionTime)!==today) throw new Error('Date changed during evaluation; retry next run');
                const decision=timelineDecision(timeline,decisionTime.getTime(),holiday,defaultMode);
                const {mode,profile}=decision;
                reason=decision.reason;
                await this.setWarmwaterResult('profile', profile);
                await this.setStateChangedAsync('result.activeRule', {val:decision.ruleName,ack:true});
                await this.setStateChangedAsync('result.matchedEvent', {val:decision.title,ack:true});
                await this.setStateChangedAsync('result.currentMode', {val:mode,ack:true});
                sharedDecisionReady = true;
                // Both actions use the same validated calendar decision. A device failure
                // on one output must not prevent the other (e.g. return to AUTOMATIK).
                try {
                    const heating = this.getConfig();
                    heating.dryRun = dryRun;
                    if (mode === 'unchanged') {
                        await this.setStateChangedAsync('result.lastWrite', {val:'Heating mode unchanged by shared rule',ack:true});
                    } else if (!heating.targetState) {
                        throw new Error('Configure the heating operating mode state');
                    } else {
                        await this.writeHeatingMode(heating.targetState, mode, heating, trigger);
                    }
                } catch (error) {
                    const message = this.errorToString(error);
                    this.log.error('Shared heating mode: ' + message);
                    await this.setStateChangedAsync('result.lastError', {val:message,ack:true});
                }
                // A valid calendar may produce more than three hot-water intervals.
                // Still restore the correct heating mode; do not write an approximate
                // ISG program that could enable comfort during an absence.
                if (native.wwEnabled === true) {
                    try {
                        desired=timelineProgram(now,timeline,holiday,defaultMode,config);
                    } catch(error) {
                        await this.setWarmwaterResult('desiredProgram','');
                        await this.setWarmwaterResult('reason',reason);
                        throw error;
                    }
                }
            } else {
                const titles=await this.readFamilyTitles(native,today);
                let legacyReason = classifyDay(titles, false, config);
                if (legacyReason === 'normal' && native.wwHolidayEnabled !== false) {
                    legacyReason = classifyDay(titles, await this.isHoliday(native,today,config.holidayTitles),config);
                }
                reason = legacyReason;
                desired = buildProgram(now, legacyReason, config);
                await this.setWarmwaterResult('profile', legacyReason === 'holiday' || legacyReason === 'vacation-home' ? 'home' : 'standard');
            }
            await this.setWarmwaterResult('reason', reason);
            if (!desired) {
                await this.setWarmwaterResult('status', 'disabled');
                return;
            }
            await this.setWarmwaterResult('desiredProgram', JSON.stringify(desired));
            const address = this.toStringSafe(native.wwIsgAddress).trim();
            if (!address) throw new Error('Configure the ISG base URL');
            const client = new IsgProgramClient(address, native.wwIsgUser ?? '', native.wwIsgPassword ?? '');
            const current = await client.read();
            await this.setWarmwaterResult('currentProgram', JSON.stringify(current));
            if (sameProgram(current, desired)) {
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
                if (stored?.val !== serialized) throw new Error('Could not store original program; ISG unchanged');
            }
            if (dayKey(new Date()) !== today) throw new Error('Date changed during evaluation; retry next run');
            await client.write(desired);
            await this.setWarmwaterResult('currentProgram', JSON.stringify(desired));
            await this.setWarmwaterResult('status', 'updated and verified');
            this.log.info('Hot-water program updated and verified: ' + reason);
        } catch (error) {
            const message = this.errorToString(error);
            this.log.error('Hot-water program: ' + message);
            await this.setWarmwaterResult('lastError', message);
            await this.setWarmwaterResult('status', 'error');
            if (unified && !sharedDecisionReady) {
                await this.setStateChangedAsync('result.lastError', {val:message,ack:true});
            }
        }
    }

    private async evaluateHeatingMode(trigger: string): Promise<void> {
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

            const eventsByCalendar = new Map<string, CalendarEvent[]>();
            for (const calendar of calendars.values()) {
                if (!this.isCalendarUsed(calendar.id as string, rules)) {
                    continue;
                }
                const events = await this.loadCalendarEvents(calendar, config, now);
                eventsByCalendar.set(calendar.id as string, events);
                this.log.debug(`Loaded ${events.length} active event(s) from calendar ${(calendar.name || calendar.id) as string}`);
            }

            const match = this.findMatch(rules, eventsByCalendar);
            let modeToWrite: string | number | boolean | undefined;
            let activeRule = '';
            let matchedEvent = '';

            if (match) {
                modeToWrite = match.mode;
                activeRule = this.describeRule(match.rule);
                matchedEvent = this.describeEvent(match.event);
            } else if (config.setDefaultWhenNoMatch) {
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
        } catch (error) {
            const message = this.errorToString(error);
            this.log.error(`Evaluation failed: ${message}`);
            await this.setStateChangedAsync('result.lastError', { val: message, ack: true });
        }
    }

    private normalizeCalendars(calendars: CalendarSourceConfig[]): Map<string, CalendarSourceConfig> {
        const normalized = new Map<string, CalendarSourceConfig>();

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

    private normalizeRules(rules: HeatingRuleConfig[]): HeatingRuleConfig[] {
        return rules
            .filter(rule => rule.enabled !== false)
            .filter(rule => this.toStringSafe(rule.calendarId).trim() && this.toStringSafe(rule.pattern).trim())
            .sort((left, right) => this.toNumber(right.priority, 0) - this.toNumber(left.priority, 0));
    }

    private isCalendarUsed(calendarId: string, rules: HeatingRuleConfig[]): boolean {
        return rules.some(rule => this.toStringSafe(rule.calendarId).trim() === calendarId);
    }

    private async loadCalendarEvents(calendar: CalendarSourceConfig, config: Required<HeatingAdapterConfig>, now: Date): Promise<CalendarEvent[]> {
        if (calendar.sourceType === 'ical') {
            return this.loadIcalEvents(calendar, config, now);
        }

        return this.loadStateEvents(calendar, config, now);
    }

    private async loadStateEvents(calendar: CalendarSourceConfig, config: Required<HeatingAdapterConfig>, now: Date): Promise<CalendarEvent[]> {
        const stateId = this.toStringSafe(calendar.stateId).trim();
        if (!stateId) {
            this.log.warn(`Calendar ${calendar.id as string} is configured as state source but no stateId was set`);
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

    private async loadIcalEvents(calendar: CalendarSourceConfig, config: Required<HeatingAdapterConfig>, now: Date): Promise<CalendarEvent[]> {
        const url = this.toStringSafe(calendar.icsUrl).trim();
        if (!url) {
            this.log.warn(`Calendar ${calendar.id as string} is configured as iCal source but no URL was set`);
            return [];
        }

        const ical = require('node-ical') as {
            async: {
                fromURL: (url: string) => Promise<Record<string, unknown>>;
            };
        };

        const parsedCalendar = await ical.async.fromURL(url);
        const windowStart = new Date(now.getTime() - config.postEndMinutes * 60_000 - 60 * 60_000);
        const windowEnd = new Date(now.getTime() + Math.max(config.preStartMinutes, config.pollInterval / 60, 60) * 60_000 + 24 * 60 * 60_000);
        const events: CalendarEvent[] = [];

        for (const value of Object.values(parsedCalendar)) {
            const record = value as Record<string, unknown>;
            if (record.type !== 'VEVENT') {
                continue;
            }

            events.push(...this.expandIcalEvent(record, calendar, windowStart, windowEnd));
        }

        return events.filter(event => this.isEventRelevantNow(event, config, now));
    }

    private expandIcalEvent(record: Record<string, unknown>, calendar: CalendarSourceConfig, windowStart: Date, windowEnd: Date): CalendarEvent[] {
        const base = this.createEventFromObject(record, calendar);
        const rrule = record.rrule as { between?: (from: Date, to: Date, inc: boolean) => Date[] } | undefined;

        if (!rrule || typeof rrule.between !== 'function' || !base.start || !base.end) {
            return [base];
        }

        const duration = base.end.getTime() - base.start.getTime();
        const occurrences = rrule.between(windowStart, windowEnd, true);
        const exDates = this.getIcalExceptionDates(record);
        const expanded: CalendarEvent[] = [];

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

        const recurrences = record.recurrences as Record<string, Record<string, unknown>> | undefined;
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

    private getIcalExceptionDates(record: Record<string, unknown>): Set<string> {
        const result = new Set<string>();
        const exdate = record.exdate;

        if (!exdate || typeof exdate !== 'object') {
            return result;
        }

        for (const value of Object.values(exdate as Record<string, unknown>)) {
            const date = this.toDate(value);
            if (date) {
                result.add(this.dateKey(date));
            }
        }

        return result;
    }

    private extractEventsFromUnknown(value: unknown, calendar: CalendarSourceConfig): CalendarEvent[] {
        if (Array.isArray(value)) {
            return value.map(item => this.createEventFromObject(item, calendar));
        }

        if (value && typeof value === 'object') {
            const objectValue = value as Record<string, unknown>;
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
                calendarId: calendar.id as string,
                calendarName: this.toStringSafe(calendar.name) || (calendar.id as string),
                title: text,
                description: '',
                location: '',
                raw: text,
            },
        ];
    }

    private createEventFromObject(value: unknown, calendar: CalendarSourceConfig): CalendarEvent {
        if (!value || typeof value !== 'object') {
            const text = this.stripHtml(this.toStringSafe(value));
            return {
                calendarId: calendar.id as string,
                calendarName: this.toStringSafe(calendar.name) || (calendar.id as string),
                title: text,
                description: '',
                location: '',
                raw: text,
            };
        }

        const record = value as Record<string, unknown>;
        const title = this.firstString(record, ['summary', 'title', 'subject', 'name', 'event', 'text']);
        const description = this.firstString(record, ['description', 'desc', 'body', 'comment', 'message']);
        const location = this.firstString(record, ['location', 'place', 'where']);
        const start = this.firstDate(record, ['start', 'startDate', 'dateStart', 'begin', 'from', 'dtstart']);
        const end = this.firstDate(record, ['end', 'endDate', 'dateEnd', 'finish', 'to', 'dtend']);

        return {
            calendarId: calendar.id as string,
            calendarName: this.toStringSafe(calendar.name) || (calendar.id as string),
            title: this.stripHtml(title),
            description: this.stripHtml(description),
            location: this.stripHtml(location),
            start,
            end,
            raw: this.safeJsonStringify(record),
        };
    }

    private isEventRelevantNow(event: CalendarEvent, config: Required<HeatingAdapterConfig>, now: Date): boolean {
        const startWithBuffer = event.start ? new Date(event.start.getTime() - config.preStartMinutes * 60_000) : undefined;
        const endWithBuffer = event.end ? new Date(event.end.getTime() + config.postEndMinutes * 60_000) : undefined;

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

    private findMatch(rules: HeatingRuleConfig[], eventsByCalendar: Map<string, CalendarEvent[]>): MatchResult | undefined {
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

    private eventMatchesRule(event: CalendarEvent, rule: HeatingRuleConfig): boolean {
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
                } catch (error) {
                    this.log.warn(`Invalid RegEx "${pattern}": ${this.errorToString(error)}`);
                    return false;
                }
            case 'contains':
            default:
                return text.toLocaleLowerCase().includes(pattern.toLocaleLowerCase());
        }
    }

    private getEventText(event: CalendarEvent, field: HeatingRuleConfig['field']): string {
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

    private async writeHeatingMode(
        targetStateId: string,
        requestedValue: string | number | boolean,
        config: Required<HeatingAdapterConfig>,
        trigger: string,
    ): Promise<void> {
        const targetObject = await this.getForeignObjectAsync(targetStateId);
        if (!targetObject || targetObject.type !== 'state') {
            const message = `Target state ${targetStateId} does not exist or is not a state.`;
            this.log.warn(message);
            await this.setStateChangedAsync('result.lastWrite', { val: message, ack: true });
            return;
        }

        const convertedValue = this.convertToTargetType(requestedValue, targetObject.common as Record<string, unknown>);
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

        await this.setForeignStateAsync(targetStateId, { val: convertedValue as string | number | boolean, ack: config.writeAck });
        this.log.info(lastWriteText);
        await this.setStateChangedAsync('result.lastWrite', { val: lastWriteText, ack: true });
    }

    private convertToTargetType(value: string | number | boolean, common: Record<string, unknown>): string | number | boolean {
        const targetType = this.toStringSafe(common.type);
        const states = common.states;
        const original = String(value).trim();

        if (states && typeof states === 'object') {
            const stateMap = states as Record<string, unknown>;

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

    private convertPrimitive(value: string | number | boolean, targetType: string): string | number | boolean {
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

    private parsePossibleJson(value: unknown): unknown {
        if (typeof value !== 'string') {
            return value;
        }

        const trimmed = value.trim();
        if (!trimmed) {
            return '';
        }

        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
            try {
                return JSON.parse(trimmed) as unknown;
            } catch {
                return value;
            }
        }

        return value;
    }

    private firstString(record: Record<string, unknown>, keys: string[]): string {
        for (const key of keys) {
            const value = record[key];
            if (value !== undefined && value !== null && value !== '') {
                return this.toStringSafe(value);
            }
        }
        return '';
    }

    private firstDate(record: Record<string, unknown>, keys: string[]): Date | undefined {
        for (const key of keys) {
            const date = this.toDate(record[key]);
            if (date) {
                return date;
            }
        }
        return undefined;
    }

    private toDate(value: unknown): Date | undefined {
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
            const record = value as Record<string, unknown>;
            for (const key of ['dateTime', 'date', 'value']) {
                const date = this.toDate(record[key]);
                if (date) {
                    return date;
                }
            }
        }

        return undefined;
    }

    private toNumber(value: unknown, fallback: number): number {
        const number = typeof value === 'number' ? value : Number(value);
        return Number.isFinite(number) ? number : fallback;
    }

    private toStringSafe(value: unknown): string {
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

    private stripHtml(value: string): string {
        return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
    }

    private safeJsonStringify(value: unknown): string {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }

    private describeRule(rule: HeatingRuleConfig): string {
        return `${this.toStringSafe(rule.calendarId)}:${rule.field ?? 'all'} ${rule.compare ?? 'contains'} ${this.toStringSafe(rule.pattern)} => ${this.toStringSafe(rule.targetValue)}`;
    }

    private describeEvent(event: CalendarEvent): string {
        const start = event.start ? event.start.toISOString() : 'no-start';
        const end = event.end ? event.end.toISOString() : 'no-end';
        return `${event.calendarName}: ${event.title || event.description || event.location || 'event'} (${start} - ${end})`;
    }

    private dateKey(date: Date): string {
        return date.toISOString().slice(0, 19);
    }

    private errorToString(error: unknown): string {
        if (error instanceof Error) {
            return error.message;
        }
        return String(error);
    }
}

if (require.main !== module) {
    module.exports = (options: Partial<utils.AdapterOptions> | undefined): Heizungsmodi => new Heizungsmodi(options ?? {});
} else {
    void new Heizungsmodi();
}
