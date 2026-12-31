const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('node:http');
const { DEFAULT_PROGRAM, parseWindows, eventTitles, dayKey, dateStateKey, classifyDay, buildProgram, parseIsgProgram, sameProgram, holidayFromIcs, familyTitlesFromIcs, fetchFamilyTitles, IsgProgramClient } = require('../build/warmwater.js');

const cfg = DEFAULT_PROGRAM;
const wed = new Date('2026-12-30T12:00:00+01:00');
const thu = new Date('2026-12-31T12:00:00+01:00');
const fri = new Date('2027-01-01T12:00:00+01:00');
const valuesFor = (p,d)=>p.slice(d*3,d*3+3).map(x=>x.value);

function fixture(program) {
    return 'WARMWASSERPROGRAMM\n' + Array.from({length:7},(_,d)=>{
        const slots=program.slice(d*3,d*3+3);
        const vals=slots.filter(x=>x.value!=='128;128').flatMap(x=>x.value.split(';')).join(',');
        return '<script>$( "#slider'+(300+3*d)+'" ).slider({min: 0,max: 96, values: ['+ vals +'], ids: '+JSON.stringify(slots.map(x=>x.name))+', puffer: ['+vals+'], defaultValue: 128});</script>';
    }).join('\n');
}
function ics(events) {
    return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Test//Calendar//EN', ...events.flatMap((e,i)=>['BEGIN:VEVENT','UID:test'+i,'DTSTAMP:20261101T100000Z','DTSTART;VALUE=DATE:'+e.date,'DTEND;VALUE=DATE:'+e.end,'SUMMARY:'+e.title,'END:VEVENT']), 'END:VCALENDAR',''].join('\r\n');
}

