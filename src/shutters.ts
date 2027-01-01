import { berlinMidnight, shiftDay } from './warmwater';
import type { FamilyEvent } from './warmwater';
/** Calendar exceptions for the three Shuttercontrol timer groups, not actuator commands. */

export const GROUPS = ['Living','Sleep','Children'] as const;
export type Group = typeof GROUPS[number];
export type Times = Partial<Record<Group,string>>;
export type Fields = Record<string,string>;
export interface ShutterConfig {
    shuttersEnabled?: boolean;
    shuttersDryRun?: boolean;
    shuttersInstance?: string;
    shuttersRules?: unknown;
    shuttersNewYear?: boolean;
    shuttersNewYearTime?: string;
}
export interface JournalEntry { original:string; applied:string; previous?:string }
export interface Journal { instance:string; day:string; fields:Record<string,JournalEntry> }
export const DEFAULT_SHUTTER_RULES = [
    { enabled:true, titles:'Ausschlafen', weekdaysOnly:false, living:'12:00', sleep:'12:00', children:'12:00' },
    { enabled:false, titles:'Kind 1 krank;Kind 2 krank', weekdaysOnly:true, living:'', sleep:'', children:'10:00' },
    { enabled:false, titles:'Elternteil 1 krank;Elternteil 2 krank', weekdaysOnly:true, living:'', sleep:'10:00', children:'' },
];
const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('de-DE');
export function validTime(v:unknown, optional=false):string {
    if(optional && (v===undefined || v==='')) return '';
    if(typeof v!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw Error('Invalid shutter time (HH:MM)');
    return v;
}
export function timeMinutes(s:string):number { return Number(s.slice(0,2))*60+Number(s.slice(3)); }
export function clockMinutes(date:Date):number {
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
    return Number(parts.hour)*60+Number(parts.minute);
}
function weekday(day:string):number { return new Date(day+'T12:00:00Z').getUTCDay(); }
function later(a:string,b:string):string {return a>b?a:b;}
export function requestedTimes(events:FamilyEvent[], day:string, cfg:ShutterConfig, manualDate:string, manual:Times):Times {
    const result:Times={};
    const set=(group:Group,value:unknown)=>{
        const v=validTime(value,true); if(!v)return;
        if(timeMinutes(v)<360||timeMinutes(v)>840) throw Error('Special shutter times must be 06:00–14:00');
        result[group]=later(result[group]??'',v);
    };
    const start=berlinMidnight(day),end=berlinMidnight(shiftDay(day,1));
    // All-day/multi-day entries and timed entries overlapping the morning.
    const titles=events.filter(e=>e.end>start && e.start<end && (e.start<=start||clockMinutes(new Date(e.start))<600)).map(e=>normalize(e.title));
    const rules=cfg.shuttersRules===undefined?DEFAULT_SHUTTER_RULES:cfg.shuttersRules;
    if(!Array.isArray(rules))throw Error('Invalid shutter rules table');
    for(const rule of rules){
        if(!rule||typeof rule!=='object')throw Error('Invalid shutter rule');
        if(rule.enabled===false)continue;
        if(typeof rule.titles!=='string'||!rule.titles.trim())throw Error('Shutter rule requires calendar titles');
        if(rule.weekdaysOnly===true && [0,6].includes(weekday(day)))continue;
        const names=rule.titles.split(';').map(normalize).filter(Boolean);
        if(!names.some((name:string)=>titles.includes(name)))continue;
        set('Living',rule.living);set('Sleep',rule.sleep);set('Children',rule.children);
    }
    if(cfg.shuttersNewYear===true && day.slice(5)==='01-01')for(const g of GROUPS)set(g,cfg.shuttersNewYearTime??'12:00');
    if(manualDate && shiftDay(manualDate,0)!==manualDate)throw Error('Invalid manual shutter date');
    if(manualDate===day)for(const g of GROUPS)set(g,manual[g]);
    return result;
}
export function fieldKeys(group:Group):string[] {return ['W','WE'].flatMap(p=>['Min','Max'].map(s=>`${p}_shutterUp${group}${s}`));}
const allowedKeys=new Set(GROUPS.flatMap(fieldKeys));
export function validateJournal(raw:unknown, instance:string):Journal|undefined {
    if(raw==null||raw==='')return undefined;
    if(typeof raw!=='string')throw Error('Invalid shutter backup');
    const j=JSON.parse(raw) as Journal;
    if(!j||j.instance!==instance||!/^\d{4}-\d{2}-\d{2}$/.test(j.day)||!j.fields||typeof j.fields!=='object'||Array.isArray(j.fields))throw Error('Invalid shutter backup or instance changed; restore previous instance first');
    for(const [k,e] of Object.entries(j.fields)){
        if(!allowedKeys.has(k)||!e||typeof e!=='object')throw Error('Invalid shutter backup entry');
        validTime(e.original);validTime(e.applied);if(e.previous!==undefined)validTime(e.previous);
    }
    return j;
}
export function readFields(native:Record<string,unknown>):Fields {
    const result:Fields={};
    for(const g of GROUPS){
        for(const key of fieldKeys(g))result[key]=validTime(native[key]);
        for(const p of ['W','WE'])if(result[`${p}_shutterUp${g}Min`]>result[`${p}_shutterUp${g}Max`])throw Error('Invalid Shuttercontrol time range');
    }
    return result;
}
export interface Plan { patch:Fields; next?:Journal; final?:Journal; skipped:Group[]; effective:Fields }
/** Write-ahead journal: store before the patch; accept only original/our last or pending values.
 * Never overwrite a value that was changed by another configuration writer. */
export function makePlan(instance:string, day:string, nowMinutes:number, current:Fields, desired:Times, old?:Journal, holiday=false, satIsWeek=false, restoreOnly=false):Plan {
    const base={...current},patch:Fields={},entries:Record<string,JournalEntry>={},retained:Record<string,JournalEntry>={},skipped:Group[]=[];
    for(const [key,e] of Object.entries(old?.fields??{})){
        if(![e.original,e.applied,e.previous].includes(current[key]))throw Error('Shuttercontrol configuration changed externally: '+key+'; manual verification required');
        base[key]=e.original;
    }
    const weekend=holiday||weekday(day)===0||(weekday(day)===6&&!satIsWeek);
    for(const g of GROUPS){
        const keys=fieldKeys(g);
        const effectiveMin=`${weekend?'WE':'W'}_shutterUp${g}Min`;
        const wasToday=old?.day===day && keys.some(k=>old?.fields[k] && old.fields[k].applied!==old.fields[k].original);
        // No new exception once the area's earliest regular/previously delayed time has passed.
        const canChange=nowMinutes<timeMinutes(wasToday ? (old!.fields[effectiveMin]?.applied??base[effectiveMin]) : base[effectiveMin]);
        let requested=desired[g]??'';
        if(!restoreOnly && requested && !canChange){
            if(!wasToday || requested>(old!.fields[effectiveMin]?.applied??base[effectiveMin]))skipped.push(g);
            requested='';
        }
        for(const k of keys){
            const previous=old?.fields[k];
            let value=base[k];
            if(!restoreOnly && requested)value=later(value,requested);
            // Once applied, don't shorten a delay later the same day. Restore on the next day.
            if(!restoreOnly&&wasToday&&previous&&nowMinutes>0)value=later(value,previous.applied);
            if(current[k]!==value)patch[k]=value;
            if(previous||value!==base[k])entries[k]={original:base[k],applied:value,previous:current[k]};
            if(value!==base[k])retained[k]={original:base[k],applied:value};
        }
    }
    for(const g of GROUPS)for(const p of ['W','WE'])if((patch[`${p}_shutterUp${g}Min`]??current[`${p}_shutterUp${g}Min`])>(patch[`${p}_shutterUp${g}Max`]??current[`${p}_shutterUp${g}Max`]))throw Error('Invalid planned shutter range');
    const journal=(fields:Record<string,JournalEntry>)=>Object.keys(fields).length?{instance,day,fields}:undefined;
    return {patch,next:journal(entries),final:journal(retained),skipped,effective:{...current,...patch}};
}