test('standard schedule and 15-minute encoding', ()=>{
    const p = buildProgram(wed,'normal',cfg);
    assert.equal(p.length,21);
    for(let d=0;d<4;d++) assert.deepEqual(valuesFor(p,d),['22;30','64;88','128;128']);
    assert.deepEqual(valuesFor(p,4),['22;30','52;88','128;128']);
    assert.deepEqual(valuesFor(p,5),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(p,6),valuesFor(p,5));
    assert.deepEqual(parseWindows('07:00-22:00'),['28;88','128;128','128;128']);
});
test('vacation at home overrides only today; next run restores previous weekday', ()=>{
    const p=buildProgram(wed,'vacation-home',cfg);
    assert.deepEqual(valuesFor(p,2),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(p,3),['22;30','64;88','128;128']);
    const next=buildProgram(thu,'vacation-home',cfg);
    assert.deepEqual(valuesFor(next,2),['22;30','64;88','128;128']);
    assert.deepEqual(valuesFor(next,3),['28;88','128;128','128;128']);
    assert(sameProgram(buildProgram(thu,'normal',cfg),buildProgram(wed,'normal',cfg)));
});
test('absence overrides vacation and holiday; holiday overrides Friday',()=>{
    assert.equal(classifyDay(['Urlaub','Urlaub abwesend'],true,cfg),'vacation-away');
    assert.equal(classifyDay(['Urlaub abwesend'],true,cfg),'vacation-away');
    assert.equal(classifyDay(['URLAUB'],false,cfg),'vacation-home');
    assert.equal(classifyDay([],true,cfg),'holiday');
    assert.equal(classifyDay([],false,cfg),'normal');
    assert.deepEqual(valuesFor(buildProgram(fri,'holiday',cfg),4),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(buildProgram(fri,'vacation-away',cfg),4),['22;30','52;88','128;128']);
});
test('reject invalid and overlapping time ranges',()=>{
    for(const input of ['', '08:07-22:00', '10:00-08:00', '07:00-12:00,11:00-22:00','25:00-26:00','07:00-12:00,12:00-22:00']) assert.throws(()=>parseWindows(input));
});
test('calendar titles and dates',()=>{
    assert.deepEqual(eventTitles('[{"summary":"Urlaub"},{"title":"Termin"}]'),['Urlaub','Termin']);
    assert.deepEqual(eventTitles('[]'),[]);
    assert.throws(()=>eventTitles('not JSON'));
    assert.throws(()=>eventTitles('{}'));
    assert.throws(()=>eventTitles('[{"unrecognized":true}]'));
    assert.equal(dayKey(new Date('2026-12-31T23:15:00Z')),'2027-01-01');
    assert.equal(dayKey(new Date('2027-06-30T22:15:00Z')),'2027-07-01');
    assert.equal(dateStateKey('01.01.2027'),'2027-01-01');
    assert.equal(dateStateKey('2027-01-01'),'2027-01-01');
});
test('public holiday feed matches only allowed names and Berlin dates',()=>{
    const feed=ics([{date:'20270101',end:'20270102',title:'Neujahr'},
        {date:'20270106',end:'20270107',title:'Heilige Drei Könige (Baden-Württemberg)'},
        {date:'20270308',end:'20270309',title:'Internationaler Frauentag'},
        {date:'20271031',end:'20271101',title:'Reformationstag'}]);
    assert.equal(holidayFromIcs(feed,'2027-01-01',cfg.holidayTitles),true);
    assert.equal(holidayFromIcs(feed,'2027-01-02',cfg.holidayTitles),false);
    assert.equal(holidayFromIcs(feed,'2027-01-06',cfg.holidayTitles),true);
    assert.equal(holidayFromIcs(feed,'2027-03-08',cfg.holidayTitles),false);
    assert.equal(holidayFromIcs(feed,'2027-10-31',cfg.holidayTitles),false);
    assert.throws(()=>holidayFromIcs('<html>error</html>','2027-01-01',cfg.holidayTitles));
});
test('family iCal detects only events overlapping the Berlin calendar day',()=>{
    const feed=ics([{date:'20261228',end:'20270102',title:'Urlaub'},
        {date:'20261229',end:'20261230',title:'Urlaub abwesend'},
        {date:'20270102',end:'20270103',title:'Urlaub abwesend'}]);
    assert.deepEqual(familyTitlesFromIcs(feed,'2026-12-30'),['Urlaub']);
    assert.equal(classifyDay(familyTitlesFromIcs(feed,'2026-12-29'),true,cfg),'vacation-away');
    assert.equal(classifyDay(familyTitlesFromIcs(feed,'2027-01-02'),true,cfg),'vacation-away');
    assert.deepEqual(familyTitlesFromIcs(feed,'2027-01-03'),[]);
    assert.deepEqual(familyTitlesFromIcs(ics([]),'2027-01-03'),[]);
    assert.throws(()=>familyTitlesFromIcs('<html>login</html>','2027-01-03'));
});
test('family iCal respects timed events crossing midnight and recurring exclusions',()=>{
    const text=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Test//Calendar//EN',
        'BEGIN:VEVENT','UID:timed','DTSTAMP:20261101T100000Z','DTSTART:20261230T223000Z','DTEND:20261231T000000Z','SUMMARY:Urlaub abwesend','END:VEVENT',
        'BEGIN:VEVENT','UID:recurrent','DTSTAMP:20261101T100000Z','DTSTART;VALUE=DATE:20261229','DTEND;VALUE=DATE:20261230','RRULE:FREQ=DAILY;COUNT=4','EXDATE;VALUE=DATE:20261231','SUMMARY:Urlaub','END:VEVENT',
        'END:VCALENDAR',''].join('\r\n');
    assert.deepEqual(familyTitlesFromIcs(text,'2026-12-30').sort(),['Urlaub','Urlaub abwesend']);
    assert.deepEqual(familyTitlesFromIcs(text,'2026-12-31'),['Urlaub abwesend']);
    assert.deepEqual(familyTitlesFromIcs(text,'2027-01-01'),['Urlaub']);
});
test('family iCal HTTP failures never include the calendar URL',async(t)=>{
    const original=global.fetch;
    t.after(()=>{global.fetch=original;});
    global.fetch=async()=>new Response('not accessible',{status:403});
    await assert.rejects(fetchFamilyTitles('https://example.invalid/private.ics','2026-12-30'),
        error=>error.message.includes('HTTP 403')&&!error.message.includes('private.ics'));
    global.fetch=async()=>new Response(ics([{date:'20261230',end:'20261231',title:'Urlaub'}]),{status:200});
    assert.deepEqual(await fetchFamilyTitles('https://example.invalid/private.ics','2026-12-30'),['Urlaub']);
});

test('ISG values roundtrip and malformed slider rejection',()=>{
    const p=buildProgram(wed,'vacation-home',cfg), html=fixture(p);
    assert.deepEqual(parseIsgProgram(html),p);
    assert.throws(()=>parseIsgProgram(html.replace('values: [22,30,64,88]','values: [22,30,65,88]')));
    assert.throws(()=>parseIsgProgram(html.replace('val298','val297')));
    assert.throws(()=>parseIsgProgram('login'));
});
test('HTTP client uses actual ISG form and verifies read-back', async(t)=>{
    let program=buildProgram(wed,'normal',cfg), writes=0, reads=0;
    const target=buildProgram(wed,'vacation-home',cfg);
    const server=createServer(async(req,res)=>{
        let body=''; for await(const chunk of req) body+=chunk;
        const params=new URLSearchParams(body);
        assert.equal(req.method,'POST');
        assert.equal(req.headers['content-type'],'application/x-www-form-urlencoded');
        assert.equal(params.get('user'),'test-user');
        assert.equal(params.get('pass'),'test-password');
        if(req.url==='/?s=3,1'){
            reads++; res.setHeader('Set-Cookie','session=test; Path=/');
            res.end(fixture(program));
        } else if(req.url==='/save.php'){
            assert.equal(req.headers.cookie,'session=test');
            writes++; program=JSON.parse(params.get('data'));
            res.end(JSON.stringify({success:true}));
        } else {res.statusCode=404;res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    const client=new IsgProgramClient('http://127.0.0.1:'+server.address().port,'test-user','test-password');
    assert.deepEqual(await client.read(),program);
    await client.write(target);
    assert.deepEqual(program,target);
    assert.equal(reads,2);
    assert.equal(writes,1);
});
test('adapter dry-run, calendar validation, persistent backup and idempotent writes', async(t)=>{
    const Module=require('node:module');
    class MockAdapter {
        constructor(options) {
            this.config=options.config;
            this.states=new Map();
            this.log={info(){},error(){},warn(){},debug(){}};
            this.mode=11;this.modeWrites=0;this.temperature=21;this.temperatureAge=0;
        }
        on(){}
        async setObjectNotExistsAsync(){}
        async setStateChangedAsync(id,state){this.states.set(id,state);}
        async getStateAsync(id){return this.states.get(id);}
        async getForeignObjectAsync(id){
            return id==='test.heating.mode'?{type:'state',common:{type:'number'}}:null;
        }
        async setForeignStateAsync(id,state){assert.equal(id,'test.heating.mode');this.mode=state.val;this.modeWrites++;}
        async getForeignStateAsync(id){
            if(id==='test.heating.mode')return {val:this.mode,ack:true,ts:Date.now()};
            if(id==='test.temperature')return {val:this.temperature,ack:true,q:0,ts:Date.now()-this.temperatureAge};
            if(id.endsWith('.date')) return {ack:true,q:0,val:this.badDate?'2000-01-01':dayKey(new Date())};
            return {ack:true,q:0,val:'[{"summary":"Urlaub"}]',ts:Date.now()};
        }
    }
    const originalLoad=Module._load;
    let factory;
    try {
        Module._load=function(id,...args){return id==='@iobroker/adapter-core'?{Adapter:MockAdapter}:originalLoad.call(this,id,...args);};
        factory=require('../build/main.js');
    } finally { Module._load=originalLoad; }
    let program=buildProgram(new Date(),'normal',cfg);
    const original=JSON.stringify(program);
    let writes=0,reads=0;
    const server=createServer(async(req,res)=>{
        let body=''; for await(const chunk of req) body+=chunk;
        if(req.url==='/?s=3,1'){reads++;res.end(fixture(program));}
        else if(req.url==='/save.php'){
            writes++;program=JSON.parse(new URLSearchParams(body).get('data'));res.end('{"success":true}');
        }else{res.statusCode=404;res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    const config={wwEnabled:false,wwDryRun:true,dryRun:false,wwCalendarState:'calendar.0.family.1.events',
        wwHolidayEnabled:false,wwAtHome:'09:00-20:00',wwIsgAddress:'http://127.0.0.1:'+server.address().port};
    const adapter=factory({config});
    await adapter.evaluateWarmwater();
    assert.equal(reads,0);
    config.wwEnabled=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    assert.equal(reads,1);
    assert.equal(adapter.states.get('warmwater.status').val,'DRY-RUN: would update');
    config.wwDryRun=false;
    config.dryRun=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    config.dryRun=false;
    adapter.badDate=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    assert.equal(adapter.states.get('warmwater.status').val,'error');
    config.wwFamilyIcsUrl='https://example.invalid/family.ics';
    const originalFetch=global.fetch;
    t.after(()=>{global.fetch=originalFetch;});
    const date=dayKey(new Date());
    const next=new Date(date+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
    let familyFeed=ics([{date:date.replace(/-/g,''),end:dayKey(next).replace(/-/g,''),title:'Urlaub'}]);
    let failFamily=true;
    global.fetch=async(url,options)=>{
        if(String(url)===config.wwFamilyIcsUrl) return failFamily?new Response('forbidden',{status:403}):new Response(familyFeed,{status:200});
        return originalFetch(url, options);
    };
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    assert.equal(adapter.states.get('warmwater.status').val,'error');
    failFamily=false;
    await adapter.evaluateWarmwater();
    assert.equal(writes,1);
    assert.equal(adapter.states.get('warmwater.originalProgram').val,original);
    assert.equal(adapter.states.get('warmwater.status').val,'updated and verified');
    await adapter.evaluateWarmwater();
    assert.equal(writes,1);
    assert.equal(adapter.states.get('warmwater.status').val,'already set');

    // Shared rules reuse the same family feed, and the new dry-run protects BOTH outputs.
    Object.assign(config,{unifiedEnabled:true,unifiedDryRun:true,targetState:'test.heating.mode',
        wwSummerEnabled:true,wwTemperatureState:'test.temperature',wwSummerOn:20,wwSummerOff:18});
    familyFeed=ics([{date:date.replace(/-/g,''),end:dayKey(next).replace(/-/g,''),title:'Urlaub abwesend'},
        {date:date.replace(/-/g,''),end:dayKey(next).replace(/-/g,''),title:'Urlaub'},
        {date:date.replace(/-/g,''),end:dayKey(next).replace(/-/g,''),title:'Feiertag'}]);
    await adapter.evaluateWarmwater(true);
    assert.equal(writes,1);
    assert.equal(adapter.modeWrites,0);
    assert.equal(adapter.states.get('result.activeRule').val,'Urlaub abwesend');
    assert.equal(adapter.states.get('result.currentMode').val,'1');
    assert.equal(adapter.states.get('warmwater.profile').val,'off');
    assert.equal(adapter.states.get('warmwater.season').val,'summer');
    const dayIndex=(new Date(date+'T12:00Z').getUTCDay()+6)%7;
    const planned=JSON.parse(adapter.states.get('warmwater.desiredProgram').val);
    assert.deepEqual(valuesFor(planned,dayIndex),['128;128','128;128','128;128']);
    config.unifiedDryRun=false;
    config.wwDryRun=true;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.modeWrites,0);
    assert.equal(writes,1);
    config.wwDryRun=false;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.mode,1);
    assert.equal(adapter.modeWrites,1);
    assert.equal(writes,2);
    assert.equal(adapter.states.get('warmwater.status').val,'updated and verified');
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.modeWrites,1);
    assert.equal(writes,2);
    // Calendar download failures leave both outputs unchanged.
    failFamily=true;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.modeWrites,1);
    assert.equal(writes,2);
    assert.equal(adapter.states.get('warmwater.status').val,'error');
    failFamily=false;
    familyFeed=ics([]);
    adapter.temperature=19;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.mode,11);
    assert.equal(adapter.states.get('warmwater.season').val,'summer');
    assert.equal(adapter.states.get('warmwater.profile').val,'standard');
    assert.equal(writes,3);
    assert.equal(adapter.modeWrites,2);
    adapter.temperature=10;
    adapter.temperatureAge=121*60000;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.states.get('warmwater.season').val,'summer');
    assert.match(adapter.states.get('warmwater.temperatureStatus').val,/unavailable/);
    assert.equal(writes,3);
    adapter.temperatureAge=0;
    await adapter.evaluateWarmwater(true);
    assert.equal(adapter.states.get('warmwater.season').val,'winter');
    assert.equal(writes,4);
    assert.equal(adapter.states.get('warmwater.originalProgram').val,original);
});

test('shared rule priority, literal holiday and optional automatic public holiday',()=>{
    const {normalizeUnifiedRules,findUnifiedRule,holidayCanChangeRule}=require('../build/rules.js');
    const rules=normalizeUnifiedRules(undefined);
    assert.equal(findUnifiedRule(['Urlaub','Urlaub abwesend','Feiertag'],true,rules).rule.mode,'1');
    assert.equal(findUnifiedRule(['Urlaub abwesend'],true,rules).rule.profile,'off');
    assert.equal(findUnifiedRule(['Urlaub abwesend – Familie','Urlaub Karin'],true,rules).rule.profile,'off');
    assert.equal(findUnifiedRule(['Urlaub'],true,rules).rule.profile,'home');
    assert.equal(findUnifiedRule(['Feiertag'],false,rules).rule.mode,'11');
    assert.equal(findUnifiedRule([],true,rules).rule.pattern,'Feiertag');
    assert.equal(findUnifiedRule([],false,rules),undefined);
    assert.equal(holidayCanChangeRule(['Urlaub abwesend'],rules),false);
    assert.equal(holidayCanChangeRule([],rules),true);
    assert.throws(()=>normalizeUnifiedRules([{pattern:'Test',compare:'equals',mode:'1000',profile:'off',priority:10}]));
});

test('outdoor temperature hysteresis and stale/unavailable sensor fallback',()=>{
    const {chooseSeason,validTemperature}=require('../build/rules.js');
    const now=Date.now();
    const st=val=>({val,ack:true,q:0,ts:now-60000});
    assert.equal(chooseSeason('winter',20,20,18),'summer');
    assert.equal(chooseSeason('summer',19,20,18),'summer');
    assert.equal(chooseSeason('winter',19,20,18),'winter');
    assert.equal(chooseSeason('summer',18,20,18),'summer');
    assert.equal(chooseSeason('summer',17.9,20,18),'winter');
    assert.equal(chooseSeason('summer',undefined,20,18),'summer');
    assert.equal(chooseSeason('winter',undefined,20,18),'winter');
    assert.throws(()=>chooseSeason('summer',20,18,20));
    assert.equal(validTemperature(st(21),now,120),21);
    assert.equal(validTemperature(st('19.5'),now,120),19.5);
    for(const state of [null,st(null),st(''),st('abc'),st(false),{...st(21),q:1},{...st(21),ack:false},{...st(21),ts:now-121*60000},{...st(21),ts:now+120000}]){
        assert.equal(validTemperature(state,now,120),undefined);
    }
});

test('summer baseline and higher-priority exceptions incl. empty absence slots and rollover',()=>{
    const {buildProfileProgram}=require('../build/warmwater.js');
    const summer={...cfg,weekdays:'16:00-22:00',friday:'16:00-22:00',weekend:'16:00-22:00'};
    const standard=buildProfileProgram(wed,'standard',summer);
    for(let i=0;i<7;i++) assert.deepEqual(valuesFor(standard,i),['64;88','128;128','128;128']);
    const home=buildProfileProgram(wed,'home',summer);
    assert.deepEqual(valuesFor(home,2),['28;88','128;128','128;128']);
    const off=buildProfileProgram(wed,'off',summer);
    assert.deepEqual(valuesFor(off,2),['128;128','128;128','128;128']);
    assert.deepEqual(parseIsgProgram(fixture(off)),off);
    const next=buildProfileProgram(thu,'off',summer);
    assert.deepEqual(valuesFor(next,2),valuesFor(standard,2));
    assert.deepEqual(valuesFor(next,3),['128;128','128;128','128;128']);
    assert.deepEqual(buildProfileProgram(fri,'standard',summer),standard);
});

test('timed shared rules: leave at noon, arrive at noon, home vacation and priority',()=>{
    const {normalizeUnifiedRules}=require('../build/rules.js');
    const {prepareTimeline,timelineDecision,timelineProgram}=require('../build/timeline.js');
    const rules=normalizeUnifiedRules(undefined);
    const dt=(s)=>Date.parse('2026-12-30T'+s+':00+01:00');
    const event=(title,start,end)=>({title,start:dt(start),end:dt(end),allDay:false});
    const day='2026-12-30';
    let t=prepareTimeline([event('Urlaub','12:00','23:59')],day,rules,120);
    assert.equal(timelineDecision(t,dt('11:59'),false,'11').profile,'standard');
    assert.equal(timelineDecision(t,dt('12:00'),false,'11').profile,'home');
    assert.deepEqual(valuesFor(timelineProgram(wed,t,false,'11',cfg),2),['22;30','48;88','128;128']);
    // Departure at noon, returning the next day: standard morning, no afternoon comfort.
    t=prepareTimeline([{title:'Urlaub abwesend',start:dt('12:00'),end:Date.parse('2027-01-02T12:00:00+01:00'),allDay:false}],day,rules,120);
    assert.equal(timelineDecision(t,dt('11:59'),false,'11').mode,'11');
    assert.equal(timelineDecision(t,dt('12:00'),false,'11').mode,'1');
    assert.deepEqual(valuesFor(timelineProgram(wed,t,false,'11',cfg),2),['22;30','128;128','128;128']);
    // Return at noon, two hours prep, home schedule as configured for remainder.
    t=prepareTimeline([{title:'Urlaub abwesend',start:Date.parse('2026-12-28T12:00:00+01:00'),end:dt('12:00'),allDay:false}],day,rules,120);
    assert.equal(timelineDecision(t,dt('09:59'),false,'11').mode,'1');
    assert.equal(timelineDecision(t,dt('10:00'),false,'11').mode,'11');
    assert.equal(timelineDecision(t,dt('10:00'),false,'11').reason,'return-home');
    assert.equal(timelineDecision(t,dt('12:00'),false,'11').profile,'home');
    assert.deepEqual(valuesFor(timelineProgram(wed,t,false,'11',cfg),2),['40;88','128;128','128;128']);
    // A separate active absence wins, even while the first event is preparing a return.
    t=prepareTimeline([event('Urlaub abwesend','00:00','12:00'),event('Urlaub abwesend','09:00','16:00'),event('Urlaub','00:00','23:59')],day,rules,120);
    assert.equal(timelineDecision(t,dt('11:00'),true,'11').mode,'1');
    assert.equal(timelineDecision(t,dt('14:00'),true,'11').mode,'11');
});

test('precise iCal intervals, all day exclusive dates and overnight preheat',()=>{
    const {familyEventsFromIcs,berlinMidnight,shiftDay,familyEventsFromState}=require('../build/warmwater.js');
    const {normalizeUnifiedRules}=require('../build/rules.js');
    const {prepareTimeline,timelineDecision,timelineProgram,timelineHolidayCanChange}=require('../build/timeline.js');
    const rules=normalizeUnifiedRules(undefined);
    const day='2026-12-30';
    const feed=['BEGIN:VCALENDAR','VERSION:2.0',
        'BEGIN:VEVENT','UID:away','DTSTAMP:20261101T100000Z','DTSTART;TZID=Europe/Berlin:20261230T120000','DTEND;TZID=Europe/Berlin:20261231T003000','SUMMARY:Urlaub abwesend','END:VEVENT',
        'BEGIN:VEVENT','UID:home','DTSTAMP:20261101T100000Z','DTSTART;VALUE=DATE:20261230','DTEND;VALUE=DATE:20261231','SUMMARY:Urlaub','END:VEVENT','END:VCALENDAR',''].join('\r\n');
    const events=familyEventsFromIcs(feed,day,120,true);
    const away=events.find(e=>e.title==='Urlaub abwesend');
    assert.equal(away.start,Date.parse('2026-12-30T12:00:00+01:00'));
    assert.equal(away.end,Date.parse('2026-12-31T00:30:00+01:00'));
    let t=prepareTimeline(events,day,rules,120);
    assert.equal(timelineDecision(t,Date.parse('2026-12-30T22:29:00+01:00'),false,'11').mode,'1');
    assert.equal(timelineDecision(t,Date.parse('2026-12-30T22:30:00+01:00'),false,'11').mode,'11');
    assert.deepEqual(valuesFor(timelineProgram(wed,t,false,'11',cfg),2),['28;48','90;96','128;128']);
    t=prepareTimeline(familyEventsFromIcs(feed,'2026-12-31',120,true),'2026-12-31',rules,120);
    assert.equal(timelineDecision(t,Date.parse('2026-12-31T00:15:00+01:00'),false,'11').preheat,true);
    assert.deepEqual(valuesFor(timelineProgram(thu,t,false,'11',cfg),3),['0;2','28;88','128;128']);
    const allDay=familyEventsFromIcs(ics([{title:'Urlaub abwesend',date:'20261230',end:'20261231'}]),day,120,true);
    t=prepareTimeline(allDay,day,rules,120);
    assert.equal(timelineHolidayCanChange(t),false);
    assert.equal(timelineDecision(t,berlinMidnight('2026-12-31')-1000,true,'11').mode,'1');
    assert.equal(t.returns.length,0);
    assert.deepEqual(valuesFor(timelineProgram(wed,t,true,'11',cfg),2),['128;128','128;128','128;128']);
    assert.equal(berlinMidnight(shiftDay('2027-03-28',1))-berlinMidnight('2027-03-28'),23*3600000);
    assert.equal(berlinMidnight(shiftDay('2027-10-31',1))-berlinMidnight('2027-10-31'),25*3600000);
    assert.equal(familyEventsFromState([{summary:'Urlaub'}],day)[0].allDay,true);
    assert.equal(familyEventsFromState([{summary:'Urlaub',start:'2026-12-30T12:00:00+01:00',end:'2026-12-30T14:00:00+01:00'}],day)[0].start,away.start);
    assert.throws(()=>familyEventsFromState([{summary:'Urlaub',start:'12:00'}],day));
});

test('rounding to ISG quarters, holiday on partial day, >3 windows and return lead validation',()=>{
    const {normalizeUnifiedRules}=require('../build/rules.js');
    const {prepareTimeline,timelineDecision,timelineProgram,timelineHolidayCanChange,returnLead}=require('../build/timeline.js');
    const rules=normalizeUnifiedRules(undefined);
    const event=(title,start,end)=>({title,start:Date.parse('2026-12-30T'+start+':00+01:00'),end:Date.parse('2026-12-30T'+end+':00+01:00'),allDay:false});
    let t=prepareTimeline([event('Urlaub abwesend','12:07','13:07')],'2026-12-30',rules,0);
    assert.equal(timelineHolidayCanChange(t),true);
    assert.deepEqual(valuesFor(timelineProgram(wed,t,true,'11',cfg),2),['28;48','53;88','128;128']);
    assert.equal(timelineDecision(t,Date.parse('2026-12-30T12:06:59+01:00'),true,'11').mode,'11');
    assert.equal(timelineDecision(t,Date.parse('2026-12-30T12:07:00+01:00'),true,'11').mode,'1');
    t=prepareTimeline([event('Urlaub abwesend','08:00','09:00'),event('Urlaub abwesend','10:00','11:00'),event('Urlaub abwesend','12:00','13:00')],'2026-12-30',rules,0);
    assert.throws(()=>timelineProgram(wed,t,true,'11',cfg),/more than 3/);
    assert.equal(returnLead(undefined),120);
    assert.equal(returnLead(0),0);
    assert.throws(()=>returnLead(1441));
    assert.throws(()=>returnLead(-1));
});
